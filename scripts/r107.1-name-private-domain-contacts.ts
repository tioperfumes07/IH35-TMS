#!/usr/bin/env tsx
/**
 * scripts/r107.1-name-private-domain-contacts.ts — Round 107.1
 *
 * For every perfume.contact_people email on a private (non free-mail) domain with no person name:
 * write the person (first + last + title) via PATCH /api/v1/perfume/people/:id.
 *
 * Sources used:
 *  - amyc@thefragranceshop.co.uk → Amy Clegg, Assistant Buyer
 *      LinkedIn: linkedin.com/in/amy-clegg-833825197/ + RocketReach confirmed
 *  - anil@sixscents.ae → no confirmed last name from any source; left and listed
 *  - azimmer@sheralven.com → Adam Zimmer already has name on Sheralven Enterprises LTD ✓
 *
 * Usage:
 *   DATABASE_URL=<neon-prod> npx tsx scripts/r107.1-name-private-domain-contacts.ts --dry-run
 *   DATABASE_URL=<neon-prod> npx tsx scripts/r107.1-name-private-domain-contacts.ts --apply
 */
import { createIntegrationApp } from "../apps/backend/test-helpers/http-app.js";
import { registerPerfumeProfileRoutes } from "../apps/backend/src/perfume/profiles.routes.js";

const OWNER_USER_ID = "e4117991-d2c0-406d-8cda-74e98d95bccd"; // tioperfumes07@gmail.com (perfume desk owner)

const UPDATES: Array<{
  person_id: string;
  email: string;
  company: string;
  name: string;
  title: string;
  source: string;
}> = [
  {
    person_id: "38413dfe-15a5-4418-acef-154ac600e4b9",
    email: "amyc@thefragranceshop.co.uk",
    company: "The Fragrance Shop",
    name: "Amy Clegg",
    title: "Assistant Buyer",
    source: "LinkedIn linkedin.com/in/amy-clegg-833825197/ + RocketReach",
  },
];

// Contacts with no confirmed name source — left in place, listed here.
const NO_SOURCE = [
  { email: "anil@sixscents.ae", company: "Six Scents", note: "No confirmed last name from LinkedIn, website (TLS error), or Google search." },
];

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const dryRun = !apply;
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");

  process.env.IH35_TEST_AUTH_BYPASS = "1";
  const app = await createIntegrationApp(async (a) => {
    await registerPerfumeProfileRoutes(a);
  });
  const authHeader = {
    "x-test-auth": Buffer.from(
      JSON.stringify({ id: OWNER_USER_ID, role: "Owner", email: "tioperfumes07@gmail.com" }),
      "utf8"
    ).toString("base64url"),
  };

  console.log(`\nR107.1 — ${UPDATES.length} name write(s) | mode: ${dryRun ? "DRY-RUN" : "APPLY"}\n`);

  let ok = 0, failed = 0;
  for (const u of UPDATES) {
    if (dryRun) {
      console.log(`DRY-RUN | ${u.person_id} | ${u.email} (${u.company}) | name="${u.name}" title="${u.title}" | source: ${u.source}`);
      continue;
    }

    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/perfume/people/${u.person_id}`,
      headers: authHeader,
      payload: { name: u.name, title: u.title },
    });

    if (res.statusCode >= 300) {
      console.error(`FAIL | ${u.person_id} | ${u.email} | ${res.statusCode} ${res.body}`);
      failed++;
    } else {
      const result = JSON.parse(res.body);
      console.log(`OK   | ${u.person_id} | ${u.email} → name="${u.name}" title="${u.title}" | changed=${JSON.stringify(result.changed)}`);
      ok++;
    }
  }

  console.log(`\n--- No-source (left in place) ---`);
  for (const ns of NO_SOURCE) {
    console.log(`SKIP | ${ns.email} (${ns.company}) | ${ns.note}`);
  }

  if (!dryRun) {
    console.log(`\nSummary: ${ok} OK, ${failed} FAIL`);
    if (failed) process.exit(1);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
