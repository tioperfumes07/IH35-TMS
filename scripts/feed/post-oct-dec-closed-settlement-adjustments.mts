/**
 * Source-backed pay on five closed Always Track settlements (5832, 5843, 5845, 5850, 5852).
 * One transaction per settlement, through postClosedSettlementSourceAdjustmentInClientTx.
 * The supplement A/P bill stays open. No bank account, no payment account, no status UPDATE.
 *
 *   npx tsx scripts/feed/post-oct-dec-closed-settlement-adjustments.mts
 */
import fs from "node:fs";
import { getPool } from "../../apps/backend/src/auth/db.js";
import { withCompanyScope } from "../../apps/backend/src/accounting/db-scope.js";
import { postClosedSettlementSourceAdjustmentInClientTx, type ClosedSettlementSourceLine } from "../../apps/backend/src/driver-finance/settlement-pay-line.service.js";
import { writeCompanySettlementFoot } from "./post-awt-company-settlement-load-shortfall.mts";

const USMCA = "5c854333-6ea5-4faa-af31-67cb272fef80";
const OWNER = "e4117991-d2c0-406d-8cda-74e98d95bccd";
const TARP = "8dea02de-e7ec-4e0f-b69f-abc33d459a06";
const LAYOVER = "b2f21729-d4f4-49c5-a51e-ee25a91eb6c5";
const LOADED = "673270bf-3a76-4fdd-934c-b5119840e053";
const EMPTY = "ca4de9f2-fccc-47f9-9abe-6f930ca7d38d";

const extra = (loadNumber: string, cents: number, description: string, itemId: string): ClosedSettlementSourceLine => ({
  loadNumber, lineType: "extra_pay", amountCents: cents, description, itemId, quantity: "1", rateCents: String(cents), unitOfMeasure: "each",
});

const SETTLEMENTS: { ref: string; lines: ClosedSettlementSourceLine[] }[] = [
  { ref: "5832", lines: [extra("13647", 2500, "Driver Pay-Enlonada", TARP)] },
  { ref: "5843", lines: [extra("13668", 2500, "Driver Pay-Enlonada", TARP), extra("13676", 2500, "Driver Pay-Desenlonada", TARP)] },
  { ref: "5845", lines: [
    { loadNumber: "13680", lineType: "earnings", amountCents: 13104, description: "Load 13680 — driver pay", itemId: LOADED, quantity: "1", rateCents: "13104", unitOfMeasure: "each" },
    extra("13680", 10000, "Driver additional pay", LAYOVER),
  ] },
  { ref: "5850", lines: [extra("13674", 2500, "Driver Pay-Desenlonada", TARP), extra("13685", 2500, "Driver Pay-Enlonada", TARP)] },
  { ref: "5852", lines: [
    { loadNumber: "13696", lineType: "deadhead_pay", amountCents: 17656, description: "Load 13696 — Empty Miles 426.3", itemId: EMPTY, quantity: "426.3", rateCents: "41.4173", unitOfMeasure: "mi" },
    extra("13696", 7500, "Driver additional pay", LAYOVER),
  ] },
];

const log: string[] = [];
function say(s: string) { log.push(s); console.log(s); }

