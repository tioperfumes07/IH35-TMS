/**
 * PERFUME mail engine — the Hotmail mailbox (owner 2026-11-25 23:25 CT: "add a hotmail connection").
 *
 * tio-perfumes@hotmail.com is a personal Microsoft account (Outlook.com, Exchange on the Mac). Measured on the Mac Mail
 * database, last 45 days: Lux America and Mohan Tilani send their lists ONLY there, and Sanya, Perfumora, Euro and
 * AceBeauty lists land in its Junk folder. Read through Microsoft Graph with the owner's own sign-in (Mail.Read +
 * offline_access, consumer accounts) — read-only, nothing is sent or moved. /me/messages covers every folder, Junk
 * included.
 *
 * A Graph message is turned into the same shape the Gmail reader returns (headers From / Subject, internalDate, parts with
 * file names and attachment ids, the HTML body as a text/html part), so the engine's rules, holds and the download-link
 * reader are the same code for all three mailboxes. Microsoft returns a NEW refresh token on every refresh; the caller
 * stores it (onRefreshToken) or the next run would be refused. No token is logged or returned.
 */
import crypto from "node:crypto";
import type { FetchLike, GmailMessage, GmailPart } from "./gmail.js";
import { GMAIL_RATE_LIMIT_WAITS_MS, GmailApiError, MailReconnectError } from "./gmail.js";

export const MS_AUTHORITY = "https://login.microsoftonline.com/consumers/oauth2/v2.0";
export const MS_SCOPES = ["openid", "email", "offline_access", "https://graph.microsoft.com/Mail.Read"];
const GRAPH = "https://graph.microsoft.com/v1.0/me";

export function microsoftClient(): { clientId: string; clientSecret: string; redirectUri: string } | null {
  const clientId = process.env.OAUTH_MICROSOFT_CLIENT_ID?.trim();
  const clientSecret = process.env.OAUTH_MICROSOFT_CLIENT_SECRET?.trim();
  let redirectUri = process.env.OAUTH_MICROSOFT_REDIRECT_URI?.trim();
  if (!redirectUri && process.env.OAUTH_REDIRECT_URI) {
    try { redirectUri = `${new URL(process.env.OAUTH_REDIRECT_URI).origin}/api/v1/perfume/mail/microsoft/callback`; } catch { /* left unset */ }
  }
  return clientId && clientSecret && redirectUri ? { clientId, clientSecret, redirectUri } : null;
}

export function pkcePair(): { verifier: string; challenge: string; state: string } {
  const verifier = crypto.randomBytes(32).toString("base64url");
  return { verifier, challenge: crypto.createHash("sha256").update(verifier).digest("base64url"), state: crypto.randomBytes(24).toString("base64url") };
}

export function microsoftAuthorizeUrl(c: { clientId: string; redirectUri: string }, p: { state: string; challenge: string; loginHint?: string | null }): string {
  const q = new URLSearchParams({ client_id: c.clientId, response_type: "code", redirect_uri: c.redirectUri, response_mode: "query",
    scope: MS_SCOPES.join(" "), state: p.state, code_challenge: p.challenge, code_challenge_method: "S256", prompt: "select_account" });
  if (p.loginHint) q.set("login_hint", p.loginHint);
  return `${MS_AUTHORITY}/authorize?${q.toString()}`;
}

type TokenSet = { accessToken: string; refreshToken: string | null; scopes: string[]; email: string | null };

/** The signed-in address from the id_token (came straight from Microsoft's token endpoint over TLS). */
export function idTokenEmail(idToken: string | undefined): string | null {
  if (!idToken) return null;
  try {
    const p = JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf8")) as { email?: string; preferred_username?: string };
    return String(p.email || p.preferred_username || "").toLowerCase() || null;
  } catch {
    return null;
  }
}

async function tokenCall(body: Record<string, string>, doFetch: FetchLike): Promise<TokenSet> {
  const c = microsoftClient();
  if (!c) throw new Error("microsoft_oauth_not_configured");
  const res = await doFetch(`${MS_AUTHORITY}/token`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, redirect_uri: c.redirectUri, ...body }).toString(),
  });
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; scope?: string; error?: string; id_token?: string };
  if (!res.ok || !j.access_token) {
    if (j.error === "invalid_grant" || j.error === "interaction_required" || j.error === "unauthorized_client") {
      throw new MailReconnectError(`Microsoft refused the mailbox access (${j.error}) — sign in to Hotmail again on the desk.`);
    }
    throw new GmailApiError(res.status, `microsoft token ${res.status}: ${j.error ?? ""}`);
  }
  return { accessToken: j.access_token, refreshToken: j.refresh_token ?? null, scopes: (j.scope ?? "").split(/\s+/).filter(Boolean), email: idTokenEmail(j.id_token) };
}

