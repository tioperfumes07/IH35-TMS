/**
 * L.162 — sender scan of the owner's Hotmail mailboxes (owner 2026-12-17 14:49 ET: "check the last 20 years in jorges and Tio
 * and find other contacts"). The mail engine reads 60 days at most; this reads every message WITH attachments back `years`
 * years in tio-perfumes@hotmail.com and jorges-perfumes@hotmail.com and groups them by sender, so vendors that mail price lists
 * there (Bobby Bhasin / Polar Trading, last list 12-05-2024) are found and can be set up as senders.
 *
 * Read-only: Microsoft Graph Mail.Read, attachment NAMES only (never bytes), nothing moved, marked or written to the mailbox.
 * Nothing is written to the database either — the result lives in memory until the next scan and is returned to the owner.
 * Names shown are the sender's own display name in the mail header, labelled as such (contact law L2: never a name made up
 * from an address).
 */
import { withCurrentUser } from "../../auth/db.js";
import { decrypt } from "../../lib/encryption.js";
import { accessTokenFor, attachmentsOf, Gmail, header, type FetchLike } from "./gmail.js";
import { openOutlook, senderFits } from "./source.js";

/**
 * L.167 (owner 2026-12-17 16:31 CT: "i need to have every single vendor that has ever offered a list in my mails, so they never
 * get lost"): the scan covers EVERY connected mailbox — the two Hotmail (Graph) and the two Gmail (jpm@tioperfumes.com,
 * tioperfumes07@gmail.com) — all time, and two kinds of list email: a price-file attachment, and a SUBJECT that offers a list
 * (vendors that send a download link: Constant Contact buttons). Read-only, headers and attachment names only.
 */
export const GMAIL_PRICE_FILE_Q = "has:attachment {filename:xlsx filename:xls filename:csv filename:pdf filename:xlsm} -in:sent -in:drafts";
export const GMAIL_LIST_SUBJECT_Q = 'subject:("price list" OR pricelist OR "stock list" OR stocklist OR "lista de precios" OR "new arrivals" OR offer OR "stock offer") -in:sent -in:drafts';
/** L.167c: messages read at once per scan page (Gmail allows ~50 reads/s per user; the reader backs off on 429). */
export const GMAIL_SCAN_CONCURRENCY = 16;
/** L.171: the Gmail customer read — every conversation mail, sent included; Promotions / Social / Forums / Updates / spam / trash left out. */
export const GMAIL_PEOPLE_Q = "in:anywhere -in:spam -in:trash -in:drafts -category:promotions -category:social -category:forums -category:updates";
/** L.171b: the same read narrowed by Gmail's own full-text search to perfume business mail (jpm@ holds ~18,000 conversation mails a
 *  year — the plain walk measured 100 messages a minute). Words in Spanish and English; Gmail searches subject, body and file names. */
export const GMAIL_PEOPLE_PERFUME_Q = `${GMAIL_PEOPLE_Q} {perfume perfumes perfumeria fragrance fragrances fragancia fragancias pedido pedidos order orders listado lista "price list" precios cotizacion factura facturas invoice mayoreo wholesale tester testers}`;
/** L.171: To / Cc headers → addresses with names ("Ana <ana@x.com>, b@y.com"). */
export function parseAddressList(v: string): Array<{ address: string; name: string }> {
  const out: Array<{ address: string; name: string }> = [];
  for (const part of v.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)) {
    const m = part.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
    const address = (m ? m[2] : part).trim().toLowerCase();
    if (address.includes("@")) out.push({ address, name: m ? m[1].trim() : "" });
  }
  return out;
}
export const OUTLOOK_SUBJECT_WORDS = ["price list", "pricelist", "stock list", "stocklist", "lista de precios", "new arrivals", "offer"];

/** "Name <addr@x.com>" → { name, from }. */
export function parseFrom(v: string): { name: string; from: string } {
  const m = v.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (m) return { name: m[1]!.trim(), from: m[2]!.trim().toLowerCase() };
  return { name: "", from: v.trim().toLowerCase() };
}

async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const t = items[i++]!; await fn(t); } }));
}

export const PRICE_FILE = /\.(xlsx|xlsm|xls|csv|pdf)$/i;
/** Subject or file words that mark a price / stock list. */
export const LIST_WORDS = /(price|pricelist|precio|lista|stock|offer|oferta|inventory|inventario|list\b|new arrival|specials?)/i;

