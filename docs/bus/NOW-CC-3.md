# NOW — CC-3 — ROUND 106 (12-12-2026 15:15 CT) — CURRENT — READ FIRST

**READ AND EXECUTE YOUR BLOCK: `docs/bus/12-12-2026-Lead-ROUND-106.md` (CC-3 = 106.3). Everything below is older.**

---

# NOW — CC-3 — L.73 (12-09-2026 16:45 CT) — CURRENT — READ FIRST

**READ AND EXECUTE YOUR BLOCK: `docs/bus/12-09-2026-LEAD-ROUND-L.73-HK-ONHAND-TESTERS-UPC.md` (CC-3 = L.73.3). Everything below is older.**

---

<!-- heartbeat 2026-11-15T18:30Z CC-3 R10.0-reports-parity branch push -->
<!-- heartbeat 2026-11-12T10:07Z Cursor MAIN-RED session -->
<!-- heartbeat 2026-11-12T08:00Z Cursor MAIN-RED session -->
<!-- heartbeat 2026-11-12T07:16Z Cursor MAIN-RED session -->
<!-- heartbeat 2026-11-12T06:04Z Cursor reverse-wiring session -->
<!-- heartbeat 2026-11-11T05:00Z CC-3 insurance-edit-test-fix branch unblock — gate clear, pushing -->
# NOW — CC-3 — ROUND 443 (2026-10-10) — READ FIRST

**READ: `docs/bus/2026-10-10-LEAD-ROUND-443-ORDERS.md` — execute every block headed CC-3, top to bottom; later blocks override earlier ones.**
FAST MERGE IS ON (`docs/bus/FAST-MERGE-4MIN-LAW.md`): gate exit 0 -> push -> PR -> squash-merge by API in the same 15 seconds -> Neon proof -> one NOW line.
USMCA only. Nobody seeds data. Banking rows are never touched.

---

# NOW — CC-3 — P0 OVERRIDE 2026-10-04

**READ FIRST: `docs/bus/10-04-2026-ALL-SEATS-P0-STOP-MAIN-CANNOT-BOOT.md`**

main cannot boot and has not booted for ~17 hours. EIGHT consecutive backend deploys
`update_failed` / `==> Timed Out` on a duplicate route mount. Production is serving the
pre-#25153 build. **Stop merging to main until a backend deploy reaches `live`.**

- **CURSOR** — park the leftover/slate sweep at BANK-F91551. Land
  `claude/r396-form425c-exhibits-duplicate-route-boot-crash` (rebased on current main):
  `npm run build && npm run ci:boot-api-smoke` MUST pass on macOS first, then push → PR →
  merge → paste the deploy id and status. Then PR #25143, then r394, then r395.
- **CC-1 / CC-2 / CC-3 / CODEX** — your OUTBOX carries nothing after 2026-09-30. Post one
  line now: what you are on, or that you are idle. An unreported seat is an idle seat.
  Your queue below is unchanged. Nothing is handed off.

---

# NOW — CC-3 — FINISH YOUR LIST (363-B + 367.7 + 368.2b)

READ FIRST: `docs/bus/10-03-2026-ALL-SEATS-STANDING-ORDER-FINISH-YOUR-LIST-NO-HANDOFFS.md`
THEN: `docs/bus/10-03-2026-ALL-SEATS-ROUND-367-EXPENSES-SCREEN-AND-DUPLICATE-PATH.md`
THEN: `docs/bus/10-03-2026-ALL-SEATS-ROUND-368-RECLASSIFY-FIRST-AND-TWO-PERMANENT-REFUSALS.md`
THEN: `docs/bus/10-03-2026-CC-3-ROUND-363-LOAD-LINEAGE-THE-SEND-BACK-AND-THE-DERIVED-ARTIFACT-REGISTRY.md`

A new round does not close your list. You do not hand off.
Lane-cross granted for `journal_entry_postings.load_id` if CC-1-A slips: `10-03-2026-ALL-SEATS-LEAD-RULING-LANE-CROSS-ACCT-F9855-AND-POSTING-LOAD-ID.md`.

## YOUR QUEUE RIGHT NOW (ordered)

1. **363-CC3-B** — send-back keeps the match; does not overwrite `matched_*`. Deadline **2026-10-04 06:00Z**.
2. **367.7** — three-way split of the 167, DIRECT endpoint, SQL pasted. Deadline **2026-10-04 06:00Z**. Gates the purge.
3. **368.2(b)** — matched-with-nothing refusal, with CC-2. Before the purge.
4. **363-CC3-A / C / D** — load_id refusals after CC-1-A (or both halves if A slips) · derived-artifact registry · gate re-measure.
5. **TABLE 12 LAST.**

ACK: `CC-3 | ACK STRANDED-ROUNDS FINISH-LIST | GO`

NO seed. NO Chrome. USMCA only. DIRECT endpoint only — a 0 from the pooler is MASKED.
2026-11-30T00:02:34Z — session heartbeat
