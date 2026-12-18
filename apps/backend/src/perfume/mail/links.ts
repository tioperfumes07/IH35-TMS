/**
 * PERFUME mail engine — price lists sent as a DOWNLOAD LINK instead of an attachment (owner 2026-11-25 23:09 CT: "Check all
 * Emails mtz sends daily elegance as well … The engine is supposed to get the Lists automatically").
 *
 * Measured on the Mac Mail database, last 45 days: MTZ 163 emails, Nandansons 176, Classic 69, Elegance 68, Gift Express 41,
 * M&R 29 — all with NO attachment. Their emails (Constant Contact) carry a button "Download Excel PriceList" / "Download
 * PriceList in Excel" / "Complete Wholesale List in .xls format" whose link redirects to the file (Outlook may wrap it in a
 * safelinks URL). For a sender the owner set up as a vendor, the engine opens that link and saves the file exactly like an
 * attachment (same reader, same import, same holds). Only https, never an IP address or a local host, at most 3 links per
 * email, 20 MB, 30 s; a link that lands on a web page instead of a file is recorded as held with that reason.
 */
import type { GmailMessage, GmailPart } from "./gmail.js";

export const LINK_PREFIX = "Link · ";
export const MAX_LINKS_PER_EMAIL = 3;
export const LINK_TIMEOUT_MS = 30_000;
export type DownloadLink = { label: string; url: string; kind: "excel" | "csv" | "pdf" };

// &amp; is decoded LAST: decoding it first turned "&amp;lt;" (a literal "&lt;" in the mail) into "<" — a double unescape
// (CodeQL js/double-escaping).
const decodeEntities = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&nbsp;|&#160;|&#xa0;/gi, " ").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
  .replace(/&amp;/g, "&");

/** The HTML body of a Gmail message (all text/html parts, nested multiparts included). */
export function htmlOf(m: GmailMessage): string {
  let out = "";
  const walk = (p: GmailPart | undefined) => {
    if (!p) return;
    if ((p.mimeType ?? "").toLowerCase() === "text/html" && p.body?.data) out += Buffer.from(p.body.data, "base64url").toString("utf8");
    for (const c of p.parts ?? []) walk(c);
  };
  walk(m.payload);
  return out;
}

/** Outlook "safelinks" wraps the real link in ?url=…; the real one is what the vendor sent. */
export function unwrapLink(href: string): string {
  try {
    const u = new URL(href);
    if (/\.safelinks\.protection\.outlook\.com$/i.test(u.hostname) && u.searchParams.get("url")) return u.searchParams.get("url")!;
  } catch { /* not a URL — returned as is and refused by safeUrl */ }
  return href;
}

/** Only a public https address: no IP literal, no localhost / .local / .internal. */
export function safeUrl(href: string): URL | null {
  try {
    const u = new URL(href);
    if (u.protocol !== "https:") return null;
    const h = u.hostname.toLowerCase();
    if (!h.includes(".") || /^[\d.]+$/.test(h) || h.includes(":") || /(^|\.)(localhost|local|internal|lan)$/.test(h)) return null;
    return u;
  } catch {
    return null;
  }
}

/** The price-list download buttons of an email, Excel / CSV first; a PDF only when no spreadsheet link is offered. */
/** L.170: a link whose words say it IS the list (no file type named). */
export const LIST_LINK_LABEL = /\b(?:complete|full|updated|current|new|wholesale)?\s*(?:product|price|stock|inventory)\s*list\b|\bpricelist\b|\bdownload\b.*\blist\b|\bview\b.*\blist\b|\bclick\b.*\bdownload\b|\bdownload\b.*\b(?:offer|stock)\b|\bdescarga/i;
/** L.170b: a short link that is just a list's name (Premier "PREMIER LIST", "PREMIER SETS" stays out — "list" must be a word in it). */
export const SHORT_LIST_LABEL = /^(?:\S+\s){0,3}list$/i;