export type ScanRow = { mailbox: string; from: string; name: string; subject: string; received: string; files: string[];
  /** L.169 "people" step only */ to?: Array<{ address: string; name: string }>; has_files?: boolean };
export type SenderSummary = {
  from: string; domain: string; display_names: string[]; mailboxes: string[];
  messages: number; with_price_files: number; list_like: number;
  first_received: string; last_received: string; last_subject: string; sample_files: string[];
  set_up: "vendor" | "ignored" | "no";
};

/** Groups attachment messages by sender address. Pure — tested without the network. */
export function summarize(rows: ScanRow[], rules: Array<{ from_address: string; vendor_id: string | null; ignore: boolean }>, own: string[]): SenderSummary[] {
  const by = new Map<string, SenderSummary>();
  const ownSet = new Set(own.map((e) => e.toLowerCase()));
  for (const r of rows) {
    const from = r.from.trim().toLowerCase();
    if (!from || !from.includes("@") || ownSet.has(from)) continue;
    let s = by.get(from);
    if (!s) {
      s = { from, domain: from.split("@")[1] ?? "", display_names: [], mailboxes: [], messages: 0, with_price_files: 0, list_like: 0,
        first_received: r.received, last_received: r.received, last_subject: r.subject, sample_files: [], set_up: "no" };
      by.set(from, s);
    }
    s.messages++;
    const priceFiles = r.files.filter((f) => PRICE_FILE.test(f));
    if (priceFiles.length) s.with_price_files++;
    if (LIST_WORDS.test(r.subject) || priceFiles.some((f) => LIST_WORDS.test(f))) s.list_like++;
    if (r.name && !s.display_names.includes(r.name) && s.display_names.length < 5) s.display_names.push(r.name);
    if (!s.mailboxes.includes(r.mailbox)) s.mailboxes.push(r.mailbox);
    if (r.received && r.received < s.first_received) s.first_received = r.received;
    if (r.received && r.received > s.last_received) { s.last_received = r.received; s.last_subject = r.subject; }
    for (const f of priceFiles) if (s.sample_files.length < 3 && !s.sample_files.includes(f)) s.sample_files.push(f);
  }
  for (const s of by.values()) {
    const fit = rules.filter((r) => senderFits(s.from, [r.from_address]));
    s.set_up = fit.some((r) => r.vendor_id && !r.ignore) ? "vendor" : fit.some((r) => r.ignore) ? "ignored" : "no";
  }
  return [...by.values()].sort((a, b) => b.with_price_files - a.with_price_files || b.messages - a.messages);
}

type ScanState = {
  running: boolean; started_at: string | null; finished_at: string | null; years: number;
  progress: Record<string, { messages: number; oldest: string | null; done: boolean; error: string | null }>;
  senders: SenderSummary[];
};
const state: ScanState = { running: false, started_at: null, finished_at: null, years: 0, progress: {}, senders: [] };
export const scanState = (): ScanState => state;

