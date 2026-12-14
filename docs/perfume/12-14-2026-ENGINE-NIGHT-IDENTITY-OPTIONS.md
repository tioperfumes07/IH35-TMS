# May the research engine write at night without the owner's session? — owner decision page (ROUND 149.3, 12-14-2026)

**The question.** The research engine finds phones, addresses and contact names for companies. Today it can find them at night, but it cannot save anything unless you are logged in. You decide which of three ways it works from now on.
**Today.** Every perfume screen and every perfume table answers only to you, logged in, on the perfume desk. The engine has no login, so at night it can only write files on the Mac. Tonight the Lead posted those files by hand from your open tab.
**Option 1 — the engine gets its own login.** It saves what it finds by itself, every night. It can fill a field that is empty; it can never change or remove anything you already have. Everything it writes is marked "engine". One switch turns it off.
**Option 2 — no engine login.** The engine prepares the files at night. When you open the app in the morning, your own tab sends them. Nothing is ever written while you are away.
**Option 3 — the engine may keep its notebook, nothing else.** It saves what it found and where it looked, but never touches a contact. You apply each value yourself from the "Needs your eye" tab.
**What is the same in all three.** Nothing is deleted. Nothing you entered is overwritten. The protection on the tables stays on; no option switches it off or goes around it.
**Cost to you.** Option 1: nothing each day; you review what was filled when you want. Option 2: open the app once each morning and wait about a minute while it sends. Option 3: every value waits for your click (tonight that would have been about 1,800 values).
**Recommendation (CC-3):** Option 3 first, for two weeks, then Option 1 if the filled values look right. Option 3 cannot damage a contact, and it lets you see the engine's quality before it writes a field.
**Decide:** 1, 2 or 3. Nothing is built until you answer.

---
## Detail for the builder

**1. What the engine cannot do today, and why**
- Routes: `ownerOnly()` needs a session, role Owner and the perfume desk — `apps/backend/src/perfume/research-ledger.routes.ts:16-22` (ledger), `contacts.routes.ts:40` (contacts), `profiles.routes.ts:36-42` and `:92` (the field write `PATCH /companies/:id/details`).
- Tables: `research_candidates_owner_only` and `research_attempts_owner_only`, `FOR ALL USING (perfume.is_owner())` — `db/migrations/202617800900_perfume_research_ledger.sql:89-95`; `contact_companies_owner_only` — `202616740100_perfume_contacts.sql:157-158`. `perfume.is_owner()` = role Owner AND a row in `perfume.desk_users` — `202616490100_perfume_desk_isolated_schema.sql:47-52`. That function also has an internal-bypass arm; no option here uses it.
- `scripts/perfume-research/run_engine.py:301` expects a service secret for `--post`. No perfume route accepts it (Lead ruling 12-14: none will under a bypass).

**2. Option 1 — a dedicated engine login (a real row in `identity.users`, new role `ResearchEngine`)**
- `perfume.is_research_engine()` = `identity.current_user_role()::text = 'ResearchEngine' AND EXISTS (SELECT 1 FROM perfume.engine_switch s WHERE s.user_id = identity.current_user_id() AND s.enabled)`.
- `CREATE POLICY research_candidates_engine_read ON perfume.research_candidates FOR SELECT USING (perfume.is_research_engine());`
- `CREATE POLICY research_candidates_engine_insert ON perfume.research_candidates FOR INSERT WITH CHECK (perfume.is_research_engine() AND found_by = 'engine');`
- `CREATE POLICY research_candidates_engine_decide ON perfume.research_candidates FOR UPDATE USING (perfume.is_research_engine() AND found_by = 'engine' AND decision = 'queued') WITH CHECK (perfume.is_research_engine() AND decided_by = 'engine');` The existing column grant already limits UPDATE to decision, reason, decided_at, decided_by.
- `CREATE POLICY research_attempts_engine_insert ON perfume.research_attempts FOR INSERT WITH CHECK (perfume.is_research_engine());`
- Blank field: one route, `POST /api/v1/perfume/research/engine/fill-blank {candidate_id}` → function `perfume.engine_fill_blank(candidate_id)`: `UPDATE perfume.contact_companies SET <col> = <value> WHERE id = <company> AND archived_at IS NULL AND NULLIF(btrim(<col>), '') IS NULL`. Policies `contact_companies_engine_read FOR SELECT` and `contact_companies_engine_fill FOR UPDATE USING (perfume.is_research_engine() AND archived_at IS NULL)`.
- "Blank only" in the database: `BEFORE UPDATE` trigger on `perfume.contact_companies` — when `perfume.is_research_engine()`, raise unless every changed column is one of phone, address, city, state, country, website, facebook, instagram AND was NULL or empty in OLD. Code cannot skip it.
- Never: no policy for the engine on mailings, campaigns, prices, quotes, orders, `contact_people` or any other perfume table, so it reads and writes none of them. No DELETE grant exists. It cannot overwrite (trigger), approve or merge (those columns are outside the trigger's list). Limit to say plainly: it can read every company row (name, phone, address, website), not only the one it is researching — row-level rules cannot narrow that per run.
- Told apart: `found_by = 'engine'`, `decided_by = 'engine'` (forced by the policies), and a `perfume.lead_events` row per field filled.
- Off: `perfume.engine_switch.enabled = false`, one switch on the Research settings screen. The next statement the engine sends is refused.
- Could go wrong → caught by: wrong value into a blank field → the lead_events row lists it, one click blanks it again, the candidate stays with its page evidence. Stolen engine password → it can only add ledger rows and fill blanks; switch off, rows are marked. Runaway run → per-night row limit in the route (429) and the spend limit already in the engine.

**3. Option 2 — no engine login; the owner's tab posts the night's files**
- The nightly job writes request files and a manifest (as `backfill_ledger.py --emit` does). A "Send last night's research" step runs in the owner's logged-in tab, through the existing owner-only routes. No schema change, no new identity.
- Cost each morning: the app must be open; about a minute for a night like tonight (36 files, 17,440 rows). A day the app is not opened, nothing is saved and the files wait.
- Could go wrong → caught by: files changed on the Mac before sending → to build: the manifest carries each file's checksum beside its row count and the sender refuses a mismatch. Sent twice → the ledger stores a fact from a page once (answers `inserted 0`). Tab closed midway → resumable, same reason.

**4. Option 3 — the engine writes the ledger only**
- Option 1's login and its three ledger policies, WITHOUT the fill-blank route, the two `contact_companies` policies and the trigger. The engine cannot read or write any contact table; the route joins nothing from them.
- The owner applies from "Needs your eye" (existing `POST /research/candidates/:id/decide`, fill-blank, owner-only).
- Could go wrong → caught by: junk candidates flood the queue → marked `found_by = 'engine'`, filter and reject in bulk; per-night row limit. The engine marks its own candidate "applied" without a field being written → the decide policy above is left out in this option: the engine inserts, only the owner decides.

**5. Not in any option:** no bypass of row-level security, no shared owner cookie, no service secret that acts as the owner.
