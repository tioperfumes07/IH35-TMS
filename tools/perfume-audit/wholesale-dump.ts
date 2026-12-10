/**
 * Read-only: the app's own Wholesale price for every item (wholesaleList — the same pricing the sales order uses), on a
 * READ ONLY transaction. Usage: npx tsx tools/perfume-audit/wholesale-dump.ts <level_id> <out.json>
 */
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import pg from "pg";
import { wholesaleList } from "../../apps/backend/src/perfume/wholesale.service.js";

const [levelId, out] = process.argv.slice(2);
const c = new pg.Client({ connectionString: readFileSync(`${homedir()}/.config/ih35/neon-prod-readonly.url`, "utf8").trim() });
await c.connect();
await c.query("BEGIN READ ONLY");
await c.query("SET LOCAL app.bypass_rls = 'lucia'");
const r = await wholesaleList(c as never, { level_id: levelId! });
await c.query("ROLLBACK");
await c.end();
writeFileSync(out!, JSON.stringify(Object.fromEntries(r.rows.map((x) => [x.item_id, [x.price_cents, x.price_from]]))));
console.log("rows", r.rows.length, "priced", r.priced);
