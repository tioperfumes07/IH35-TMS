/**
 * Apple Mail .emlx reader.
 * Format: first line = byte length (integer), then raw RFC 2822 email bytes, then XML plist metadata.
 * This module reads the email portion only (headers + body), leaving the plist to Mail.app.
 */
import fs from "node:fs";
import path from "node:path";

export interface EmlxMessage {
  /** Absolute path to the .emlx file. */
  path: string;
  /** RFC 2822 message ID or null. */
  messageId: string | null;
  /** Date header as a JS Date, or null if missing/invalid. */
  date: Date | null;
  /** From address (raw header value). */
  from: string | null;
  /** To addresses (raw header value). */
  to: string | null;
  /** Subject. */
  subject: string | null;
  /** True when this is a message the owner SENT (mailbox name contains Sent). */
  sent: boolean;
  /** Plain-text body, decoded (UTF-8). May be empty when the body is HTML-only. */
  body: string;
  /** All sender / recipient email addresses extracted from From + To + Cc headers. */
  senderEmails: string[];
}

/** Decode quoted-printable. */
function decodeQP(s: string): string {
  return s
    .replace(/=\r?\n/g, "")
    .replace(/=([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

/** Decode =?charset?encoding?text?= MIME encoded-words (best-effort). */
function decodeMimeWord(s: string): string {
  return s.replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_, _charset, enc, text) => {
    try {
      if (enc.toUpperCase() === "B") return Buffer.from(text, "base64").toString("utf8");
      return decodeQP(text.replace(/_/g, " "));
    } catch { return text; }
  });
}

/** Extract all email addresses from a header value. */
function extractEmails(header: string | null): string[] {
  if (!header) return [];
  return [...header.matchAll(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g)].map((m) => m[0].toLowerCase());
}

/**
 * Parse a single .emlx file. Returns null if the file cannot be read or parsed.
 */
export function parseEmlx(filePath: string, isSent: boolean): EmlxMessage | null {
  let raw: Buffer;
  try { raw = fs.readFileSync(filePath); }
  catch { return null; }

  // First line: byte length of the email portion
  const newline = raw.indexOf(0x0a);
  if (newline < 0) return null;
  const byteLen = parseInt(raw.subarray(0, newline).toString("ascii").trim(), 10);
  if (isNaN(byteLen) || byteLen <= 0) return null;

  const emailBuf = raw.subarray(newline + 1, newline + 1 + byteLen);
  const emailText = emailBuf.toString("utf8");

  // Split headers from body
  const headerEnd = emailText.search(/\r?\n\r?\n/);
  const headerBlock = headerEnd >= 0 ? emailText.slice(0, headerEnd) : emailText;
  const bodyRaw = headerEnd >= 0 ? emailText.slice(headerEnd).trimStart() : "";

  // Parse headers (fold continuation lines)
  const headers: Record<string, string> = {};
  const unfolded = headerBlock.replace(/\r?\n[ \t]+/g, " ");
  for (const line of unfolded.split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon < 1) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const val = line.slice(colon + 1).trim();
    headers[key] = decodeMimeWord(val);
  }

  // Extract plain text body
  let body = "";
  const contentType = (headers["content-type"] ?? "").toLowerCase();
  const transferEnc = (headers["content-transfer-encoding"] ?? "").toLowerCase();
  if (contentType.startsWith("text/plain") || !contentType.includes("multipart")) {
    body = transferEnc.includes("quoted-printable") ? decodeQP(bodyRaw) : bodyRaw;
  } else if (contentType.includes("multipart")) {
    // Extract first text/plain part
    const boundary = (contentType.match(/boundary="?([^";\r\n]+)"?/i) ?? [])[1];
    if (boundary) {
      const parts = bodyRaw.split(new RegExp(`--${boundary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "g"));
      for (const part of parts) {
        const pEnd = part.search(/\r?\n\r?\n/);
        if (pEnd < 0) continue;
        const pHeaders = part.slice(0, pEnd).toLowerCase();
        const pBody = part.slice(pEnd).trimStart();
        if (pHeaders.includes("text/plain")) {
          const pEnc = pHeaders.includes("quoted-printable") ? "qp" : "";
          body = pEnc ? decodeQP(pBody) : pBody;
          break;
        }
      }
    }
  }

  const dateStr = headers["date"] ?? null;
  let date: Date | null = null;
  if (dateStr) { const d = new Date(dateStr); if (!isNaN(d.getTime())) date = d; }

  const from = headers["from"] ?? null;
  const to = headers["to"] ?? null;
  const cc = headers["cc"] ?? null;
  const senderEmails = [...new Set([...extractEmails(from), ...extractEmails(to), ...extractEmails(cc)])];

  return {
    path: filePath,
    messageId: headers["message-id"] ?? null,
    date,
    from,
    to,
    subject: headers["subject"] ?? null,
    sent: isSent,
    body: body.slice(0, 50_000),
    senderEmails,
  };
}

/** Recursively find all .emlx files under `dir`. Skips .partial.emlx and Trash/Junk. */
export function findEmlxFiles(dir: string, skipPaths: string[] = ["Trash", "Junk", "Deleted", "Spam"]): string[] {
  const results: string[] = [];
  const skipSet = new Set(skipPaths.map((s) => s.toLowerCase()));

  function walk(d: string) {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); }
    catch { return; }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) {
        if (!skipSet.has(e.name.toLowerCase())) walk(full);
      } else if (e.isFile() && e.name.endsWith(".emlx") && !e.name.endsWith(".partial.emlx")) {
        results.push(full);
      }
    }
  }

  walk(dir);
  return results;
}

/** Returns true when the .emlx path appears to be in a Sent mailbox. */
export function isSentPath(p: string): boolean {
  const lower = p.toLowerCase();
  return lower.includes("/sent") || lower.includes("/enviados") || lower.includes("/sent messages");
}