export const exchangeMicrosoftCode = (code: string, verifier: string, doFetch: FetchLike = fetch as unknown as FetchLike) =>
  tokenCall({ grant_type: "authorization_code", code, code_verifier: verifier, scope: MS_SCOPES.join(" ") }, doFetch);

export const refreshMicrosoft = (refreshToken: string, doFetch: FetchLike = fetch as unknown as FetchLike) =>
  tokenCall({ grant_type: "refresh_token", refresh_token: refreshToken, scope: MS_SCOPES.join(" ") }, doFetch);

type GraphAddress = { emailAddress?: { address?: string; name?: string } };
type GraphRecipient = { emailAddress?: { address?: string; name?: string } };
type GraphMessage = { id: string; subject?: string; from?: GraphAddress; receivedDateTime?: string; hasAttachments?: boolean;
  body?: { contentType?: string; content?: string } };
type GraphAttachment = { id: string; name?: string; size?: number; contentType?: string; "@odata.type"?: string; contentBytes?: string };

/** One Graph message in the Gmail reader's shape. */
export function graphToGmail(m: GraphMessage, attachments: GraphAttachment[]): GmailMessage {
  const from = m.from?.emailAddress;
  const parts: GmailPart[] = [];
  if (m.body?.content) {
    const html = (m.body.contentType ?? "").toLowerCase() === "html";
    parts.push({ mimeType: html ? "text/html" : "text/plain", body: { data: Buffer.from(m.body.content, "utf8").toString("base64url") } });
  }
  for (const a of attachments) {
    if (a["@odata.type"] && a["@odata.type"] !== "#microsoft.graph.fileAttachment") continue;
    parts.push({ filename: a.name ?? "", mimeType: a.contentType ?? "", body: { attachmentId: a.id, size: a.size ?? 0 } });
  }
  return {
    id: m.id, internalDate: String(Date.parse(m.receivedDateTime ?? "") || Date.now()),
    payload: { mimeType: "multipart/mixed", parts,
      headers: [{ name: "From", value: from?.address ? `${from.name ?? ""} <${from.address}>` : "" }, { name: "Subject", value: m.subject ?? "" }] },
  };
}

