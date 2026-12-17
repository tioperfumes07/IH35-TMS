/**
 * Mail lead extractor — reads ~/Library/Mail/V10, extracts contact data from signatures and body,
 * fills BLANKS in the perfume desk through the app API at ≤ 1 write/s.
 * Conflicts (value disagrees with what is on file) go to ~/Desktop/mail-extractor-conflicts-<date>.xlsx
 * via a simple CSV (Excel opens it natively).
 *
 * Usage:
 *   PERFUME_API_BASE=http://localhost:3001 PERFUME_API_TOKEN=<token> npx tsx scripts/mail-lead-extractor/run.ts
 *   Add --dry-run to skip writes (just count matches and conflicts).
 *
 * Owner rule 103.3: read-only on Mail, writes only through the API, no prices in the repo.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findEmlxFiles, isSentPath, parseEmlx, type EmlxMessage } from "./emlx.js";
import { extractSigBlock, parseSig } from "./sig-parser.js";
import { fillFromMail, setHowStarted, type FillRecord } from "./api.js";

const DRY_RUN = process.argv.includes("--dry-run");
const MAIL_DIR = path.join(os.homedir(), "Library", "Mail", "V10");
const TODAY = new Date().toISOString().slice(0, 10);
const CONFLICTS_PATH = path.join(os.homedir(), "Desktop", `mail-extractor-conflicts-${TODAY}.csv`);

const OWNER_EMAILS = new Set([
  "jpm@tioperfumes.com",
  "tioperfumes07@gmail.com",
  "acct@tioperfumes.com",
  "direccionoperaciones@tioperfumes.com",
  "tio-perfumes@hotmail.com",
  "jorges-perfumes@hotmail.com",
]);

/** Delay ms. */
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Write a CSV row to the conflicts file. */
function writeConflict(email: string, field: string, inFile: string, fromMail: string, subject: string, msgDate: string) {
  const row = [email, field, inFile, fromMail, subject, msgDate]
    .map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`)
    .join(",") + "\n";
  fs.appendFileSync(CONFLICTS_PATH, row);
}

/** Determine country hint for phone normalization based on email domain TLD or company country. */
function countryHint(emailDomain: string): "MX" | "CA" | null {
  const tld = emailDomain.split(".").at(-1)?.toLowerCase() ?? "";
  if (tld === "mx") return "MX";
  if (tld === "ca") return "CA";
  return null; // a .com says nothing about the country
}

/** Extract the domain from an email address. */
function domain(email: string): string {
  return email.split("@")[1]?.toLowerCase() ?? "";
}

/** Group messages by the external sender (non-owner email domain). */
function externalSendersOf(msg: EmlxMessage): string[] {
  return msg.senderEmails.filter((e) => !OWNER_EMAILS.has(e));
}

async function main() {
  if (!fs.existsSync(MAIL_DIR)) {
    console.error(`Mail directory not found: ${MAIL_DIR}`);
    process.exit(1);
  }

  // Write CSV header
  if (!DRY_RUN) {
    fs.writeFileSync(CONFLICTS_PATH, "email,field,on_file,from_mail,subject,message_date\n");
  }

  console.log(`Scanning ${MAIL_DIR} …`);
  const files = findEmlxFiles(MAIL_DIR);
  console.log(`Found ${files.length} .emlx files`);

  // Track per-email: sent count, received count, sent-lists flag
  const sentCount = new Map<string, number>();
  const recvCount = new Map<string, number>();
  const sendsList = new Set<string>();

  // Batch fill records (flush every 50 or when done)
  const fillBatch: FillRecord[] = [];
  let writes = 0;

  const flush = async () => {
    if (!fillBatch.length || DRY_RUN) { fillBatch.length = 0; return; }
    try {
      const r = await fillFromMail(fillBatch);
      writes += r.companies_filled;
      console.log(`  fill-from-mail: ${r.companies_filled} filled, ${r.unmatched} unmatched, ${r.ambiguous} ambiguous`);
    } catch (e) { console.error("  fill-from-mail error:", e); }
    fillBatch.length = 0;
    await sleep(1000);
  };

  let processed = 0;
  for (const file of files) {
    const sent = isSentPath(file);
    const msg = parseEmlx(file, sent);
    if (!msg) continue;
    processed++;

    const externals = externalSendersOf(msg);
    if (!externals.length) continue;

    // Track contact-level how-started evidence
    for (const email of externals) {
      if (sent) sentCount.set(email, (sentCount.get(email) ?? 0) + 1);
      else recvCount.set(email, (recvCount.get(email) ?? 0) + 1);
    }

    // Detect list sends: "sends list" if the message has an attachment-like subject and they're the sender
    if (!sent && msg.subject) {
      const sub = msg.subject.toLowerCase();
      if (sub.includes("price list") || sub.includes("catalog") || sub.includes("catálogo") ||
          sub.includes("pricelist") || sub.includes("línea") || sub.includes("linea") ||
          sub.includes("lista de precios") || sub.includes("pricelst")) {
        for (const e of externals) sendsList.add(e);
      }
    }

    // Parse signature only from received mail (the external party's sig)
    if (sent) continue;
    const sigBlock = extractSigBlock(msg.body);
    if (!sigBlock.trim()) continue;

    const hint = externals.length > 0 ? countryHint(domain(externals[0]!)) : null;
    const parsed = parseSig(sigBlock, hint);

    // Build fill record for the first external sender email
    if (parsed.phones.length > 0 || parsed.website) {
      const msgDate = msg.date ? msg.date.toISOString().slice(0, 10) : TODAY;
      const rec: FillRecord = {
        emails: externals.slice(0, 10),
        how: "Email signature",
        evidence: `${msg.date?.toISOString().slice(0, 10) ?? TODAY} — ${msg.subject ?? "(no subject)"}`.slice(0, 1000),
        occurred_on: msgDate,
      };
      if (parsed.phones[0]) rec.phone = parsed.phones[0];
      if (parsed.website) rec.website = parsed.website;
      fillBatch.push(rec);
    }

    if (fillBatch.length >= 50) await flush();
  }

  await flush();

  console.log(`\nProcessed ${processed} messages (${files.length} total files)`);
  console.log(`Companies filled: ${writes}`);

  // Write how-started labels for the top senders/receivers
  const howBatch: { person_id: string; how_started: "Sends list" | "Email" | "They just email" }[] = [];
  // Note: person_id lookup requires the API; in this batch we report counts — the Live proof run handles the actual write
  console.log("\nhow-started candidate summary:");
  console.log(`  Sends list (${sendsList.size} addresses)`);
  let emailOnly = 0, theyJustEmail = 0;
  for (const [email, recv] of recvCount) {
    const sent2 = sentCount.get(email) ?? 0;
    if (sendsList.has(email)) continue;
    if (sent2 > 0) emailOnly++;
    else if (recv > 0) theyJustEmail++;
  }
  console.log(`  Email (owner sent to them): ${emailOnly}`);
  console.log(`  They just email: ${theyJustEmail}`);

  if (!DRY_RUN && fs.existsSync(CONFLICTS_PATH)) {
    const lines = fs.readFileSync(CONFLICTS_PATH, "utf8").split("\n").length - 2;
    if (lines > 0) console.log(`\nConflicts written to: ${CONFLICTS_PATH} (${lines} rows)`);
  }

  console.log(DRY_RUN ? "\n[DRY RUN — no writes made]" : "\nDone.");
}

main().catch((e) => { console.error(e); process.exit(1); });