async function main() {
  const pool = getPool();
  const results: { ref: string; posted: Awaited<ReturnType<typeof postClosedSettlementSourceAdjustmentInClientTx>>["posted"] }[] = [];
  for (const settlement of SETTLEMENTS) {
    const out = await withCompanyScope(OWNER, USMCA, async (client) => {
      const found = (await client.query(
        `SELECT id::text FROM driver_finance.driver_settlements
          WHERE operating_company_id = $1::uuid AND source_document_ref = $2 AND voided_at IS NULL`,
        [USMCA, settlement.ref],
      )).rows as { id: string }[];
      if (found.length !== 1) throw new Error(`SETTLEMENT_REF_NOT_UNIQUE ${settlement.ref} count=${found.length}`);
      return postClosedSettlementSourceAdjustmentInClientTx(client, {
        operatingCompanyId: USMCA,
        settlementId: found[0]!.id,
        actorUserId: OWNER,
        lines: settlement.lines,
      });
    });
    results.push({ ref: settlement.ref, posted: out.posted });
    for (const line of out.posted) {
      say(`LINE settlement=${settlement.ref} load=${line.load_number} cents=${line.cents} line_type=${line.line_type} id=${line.line_id} bill=${line.bill_id ?? ""} je=${line.journal_entry_id ?? ""} already=${line.already}`);
    }
  }

  await withCompanyScope(OWNER, USMCA, async (client) => {
    const loads = ["13647", "13668", "13676", "13680", "13674", "13685", "13696"];
    const res = await client.query(
      `SELECT l.load_number,
              COALESCE(SUM(CASE WHEN sl.line_type IN ('earnings','deadhead_pay') THEN ROUND(sl.amount * 100) ELSE 0 END), 0)::bigint AS salary,
              COALESCE(SUM(CASE WHEN sl.line_type = 'extra_pay' THEN ROUND(sl.amount * 100) ELSE 0 END), 0)::bigint AS extra
         FROM mdata.loads l
         JOIN driver_finance.settlement_lines sl ON sl.load_id = l.id AND sl.is_active = true AND sl.voided_at IS NULL
        WHERE l.operating_company_id = $1::uuid AND l.load_number = ANY($2::text[])
        GROUP BY l.load_number
        ORDER BY l.load_number`,
      [USMCA, loads],
    );
    say("LIVE salary=earnings+deadhead extra=extra_pay");
    for (const r of res.rows as { load_number: string; salary: string; extra: string }[]) {
      say(`LIVE load=${r.load_number} salary=${r.salary} extra=${r.extra}`);
    }
    const move = await client.query(
      `WITH inc AS (
         SELECT sl.settlement_id, SUM(ROUND(sl.amount * 100))::bigint AS cents
           FROM driver_finance.settlement_lines sl
           JOIN catalogs.accounts a ON a.id = sl.posting_account_id AND a.account_type = 'Income'
          WHERE sl.is_active = true AND sl.voided_at IS NULL AND sl.line_type = 'deduction'
            AND sl.operating_company_id = $1::uuid
          GROUP BY sl.settlement_id
       )
       SELECT COUNT(DISTINCT cs.id)::int AS company_settlements,
              COUNT(DISTINCT inc.settlement_id)::int AS driver_settlements,
              COALESCE(SUM(inc.cents), 0)::bigint AS cents
         FROM inc
         JOIN driver_finance.driver_settlements ds ON ds.id = inc.settlement_id
         JOIN accounting.company_settlement_driver_settlements lk ON lk.driver_settlement_id = ds.id
         JOIN accounting.company_settlements cs ON cs.id = lk.company_settlement_id AND cs.voided_at IS NULL
        WHERE ds.operating_company_id = $1::uuid`,
      [USMCA],
    );
    const m = move.rows[0] as { company_settlements: number; driver_settlements: number; cents: string };
    say(`INCOME_DEDUCTION_EXCLUSION company_settlements=${m.company_settlements} driver_settlements=${m.driver_settlements} cents=${m.cents}`);
    await writeCompanySettlementFoot(client, "/tmp/company-settlement-foot-after-3.log");
  });

  say(`FUEL_JE posted=0 reason=postFuelExpenseOnClient credits operating_bank for cash and a card payable or wallet for a card; these 83 AWT-LOAD-FILE rows have no card; USMCA with no card throws RelayFillLinksNotPostsError before that poster; resolveFuelAdvanceLiabilityAccount throws because no unpaid-fuel liability is designated. No bank and no payment account was chosen. No journal entry was hand-written.`);
  fs.writeFileSync("/tmp/root-cause-foot.log", log.join("\n") + "\n");
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