/** Starts the scan in the background; false when one is already running. Every connected mailbox when `mailboxes` is empty. */
export function startSenderScan(ownerUid: string, mailboxes: string[], years: number, fetchImpl?: FetchLike): boolean {
  if (state.running) return false;
  Object.assign(state, { running: true, started_at: new Date().toISOString(), finished_at: null, years, progress: {}, senders: [] });
  void (async () => {
    const rows: ScanRow[] = [];
    const seen = new Set<string>();
    const add = (mailbox: string, id: string, r: Omit<ScanRow, "mailbox">) => { const k = `${mailbox}|${id}`; if (seen.has(k)) return false; seen.add(k); rows.push({ mailbox, ...r }); return true; };
    try {
      const accounts = await withCurrentUser(ownerUid, async (c) => (await c.query<{ email: string; refresh_token_enc: Buffer; provider: string | null }>(
        `SELECT email, refresh_token_enc, provider FROM perfume.mail_accounts WHERE status = 'connected' AND (cardinality($1::text[]) = 0 OR email = ANY($1)) ORDER BY email`,
        [mailboxes])).rows);
      const since = new Date(Date.now() - years * 365.25 * 86_400_000);
      for (const a of accounts) {
        const p: ScanState["progress"][string] = { messages: 0, oldest: null, done: false, error: null };
        state.progress[a.email] = p;
        const note = (received: string) => { p.messages++; if (received && (!p.oldest || received < p.oldest)) p.oldest = received; };
        try {
          if (a.provider === "microsoft") {
            const o = await openOutlook(ownerUid, a, fetchImpl);
            let next: string | undefined;
            do {
              const page = await o.attachmentPage(since.toISOString(), next);
              for (const r of page.rows) if (add(a.email, `${r.from}|${r.received}|${r.subject}`, r)) note(r.received);
              next = page.next;
            } while (next);
            for (const words of OUTLOOK_SUBJECT_WORDS) {
              let nx: string | undefined;
              do {
                const page = await o.subjectSearchPage(words, nx);
                for (const r of page.rows) if (r.received >= since.toISOString() && add(a.email, `${r.from}|${r.received}|${r.subject}`, r)) note(r.received);
                nx = page.next;
              } while (nx);
            }
          } else {
            const g = new Gmail(await accessTokenFor(decrypt(a.refresh_token_enc ?? null) ?? "", fetchImpl), fetchImpl);
            const after = `after:${since.getUTCFullYear()}/${since.getUTCMonth() + 1}/${since.getUTCDate()}`;
            const fileIds = await g.listIds(`${GMAIL_PRICE_FILE_Q} ${after}`, 40_000);
            await pool(fileIds, 6, async (id) => {
              const m = await g.message(id).catch(() => null); if (!m) return;
              const f = parseFrom(header(m, "From")); const received = new Date(Number(m.internalDate)).toISOString();
              if (add(a.email, id, { ...f, subject: header(m, "Subject"), received, files: attachmentsOf(m).map((x) => x.fileName) })) note(received);
            });
            const subjIds = (await g.listIds(`${GMAIL_LIST_SUBJECT_Q} ${after}`, 40_000)).filter((id) => !seen.has(`${a.email}|${id}`));
            await pool(subjIds, 8, async (id) => {
              const m = await g.metadata(id).catch(() => null); if (!m) return;
              const f = parseFrom(header(m, "From")); const received = new Date(Number(m.internalDate)).toISOString();
              if (add(a.email, id, { ...f, subject: header(m, "Subject"), received, files: [] })) note(received);
            });
          }
          p.done = true;
        } catch (e) {
          p.error = String((e as Error)?.message ?? e).slice(0, 300);
        }
      }
      const rules = await withCurrentUser(ownerUid, async (c) => (await c.query<{ from_address: string; vendor_id: string | null; ignore: boolean }>(
        `SELECT from_address, vendor_id, ignore FROM perfume.mail_rules WHERE active`)).rows);
      const own = (await withCurrentUser(ownerUid, async (c) => (await c.query<{ email: string }>(`SELECT email FROM perfume.mail_accounts`)).rows)).map((r) => r.email);
      state.senders = summarize(rows, rules, own);
    } finally {
      state.running = false;
      state.finished_at = new Date().toISOString();
    }
  })();
  return true;
}

/**
 * L.167b (measured 12-17-2026 16:41 CT: other seats' merges redeployed the API every few minutes and each restart killed the
 * in-memory scan): the scan runs ONE PAGE per request — the caller holds the cursor and keeps the rows, so a restart costs at most
 * one page, retried. Steps per mailbox: Hotmail "files" (attachment messages), then "subject:0..n" (list subjects); Gmail "files"
 * (price-file attachments, names read) then "subjects" (list subjects, headers only). Read-only, as the whole scan.
 */
/** L.167d: `before` (YYYY-MM-DD, optional) bounds a Gmail scan to mail older than that day, so an interrupted all-years walk resumes
 *  from where its saved rows stop instead of from today. Carried from step to step. */
export type ScanStep = { mailbox: string; step: string; cursor: string | null; before?: string | null };
export type ScanPage = { rows: ScanRow[]; next: ScanStep | null };

export function firstStep(mailbox: string): ScanStep { return { mailbox, step: "files", cursor: null }; }

