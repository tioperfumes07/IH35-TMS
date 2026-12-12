#!/usr/bin/env tsx
/**
 * scripts/r105.1-rename-same-name-items.ts — Round 105.1 rename.
 *
 * 22 same-name groups measured 2026-12-12. 6 groups have truly identical display names
 * (the rest already differ via set-content words). Each item gets the words its own barcode's
 * price lines carry that the sibling's don't.
 *
 * Goes through PATCH /api/v1/perfume/item-file/:id — the owner's edit path — via the
 * integration test app (NODE_ENV=test, IH35_TEST_AUTH_BYPASS=1). Never raw SQL.
 *
 * Usage:
 *   DATABASE_URL=<neon-prod> npx tsx scripts/r105.1-rename-same-name-items.ts --dry-run
 *   DATABASE_URL=<neon-prod> npx tsx scripts/r105.1-rename-same-name-items.ts --apply
 */
import { createIntegrationApp } from "../apps/backend/test-helpers/http-app.js";
import { registerPerfumeItemFileRoutes } from "../apps/backend/src/perfume/items.routes.js";

const OWNER_USER_ID = "e4117991-d2c0-406d-8cda-74e98d95bccd"; // tioperfumes07@gmail.com (perfume desk owner)

const RENAMES: Array<{ id: string; name: string; barcode: string; reason: string; before_name: string }> = [
  // Group 1: ANIMALE EDP W 100ml — sibling 218f1c11 (upc 892456000280) has only a voided ET line.
  // 5603d6c8 is on 9 current lists; PCA explicitly says "(LI FREE)" = limonene-free reformulation.
  {
    id: "5603d6c8-c6db-4051-ad63-47bc5bc895b1",
    name: "ANIMALE LI FREE",
    barcode: "892456000037",
    reason: "PCA price line uniquely says LI FREE; sibling 892456000280 has 0 current lists (voided ET only)",
    before_name: "ANIMALE",
  },
  // Group 2: ANIMALE EDT M 100ml — sibling 40d3f6f4 (upc 892456000310) has 4 lists, all ANIMALE ANIMALE (original).
  // c2983e52 is on 12 lists; PCA says "(LI FREE)" = limonene-free reformulation.
  {
    id: "c2983e52-e77a-4873-a87a-9f10233f77d1",
    name: "ANIMALE LI FREE",
    barcode: "892456000174",
    reason: "PCA price line uniquely says LI FREE; sibling 892456000310 has only original formulation lines",
    before_name: "ANIMALE",
  },
  // Group 3: ANIMALE EDT M 200ml — sibling b41d9828 (upc 892456000525) has 2 lists, all ANIMALE ANIMALE (original).
  // b5d470f0 is on 6 lists; PCA says "(LI FREE)".
  {
    id: "b5d470f0-02ef-49a2-970c-5217337e4e1e",
    name: "ANIMALE LI FREE",
    barcode: "892456000518",
    reason: "PCA price line uniquely says LI FREE; sibling 892456000525 has only original formulation lines",
    before_name: "ANIMALE",
  },
  // Group 4: BOUCHERON TESTER W 100ml — sibling 56169431 (upc 3386460036771) is "BOUCHERON" (classic).
  // 1630c620 TIO inventory says "BOUCHERON FEMME EDT 100ML (WT)" — FEMME is the unique product identity word.
  {
    id: "1630c620-ef99-41bb-a018-1b94b3f12caf",
    name: "FEMME",
    barcode: "3577581813901",
    reason: "TIO inventory uniquely says FEMME; this is Boucheron Femme (original feminine fragrance)",
    before_name: "BOUCHERON",
  },
  // Group 5: BVLGARI TESTER M 100ml — sibling 176cd30d (upc 783320836794) is "BVLGARI POUR HOMME" (original).
  // 7a4733d1 TIO inventory says "BLV POUR HOMME 100ML EDT" — BLV is the unique word (a different fragrance).
  {
    id: "7a4733d1-c77b-4b30-b48d-ce65a8d28a86",
    name: "BLV POUR HOMME",
    barcode: "783320419577",
    reason: "TIO inventory uniquely says BLV; this is Bvlgari BLV Pour Homme, different from the original BVLGARI POUR HOMME",
    before_name: "BVLGARI",
  },
  // Group 6: SALVATORE FERRAGAMO EDT M 100ml.
  // 3704f9f6 (upc 8056860211638) = Salvatore Ferragamo Pour Homme. La Mina says "POUR HOMME" but
  // identify() strips POUR+HOMME as noise/gender words → nameText collapses to brand fallback → display clash.
  // 2f0d14d5 (upc 646875431527) = standard Salvatore Ferragamo. PCA uniquely says "(LI FREE)" on its lines;
  // 3704f9f6 has NO LI FREE line. "LI" is NOISE but "FREE" survives → nameText="FREE" → distinct display.
  // Rule: item 2f0d14d5's own barcode lines carry "LI FREE"; sibling 3704f9f6's lines do not.
  {
    id: "2f0d14d5-cbdb-47cc-99fd-0d367da16296",
    name: "SALVATORE FERRAGAMO LI FREE",
    barcode: "646875431527",
    reason: "PCA line I0051784 uniquely says LI FREE on 2f0d14d5; 3704f9f6 has no LI FREE line. POUR+HOMME stripped by identify(), so rename the LI FREE sibling to get distinct display names.",
    before_name: "SALVATORE FERRAGAMO",
  },
];

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const dryRun = !apply;
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");

  process.env.IH35_TEST_AUTH_BYPASS = "1";
  const app = await createIntegrationApp(async (a) => {
    await registerPerfumeItemFileRoutes(a);
  });
  const authHeader = {
    "x-test-auth": Buffer.from(
      JSON.stringify({ id: OWNER_USER_ID, role: "Owner", email: "tioperfumes07@gmail.com" }),
      "utf8"
    ).toString("base64url"),
  };

  console.log(`\nR105.1 — ${RENAMES.length} renames | mode: ${dryRun ? "DRY-RUN" : "APPLY"}\n`);

  let ok = 0, failed = 0;
  for (const r of RENAMES) {
    if (dryRun) {
      console.log(`DRY-RUN | ${r.id} (upc ${r.barcode}) | "${r.before_name}" → "${r.name}" | ${r.reason}`);
      continue;
    }

    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/perfume/item-file/${r.id}`,
      headers: authHeader,
      payload: { name: r.name },
    });

    if (res.statusCode >= 300) {
      console.error(`FAIL | ${r.id} (upc ${r.barcode}) | ${res.statusCode} ${res.body}`);
      failed++;
    } else {
      const body = JSON.parse(res.body) as { display_name?: string };
      console.log(`OK   | ${r.id} (upc ${r.barcode}) | "${r.before_name}" → "${r.name}" | display: ${body.display_name ?? "?"}`);
      ok++;
    }
  }

  if (!dryRun) {
    console.log(`\nR105.1 DONE | ok=${ok} failed=${failed}`);
    if (failed > 0) process.exit(1);
  }

  await app.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