/** L.170: every link's words in a mail (for a vendor mail where no list link was found — shown to the owner, so it is never silent). */
export function linkLabelsOf(html: string, max = 8): string[] {
  const out: string[] = [];
  for (const [, , inner] of html.matchAll(/<a\b[^>]*\bhref\s*=\s*"([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const label = decodeEntities(inner.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim().slice(0, 60);
    if (label && !out.includes(label)) out.push(label);
    if (out.length >= max) break;
  }
  return out;
}

export function downloadLinksOf(html: string): DownloadLink[] {
  const found: DownloadLink[] = [];
  const seen = new Set<string>();
  for (const [, href, inner] of html.matchAll(/<a\b[^>]*\bhref\s*=\s*"([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const label = decodeEntities(inner.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim().slice(0, 120);
    if (!label) continue;
    const kind: DownloadLink["kind"] | null = /excel|\bxlsx?\b|\.xlsx?\b/i.test(label) ? "excel" : /\bcsv\b/i.test(label) ? "csv"
      : /\bpdf\b/i.test(label) && /price|list|stock|inventory|catalog/i.test(label) ? "pdf"
      // L.170: a list link that names no file type (Paris Fragrance "Updated Complete Product List"): the bytes decide —
      // downloadLink holds it as a web page when it is not a spreadsheet or PDF.
      : LIST_LINK_LABEL.test(label) || SHORT_LIST_LABEL.test(label) ? "excel" : null;
    if (!kind) continue;
    const url = unwrapLink(decodeEntities(href));
    if (!safeUrl(url) || seen.has(label.toLowerCase())) continue;
    seen.add(label.toLowerCase());
    found.push({ label, url, kind });
  }
  const sheets = found.filter((l) => l.kind !== "pdf");
  return (sheets.length ? sheets : found.filter((l) => /price|wholesale|stock|list/i.test(l.label))).slice(0, MAX_LINKS_PER_EMAIL);
}

/** What the bytes are, whatever the link or its headers call them. */
export function extensionOf(buf: Buffer, contentType: string): ".xlsx" | ".xls" | ".pdf" | ".csv" | null {
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b) return ".xlsx";
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) return ".xls";
  if (buf.subarray(0, 5).toString("latin1") === "%PDF-") return ".pdf";
  if (/text\/csv|application\/csv/i.test(contentType)) return ".csv";
  return null;
}

/** The file name a link is recorded under: "Link · Download Excel PriceList.xlsx" (stable per email, so never saved twice). */
export function linkFileName(label: string, ext: string): string {
  return `${LINK_PREFIX}${label.replace(/[\\/:*?"<>|]+/g, " ").trim()}${ext}`.slice(0, 300);
}

export type Downloaded = { ok: true; buf: Buffer; ext: ".xlsx" | ".xls" | ".pdf" | ".csv" } | { ok: false; reason: string };
export type DownloadImpl = (url: string) => Promise<{ status: number; contentType: string; finalUrl: string; buf: Buffer }>;

const defaultDownload: DownloadImpl = async (url) => {
  const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(LINK_TIMEOUT_MS), headers: { "User-Agent": "TIO-Perfumes-price-desk/1.0" } });
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, contentType: res.headers.get("content-type") ?? "", finalUrl: res.url || url, buf };
};

/**
 * L.164 (measured 12-17-2026 14:20 CT): Perfumes of the World's "XLS" button (Constant Contact) lands on a PUBLIC Google Drive
 * FOLDER ("Perfumes of The World Pricelist") holding "POTW Updated Price List 12.17.2026.xlsx" + the .pdf — a web page, so the
 * engine held the list every day. A shared Drive folder, a shared Drive file and a shared Google Sheet are now opened to the file:
 * the folder page names its files ("<id>",["<folder id>"],"<name>","<mime>"); the spreadsheet with the latest date in its name
 * (else the first one listed) is downloaded from Google's direct-download address. Still only public https, same size cap.
 */
const SHEET_MIMES = /spreadsheetml|ms-excel|text\/csv|google-apps\.spreadsheet/i;
export type DriveFile = { id: string; name: string; mime: string };