/** The step after a finished one (cursor exhausted). */
export function stepAfter(provider: "microsoft" | "google", s: ScanStep): ScanStep | null {
  const n = stepAfterBare(provider, s);
  return n && s.before ? { ...n, before: s.before } : n;
}
function stepAfterBare(provider: "microsoft" | "google", s: ScanStep): ScanStep | null {
  if (s.step === "people" || s.step === "people-perfume") return null; // L.169/L.171b: the people walks are asked for on their own
  if (provider === "microsoft") {
    if (s.step === "files") return { mailbox: s.mailbox, step: "subject:0", cursor: null };
    const i = Number(s.step.split(":")[1] ?? -1) + 1;
    return i < OUTLOOK_SUBJECT_WORDS.length ? { mailbox: s.mailbox, step: `subject:${i}`, cursor: null } : null;
  }
  return s.step === "files" ? { mailbox: s.mailbox, step: "subjects", cursor: null } : null;
}

export async function scanPage(ownerUid: string, s: ScanStep, years: number, fetchImpl?: FetchLike): Promise<ScanPage> {
  const a = await withCurrentUser(ownerUid, async (c) => (await c.query<{ email: string; refresh_token_enc: Buffer; provider: string | null }>(
    `SELECT email, refresh_token_enc, provider FROM perfume.mail_accounts WHERE status = 'connected' AND email = $1`, [s.mailbox])).rows[0]);
  if (!a) throw new Error("mailbox_not_connected");
  const since = new Date(Date.now() - years * 365.25 * 86_400_000);
  const provider = a.provider === "microsoft" ? "microsoft" : "google";
  const done = (rows: ScanRow[], cursor: string | null | undefined): ScanPage =>
    ({ rows, next: cursor ? { ...s, cursor } : stepAfter(provider, s) });
  if (provider === "microsoft") {
    const o = await openOutlook(ownerUid, a, fetchImpl);
    if (s.step === "people") {
      const p = await o.peoplePage(s.cursor ?? undefined);
      return done(p.rows.map((r) => ({ mailbox: a.email, ...r })), p.next);
    }
    if (s.step === "files") {
      const p = await o.attachmentPage(since.toISOString(), s.cursor ?? undefined);
      return done(p.rows.map((r) => ({ mailbox: a.email, ...r })), p.next);
    }
    const words = OUTLOOK_SUBJECT_WORDS[Number(s.step.split(":")[1])] ?? "";
    const p = await o.subjectSearchPage(words, s.cursor ?? undefined);
    return done(p.rows.filter((r) => !r.received || r.received >= since.toISOString()).map((r) => ({ mailbox: a.email, ...r })), p.next);
  }
  const g = new Gmail(await accessTokenFor(decrypt(a.refresh_token_enc ?? null) ?? "", fetchImpl), fetchImpl);
  const after = `after:${since.getUTCFullYear()}/${since.getUTCMonth() + 1}/${since.getUTCDate()}`
    + (s.before ? ` before:${s.before.replace(/-/g, "/")}` : "");
  if (s.step === "people" || s.step === "people-perfume") {
    const pg = await g.listPage(`${s.step === "people" ? GMAIL_PEOPLE_Q : GMAIL_PEOPLE_PERFUME_Q} ${after}`, s.cursor);
    const pr: ScanRow[] = [];
    await pool(pg.ids, GMAIL_SCAN_CONCURRENCY, async (id) => {
      const m = await g.people(id).catch(() => null); if (!m) return;
      pr.push({ mailbox: a.email, ...parseFrom(header(m, "From")), subject: header(m, "Subject"), received: new Date(Number(m.internalDate)).toISOString(),
        files: [], to: [...parseAddressList(header(m, "To")), ...parseAddressList(header(m, "Cc"))], has_files: false });
    });
    return done(pr, pg.next);
  }
  const files = s.step === "files";
  const page = await g.listPage(`${files ? GMAIL_PRICE_FILE_Q : GMAIL_LIST_SUBJECT_Q} ${after}`, s.cursor);
  const rows: ScanRow[] = [];
  await pool(page.ids, GMAIL_SCAN_CONCURRENCY, async (id) => {
    const m = await (files ? g.fileNames(id) : g.metadata(id)).catch(() => null); if (!m) return;
    const f = parseFrom(header(m, "From"));
    rows.push({ mailbox: a.email, ...f, subject: header(m, "Subject"), received: new Date(Number(m.internalDate)).toISOString(),
      files: files ? attachmentsOf(m).map((x) => x.fileName) : [] });
  });
  return done(rows, page.next);
}