export class Outlook {
  constructor(private readonly token: string, private readonly self: string, private readonly doFetch: FetchLike = fetch as unknown as FetchLike,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))) {}

  // Microsoft Graph throttles with 429 (owner 2026-11-30: the Gmail side dropped 9 of 135 messages on its per-minute quota) — wait and
  // read again, the same waits as Gmail, instead of failing the message.
  private async get<T>(url: string): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const res = await this.doFetch(url.startsWith("http") ? url : `${GRAPH}${url}`, { headers: { Authorization: `Bearer ${this.token}` } });
      if (res.status === 401) throw new MailReconnectError("Microsoft refused the mailbox access (401) — sign in to Hotmail again on the desk.");
      if (res.ok) return (await res.json()) as T;
      const body = await res.text().catch(() => "");
      if (res.status === 429 && attempt < GMAIL_RATE_LIMIT_WAITS_MS.length) { await this.sleep(GMAIL_RATE_LIMIT_WAITS_MS[attempt]!); continue; }
      throw new GmailApiError(res.status, `graph ${url.split("?")[0].slice(-60)} ${res.status}: ${body.slice(0, 200)}`);
    }
  }

  /** Every message received in the window (all folders, Junk included), the owner's own mail left out. */
  async window(days: number, max = 500): Promise<GraphMessage[]> {
    const since = new Date(Date.now() - Math.max(1, Math.min(60, days)) * 86_400_000).toISOString();
    const out: GraphMessage[] = [];
    let url: string | undefined = `/messages?$filter=${encodeURIComponent(`receivedDateTime ge ${since}`)}&$select=id,subject,from,receivedDateTime,hasAttachments&$top=100&$orderby=receivedDateTime desc`;
    while (url && out.length < max) {
      const r: { value?: GraphMessage[]; "@odata.nextLink"?: string } = await this.get(url);
      out.push(...(r.value ?? []));
      url = r["@odata.nextLink"];
    }
    return out.filter((m) => (m.from?.emailAddress?.address ?? "").toLowerCase() !== this.self).slice(0, max);
  }

  /**
   * L.162 (owner 2026-12-17 14:49 ET: "check the last 20 years in jorges and Tio and find other contacts"): every message WITH
   * attachments since `sinceIso`, newest first, with its attachment names — one page at a time so the caller can report
   * progress. Read-only; the owner's own mail is left out by the caller. `$expand=attachments($select=name)` returns names only,
   * never file bytes.
   */
  async attachmentPage(sinceIso: string, next?: string): Promise<{ rows: Array<{ from: string; name: string; subject: string; received: string; files: string[] }>; next?: string }> {
    const url = next ?? `/messages?$filter=${encodeURIComponent(`receivedDateTime ge ${sinceIso} and hasAttachments eq true`)}`
      + `&$select=subject,from,receivedDateTime&$expand=${encodeURIComponent("attachments($select=name)")}&$top=50&$orderby=receivedDateTime desc`;
    const r: { value?: Array<GraphMessage & { attachments?: Array<{ name?: string }> }>; "@odata.nextLink"?: string } = await this.get(url);
    const rows = (r.value ?? []).map((m) => ({
      from: (m.from?.emailAddress?.address ?? "").toLowerCase(), name: m.from?.emailAddress?.name ?? "", subject: m.subject ?? "",
      received: m.receivedDateTime ?? "", files: (m.attachments ?? []).map((a) => a.name ?? "").filter(Boolean),
    }));
    return { rows, next: r["@odata.nextLink"] };
  }

  /** L.169 (owner 12-17-2026 8:24 PM CT: every customer and possible customer since the account was created): EVERY message in
   *  every folder, all time, 1,000 a page — who wrote, who it went to (To + Cc), subject, date, whether it had files. Headers only. */
  async peoplePage(next?: string): Promise<{ rows: Array<{ from: string; name: string; subject: string; received: string; files: string[];
    to: Array<{ address: string; name: string }>; has_files: boolean }>; next?: string }> {
    const url = next ?? `/messages?$select=subject,from,toRecipients,ccRecipients,receivedDateTime,sentDateTime,hasAttachments&$top=1000`;
    const r: { value?: Array<GraphMessage & { toRecipients?: GraphRecipient[]; ccRecipients?: GraphRecipient[]; sentDateTime?: string;
      hasAttachments?: boolean }>; "@odata.nextLink"?: string } = await this.get(url);
    const who = (x: GraphRecipient) => ({ address: (x.emailAddress?.address ?? "").toLowerCase(), name: x.emailAddress?.name ?? "" });
    const rows = (r.value ?? []).map((m) => ({
      from: (m.from?.emailAddress?.address ?? "").toLowerCase(), name: m.from?.emailAddress?.name ?? "", subject: m.subject ?? "",
      received: m.receivedDateTime ?? m.sentDateTime ?? "", files: [] as string[],
      to: [...(m.toRecipients ?? []), ...(m.ccRecipients ?? [])].map(who).filter((x) => x.address), has_files: !!m.hasAttachments,
    }));
    return { rows, next: r["@odata.nextLink"] };
  }

  /** L.167: messages whose SUBJECT offers a list (Graph $search, all folders, all time) — headers only. */
  async subjectSearchPage(words: string, next?: string): Promise<{ rows: Array<{ from: string; name: string; subject: string; received: string; files: string[] }>; next?: string }> {
    const url = next ?? `/messages?$search=${encodeURIComponent(`"subject:${words}"`)}&$select=subject,from,receivedDateTime&$top=50`;
    const r: { value?: GraphMessage[]; "@odata.nextLink"?: string } = await this.get(url);
    const rows = (r.value ?? []).map((m) => ({ from: (m.from?.emailAddress?.address ?? "").toLowerCase(), name: m.from?.emailAddress?.name ?? "",
      subject: m.subject ?? "", received: m.receivedDateTime ?? "", files: [] as string[] }));
    return { rows, next: r["@odata.nextLink"] };
  }

  async message(id: string): Promise<GmailMessage> {
    const m = await this.get<GraphMessage>(`/messages/${encodeURIComponent(id)}?$select=id,subject,from,receivedDateTime,hasAttachments,body`);
    const atts = m.hasAttachments
      ? (await this.get<{ value?: GraphAttachment[] }>(`/messages/${encodeURIComponent(id)}/attachments?$select=id,name,size,contentType`)).value ?? []
      : [];
    return graphToGmail(m, atts);
  }

  async attachment(messageId: string, attachmentId: string): Promise<Buffer> {
    const a = await this.get<GraphAttachment>(`/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`);
    if (!a.contentBytes) throw new GmailApiError(404, `attachment ${a.name ?? attachmentId} came back empty`);
    return Buffer.from(a.contentBytes, "base64");
  }

  async me(): Promise<string> {
    const r = await this.get<{ mail?: string | null; userPrincipalName?: string }>("/?$select=mail,userPrincipalName");
    return String(r.mail || r.userPrincipalName || "").toLowerCase();
  }
}