/** The files a shared Google Drive folder page lists (only those directly inside that folder). */
export function driveFolderFiles(html: string, folderId: string): DriveFile[] {
  const t = html.replace(/\\x22/g, '"').replace(/\\x5b/g, "[").replace(/\\x5d/g, "]").replace(/\\\//g, "/");
  const out: DriveFile[] = [];
  const seen = new Set<string>();
  const re = new RegExp(`"([A-Za-z0-9_-]{20,})",\\["${folderId.replace(/[^A-Za-z0-9_-]/g, "")}"\\],"([^"]+)","([^"]+)"`, "g");
  for (const m of t.matchAll(re)) if (!seen.has(m[1]!)) { seen.add(m[1]!); out.push({ id: m[1]!, name: m[2]!, mime: m[3]! }); }
  return out;
}

/** A date in a file name (12.17.2026, 12-17-26, 2026-12-17) as yyyymmdd, for "the newest list". */
export function nameDate(name: string): number {
  const iso = name.match(/(20\d{2})[-_.](\d{1,2})[-_.](\d{1,2})/);
  if (iso) return Number(iso[1]) * 10000 + Number(iso[2]) * 100 + Number(iso[3]);
  const us = name.match(/(\d{1,2})[-_.](\d{1,2})[-_.](\d{2,4})/);
  if (us) { const y = Number(us[3]!.length === 2 ? `20${us[3]}` : us[3]); return y * 10000 + Number(us[1]) * 100 + Number(us[2]); }
  return 0;
}

/** The newest spreadsheet of a Drive folder listing. */
export function pickDriveSheet(files: DriveFile[]): DriveFile | null {
  const sheets = files.filter((f) => SHEET_MIMES.test(f.mime) || /\.(xlsx|xlsm|xls|csv)$/i.test(f.name));
  if (!sheets.length) return null;
  return [...sheets].sort((a, b) => nameDate(b.name) - nameDate(a.name))[0]!;
}

/** Where to fetch the file behind a Google share address, or null when it is not one. */
export function googleDirectUrl(pageUrl: string, html: string): string | null {
  const u = safeUrl(pageUrl);
  if (!u) return null;
  const h = u.hostname.toLowerCase();
  const folder = h === "drive.google.com" ? u.pathname.match(/\/drive\/(?:u\/\d+\/)?folders\/([A-Za-z0-9_-]+)/) : null;
  if (folder) {
    const f = pickDriveSheet(driveFolderFiles(html, folder[1]!));
    if (!f) return null;
    return /google-apps\.spreadsheet/i.test(f.mime)
      ? `https://docs.google.com/spreadsheets/d/${f.id}/export?format=xlsx`
      : `https://drive.usercontent.google.com/download?id=${f.id}&export=download&confirm=t`;
  }
  const file = h === "drive.google.com" ? u.pathname.match(/\/file\/d\/([A-Za-z0-9_-]+)/) ?? (u.pathname === "/open" || u.pathname === "/uc" ? [null, u.searchParams.get("id")] : null) : null;
  if (file?.[1]) return `https://drive.usercontent.google.com/download?id=${file[1]}&export=download&confirm=t`;
  const sheet = h === "docs.google.com" ? u.pathname.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]+)/) : null;
  if (sheet && !/\/export$/.test(u.pathname)) return `https://docs.google.com/spreadsheets/d/${sheet[1]}/export?format=xlsx`;
  return null;
}

export async function downloadLink(link: DownloadLink, maxBytes: number, impl: DownloadImpl = defaultDownload): Promise<Downloaded> {
  const first = await fetchFile(link.url, maxBytes, impl);
  if (first.ok || !("page" in first)) return first;
  // A web page: a shared Google Drive folder / file / Sheet is opened to its spreadsheet (one hop, never a loop).
  const direct = googleDirectUrl(first.page.finalUrl, first.page.html);
  if (!direct) return { ok: false, reason: first.reason };
  const second = await fetchFile(direct, maxBytes, impl);
  if (second.ok) return second;
  return { ok: false, reason: "page" in second ? "The vendor's Google Drive link opened, but its file came back as a web page — open it from the email." : second.reason };
}

type Fetched = Downloaded | { ok: false; reason: string; page: { finalUrl: string; html: string } };
async function fetchFile(url: string, maxBytes: number, impl: DownloadImpl): Promise<Fetched> {
  let r: Awaited<ReturnType<DownloadImpl>>;
  try {
    r = await impl(url);
  } catch (e) {
    return { ok: false, reason: `The download link did not answer (${String((e as Error)?.message ?? e).slice(0, 120)}).` };
  }
  if (!safeUrl(r.finalUrl)) return { ok: false, reason: "The download link sent us to an address the desk does not open (not https or not public)." };
  if (r.status >= 400) return { ok: false, reason: `The download link answered ${r.status} — the vendor's file may have expired.` };
  if (r.buf.length > maxBytes) return { ok: false, reason: "The linked file is larger than 20 MB." };
  const ext = extensionOf(r.buf, r.contentType);
  if (!ext) return { ok: false, reason: "The download link opened a web page, not a price-list file — open it from the email and add the file on the Lists tab.",
    page: { finalUrl: r.finalUrl, html: r.buf.toString("utf8") } };
  return { ok: true, buf: r.buf, ext };
}
