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
import type { FetchLike } from "./gmail.js";
import { openOutlook, senderFits } from "./source.js";

export const PRICE_FILE = /\.(xlsx|xlsm|xls|csv|pdf)$/i;
/** Subject or file words that mark a price / stock list. */
export const LIST_WORDS = /(price|pricelist|precio|lista|stock|offer|oferta|inventory|inventario|list\b|new arrival|specials?)/i;

export type ScanRow = { mailbox: string; from: string; name: string; subject: string; received: string; files: string[] };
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

/** Starts the scan in the background; false when one is already running. */
export function startSenderScan(ownerUid: string, mailboxes: string[], years: number, fetchImpl?: FetchLike): boolean {
  if (state.running) return false;
  Object.assign(state, { running: true, started_at: new Date().toISOString(), finished_at: null, years, progress: {}, senders: [] });
  void (async () => {
    const rows: ScanRow[] = [];
    try {
      const accounts = await withCurrentUser(ownerUid, async (c) => (await c.query<{ email: string; refresh_token_enc: Buffer }>(
        `SELECT email, refresh_token_enc FROM perfume.mail_accounts WHERE status = 'connected' AND provider = 'microsoft' AND email = ANY($1) ORDER BY email`,
        [mailboxes])).rows);
      const since = new Date(Date.now() - years * 365.25 * 86_400_000).toISOString();
      for (const a of accounts) {
        const p: ScanState["progress"][string] = { messages: 0, oldest: null, done: false, error: null };
        state.progress[a.email] = p;
        try {
          const o = await openOutlook(ownerUid, a, fetchImpl);
          let next: string | undefined;
          do {
            const page = await o.attachmentPage(since, next);
            for (const r of page.rows) rows.push({ mailbox: a.email, ...r });
            p.messages += page.rows.length;
            p.oldest = page.rows.at(-1)?.received ?? p.oldest;
            next = page.next;
          } while (next);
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
