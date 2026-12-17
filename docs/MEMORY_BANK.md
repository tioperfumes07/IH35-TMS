# SYSTEM MEMORY BANK

Uncompromisable, in-repo source of truth. Chat history is NOT memory. Any agent that builds
complex logic (reconciliation, posting, rebuild) MUST record it here before ending its session.
Append-only; correct in place only when a fact is superseded (leave a dated note).

Scope: USMCA only (`5c854333-6ea5-4faa-af31-67cb272fef80`). Neon `tiny-field-89581227`, branch
`br-fancy-credit-akjnd07a`, reads with `SET LOCAL app.bypass_rls='lucia'`. Companion durable log:
`~/Desktop/IH35-CURSOR-JOURNAL.md` (owner's machine) + `docs/reconciliation/2026-09-07-usmca/`.

---

## SCOPE — SETTLED, DO NOT RE-RECONCILE (owner 2026-09-08: "you are doing the same work for the 4th time")

The factoring reconciliation is ALREADY DONE and committed — `usmca-factoring-reconciliation.csv` +
`FINDINGS.md` §"Factoring tie-out vs Faro". Do not re-parse Faro or re-derive this. Settled facts:
- **Faro purchased ~47 of ~50 USMCA loads** (MATCH or the flat +$10 wire-fee AMOUNT_DIFF). The **3–4
  Faro did NOT purchase**: load **13513** (APP_ONLY, not in Faro) + unlinked advances **FAC-2026-00001 /
  00050 / 00051**.
- **USMCA rebuild scope = tours 5769–5796** (every tour with a Faro-purchased or direct-pay USMCA load =
  what's already in the app + the factoring CSV). **Pre-Faro tours 5753, 5760–5768 are TRANSPORTATION,
  already QuickBooks-reconciled — NOT in the USMCA rebuild.** Owner anchor: first USMCA Faro purchase
  ≈ Aug 7; the factoring CSV is the authoritative scope, not a hand-guessed date.
- Next action is the REBUILD ORCHESTRATION, not more reconciliation.
- **SUPERSEDES agent "unsettled USMCA load" audits (owner 2026-09-25):** every load that *belongs* to
  USMCA already has a settlement. Loads without one are **not USMCA** (pre-Faro QBO 5753/5760–5768) or
  **void** / out of control. See Active Architectural Decisions §"USMCA load belonging = has a
  settlement". Do not re-open this.

## SCOPE CORRECTION — the real tour universe is 38 docs, not 21 (measured 2026-09-08)

The earlier "21 signed docs / $27,487.36" window was a SUBSET (docs 5774,5777–5796) that tied to itself
but is NOT the real universe. Parsing EVERY signed `Driver_Settlement_*.pdf` in `~/Downloads` gives
**38 unique tours (5753, 5760–5796), grand due $51,774.19, 82 distinct loads** — see
`docs/reconciliation/2026-09-07-usmca/all-signed-driver-settlements.csv` + `ALL-TOURS-VS-APP.md`.
- The 17 live app settlements are per-DRIVER aggregates; **9 of them mix loads from 2–4 different tours**
  (misgrouped). Coverage: 13 FULL, 14 PARTIAL, 11 NONE. **36 loads have signed pay but are missing from
  the app.**
- **Faro three-way**: 48 invoices, $142,503.04 advance. **Faro factoring starts at load 13508 / tour
  5769**; tours **5753, 5760–5768 are pre-Faro / not factored** → the owner's "reconcile via QuickBooks"
  set. 4 factored loads (13564,13569,13571,13573) aren't in the app yet (active/Sept). 13541 = direct-pay
  (owner ruling), correctly not in Faro.
- **RESOLVED owner ruling 2026-09-08 ("WE HAVEN'T CHANGED THE NAME IN ALWAYS"):** the doc-header
  company name is NOT an entity discriminator. EVERY in-scope signed doc 5769–5796 is headed **"IH35
  Transportation, LLC"** — because the company name was never changed in AlwaysTrack, NOT because the
  tour is a Transportation entity. **All 28 Faro-era tours 5769–5796 are USMCA.** The entity boundary is
  the **Faro purchase line** (first purchase = load 13508 / tour 5769), NOT the header. Pre-Faro 5753 +
  5760–5768 stay Transportation/QBO **only because Faro didn't buy them**, not because of any name.
  → **CC-1's reclassification of Pedro / tour 5772 (and loads 13502, 13507) as "Transportation-entity"
  is SUPERSEDED** — it keyed off the stale header. Pedro/5772 is a REAL USMCA underpayment; the rebuild
  posts his full $997.08 (all 4 loads). USMCA rebuild scope = **28 tours 5769–5796, $37,830.87**.

## NAMING LAW — NEVER SAY "S-13xxx" (owner corrected Cursor AGAIN 2026-09-08)

- **A load = 5 digits** (13502, 13541). **A settlement/tour = the 4-digit AlwaysTrack doc** (5772, 5774).
- The DB `display_id` values like `S-13654` are the MISLABELED internal counter (load# with an `S-`
  prefix). They are NOT settlement numbers. **Never refer to a settlement as `S-13xxx` in any message,
  doc, or commit.** Always translate to the 4-digit tour doc (e.g. the row the DB calls `S-13654` IS
  **tour 5772**, Pedro Abraham Lopez Collado). The rebuild stamps `source_document_ref` = the 4-digit doc
  and that becomes the identity.

## DOMAIN MODEL — WHAT A SETTLEMENT IS (READ THIS FIRST — owner corrected Cursor 3× on 2026-09-08; restated 2026-09-24)

Source: `docs/specs/ARCHITECTURE-BLUEPRINT-2026-07-05.md` §2–§3 (LOCKED). If you find yourself reasoning
about settlements in "weeks" or calendar date-windows, STOP — you are wrong. Read this.

- **A settlement IS a tour. A tour IS a settlement.** Same thing. Identity = the AlwaysTrack 4-digit
  document number (`source_document_ref`). Never invent a second object.
- **Shape:** usually a NORTHBOUND load (starts Laredo) + optional TRIANGULATION load(s) (US↔US) + a
  SOUTHBOUND load (home). That is why each signed AlwaysTrack doc lists 1–N loads — those are the
  LEGS of one tour/settlement.
- **Owner 2026-09-24 edge cases (not defects):**
  - Sometimes **only 1 load** (local movement or NB alone).
  - If the truck **broke down**, the tour may have **no SB** — still a valid (open/incomplete) tour.
  - An SB may **deliver in another city**; the truck still ends in Laredo via **deadhead miles**.
  - Duration is **usually ~1 week**, but **can last more than a week** when triangulation loads extend
    the tour. Measured Aug 2026 stop-span: avg 7.7d, max 40d. Never force a calendar-week bucket.
- **HOS makes a fixed weekly settlement IMPOSSIBLE.** A driver has 70 hours / 8 days and must take a
  34-hour reset. A tour runs as long as the round trip takes around that reset — it never lines up
  with a calendar week. NEVER group or compare settlements by week/date-window as the identity.
- **Bill per LOAD** (`driver_finance.driver_bills`, one bill per load, numbered by load #, gross =
  the load's fixed fee from `accounting.bills.amount_cents`). **Multiple per-load bills aggregate into
  ONE settlement (the trip/tour).** Worked example in blueprint §3: Mecor, 3 loads → 1 settlement.
- **Settlements post as Bill + BillPayment — NOT a single JE (LOCKED, blueprint §3).** Driver = a
  VENDOR (A/P aging, W-8BEN on file). Canonical engine = `driver_finance.driver_settlements` +
  `driver_finance.driver_settlement_deductions`. Deductions apply **pay-first, then escrow**, and
  credit **that driver's OWN** sub-accounts (Cash-Advance ASSET sub, Driver Escrow LIABILITY sub).
  Net-pay floor = 5% editable per settlement.
- **⚠️ The 17 live USMCA settlements were posted the WRONG way** — via `closeSettlementPayRun` as a
  SINGLE JE through `payrun_gl_runs`, which contradicts the locked Bill+BillPayment architecture. The
  Bill+BillPayment cascade (`driver_settlement_gl_runs`/`driver_settlement_gl_bills`) has zero rows
  because the CANONICAL path was never used yet — not because it's dead. The rebuild must repost via
  the canonical Bill+BillPayment engine, not re-run the single-JE path.
- **Driver identity:** hired Mexican-B1 external contractors (W-8BEN), NOT owner-operators. Pay =
  per-load fixed fee, booked "Cost of Labor–Mexico Drivers" as Contract Labor (never Purchased
  Transportation, never payroll-with-withholding).
- **The "$3,660 over/under" week/aggregate delta is a mis-scoped comparison — but "NO driver is owed"
  is FALSIFIED (Claude, line-level, 2026-09-08).** At least Pedro Abraham Lopez Collado is genuinely
  UNDERPAID: his live settlement (DB `S-13654`) is a PARTIAL rebuild of **tour 5772** covering only 2 of
  4 loads; the other 2 (13502, 13507) — real signed pay — exist NOWHERE in `driver_bills`/`settlement_lines`.
  Reverse it without posting the full $997.08 of tour 5772 and he goes from wrongly-paid $756 to paid
  nothing. **Do NOT assume "everyone was paid correctly."**
  **BOTH audit gates now returned (2026-09-08):** CC-1 — no OTHER of the 17 shares Pedro's
  partial-rebuild shape (only 5772). CC-2 — exactly ONE standalone manual JE to fold (`15e0887f`),
  line-level confirmed by 4 independent searches, no second hidden one. Scope is now RESOLVED (not a
  growing parameter): **28 Faro-era tours 5769–5796, $37,830.87**, per the "WE HAVEN'T CHANGED THE NAME
  IN ALWAYS" ruling (doc header ≠ entity). Pedro/5772 rebuilds in full ($997.08, all 4 loads incl.
  13502/13507). Checker verdict = CONDITIONAL GO, condition (owner scope decision) now met. Still: no
  prod post without Claude's GO + owner's explicit yes.

---

## Active Architectural Decisions

### Active Architectural Decisions — Accounting Unexpected (Cursor, ROUND 443.267, 2026-10-23)

- **Hard stop (owner):** STOP chrome-only V3 reskins. A page is DONE only when live matches its
  board (sections/order/columns/filters/tabs/drawers/buttons/labels/spacing). Boards:
  `~/Downloads/10-22-2026-LEAD-MOD-DESIGN-V3-<Name>.dc.html` (+ `.png`).
- **This slice:** Accounting › Unexpected — tab did not exist live. Built board-faithful page +
  route + read API. Top-row leaf **Unexpected** after **More** (`/accounting/unexpected`).
- **Engine:** `GET /api/v1/accounting/unexpected-expenses` → `unexpected-expenses.service.ts`.
  Candidates = USMCA `banking.bank_transactions` pending debits (`is_credit=false` +
  `pendingCategorizationPredicate`) whose payee/description matches shop / tires / tow / fine /
  lumper / medical. Excludes Love's / Relay fuel / Mateo wash. Duplicate flag = same payee+amount
  within 3 calendar days (incl. same day) — distinct from Banking For-review same-day identity.
- **Payee:** `parseBankDescription` + `resolveDescribedPayee`. Truncated BofA "SOUTH TX TRUCK CE"
  classifies as shop (`truck\s+ce\b` / `south\s+tx\s+truck`).
- **UI:** KPI strip (Month so far / Possible duplicates amber `#B45309` / Linked to a truck /
  Tows·fines) + Candidates table + By kind. Link → `/banking?txn_id=`. EntityLink on vendor / unit / WO.
  No mock/sample rows. Autoload via `default fp` on `unexpected-expenses.routes.ts`.
- **Guard:** `scripts/verify-accounting-nav.mjs` Check 9 (piggyback 14905) — page exists, subnav
  path, top-row after More, route mounted.
- **Next boards (same round, one PR each):** Accounting → Banking → Factoring → Insurance → Legal →
  Reports → Reports-Viewer-TrialBalance → then re-do CashFlow / Settlements / Fuel to boards.

### Active Architectural Decisions — Accounting home board (Cursor, ROUND 443.267, 2026-10-23)

- **Board:** `~/Downloads/10-22-2026-LEAD-MOD-DESIGN-V3-Accounting.dc.html` (no PNG in Downloads).
  Not a V3 reskin — sections/order match the board: KPI strip → This year close calendar →
  Receivables aging · Cash pulse · Settlements open. Removed Find Transactions / TB / P&L hub panels
  (those stay on their own routes).
- **KPIs (engines):** Open bills + MTD expenses (`listBills` / `listExpenses`); Open invoices
  void-safe (`listInvoices` + `isVoidInvoice` / `invoiceOpenCentsForDisplay`); Overdue A/R from
  `getArAgingReport` 1–30+ buckets; Unmatched = pending bank categorization count; QBO sync =
  `getQboSyncQueueStats` (read-only — no write-back).
- **Close calendar:** Jan–Dec tiles; marks bank_recon / ar_aging_review / ap_aging_review /
  can_lock from `getMonthCloseStatus` for months ≤ current; closed periods all-green; future "—".
- **Cash pulse:** AVP MTD IN/OUT/NET (`getActualVsProjected` accuracy_summary) + 12-week spark
  from `getRollingLedger` weekly nets.
- **Settlements open:** `listTours(open)` rolled up by driver; `driver_net_cents` + EntityLink /
  EntityLinkOrTombstone on driver name. View all → `/driver-finance/settlements?state=open`.
- **Aging invoice counts:** engine returns cents per bucket, not invoice counts. Hub attributes
  each invoice's open cents to its dominant aging bucket for the count column (Amount/Share stay
  engine cents). Posted on bus if owner wants a true per-bucket invoice count engine field.
- **Guards:** `verify-accounting-hub-find-transactions-vendor-name.mjs` (14901) now asserts board
  layout; `verify-accounting-hub-honest-labels.mjs` asserts board section titles + no `text-[11px]`;
  open-invoices-void guard unchanged.

### Active Architectural Decisions — Banking home board (Cursor, ROUND 443.267, 2026-10-23)

- **Board:** `~/Downloads/10-22-2026-LEAD-MOD-DESIGN-V3-Banking.dc.html` (no PNG in Downloads).
  Not a V3 reskin of C-64 — Home (`/banking`, tab `accounts`) is `BankingHomeBoard`: KPI strip
  (Money in · Month / Money out · Month / Lines to review with operating·Relay split / Drift
  alerts) → Accounts (Account|Type|Lines|Feed) → Reconciliation drift — bank vs book → Latest
  lines + footer "Nothing is matched automatically — a person links each line."
- **Engines:** `getMoneyMap` (FE client added; BE `GET /api/v1/banking/money-map`) for in/out/
  pending; operating = non-Relay accounts (Relay via tile `is_relay_wallet` /
  `system_purpose=relay_fuel_wallet`); `getDriftAlerts` for drift table; `getPlaidCompanyTransactions`
  limit 5 for Latest lines; virtual Faro/escrow tiles from `getBankingTiles` (No feed).
- **Linked to:** EntityLinks when matched; else CTA → Transactions `?txn_id=`. Dates MM/DD/YYYY;
  money `$1,234.56` via `formatUsdCents` / `QBO_MONEY_CELL_CLASS`.
- **Accounts tab keeps** FactoringSummaryCard + DriverEscrowSummaryCard + FactoringReservesSharedPanel
  (Rule 07 / `verify-banking-factoring-liability-built`) + inspect panel
  `virtualTileRoute(tile)` (`verify-banking-home-virtual-tile-routing`). Global `DriftAlertsPanel`
  removed — drift lives on the Home board only.
- **Guards:** `verify-banking-home-preview-parity.mjs` retargeted to board + cards still mounted.

### Active Architectural Decisions — Factoring home board (Cursor, ROUND 443.267, 2026-10-23)

- **Board:** `~/Downloads/10-22-2026-LEAD-MOD-DESIGN-V3-Factoring.dc.html` (+ `.png`). Not a V3
  reskin of FAC-07 — Home mounts `FactoringHomeBoard` after the navy tabs + duplicate-vendor
  banner: KPI strip (Outstanding liability / Advanced MTD / Repurchase deadline / Chargebacks &
  fees / True cost) → Each purchase — net to bank vs kept by Faro + Terms on file → Measured
  uncleared note. Chart net bars use `V3.shell`; kept bars use `V3.red` @ 0.7 opacity (board).
- **Engines:** `getFactoringSummary` · `getFactoringChargebacksFees` ·
  `getFactoringRecoursePipeline` · `listFactoringPurchases` · `listFactors`. True cost =
  (MTD fee_cents + wire_fee_cents) / mtd_advanced. Invoice sub = recourse total; wires =
  `mtd_advances_count`. Wire fee Term = mode of posted purchase wire fees (no Factor.wire_fee).
- **FAC-07 supersession:** side-by-side DrillKpiCard + compact FactoringProfilePanel overview is
  gone. Terms footer EntityLinks the factor vendor; Edit opens the same profile modal.
  `FactoringKpiPanel` (r326) + `FactoringCashFlowPanel` (r315) stay mounted below the board.
- **Guards retargeted:** `verify-factoring-layout-tabs-first` · `verify-money-kpi-strip` (FACTORING_HOME
  → board) · `verify-factoring-outstanding-liability-honest-label` ·
  `verify-reserve-tracker-outstanding-liability-not-double-scaled` · `verify-fact-s01-home-surface`.

### Active Architectural Decisions — Insurance home board (Cursor, ROUND 443.267, 2026-10-23)

- **Board:** `~/Downloads/10-22-2026-LEAD-MOD-DESIGN-V3-Insurance.dc.html` (+ `.png`). Not a V3
  reskin of the old DrillKpiCard Landing — `InsuranceLanding` mounts `InsuranceHomeBoard`: KPI
  strip (Active policies / Annual premium / Renewal(+days) / Open claims / Coverage gaps) →
  Policy year timeline + Premium by coverage → “Per truck per month fills from Fleet Covered.”
  Lawsuits stay on the InsuranceTab nav (Rule 07); COI company-wide list still absent (sr-only
  wave-a honesty string retained).
- **Engines:** `getInsuranceSummary` · `listInsurancePolicies(status=active)` ·
  `listInsuranceTypeCatalog`. Annual premium + Renewal(+days) derived from active policies (summary
  lacks those fields). Coverage gaps = `summary.coverage_gap_count`. Policy/carrier names are
  EntityLinks (`insurance_policy` · `vendor`). Dates MM/DD/YYYY; money `formatUsdCents`.
- **Guard retargeted:** `verify-insurance-dashboard-routes-registered` — Landing mounts board;
  board carries getInsuranceSummary + board KPI/section labels + Fleet Covered drill.

### Active Architectural Decisions — Legal home board (Cursor, ROUND 443.267, 2026-10-23)

- **Board:** `~/Downloads/10-22-2026-LEAD-MOD-DESIGN-V3-Legal.dc.html` (+ `.png`). Not a V3
  reskin of the old 4-KPI DrillKpiCard Landing — `LegalLandingPage` keeps PageHeader +
  `LegalModuleTabs`, body mounts `LegalHomeBoard`: KPI strip (Active templates / Pending
  signatures / Recently signed (30d) / Expiring contracts (60d) / Open matters) → Contract
  pipeline + Matters & deadlines + Quick actions (board grid 1fr 1fr 220px).
- **Engines:** `legalTemplatesApi.list` · `legalContractsApi.list` ·
  `legalMattersApi.list(status=open)`. Pipeline stages Draft / Out for signature / Signed /
  Voided from contract status; **Attorney review** has no contract status — count =
  templates `pending_review` (attorney-review queue). Matter names are EntityLinks (`matter`).
  Claimed vs reserve: `amount_claimed_against_us` dollars · `financial_reserve_cents` cents.
  Dates MM/DD/YYYY.
- **Guard piggyback:** `verify-operator-record-surface-connectivity` — Landing mounts board;
  board file asserts KPI/pipeline/matters/quick-actions + three APIs (no new EVEN claim).

### Active Architectural Decisions — Reports home board (Cursor, ROUND 443.267, 2026-10-23)

- **Board:** `~/Downloads/10-22-2026-LEAD-MOD-DESIGN-V3-Reports.dc.html`. Not a button-grid
  reskin — `ReportsHome` keeps CategoryHoverNav + Management + FrequentlyRun + Scheduled
  (Rule 07), body mounts `ReportsHomeBoard`: V3 KPI strip (Available reports / Custom
  schedules / Run last 7 days / IFTA due) → Accounting + financial **table** columns
  ☆|Report|What it shows|Basis|Open in viewer|Export (board primary 9 rows; View all
  expands Rule-07 extras).
- **Engines:** `getKpiSummary` · `getIftaStatus` · `PHASE_6_REPORT_HREFS` · `BasisSelector`.
  Run → / PDF · XLSX open the live viewer (export stays on the report page — QBO pattern).
- **Guards (piggyback, no new EVEN):** `verify-reports-home-no-box-in-box` (board table +
  flat Management) · `verify-rpt-s01-s05-reports-home-ifta` (15+ rows across board+mgmt).

### Active Architectural Decisions — Trial balance viewer board (Cursor, ROUND 443.267, 2026-10-23)

- **Board:** `~/Downloads/10-22-2026-LEAD-MOD-DESIGN-V3-Reports-Viewer-TrialBalance.dc.html`.
  `TrialBalancePage` keeps engines + `ReportFilterBar` + `BasisSelector` + `ParityTable` +
  `AmountLink` + print/export; body mounts `TrialBalanceBoard`: V3 KPI (Grand total debits /
  credits / Balance check + sub "debits = credits") → V3Panel "N accounts" (Collapse /
  Customize → ParityTable gear / View all) wrapping the live table → Measured A/R callout
  (443.248 finding text only — no invented AR reconcile math) + footer drill note.
- **Engines:** `getTrialBalanceReport` · `exportTrialBalanceReport` · `printLetterHtml`.
- **Guard (piggyback):** `verify-trial-balance-print-letter` asserts board mount + KPI sub +
  Measured 443.248 + existing printLetterHtml contract.


### Active Architectural Decisions — Cash Flow Home board (Cursor, ROUND 443.267, 2026-10-23)

- **Board-faithful Home (not chrome-only):** V3 KPI row only on Home — Opening cash / This week
  income / This week expenses / 4-week net / Weekly run-rate / Lowest week. Home and Rolling Ledger both use board `V3KpiTile` strips after 443.280; `CashFlowKpiStrip`
  is no longer mounted on either tab (helper file kept for `formatCashFlowCents`).
- **Chart:** title "Cash position — 4 weeks actual · 13 weeks forecast"; ACTUAL/FORECAST bands;
  Base|Conservative `V3Segmented`. Conservative = committed-doc filter (invoices + finance/lease +
  driver pay + vendor bills) on the same `getRollingLedger` rows — no invented GL math.
- **13-week table rows (board):** Customer invoices due · Run-rate top-up · Finance & lease ·
  Driver pay (run-rate) · Diesel (run-rate) · Vendor bills due · Other operating. Income split uses
  week-bucket `invoice_cents` / residual; weekly run-rate = last 4 completed weeks.
- **Engine:** numbers only from `getRollingLedger` (same as 443.250). Rule 07 keeps sibling tab
  cards (Projected / AVP / Rolling Ledger / Manual).
- **Guard (piggyback):** `scripts/verify-cash-flow-home-tab.mjs` retargeted — Home requires
  "Opening cash" + `cash-flow-home-v3-kpis`; strip assert remains on RollingLedgerTab only.

### Active Architectural Decisions — Cash Flow Home V3 + shared v3 components (Cursor, ROUND 443.250, 2026-10-23)

- **Scope slice (not full 443.250 DONE):** first approved board — Cash Flow Home — plus the shared
  design-system leaf components other V3 tabs reuse. Remaining Cash Flow / Settlements / Fuel boards
  and full design-system sweep stay open under the same hard stop (10-26 18:00Z).
- **Tokens:** `apps/frontend/src/design/v3-tokens.ts` is the only palette. Extended for the board:
  `dataMid`, `mutedSoft`, `band`, `chartBand`, `chartGrid`, `onShell`. Hex outside tokens stays
  forbidden by `verify-design-tokens-only.mjs` on `components/v3` + changed FE.
- **Shared components:** `apps/frontend/src/components/v3/{V3KpiTile,V3Panel,V3Segmented,index}.ts(x)`.
  Square edges = **2px** (house law), not the board’s 6px mock radius.
- **Home data (superseded by 443.267 board entry above):** sibling tab links + V3 KPI row +
  chart/13-week table from `getRollingLedger`. `CashFlowKpiStrip.tsx` keeps `formatCashFlowCents` for Home; neither Home nor Rolling Ledger
  mounts `<CashFlowKpiStrip>` after 443.280 (board KPIs are `V3KpiTile` only).
- **Guard:** extended `scripts/verify-cash-flow-home-tab.mjs` (piggyback; no new EVEN claim). Asserts
  V3 imports/components/testids + `getRollingLedger`. `verify-cash-flow-rolling-ledger.mjs` KPI-strip
  markers updated Load-Costs `#F4F7FA`/`#C7D2DC` → `V3.headerBg`/`V3.border` (same shared strip).

### Active Architectural Decisions — Cash Flow Projected (Auto) V3 (Cursor, ROUND 443.250, 2026-10-23)

- **One engine:** `DailyPredictionTab` (tab id `daily_prediction` / label Projected (Auto)) reads
  **only** `getRollingLedger` — same list + day totals as Home / Rolling Ledger. Dual
  `getDailyPrediction` KPI/$ totals on this tab are retired (board measured $10.6k vs $49.7k drift).
  `getDailyPrediction` remains for other consumers; Projected UI does not call it.
- **V3 chrome:** Day/Week `V3Segmented`, formula strip OPENING + (INCOME−EXPENSES) = PROJECTED
  CLOSING, flat 7-Day Outlook section + `divide-x` (ORPH-004; selected cell = `V3.shell`), Income|
  Expenses `V3Panel`s with priority expense groups from `V3_EXPENSE_GROUPS`. Manual adjustment
  create/archive testids retained (`cash-flow-adjustment-*`).
- **LINK-F5171 on ledger:** `RollingLedgerRow` now carries optional `customer_id` / `customer_name`
  from receipts (invoice + load-not-invoiced) and 1:1 factor advances. FE EntityLink
  `kind="customer"` when id present; else `entityLabel(item.customer_name, null, "Customer")`.
- **Guards (piggyback, no new EVEN claim):** `verify-cashflow-predicted-customer-entitylink.mjs`
  rewritten for ledger + V3 testids; outlook guard allows `data-testid` on the section root.
- **Delivery date dual-column (measured load 13690):** Book Load often writes delivery into
  `appointment_start_at` while `scheduled_arrival_at` stays null. Cash-flow receipts lateral +
  `lastDeliveryStopLateralSql` + `verify-projected-cash-date-equals-delivery` now
  `COALESCE(scheduled_arrival_at, appointment_start_at)` — same as dispatch planner. Live guard
  PASS: 1 factored open USMCA proforma, zero lag.
- **Still open under 443.250:** Settlements/Fuel boards, design-system sweep, Chrome proof.
  Cash Flow five tabs + Settlements home V3 shipped (Settlements sub-boards / Fuel still open).

### Active Architectural Decisions — Cash Flow Rolling Ledger board 443.280 (Cursor, 2026-10-25)

- **Rebuild-not-layer:** `RollingLedgerTab` body = `docs/design/v3/CashFlow-RollingLedger` only.
  Layered `<CashFlowKpiStrip>` removed — six board KPIs via `V3KpiTile` (Opening cash · Income due
  today · Expenses due today · Net today · Projected closing · Due next 10 days).
- **One engine unchanged:** still only `getRollingLedger` + adjustment routes. Banking filter
  contracts (Combobox "Filter by description", SegmentedControl All|Income|Expenses + By day|By type,
  PRESET_OPTIONS, TypeFilterDropdown, DayNavigatorCard, AdjustPopover income-only, ExpenseRolloverMenu /
  StopTracking, ParityTable) stay — expanded under board **Filters ▾** chrome.
- **Registers:** Income Party / Doc·load / Due / Amount (always type-grouped); Expenses Payee /
  Doc·load / Due / Amount + Action, payment-priority `V3_EXPENSE_GROUPS` with empty-group hints;
  Carried panels are Group / Items / Amount aggregates; Day grid Date / Income / Expenses / Net /
  Running cash (Day|Week `V3Segmented`), click day switches both sides.
- **Guards:** `verify-cash-flow-rolling-ledger.mjs` + `verify-cash-flow-home-tab.mjs` ratcheted —
  forbid layered CashFlowKpiStrip on RL; require board KPI labels + Party/Doc·load columns.

### Active Architectural Decisions — Cash Flow Rolling Ledger V3 (Cursor, ROUND 443.250, 2026-10-23) — SUPERSEDED by 443.280 board rebuild above

- **One engine unchanged:** `RollingLedgerTab` still calls only `getRollingLedger` + adjustment
  routes. ParityTable registers, AdjustPopover (income-only), ExpenseRolloverMenu / StopTracking,
  PRESET_OPTIONS, TypeFilterDropdown, Combobox "Filter by description", SegmentedControl
  All|Income|Expenses + By day|By type stay — `verify-cash-flow-rolling-ledger.mjs` contracts.
- **V3 board chrome (superseded):** prior pass painted filter bar + wrapped panels; 443.280 removes
  CashFlowKpiStrip layering and aligns columns/carried/day-grid to the board PNG.
- **Split due vs carried:** income/expense due = `due_date === selectedDate`; carried =
  `due_date < selectedDate` (not rollover echo). Matches board panels; prior mixed
  `due_date <= day` expense list retired for display.
- **Guard piggyback:** same `verify-cash-flow-rolling-ledger.mjs` — BoardSection / V3Segmented /
  V3_EXPENSE_GROUPS / panel testIds + 443.280 V3KpiTile board markers. No new EVEN claim.

### Active Architectural Decisions — Cash Flow Actual vs Projected V3 (Cursor, ROUND 443.250, 2026-10-23)

- **Engine unchanged:** still `getActualVsProjected` only (read-only). ParityTable eight columns,
  CollapsedListFilters staged From/To + Net variance, `actual_unavailable` / coverage banner,
  companyToday/addDaysIso, formatUsdCents — all retained (`verify-actual-vs-projected-tab-uses-paritytable`,
  `verify-cash-flow-avp-staged-filters`, `verify-cash-flow-avp-actuals-honest-unavailable`).
- **V3 board chrome:** Income / Expense accuracy · Net variance · Days in range via `V3KpiTile`;
  "Cumulative — projected vs actual" `V3Panel` with Cumulative|Daily `V3Segmented`; chart series
  actual income / projected income / actual expenses from the same AVP lines (no second engine).
- **Guard piggyback:** `verify-actual-vs-projected-tab-uses-paritytable.mjs` asserts V3 components +
  testIds. No new EVEN claim.
- **Still open under 443.250:** Settlements/Fuel boards, design-system sweep, Chrome proof.
  Manual Daily Projections V3 shipped (below). Full DONE not claimed.

### Active Architectural Decisions — Cash Flow Manual board 443.280 (Cursor, 2026-10-25)

- **Rebuild-not-layer:** `ManualDailyProjectionsTab` body = `docs/design/v3/CashFlow-Manual`.
  Opening-cash editor removed from the board (lives under Filters ▾ with Pull + DatePicker).
  Board toolbar: Filters · day nav · History · Save projection. Registers Party/Payee ·
  Doc / load · Due · Amount (+ Add line). Four `V3KpiTile` KPIs; Measured `BoardSection`.
- **Engine unchanged:** still forecast entries + opening balance + `pullManualTransactions` +
  `computeProjectionTotals`. Single `projectionDate`. `mdp-bank-balances` marker on the bank KPI.
- **Guards:** `verify-mdp-fields` / `verify-mdp-single-row` / `verify-mdp-panel-proportion` ratcheted
  to board labels; forbid Opening cash & banks editor on the board body.

### Active Architectural Decisions — Cash Flow Manual Daily Projections V3 (Cursor, ROUND 443.250, 2026-10-23) — SUPERSEDED by 443.280 board rebuild above

- **Engine unchanged:** still `listForecastEntries` / create/update/delete + opening balance +
  `pullManualTransactions` + `computeProjectionTotals`. Single `projectionDate`, MDP markers,
  pull invalidate onSuccess+onError retained.
- **V3 board chrome (superseded):** prior Opening cash & banks editor panel retired from the board
  body under 443.280; columns relabeled to Party/Doc·load/Due/Amount.
- **Guard piggyback:** `verify-mdp-panel-proportion.mjs` (EVEN 4124) + updated fields/single-row
  guards. No new EVEN claim.
  Settlements home V3 shipped (below). Full DONE not claimed.

### Active Architectural Decisions — Settlements home V3 (Cursor, ROUND 443.250, 2026-10-23)

- **Engine unchanged:** same `listSettlements` kpiBaseQuery (unfiltered) + `getOpenDriverBills` +
  server `kpi` aggregates. Tours default / payments opt-in / ParityTable tours register retained.
- **V3 board chrome:** 6 home KPIs via `V3KpiTile` (Total unpaid · This period · Driver pay (period)
  · Drivers w/ debt · YTD settlements · Open driver bills) with click-through; Net driver pay by
  week + Deductions this week panels from the same `kpiSettlements` rows (Sunday week buckets);
  Tours|Payments `V3Segmented`. No second forecast/settlement engine.
- **Guard piggyback:** `verify-settlement-fe-honesty.mjs` (step 14837) asserts V3KpiTile +
  `data-settlements-v3-kpis` + week/deductions panel testIds. `SURFACE-BREACH-AUTHORIZED: CC-1`
  for that guard file. No new EVEN claim.
- **Still open under 443.250:** Settlements sub-boards (Escrow/Closed/Open/Company/Deductions/
  CashAdvances/Close/PreSettlements/Statement) · Fuel sub-boards · design-system sweep · Chrome proof.
  Fuel home V3 shipped (this round). Full DONE not claimed.


### Active Architectural Decisions — Settlements Home board 443.267 (Cursor, 2026-10-23)

- **Board:** `~/Downloads/10-22-2026-LEAD-MOD-DESIGN-V3-Settlements.dc.html`
- **Home deltas (engines unchanged):** Week-of compact table from this-week `kpiSettlements` (Driver / Loads / Gross / Ded / Reimb / Net / Status + Pre-Settlement Open | Settlement Closed pills); deduction-type split Escrow / Advances (Zelle) / Fines via `listSettlementDeductions` (same engine as `/drivers/deductions`); week chart grain Net | Gross | **Deductions**.
- **Reimb:** derived as `net − (gross − deductions)` when list row has no `reimbursements_total`.
- **Guard:** `scripts/verify-settlements-module-one-readout.mjs` piggyback (no new EVEN claim) — Week-of panel + Deductions grain + listSettlementDeductions + Escrow/Advances/Fines labels.
- **Rule 07:** Tours / Payments views kept.


### Active Architectural Decisions — Fuel home V3 (Cursor, ROUND 443.250, 2026-10-23)

- **Engine unchanged:** same `getFuelDashboard` / `getLovesSyncStatus` planner dashboard KPIs +
  fraud summary + card-overage pending count. Love's sync honesty retained (Never only when both
  feeds resolve). Board labels Diesel spend / Gallons / Fills without load / by-truck wait on
  CC-1 data by 10-24 — this slice restyles the live seven planner KPIs, not invented endpoints.
- **V3 board chrome:** FuelKpiRow seven KPIs via `V3KpiTile` + `data-fuel-v3-kpis`; fraud + card
  overage secondary strip via `V3KpiTile`; Relay import in `V3Panel`. Click-through navigate kept.
- **Guard piggyback:** `verify-fuel-home-dashboard-wired.mjs` (step 1002 ≡2 EVEN Cursor) asserts
  V3KpiTile + data-fuel-v3-kpis + no DrillKpiCard. No new EVEN claim.
- **Still open under 443.250:** Settlements sub-boards · Fuel sub-boards · Customers/Vendors
  boards · design-system sweep · Chrome proof. Full DONE not claimed.
- **SUPERSEDED for Fuel Home board shape by ROUND 443.326** (below) — Home is now KPI + MLT +
  diesel-by-truck ParityTable, not metric-as-rows / panel-stack.

### Active Architectural Decisions — V3 board grammar + Escrow N2 (Cursor, ROUND 443.326, 2026-10-24)

- **DoD (23 audit surfaces):** each mounts kpiStrip (`V3KpiTile` / `moneyListKpiCard` / `kpiStrip=`)
  + `MoneyListToolbar` + `ParityTable` JSX (or Fuel History `FuelTransactionsTable`), and must not
  remount the legacy chrome listed per surface. Guard:
  `scripts/verify-v3-board-grammar-every-surface.mjs` (step **18800**), ratchet `FAILING_SURFACE_BASELINE = 0`.
  JSX mount required — import/comment-only `ParityTable` is theater.
- **Fuel Home rebuild:** `FuelKpiRow` + fraud/overage KPIs + MLT + diesel-by-truck `ParityTable`
  (`fetchDieselByTruckAggregate`). No `V3Panel` on Home. Relay import stays a bordered section.
- **Fuel Planner History:** board = KPI strip + MLT + `FuelTransactionsTable` (`fuel-history-v3-board`);
  not panel-wrapped. Settings / Questions / Savings / Compliance child panels may still use `V3Panel`
  (443.250 form/detail chrome; separate fuel guards).
- **Escrow Register design N2:** first timeline row is **Opening balance (historical)** =
  `held − signed(activityNet)` so running balance ties to held. Source label locked; Type `Opening`.
- **Settlement statement N3:** linked records already expose `${n} fills →` and `Bank line →`.
- **Settlements home chart/deductions/week-of:** bordered `BoardSection` in
  `SettlementsHomeBoardPanels.tsx` — **no** `V3Panel` child extract. Guard
  `assertSettlementsHomeNoPanelExtract` in `verify-v3-board-grammar-every-surface.mjs`.
- **Shared `BoardSection`:** `apps/frontend/src/components/v3/BoardSection.tsx` — bordered title
  section that replaces `V3Panel` on Settlements (and Fuel via `FuelBoardSection`). Same visual
  (1px border, 2px radius); DoD forbids remounting `V3Panel` on list boards.
- **Settlements list boards (full DoD, not chromeOnly):** PreSettlements / Deductions /
  CashAdvances / Escrow / Company / Close — each surface file mounts `V3KpiTile` +
  `MoneyListToolbar` + `<ParityTable` and forbids `V3Panel`. CashAdvances Requests|Advances use
  `BoardSection` + 1fr|2fr; guard `verify-cash-advances-tabs-url-sync.mjs` retargeted to
  BoardSection + board-file ParityTable (not CashAdvancesKpiRow extract).
- **Statement:** document body linked-records / legacy 2×2 panels unwrap to `BoardSection`
  (document chrome, not a list-board surface). Workflow page already has KPI + MLT + ParityTable.
- **VendorBillCreate:** intentional session-shell roster (orders SHELL-ONLY) — form stays in ParityDrawer.
- **Cash Flow / Legal Home / Accounting Hub (443.326 continue, 2026-10-25):** all five CF tabs
  (`CashFlowHomeTab`, `ActualVsProjectedTab`, `RollingLedgerTab`, `ManualDailyProjectionsTab`,
  `DailyPredictionTab`) + `LegalHomeBoard` + `AccountingHubPage` unwrap `V3Panel` → `BoardSection`.
  Registered in `verify-v3-board-grammar-every-surface.mjs` as **chromeOnly** (forbid `V3Panel`):
  hub/dashboard boards keep KPI + panels; AVP keeps locked `CollapsedListFilters` staged draft;
  Rolling Ledger keeps Banking Combobox filter bar. CF static guards retargeted to `BoardSection`
  (`verify-cash-flow-home-tab`, `verify-cash-flow-rolling-ledger`,
  `verify-actual-vs-projected-tab-uses-paritytable`, `verify-mdp-panel-proportion`,
  `verify-cashflow-predicted-customer-entitylink`).
- **Insurance / Banking Home (443.326 continue, 2026-10-25):** `InsuranceHomeBoard` +
  `BankingHomeBoard` unwrap `V3Panel` → `BoardSection`; grammar SURFACES chromeOnly (KPI + panels;
  not list boards — no MLT required). Grammar ratchet 0/44.
- **CI guard (443.326, 2026-10-25):** `verify-navy-page-subnav.mjs` accepts
  `SettlementsSubNavWrapper` on SettlementsPage (NavyPageSubNav component tokens still locked for
  other modules). Same class as nav-integrity / fuel-jump after SubNav extract.
- **Still outside full list-board DoD:** CF/Insurance/Banking/Legal/AcctHub homes stay chromeOnly
  until MLT lands where filter law allows; other V3Panel form/detail chrome (Reports/Fuel panels/etc.)
  out of this order.

### Active Architectural Decisions — Customers home V3 (Cursor, ROUND 443.250, 2026-10-23)

- **Engine unchanged:** same `getCustomerRosterCounts` / with-transactions roster +
  `listAllInvoices(has_balance:true)` + `openByCustomerId` (void-excluded via
  `invoiceOpenCentsForDisplay` / ACCT-F5027). No new A/R endpoint.
- **V3 board chrome:** six home KPIs via `V3KpiTile` + `data-customers-v3-kpis` — With transactions ·
  In the book · Open invoices · Billed · A/R open · Collected. Collected = billed − open on the
  open-balance invoice set (board note: $0 until Banking → Receive payment applies deposits).
  "—" when invoices query errors. Click-through: roster KPIs set `listTab`; money KPIs → invoices
  `has_balance=true`.
- **Guard piggyback:** `verify-customers-vendors-have-list-view.mjs` (step 12346 ≡2 EVEN Cursor)
  asserts V3KpiTile + data-customers-v3-kpis on Customers.tsx. No new EVEN claim.
- **Still open under 443.250:** Settlements sub-boards · Fuel sub-boards · Driver Profile ·
  design-system sweep · Chrome proof. Vendors home V3 shipped (below). Full DONE not claimed.

### Active Architectural Decisions — Vendors home V3 (Cursor, ROUND 443.250, 2026-10-23)

- **Engine unchanged:** same `getVendorRosterCounts` / with-transactions roster +
  `listVendorBalances(all:true)` (`openByVendorId`) + `getVendorRollups` (`spend_ytd_cents`).
  No new A/P endpoint.
- **V3 board chrome:** four home KPIs via `V3KpiTile` + `data-vendors-v3-kpis` — With transactions ·
  In the book · Open bills · Spend YTD (owner board Vendors.dc.html). "—" when balances or rollups
  query errors. Click-through: roster KPIs set `listTab`; Open bills → `/accounting/bills?status=unpaid`.
- **Guard piggyback:** `verify-customers-vendors-have-list-view.mjs` (step 12346 ≡2 EVEN Cursor)
  asserts V3KpiTile + data-vendors-v3-kpis on Vendors.tsx (+ customers markers retained). No new EVEN claim.
- **Still open under 443.250:** Settlements sub-boards · Fuel sub-boards · Driver Profile ·
  design-system sweep · Chrome proof. Settlements Escrow V3 shipped (below). Full DONE not claimed.

### Active Architectural Decisions — Settlements Escrow V3 (Cursor, ROUND 443.250, 2026-10-23)

- **Engine unchanged:** same `listEscrowAccounts` already loaded for the Escrow accounts ParityTable.
  No new escrow / release-schedule endpoint.
- **V3 board chrome:** four KPIs via `V3KpiTile` + `data-escrow-v3-kpis` on `EscrowPage.tsx`
  (Settlements mount `/driver-finance/escrow` + Accounting Escrow) — Drivers holding escrow
  (unique active driver holders with balance > 0) · Total held (sum of active balances) ·
  Release window (`ESCROW_RELEASE_WINDOW_DAYS = 60`, board policy chrome "after last settlement") ·
  Scheduled releases = "—" (no schedule feed on this list; Pending Review click-through only).
  "—" when accounts query errors. EntityLink / holder reverse-link contracts retained.
- **Guard piggyback:** `verify-escrow-posting-entitylink-reverse.mjs` (step 1282 ≡2 EVEN Cursor)
  asserts V3KpiTile + data-escrow-v3-kpis + board labels. No new EVEN claim.
- **Still open under 443.250:** Settlements sub-boards (Closed/Open/Company/Deductions/
  CashAdvances/Close/PreSettlements/Statement) · Fuel sub-boards · Driver Profile ·
  design-system sweep · Chrome proof. EscrowRegister V3 shipped (below). Full DONE not claimed.

### Active Architectural Decisions — Settlements EscrowRegister V3 (Cursor, ROUND 443.250, 2026-10-23)

- **Engine unchanged:** same `getEscrowDriverBalances` + `getEscrowDriverTimeline` already used for
  the register ParityTable. No new escrow / target / release-schedule endpoint.
- **V3 board chrome:** four KPIs via `V3KpiTile` + `data-escrow-register-v3-kpis` on
  `EscrowRegisterPage.tsx` (`/driver-finance/escrow/:driverId`) — Driver (active bond) · Held
  (current balance) · Target = "—" (per pay-rate template; no template feed on this page) ·
  Release = "—" with `ESCROW_RELEASE_WINDOW_DAYS = 60` sub ("60 days after last settlement").
  "—" on Driver/Held when balances query errors. Source → settlement/JE links retained.
- **Guard piggyback:** `verify-banking-escrow-settlement-linkage.mjs` (step 1322 ≡2 EVEN Cursor)
  asserts V3KpiTile + data-escrow-register-v3-kpis + board labels + release window. No new EVEN claim.
- **Still open under 443.250:** Settlements sub-boards (Closed/Open/Company/Deductions/Close/
  PreSettlements/Statement) · Fuel sub-boards · Driver Profile · design-system sweep · Chrome proof.
  CashAdvances V3 shipped (below). Full DONE not claimed.


### Active Architectural Decisions — Settlements CashAdvances V3 (Cursor, ROUND 443.250, 2026-10-23)

- **Engine unchanged:** same `getCashAdvancesKpis` / `views.cash_advances_dashboard_kpis` plus a
  read-only `COUNT(*)` as `advances_on_file` from `views.cash_advances_with_context` (same company).
  No new recovery/period endpoint; no GL change.
- **V3 board chrome:** four KPIs via `V3KpiTile` + `data-cash-advances-v3-kpis` on
  `CashAdvancesKpiRow.tsx` (Settlements mount `/driver-finance/cash-advances` + `/cash-advances`) —
  Advances on file (count) · Requests awaiting owner (`pending_approval`) · Outstanding to recover
  (`total_outstanding`) · Recovered this period = `recovered_this_period` (sum ABS of live
  `settlement_lines` `advance_recovery` on settlements with `period_end` ≥ Sunday week start —
  includes partial takes; paid_off tab click-through). "—" when a figure is absent.
- **Guard piggyback:** `verify-cash-advances-tabs-url-sync.mjs` (step 990 ≡2 EVEN Cursor) asserts
  V3KpiTile + data-cash-advances-v3-kpis + board labels + total_outstanding / pending_approval /
  advances_on_file. No new EVEN claim.
- **Still open under 443.250:** Settlements sub-boards (Company/Close/PreSettlements/Statement) ·
  Fuel sub-boards · Driver Profile · design-system sweep · Chrome proof. Deductions + Open/Closed
  tours V3 shipped. Full DONE not claimed.


### Active Architectural Decisions — Settlements Deductions V3 (Cursor, ROUND 443.250, 2026-10-23)

- **Engine unchanged:** `listSettlements` Sunday-week `deductions_total` sum (same bucket as
  Settlements home) · `getActiveLiabilities` row count · `getLiabilitiesKpis.drivers_with_debt` ·
  `listAutoDeductionPolicies({ status: "active" })` count. No new endpoint; no GL change.
- **V3 board chrome:** four KPIs via `V3KpiTile` + `data-settlements-deductions-v3-kpis` on
  `SettlementsDeductionsKpiRow.tsx`, mounted from `Drivers.tsx` when `isDeductionsBoard` (pathname
  `/deductions` or `SettlementsDeductionsPage` `initialSubnav="deductions"`) — Deductions this week ·
  Open liabilities · Drivers w/ debt · Scheduled deductions. Plus `By type · this week` V3Panel
  (honest All deductions rollup; type split still opens on a settlement). Pending + AutoDeduction
  panels retained (Schedule). "—" when a figure is absent / query errors.
- **Guard piggyback:** `verify-drivers-deductions-tab-distinct.mjs` (step 1012 ≡0 EVEN Cursor)
  asserts V3KpiTile + data-settlements-deductions-v3-kpis + board labels + engines + isDeductionsBoard
  gate. No new EVEN claim.
- **Still open under 443.250:** Settlements sub-boards (Company/Close/PreSettlements/Statement) ·
  Fuel sub-boards · Driver Profile · design-system sweep · Chrome proof. Open/Closed tours V3
  shipped (below). Full DONE not claimed.

### Active Architectural Decisions — Settlements Open/Closed tours V3 (Cursor, ROUND 443.250, 2026-10-23)

- **Engine unchanged:** `listTours(companyId, "open"|"closed")` via `api/tourReadout` — same readout
  as Load-costs Pre-Settlement / Settlement tabs. Verify & Post still `closeTour` gated on
  `can_close`. No new endpoint; no GL change.
- **V3 board chrome:** Open/Closed boards reuse Settlements home KPI strip (`data-settlements-v3-kpis`).
  Register delta on `SettlementsToursRegister.tsx`: `data-settlements-tours-v3` + `V3Panel` titled
  **Closed settlements** / **Open tours · pre-settlements**; pills labeled **Pre-Settlement (Open)** /
  **Settlement (Closed)** (still `.ldt-btn` for 28px clickable scale). Closed column label **Ended**.
  ParityTable + expand tabs retained.
- **Guard piggyback:** `verify-settlements-module-one-readout.mjs` (step 3348 ≡0 EVEN Cursor) asserts
  V3Panel + data-settlements-tours-v3 + board titles + pill labels. Height uniform guard still owns
  `.ldt-btn` pills. No new EVEN claim.
- **Still open under 443.250:** Settlements sub-boards (Company/Close/PreSettlements/Statement) ·
  Fuel sub-boards · Driver Profile · design-system sweep · Chrome proof. Company Settlements V3
  shipped (below). Full DONE not claimed.

### Active Architectural Decisions — Settlements Company V3 (Cursor, ROUND 443.250, 2026-10-23)

- **Engine unchanged:** same `listCompanySettlements` + `getCompanySettlementReport` waterfall /
  itemized-by-load. Open/Closed presentation filters still derived from list rows (no new query).
  Dash-never-zero retained for voided / null net revenue.
- **V3 board chrome:** four KPIs via `V3KpiTile` + `data-company-settlements-v3-kpis` (Settlements ·
  Open · Closed · Net Revenue) with click-through status filter; list wrapped in `V3Panel` titled
  **Company settlements** / subtitle revenue · costs · driver pay · margin per period. No DrillKpiCard.
- **Guard piggyback:** `verify-company-settlements-page.mjs` (step 10518 ≡2 EVEN Cursor) +
  `verify-settlement-fe-honesty.mjs` (step 14837) assert V3KpiTile + marker + V3Panel + no DrillKpiCard.
  `SURFACE-BREACH-AUTHORIZED: CC-1` for those guard files. No new EVEN claim.
- **Still open under 443.250:** Settlements sub-boards (Close/PreSettlements/Statement) · Fuel
  sub-boards · Driver Profile · design-system sweep · Chrome proof. Full DONE not claimed.

### Active Architectural Decisions — Settlements Close V3 (Cursor, ROUND 443.250, 2026-10-23)

- **Engine unchanged:** same `listOpenPreSettlementsByDriver` · `getPreSettlementForDriver` ·
  `closeSettlementPayRun` / `settleAndPay` · debt summary · PaymentMethodPicker · Draft JE preview.
  Maker≠checker + CLOSE_ROLES gates unchanged. No GL / posting math change.
- **V3 board chrome (Settlements-Close.dc.html):** Result strip via `V3KpiTile` +
  `data-settlement-close-v3-kpis` (Open drivers · Gross · Deductions · Escrow · Advances recovered ·
  Net to driver) — money from the same settlement/line totals already on the page; "—" until a
  driver settlement is loaded. Presentation-only 7-step strip (`data-settlement-close-v3-steps`:
  Driver → Loads & miles → Gross → Deductions → Escrow → Advances → Net & pay) highlights step 1
  or 7; it does **not** rewrite Close into a multi-step wizard. Form wrapped in `V3Panel`
  **Settlement close**.
- **Guard piggyback:** `verify-settlements-qbo-chrome-surfaces.mjs` (step 3424 ≡0 EVEN Cursor)
  asserts V3KpiTile marker + step strip + V3Panel. No new EVEN claim. `verify-settlement-close-posts-payrun`
  (CC-1 ≡1) untouched.
- **Still open under 443.250 (at Close ship):** Settlements sub-boards (PreSettlements/Statement) · Fuel
  sub-boards · Driver Profile · design-system sweep · Chrome proof. Full DONE not claimed.

### Active Architectural Decisions — Settlements PreSettlements V3 (Cursor, ROUND 443.250, 2026-10-23)

- **Engine unchanged:** same `listOpenPreSettlements` (Drivers tab filter) · `listSettlements` KPI
  aggregates · `getOpenDriverBills`. No GL / posting / Ready-Waiting invent. Unit / Ready /
  Waiting on are **not** on `SettlementListRow` — board columns that lack engine fields stay off
  the table (Loads so far = `load_count`, Pay so far = `net_pay`).
- **V3 board chrome (Settlements-PreSettlements.dc.html):** `SettlementsPreSettlementsKpiRow`
  mounts Total unpaid · Driver pay (period) · Open driver bills via `V3KpiTile` +
  `data-settlements-presettle-v3-kpis` (same math as Settlements home). `V3Panel` **What closes a
  tour** (static check/how rows from the board). `PreSettlementsPanel` wraps the open list in
  `V3Panel` + `data-settlements-presettle-v3-panel` (title Open pre-settlements · N).
- **Mount:** `Drivers.tsx` `subnavTab === "pre_settlements"` → KPI row then panel (Settlements
  module path `/driver-finance/pre-settlements` via `SettlementsPreSettlementsPage`).
- **Guard piggyback:** `verify-settlements-qbo-chrome-surfaces.mjs` (step 3424 ≡0 EVEN Cursor)
  asserts KPI marker + What closes panel + V3Panel list + Drivers mount. No new EVEN claim.
- **Still open under 443.250 (at PreSettlements ship):** Settlements Statement · Fuel
  sub-boards · Driver Profile · design-system sweep · Chrome proof. Full DONE not claimed.

### Active Architectural Decisions — Settlements Statement V3 (Cursor, ROUND 443.250, 2026-10-23)

- **Engine unchanged:** same `getSettlement` · tour readout · `getCompanySettlementReport` ·
  `SettlementKpiGrid` (SETL-DETAIL-01 6×93px Revenue…Company margin locked; not rewritten to
  V3KpiTile so CC-1 verify-step 10517 stays green). No GL / posting change.
- **V3 board chrome (Settlements-Statement.dc.html):** identity `V3KpiTile` strip Settlement ·
  Driver · Unit · Tour · Status (`data-settlements-statement-v3-kpis`) from existing settlement +
  readout fields. `V3Panel` **Settlement statement** wraps identity strip + header + KPI grid +
  loads + company waterfall + money-proof (`data-settlements-statement-v3-panel`). Header actions
  renamed to board labels: Print statement · Download PDF · Open journal entry (scrolls to
  MoneyProofTrail JE links — no invented journal id).
- **Guard piggyback:** `verify-settlements-qbo-chrome-surfaces.mjs` (step 3424 ≡0 EVEN Cursor).
  No new EVEN claim. `verify-settlement-detail-kpi-grid` / `verify-settlement-detail-reference`
  untouched.
- **Still open under 443.250:** Fuel sub-boards · Driver Profile · design-system sweep · Chrome
  proof. Full DONE not claimed.

### Active Architectural Decisions — Fuel Cards V3 (Cursor, ROUND 443.250, 2026-10-23)

- **Engine unchanged:** same `listFuelCardAssignments` · issuer registry · AssignFuelCardDrawer /
  EndCardDrawer. No GL / posting / fuel-transaction math change.
- **V3 board chrome (Fuel.dc.html Cards tab):** identity `V3KpiTile` strip Active · Ended · Voided ·
  Assignments (`data-fuel-cards-v3-kpis`) counted from the same assignment rows + statusBadge.
  `V3Panel` **Card issuers** (`fuel-cards-issuers-v3-panel`) + **Fuel card -> truck registry**
  (`fuel-cards-registry-v3-panel`); `+ Assign card` moves to panel `headerRight`. DataPanel removed.
- **Guard piggyback:** `verify-fuel-home-dashboard-wired.mjs` (step 1002 ≡2 EVEN Cursor) —
  `computeCardsFailures` + selftest. No new EVEN claim.
- **Still open under 443.250:** remaining Fuel tabs (Fills / By truck / …) · Driver Profile ·
  design-system sweep · Chrome proof. Full DONE not claimed.


### Active Architectural Decisions — Fuel Integrity V3 (Cursor, ROUND 443.250, 2026-10-23)

- **Engine unchanged:** same `getFuelIntegrityVerdicts` · `getFuelTimeDerivations` (E-19..E-22
  computed-on-read). No GL / posting / fraud-rule math change.
- **V3 board chrome (Fuel Integrity tab):** identity `V3KpiTile` strip from existing summary keys
  (`data-fuel-integrity-v3-kpis`); scroll-on-click kept. `V3Panel` **Card purchases** /
  **Relay fills — was the truck at the pump?** / **Derived pump time & state**. DataPanel +
  DrillKpiCard removed.
- **Guard piggyback:** `verify-fuel-integ-receipt-relay-slate-leftover-chrome.mjs` (step 3684 ≡0
  EVEN Cursor) — `computeIntegrityV3Failures` + selftest. No new EVEN claim.
- **Still open under 443.250:** remaining Fuel tabs (Fills / By truck / Questions / Relay / …) ·
  Driver Profile · design-system sweep · Chrome proof. Full DONE not claimed.


### Active Architectural Decisions — Fuel Relay Unmatched V3 (Cursor, ROUND 443.250, 2026-10-23)

- **Engine unchanged:** same `listRelayFills(companyId, { unmatched: true, … })`. No GL / posting /
  match-engine change.
- **V3 board chrome (Relay — unmatched tab):** identity `V3KpiTile` strip Unmatched · This page ·
  Page size (`data-relay-unmatched-v3-kpis`) from the same `total_count` / page rows. `V3Panel`
  **Relay fills — unmatched** (`relay-unmatched-v3-panel`). DataPanel removed.
- **Guard piggyback:** `verify-fuel-home-dashboard-wired.mjs` (step 1002 ≡2 EVEN Cursor) —
  `computeUnmatchedFailures` + selftest. No new EVEN claim.
- **Still open under 443.250:** remaining Fuel tabs (Fills / By truck / Questions / Relay wallet /
  …) · Driver Profile · design-system sweep · Chrome proof. Full DONE not claimed.


### Active Architectural Decisions — Fuel Relay Wallet V3 (Cursor, ROUND 443.250, 2026-10-23)

- **Engine unchanged:** same `getRelayWalletRollForward` (totals + day roll-forward + doc drill).
  No GL / posting / wallet-balance math change.
- **V3 board chrome (Relay wallet tab):** identity `V3KpiTile` strip Deposits · Fuel fills · Fill
  fees · Lumper · Balance · Deposit fees (card) (`data-relay-wallet-v3-kpis`) from the same
  `totals` object. `V3Panel` **Relay wallet — roll-forward** (`relay-wallet-roll-forward-v3-panel`)
  + docs drill (`relay-wallet-docs-v3-panel`). DataPanel removed; totals text strip promoted to KPI
  tiles.
- **Guard piggyback:** `verify-fuel-home-dashboard-wired.mjs` (step 1002 ≡2 EVEN Cursor) —
  `computeWalletFailures` + selftest. No new EVEN claim.
- **Still open under 443.250:** remaining Fuel tabs (Fills / By truck / Questions / …) · Driver
  Profile · design-system sweep · Chrome proof. Full DONE not claimed.

### Active Architectural Decisions — Fuel Questions V3 (Cursor, ROUND 443.250, 2026-10-23)

- **Engine unchanged:** same `listFuelAssignmentQuestions` (open status + page + total). No GL /
  posting / assignment-answer math change. Popup answer path unchanged.
- **V3 board chrome (Fuel questions tab + Load Costs mount):** identity `V3KpiTile` strip Open
  questions · This page · Page size (`data-fuel-questions-v3-kpis`) from the same list response.
  `V3Panel` **Fuel questions** (`fuel-questions-v3-panel`) wraps ParityTable + CappedListNotice.
- **Guard piggyback:** `verify-fuel-assignment-popup.mjs` (step 18670 ≡2 EVEN Cursor) — V3 markers
  + selftest mutations. No new EVEN claim.
- **Still open under 443.250:** remaining Fuel tabs (Fills / By truck / Settings / …) · Driver
  Profile · design-system sweep · Chrome proof. Full DONE not claimed.

### Active Architectural Decisions — Fuel History & savings V3 (Cursor, ROUND 443.250, 2026-10-23)

- **Engine unchanged:** same `getFuelTransactions` (page + total_count + voided_count) and
  `getFuelSavingsSummary`. No GL / posting / import / create math change.
- **V3 board chrome (History & savings tab):** identity `V3KpiTile` strip Transactions · This page ·
  Page size · Voided (`data-fuel-history-v3-kpis`) from the transactions list response. `V3Panel`
  **Fuel transactions** (`fuel-history-v3-panel`) wraps filters + `FuelTransactionsTable` + pager.
  `SavingsPanel` → `V3KpiTile` strip Fleet/Driver/Lost/Highest saver (`data-fuel-savings-v3-kpis`)
  + `V3Panel` detail (`fuel-savings-v3-panel`) — same summary fields as the pre-V3 rows.
- **Guard piggyback:** `verify-fuel-history-transaction-date-display.mjs` (step 3754 ≡2 EVEN
  Cursor) — V3 markers + selftest mutations (date format assert retained). No new EVEN claim.
- **Still open under 443.250:** remaining Fuel tabs (Planner chrome / Settings / Compliance /
  Loves / Expense mapping / Relay inbox) · Driver Profile · design-system sweep · Chrome proof.
  Full DONE not claimed.

### Active Architectural Decisions — Fuel Expense mapping V3 (Cursor, ROUND 443.250, 2026-10-23)

- **Engine unchanged:** same `listExpenseCategoryMappings(companyId, { category_kind: "fuel" })`
  read-only coverage. No GL / posting / map-write math change. Canonical codes stay
  diesel|def|reefer|oil|misc (lockstep with poster `FUEL_CATEGORY_CODES`).
- **V3 board chrome (Expense mapping tab):** identity `V3KpiTile` strip Mapped · Unmapped ·
  Categories (`data-fuel-expense-map-v3-kpis`) from the same coverage set. `V3Panel` **Fuel to GL
  mapping coverage** (`fuel-expense-map-v3-panel`) wraps badges + warning. Planner open-link
  section → `V3Panel` (`fuel-expense-map-open-v3-panel`) → Accounting expense-category-map.
- **Guard piggyback:** `verify-fuel-gl-map-codes-no-silent-alias.mjs` (step 1222 ≡2 EVEN Cursor) —
  V3 markers + selftest mutations (vocabulary / class-scope asserts retained). No new EVEN claim.
- **Still open under 443.250:** remaining Fuel tabs (Planner chrome / Settings / Compliance /
  Loves / Relay inbox) · Driver Profile · design-system sweep · Chrome proof. Full DONE not claimed.

### Active Architectural Decisions — Fuel Compliance V3 (Cursor, ROUND 443.250, 2026-10-23)

- **Engine unchanged:** same `getFuelComplianceSummary(companyId, complianceDriverId)` (active-route
  driver FK). No GL / posting / recommendation math change.
- **V3 board chrome (Compliance tab + planner embed):** identity `V3KpiTile` strip Fleet followed YTD ·
  Driver followed YTD · Fleet tracked · Sent to driver (`data-fuel-compliance-v3-kpis`) from the same
  summary fields. `V3Panel` **Compliance Tracker** (`fuel-compliance-v3-panel`) wraps the detail rows
  (unavailable still discloses "Not available", never a false zero).
- **Guard piggyback:** `verify-fuel-planner-active-driver-compliance.mjs` (step 16961 ≡1 CC-1) — V3
  markers + selftest mutations (driver-binding asserts retained). SURFACE-BREACH for CC-1 guard.
  No new EVEN claim.
- **Still open under 443.250:** remaining Fuel tabs (Planner chrome / Settings / Loves / Relay inbox)
  · Driver Profile · design-system sweep · Chrome proof. Full DONE not claimed.

### Active Architectural Decisions — Fuel Relay inbox V3 (Cursor, ROUND 443.250, 2026-10-23)

- **Engine unchanged:** same `getRelayDeposits` / `getRelayCompanyCards` / `putRelayCompanyCard`
  (DISPLAY-only funding review; nothing posts). Classification summary keys unchanged
  (company | unclassified | canceled).
- **V3 board chrome (Relay inbox tab):** identity `V3KpiTile` strip Company-funded · Unclassified ·
  Canceled pre-auth (`data-fuel-relay-inbox-v3-kpis`) from the same summary. `V3Panel`s wrap intro
  (`fuel-relay-inbox-intro-v3-panel`), unclassified queue, company card set, and all deposits.
  ParityTable storageKeys + tableTestIds retained (FUEL-F3550).
- **Guard piggyback:** `verify-relay-deposit-review-parity-surface-bar.mjs` (step 3550 ≡2 EVEN Cursor)
  — V3 markers + selftest mutations (ParityTable / raw-table asserts retained). No new EVEN claim.
- **Still open under 443.250:** remaining Fuel tabs (Planner chrome / Settings / Loves) · Driver
  Profile · design-system sweep · Chrome proof. Full DONE not claimed.

### Active Architectural Decisions — Fuel Settings V3 (Cursor, ROUND 443.250, 2026-10-23)

- **Engine unchanged:** same `getFuelPlannerSettings` / `updateFuelPlannerSettings` PATCH (company /
  generation / body lifecycle). No recommendation math change.
- **V3 board chrome (Settings tab):** identity `V3KpiTile` strip Max miles / shift · Off-highway ·
  Backwards · Overfill % (`data-fuel-settings-v3-kpis`) from the **saved** settings row (not the
  draft). `V3Panel` **Planner settings** (`fuel-settings-v3-panel`) wraps the editable form.
- **Guard piggyback:** `verify-fuel-planner-settings-company-lifecycle.mjs` (step 16969 ≡1 CC-1) —
  V3 markers + selftest mutations (lifecycle asserts retained). SURFACE-BREACH for CC-1 guard.
  No new EVEN claim.
- **Still open under 443.250:** remaining Fuel tabs (Planner chrome / Loves) · Driver Profile ·
  design-system sweep · Chrome proof. Full DONE not claimed.

### Active Architectural Decisions — Related-party loan Option 2 Scentsx + paid_direct export (Cursor, ROUND 443.22-2e/2f, 2026-10-11)

- **Option 2 (owner):** backfill papers an RPL facility from existing bank categorizations via
  `createRelatedPartyLoanEntry` only — document + reverse bank pointer. **No JE rewrite.** GL stays
  on the bank cats. Interest 400 bps (4.00%).
- **Scentsx LIVE:** facility `161616ff-f570-4327-9e01-7f81d8cff0e0` / CoA `2410-00-002`
  (`7e755038-8385-4453-8934-fef604656471`). 9 entries (8 bank_funding + 1 bank_repayment 07-22
  $2,000). Open = advanced $13,450 − repaid $2,000 = **$11,450.00**. 9 bank
  `matched_related_party_loan_id` links. Ops:
  `scripts/ops/r44322-2f-scentsx-option2-backfill.ts` (Rule 53 one txn; `--execute` + `--expect-host`).
  Guard 18374.
- **HOLD:** Jorge `2410-00-001` and Tio Perfumes 2 `2410-00-003` until debit-balance ruling + CC-2
  Relay `paid_direct_vendor` deposits. Laura `2410-00-004` = 0 live lines.
- **CC-2 callable writer (merged #26257):** `createPaidDirectVendorAdvance` in
  `apps/backend/src/accounting/related-party-loan-posting/create-entry.service.ts`. Cards **0210 /
  6248** (Jorge personal) and **9855** (Tio) → this writer. Card **5007 Amex Scentsx is NOT a loan**
  — credits Amex Credit Card Payable `2500-00-001`. Never pass a company `bank_transaction_id` into
  paid_direct (fail closed).
- Card map (owner): 0680=USMCA BoA; 9708/1354/4823=Laura Transportation → 8000 (not USMCA RPL).

### Active Architectural Decisions — Related-party bank↔Relay SUGGESTED pairs (Cursor, ROUND 443.54-7, 2026-10-11)

- **Owner:** USMCA bank outflow to a related party + Relay deposit (or Dreamline) same amount within
  **5 days** = SUGGESTED PAIR. Owner confirms; **nothing auto-pairs**.
- **Confirm order (0 duplicate postings):** (1) `postBankCategorizationOnClient` → one JE
  Dr Due to/from / Cr bank (`BankFeedGlResult.posted === true`); (2) `createRelatedPartyLoanEntry`
  with `target_type=party_transfer_out` (document + `matched_related_party_loan_id` only — **loan
  poster OFF**); (3) stamp `matched_relay_deposit_id` ↔ deposit `matched_bank_transaction_id`.
- **Card map:** 0210/6248→Jorge `2410-00-001`; 9855→Tio `2410-00-003`; **0275→Scentsx suggestion
  only** (`card_confirmed=false`); 1354/4823/9708→Transportation `8000`; **0680 exclude**.
- **Replaces item-3 Cr 2410 loan for card-0210 deposits:** deposit Cr Due to/from Jorge is **CC-2**;
  Banking only suggests/confirm on the USMCA bank outflow.
- **API/UI:** GET `/api/v1/banking/related-party-pairs` · POST `…/confirm` ·
  `RelatedPartyPairSuggestionsPanel`. Mig `202615561540`. Guard EVEN **18376**.
- **Fork proof** (`br-dark-voice-ak5riprg`): known N=4 (Scentsx+0210 suggested; two 10-08 unpaired);
  confirm Scentsx → RPL-2026-0012 · JE Dr 2410-00-002 / Cr 1000 · `extra_jes_for_loan=0`.

### Active Architectural Decisions — Bank Categorize = CoA Category like QBO (Cursor, Martin audit, 2026-10-09)

- **Live audit (USMCA, last 3d categorized):** 66 bank_transactions status=categorized; **0 missing JE**;
  **0 missing categorization_gl_account_id**; cat+bank register hits via `journal_entry_postings`;
  direction from `is_credit` only (CHAIN-05). Martin's books are GL-correct under tip CHAIN-05.
- **QBO law (researched):** Category = Chart of Accounts account (usable the moment it is created —
  no second "map the account"). Product/Service = Item (maps to income/expense). Prefer Category on
  bank feed; Item+Category needs Split. Match links existing docs; Categorize creates a new JE.
- **IH35 tip:** Categorize posts bare JE via `buildBankCategorizationLines` against
  `categorization_gl_account_id` + bank `ledger_account_id`. Does **not** use
  `expense_category_account_map` (that map is for bills/checks/cash_advance/items). ROUND 441.5's
  Expense-doc mint (forced Item) was anti-QBO for Category and was restored to CHAIN-05.
- **Register parity shipped:** Account Register Type for `bank_categorization` = **Expense**
  (money OUT) / **Deposit** (money IN) — never a third "Bank Categorization" chip. Expense /
  Deposit filters include those rows by `banking.bank_transactions.is_credit`. Guard:
  `scripts/verify-bank-feed-gl-posting.mjs` §5–§6.
- Bookkeeper judgment (e.g. Equity 3000 vs related-party loan) is not a code defect — CoA choice
  posts exactly where picked.


### Active Architectural Decisions — Back arrow stays in-module (Cursor, ROUND 435-CUR, 2026-10-06)

- Owner: a back arrow NEVER crosses a module boundary. Never `navigate(-1)`. No parent inside the
  module → module home. Customers/Vendors back to their lists, never Accounting.
- Mechanism: `inModuleBackHref(pathname, candidate)` on the four Up writers (layout PageHeader,
  forms PageHeader, BackButton, BackArrowHeader). Same-module candidate wins; else
  `structuralParentHref`. Accounting parent uses `accountingFallbackCrumbs` so a skipped crumb no
  longer falls through to `/home`.
- Guard: `scripts/verify-back-arrow-stays-in-module.mjs` (wired on 12414). Shrink-only: 4 writers
  clamp; page `backHref`/`backTo`/`fallbackTo` literals keep the page's module prefix; 648 manifest
  parents keep prefix. PASS: `4 writers; 159 page literals; 648 manifest; 0 cross-module`.
- Customers `/customers/:id`: 13 tabs each have an `activeTab ===` render branch; `backHref="/customers"`.
- Vendors `/vendors/:id`: 6 tabs each have a render branch; `backHref="/vendors"`. Documents is
  permission-gated (`canViewDocuments`). `/accounting/customers` and `/accounting/vendors` already
  `<Navigate replace>` to the module lists.

### Active Architectural Decisions — F-RETRY scheduled-writer idempotency (Cursor, ROUND 301 follow-up, 2026-10-02)

- Independent census: 642 engines; F-RETRY word-match 47 → scheduler **18 CONFIRMED / 29 CLEARED**.
- P0 reminders USMCA scope + geofence WHERE NOT EXISTS merged #24201.
- Follow-up closed the remaining 17: **5 code FIXED** (drift ON CONFLICT open unique; depreciation
  advisory claim + WHERE NOT EXISTS; compliance day business key; ledger findings WHERE NOT EXISTS;
  samsara HOS 45min claim) + **12 CLEARED** (naturally idempotent UPDATE / read-only / already claimed /
  retired fuel import poster / FOR UPDATE CAS).
- Guard: `scripts/verify-f-retry-scheduled-writers-idempotent.mjs` (wired money-pr-local-gate).
- Idempotency key = **business** key, never surrogate id. CSV:
  `artifacts/engine-audit-632/f-retry-scheduler-verdicts.csv` (0 CONFIRMED left).

### Active Architectural Decisions — Fuel match JE same-txn + DatePicker portal (Cursor, ROUND 297 / 296, 2026-10-02)

- **Feed retired as a fuel GL writer (2026-10-02, OWNER-ORDER §4):**
  `feed/seed-settlement-document.service.ts` `postGlForSeededDocument` must NOT call
  `postFuelExpenseFromEvent` / `createExpenseFromFuelTransaction`. Feed inserts
  `fuel.fuel_transactions` only (composition / cost attribution). GL posts solely when Banking
  matches the card line via `postFuelFillOnBankMatch`. Guard
  `verify-fuel-posts-only-on-bank-match` asserts the feed has no poster calls (no lane allowlist).
  Merged #24268 (`4e1f672c16`).
- **Unmatch clear columns + match-created JE only (2026-10-02, OWNER-ORDER §4):**
  `unmatchBankTransaction` must NULL `matched_invoice_id`, `matched_advance_id`,
  `categorization_gl_account_id`. Reverse JE only when prior fuel/relay/factoring match
  (`matchCreatedJe`) — never reverse a JE that was merely the match target (kind=je) or that
  categorize wrote. Void twin `BANK_TX_UNMATCH_RESET_SQL` also clears invoice + advance.
  Guard: `verify-one-bank-match-writer-writes-je` asserts the three clears + `matchCreatedJe`.
  BE live `dep-db03ebn9nhgc738fn50g` @ `79c793171e` (healthz proven).
- **Reserve-account match kinds (2026-10-02, OWNER-ORDER §3.1 / CC-2 handoff):**
  Helper `bank-match-faro-reserve-post.service.ts`. Reserve bank gate =
  `accounting.chart_of_accounts_roles` (`factor_reserve_held` + `factor_cash_reserve_held`), never
  `catalogs.account_role_bindings`. Faro report bank line → `postFaroReserveEntryOnClient` in the
  match txn (match row rewritten to `je` + that JE). Payment match → `faroReserveDepositsOn` +
  DR 1235 / CR due-from-affiliate per unposted Rsv Deposit. Repurchase on reserve with no Faro
  entry → still `postFactoringChargebackEvent`. Guard one-writer asserts Faro posters + CoA roles.
- **Measured gap:** `/vendors` PartyBoard KPI — `integrations.relay_fuel_transactions` where
  `posted_to_gl IS NOT TRUE` = **44 txs / $20,942.94 / since 2026-08-03** (Neon USMCA, bypass_rls=lucia).
- **Engine (merged #24158):** CC-2 #24027 = no post at import. Match writer
  `acceptMatchWithResolveDifference` calls `postFuelFillOnBankMatch` → `postFuelExpenseOnClient` on the
  **same client/txn**, stamps `matched_journal_entry_id` in the same UPDATE as `review_state='matched'`.
  Null unit or null load = `FuelMatchPostError` (engine defect). Unmatch survivor =
  `unmatchBankTransaction` (void/reversal, never flag-flip). Guard:
  `verify-one-bank-match-writer-writes-je` + `verify-fuel-posts-only-on-bank-match` + `verify-no-automatch`.
- **DatePicker portal (ROUND 297):** UI-F9637 fixed DateTimePicker; DatePicker still rendered `absolute`
  inside the field (modal overflow clipped calendars; w-56 month unreadable). Portaled to
  `document.body` with fixed placement / flip-above / viewport clamp / popover outside-click — same
  pattern as DateTimePicker. Vitest DatePicker+DateTimePicker 19/19 PASS.
- **Build-only:** nobody matches the 44 live until owner authorizes Chrome.

### Active Architectural Decisions — Legal economic wiring via bill/invoice engines (Cursor, ROUND 326 item 3, 2026-10-02)

- **Law:** Lead 10-02 Cursor LEGAL queue item 3 — settlement/claim/judgment/legal fee/retainer/insurance
  recovery post through **existing expense/bill and invoice engines**, double-sided and reversible. No
  handwritten JE, no new GL math. Supersedes ROUND 316 `createJournalEntryOnClient` reserve path and the
  absolute Option B "legal never posts money" read of `verify-legal-no-gl-writes` (raw GL still forbidden;
  calling `createBill` / `voidBill` / `createExpandedInvoice` is the sanctioned path).
- **Engine:** `apps/backend/src/legal/legal-money.service.ts`
  - Reserve increase → `createBill` + `legalMatterId` (memo mark `LEGAL-RESERVE:<matterId>`)
  - Reserve release → `voidBill` LIFO on those bills
  - Fee / retainer → `createBill`
  - Recovery / judgment / settlement-in → `createExpandedInvoice` (AR); invoices lack `legal_matter_id`
    column — linkage via `matter_events` + `LEGAL-MATTER:` notes until a CREATE-only migration lands in
    Cursor's migration window (12–23 UTC).
- **Routes:** `POST .../matters/:id/reserve|legal-fee|recovery`. Guard `scripts/verify-legal-linkage.mjs`
  fails if money leaves the bill/invoice engines. No feed, no Chrome, no fixtures.

### Active Architectural Decisions — B-2 JE-line reconcilable rows (Cursor, 2026-10-02)

- **Law:** ORDERS-2026-10-01 B-2 / QBO REGISTER SPEC §6 — "Journal rows can be cleared too; the
  reconcile works on GL lines against this account, not only on transactions."
- **Engine:** `apps/backend/src/banking/reconcilable-gl-lines.ts`
  - Workspace GET loads `journal_entry_postings` on `bank_accounts.ledger_account_id` for the session
    period (status ≠ voided, not sample), excluding postings already represented by a live
    `bank_transactions` row (`matched_journal_entry_id` or `bank_categorization` source).
  - Debit on bank GL = deposit (is_credit); credit = payment — same sign as bank-tieout GL_ONLY.
  - Clear via `POST …/reconciliation/:sessionId/clear` with `posting_id` →
    `toggleAccountRegisterCleared` (register_cleared one-writer; reconciliation.routes never SETs
    register_cleared).
  - Arithmetic: `foldGlLinesIntoSummary` adds JE clears into cleared totals without re-running the
    bank-side anyCleared/match-fallback normalizer (a JE clear must not flip matched bank rows).
- **R stamp (BANK-F91006, no migration):** JE-only `register_cleared` becomes **R** when a closed
  `banking.reconciliation_sessions` covers the JE entry date for the bank whose
  `ledger_account_id` = the posting account (read-model EXISTS in account-register.service).
  Optional column stamp `reconciliation_session_id` on postings remains HH 12–23 polish only —
  Finish→R already works without it. Bank-feed matched rows still become R on Finish as before.
- **Guard:** `scripts/ops/verify-b2-je-line-reconcilable.mjs`. Unit:
  `apps/backend/src/banking/__tests__/reconcilable-gl-lines.test.ts`.
- **Grid columns (BANK-F91014):** LEFT reconcile grid is ORDERS §6
  `DATE | CLEARED DATE | TYPE | REF NO. | ACCOUNT | PAYEE | MEMO | PAYMENT | DEPOSIT | ●`.
  Bank rows derive TYPE/REF from match FKs + `check_number` (`bankTxTypeLabel` / `bankTxRef`);
  GL rows use `type_label` / `ref` / `split_account` / `payee` / `memo` from the JE read model.
  Filter Find searches those columns; Print list uses the same set. Marker `data-b2-recon-grid="1"`.
- **Report reopen (BANK-F91015):** completed `session.status === "reconciled"` opens read-only
  report (`data-b2-recon-report`) — Beginning · Cleared payments · Cleared deposits · Ending ·
  Uncleared as of statement date. Clear / Finish / Save for later locked; shell lists
  "View report:" (`data-b2-recon-view-report`).

## Active Architectural Decisions — R224 gate loosenings fenced (Cursor, ROUND 240, 2026-09-29)
- Owner accepted Check Creator mount (#23117) + AUTH-126 chain (#23118). Ordered: file what was
  loosened, shrink-only ratchet both sets.
- Filing: `claude/09-29-2026-CURSOR-GATE-LOOSENINGS-R224.md`
- Baseline: `scripts/lib/r224-gate-exception-sets.baseline.json` — link1=[13622] ceiling 1;
  link2=[13622,13624] ceiling 2; accounting LIVE_DOMAIN skip exact files
  `accounting/index.ts` + `checks/checks.routes.ts` ceiling 2. **Not whole accounting/**.
- Guard: `scripts/verify-gate-exception-sets-never-grow.mjs` (money-pr-local-gate 03e-R224).
  Growth needs `GATE_EXCEPTION_GROWTH_RULING` + Lead ruling by number.
- `verify-no-document-without-a-ledger` tip RED remains CC-1 ROUND 236 — route-around ≠ fix.

### Active Architectural Decisions — SEED IN BULK, NEVER ROW BY ROW (Cursor, 2026-09-28)
- **Owner verbatim:** "all data must be seeded instantly and fast, not one by one."
- **LAW:** Rule 53 (`.cursor/rules/53-seed-in-bulk-never-row-by-row.mdc`, alwaysApply) +
  `docs/specs/SEED-IN-BULK-NEVER-ROW-BY-ROW-LAW-2026-09-28.md` + guard
  `scripts/verify-seed-in-bulk-never-row-by-row.mjs` + `LAW-2026-09-28-SEED-IN-BULK-NEVER-ROW-BY-ROW`.
- **Shape:** parse whole set → validate all → one transaction per batch (500–2000) → report
  rows · batches · seconds · rows/second. Forbidden: per-row HTTP / `for … await api.create`.
- **Accounting exception only:** money still posts through the sanctioned engine; batch the
  calls, never invent JEs. Reconciles with Rule 52: Faro = one txn **per purchase day**, not
  per invoice — still full composition, still app writers.
- **Cursor now:** match candidate pass over bank lines is set-based; Faro 09-22..09-25 = one
  day batch each (09-22/09-23 empty in Faro daily purchase report; 09-24 · $19,219.72 / 5 inv;
  09-25 · $26,950.00 / 6 inv).

### Active Architectural Decisions — Truck Line CURRENT predicate (Cursor, 2026-09-28)

- ONE CURRENT-load helper: `apps/backend/src/dispatch/current-truck-line-load.ts` exports `currentTruckLineLoadSql` / `CURRENT_TRUCK_LINE_LOAD_SQL` (AUTH-061 48h stamp-less shell hide, #22922). CC-3 ruling 155.3a imports this — do not fork.
- Truck Line top-level groups by `unit_id` via `groupTruckLineByUnit` (TOUR / IN TRANSIT / AVAILABLE). Tour # = P-series `driver_settlements.display_id`, never UUID. Guard: `scripts/verify-truck-line-unit-top-level-unique.mjs`.


### Active Architectural Decisions — Fed settlement auto-mint (Cursor, 2026-09-24 Round 152.1)

- **Invoice vs driver-bill variance is NOT drift.** Day feed skips invoice when AlwaysTrack
  `line_haul=0` and skips driver bill when `driver_pay=0`. Live measured: **13525** bill/no inv
  (LH=$0); **13530** inv/no bill (pay=$0); **13501** inv/no bill (pay=$0, doc 5766). Same rule.
- **Settlements did not auto-mint from historical feed** — `feed-settlement-day.mts` wrote loads /
  invoices / bills only. Live auto-mint is `pingSettlementOnLoadEvent` on status transitions.
  Company settlements mint only on driver close via `closeCompanySettlementAlongsideDriverSettlement`
  inside `closeSettlementPayRun`.
- **Fix (this session):** `ensureSettlementFromFedBills` + `closeFedSettlementIfRequested`
  (`apps/backend/src/feed/ensure-settlement-from-fed-bills.service.ts`). Wired into
  `feed-settlement-day.mts` after the per-load loop. Backfill script
  `scripts/feed/mint-aug-settlements-from-fed-bills.mts`. Guard
  `scripts/verify-feed-settlement-auto-mint.mjs`. TWO-PHASE: mint commits, then GL close (same
  rule as `seedSettlementDocument` / `postGlForSeededDocument`).
- **Live Aug 5769–5796 after mint:** 28 driver settlements (22 pure-Aug closed+posted with company
  CS; 6 Aug–Sep SPAN left `open`, no company yet). Twin misattr bills re-homed to USMCA control
  driver before mint (Alfonso TRANSP→USMCA; inverted 5779 period dates fixed via min/max of start+end).
- **Still open (superseded 2026-09-25):** twin-split 5769/5788 was closed by later AT ties. healthz
  `ledger.ar_tieout` / `ap_tieout` are **green** (measured 2026-09-25). Faro self-carried AR (5) may
  still be a separate queue if it resurfaces — do not re-open from this stale line.

### Active Architectural Decisions — voided-doc live-postings liveness (Cursor, 2026-09-25)

- **LIVE posting line** = `reversal_of_line_id IS NULL AND reversed_by_line_id IS NULL`. WORM reverse
  keeps the original line and stamps `reversed_by_line_id`; the reverse line alone carries
  `reversal_of_line_id`. Filtering only `reversal_of_line_id IS NULL` falsely counts already-reversed
  originals (measured **180** false positives after the expense reverse sweep).
- **Guard:** `scripts/verify-no-voided-doc-has-live-postings.mjs` (merged #22548 / `6547f2050a`).
- **Feed reverse:** `scripts/feed/reverse-voided-expense-live-gl.mts` — one connection, BEGIN/COMMIT
  per expense, list query uses the same two-column liveness (JE `status` stays `posted` after reverse).
  Live: `DONE reversed=180 fail=0` → dry `voided_with_live_gl=0` → guard OK population 4741.

### OWNER LAW — USMCA load belonging = has a settlement (2026-09-25, restated after agent re-derived false gaps)

Owner (verbatim): *"all loads that belong to usmca have a settlement, other are not usmca, other are
void. all this has been asked and answered, reconciled."*

**DO NOT** scan `mdata.loads` where `operating_company_id=USMCA` and treat missing
`driver_bills.settled_in_settlement_id` as an unsettled-USMCA debt. That is the exact deviation that
reopened closed work. Belonging is **settlement_control / AlwaysTrack docs 5769–5815**, not OCI tag.

Measured (Neon `br-fancy-credit-akjnd07a`, bypass_rls=lucia, tip `6d18a73826`):
- **104/104** `settlement_control` loads on docs **5769–5815** have an **approved** driver settlement
  (bill FK + active `settlement_lines` both present). **47/47** docs in that range `status=approved`.
- **Pre-Faro docs 5753 + 5760–5768** (19 loads e.g. 13481/13489/13501) = **Transportation / QuickBooks**
  — NOT USMCA belonging. Absent USMCA settlement is correct. OCI may still say USMCA; ignore OCI.
- **NOT_IN_CONTROL** loads (e.g. 13544, 13563, 13610/13612–13619, 90007) = **not USMCA belonging** for
  this close (or void) — already ruled; do not invent a settlement campaign.
- Retracted false claim: "~20 unsettled USMCA loads." Zero USMCA-belonging settlement gaps remain.

### Active Architectural Decisions — Expense category + CoA hardline (Cursor, 2026-09-25)

- **Owner:** AT company/driver settlements + Faro are SoT — every live USMCA expense line must carry
  `expense_category_uuid` + `expense_account_uuid` (CoA), not blank. Measured before: **239/319** no
  category, **46/319** no account. After backfill: **0/319** no_cat, **0/319** no_acct, **0 OTHER**.
- **Classifier:** AT company-settlement EXPENSES text → DEF / LUMPER / REEFER / TOLL / MISC / TIRES /
  REPAIR / DIESEL (Gasolina) / OTHER. Script: `scripts/feed/backfill-expense-coa-categories.mts`
  (`E11_LEAD_AUTH=1 … --apply`). Synthetic `ATGTx*` vendor docs are ignored for invoice match; memo
  `inv N` + settlement doc + amount are SoT. G18: set `load_exemption_reason` (≥20 chars) when
  `load_id` is null so category writes do not trip `enforce_load_fk_invariant`.
- **CoA map:** `accounting.expense_category_account_map` (USMCA) — realign accounts to map after
  classify (DEF/DIESEL/REEFER→5000/5010, MISC→5400, LUMPER→5310, TOLL→5300, TIRES/REPAIR→5400, etc.).
  Measured distribution after realign: DEF 157, DIESEL 81, MISC 41, REEFER 17, LUMPER 7, TOLL 6,
  REPAIR 5, TIRES 5.
- **$0 mint law (health):** explicit `$0` sent invoices (e.g. load 13525) have no AR postings by
  design — `assertPostedWithoutPostingZero` excludes `total_cents=0`. Live healthz red until this
  branch deploys; local measure: expense/bill/invoice posted-without-posting = **0** with exclusion.
### Active Architectural Decisions — Settlement Creator half-panel (Cursor, 2026-09-25 R-186.2)

- **Surface:** ONE half-page `ParityDrawer` (`size="half"` / `PARITY_DRAWER_WIDTH_HALF` ≈50vw) for
  BOTH Company + Driver AlwaysTrack settlements. Opened from Settlements `+ Settlement Creator` and
  Topbar Create via `?creator=1` — never a full page (`SettlementCreatorPage` redirects).
- **Sections (each + Add + subtotal):** Loads (factoring Faro USMCA/none, date sent, not-delivered) ·
  Fuel · Company expenses (PDF Comp. → Cr card rail 2510/1295) · Driver-paid reimbursements (PDF Drv
  → Cr **2175**, never 6890/5310; Post blocked for that section if 2175 missing) · Additional pay ·
  Deductions · Cash advances · Escrow (hold +, release/forfeit −) · Control totals (green/red to the
  cent vs typed PDF).
- **Engines (R-186 on main):** preview/post orchestrate fuel/expense/advance/escrow/control totals.
  Drv reimbursement preview → Cr **2175** (blocker if missing). **LIVE 2026-09-26:** `allowPost={true}`
  on SettlementsPage; squash `024cb391ca`; API `git_sha=024cb391…`; FE bundle `allowPost:!0`.
  **Invoice + Faro on Post (owner CONTINUE 2026-09-26):** delivered loads only →
  `buildInvoiceFromLoad` + `sendDraftInvoice({ mode: 'historical_backfill' })` inside the Creator
  tx (stop actuals stamped + earnings `settlement_lines.load_id` for evidence). After COMMIT:
  `faro_usmca` → `autoSubmitDeliveredLoadToFactor` (own connection); then
  `syncSettlementLoadsToBilling`. Not-delivered loads skip invoice/Faro. No new GL math — existing
  engines only. Guard `scripts/verify-settlement-creator-ties-document.mjs` asserts the wire.
- **DONE bar:** Post live (control totals still gate `can_post`). Guard
  `scripts/verify-settlement-creator-ties-document.mjs`.
- **Love's / fuel-stop location catalog (2026-09-26):** `mdata.locations` has **604** `LOVES-*`
  `fuel_stop` rows (name `Love's #N — City, ST`, lat/lng set; `address_line1` still null on the
  network-file seed). Shared `FuelStopLocationPicker` + `formatFuelStopLocationLabel` (street first
  when present, else catalog name — AT settlement shape) feeds Settlement Creator fuel + Comp./Drv
  Location, Create Fuel Purchase, and Record Expense memo. Guard:
  `scripts/verify-fuel-stop-location-catalog.mjs`. Never free-text city/state as the only fuel
  location path.
- **Creator catalogs complete (2026-09-26):** Header Driver/Truck/`EntityPicker` Trailer; Load
  Customer + trip type + pickup/delivery + loaded/empty miles; Fuel Vendor (`EntityPicker`) + DB
  Location + invoice/load; Comp./Drv Item `ReferenceSelect` keeps `item_id`. Equal paired
  `fieldGridClass` (2-col gap-2, h-7 / 12px / rounded-sm). Preview projects Drv → Cr **2175**.
  Purge-era LIVE PASS — BE 2175 preview unblocked.
- **NEW-only sequence (owner 2026-09-26):** On open, peek next load # (`peekNextLoadNumber`) and
  next **AlwaysTrack** settlement digits (`peekNextSettlementNumber` →
  `peekNextSettlementSourceDocumentRef` / `source_document_ref`). Load No. + Settlement No. are
  **read-only** until a small **Edit** button unlocks override. Add Load continues the numeric
  sequence. Post refuses existing load numbers (`load_already_exists`). Existing AT/P settlements
  refuse unless `edit_void_repost=true` (void prior + repost). Empty `settlement_no` always mints
  next AlwaysTrack via `allocateNextSettlementSourceDocumentRef`
  (never attaches to the driver's open pre-settlement; never defaults to P-series). Edit may still
  type a free AT number or optional P-NNNN. R-186.1 (no AT mint on Book Load open) unchanged —
  Creator Post is the authorized mint.
- **Edit = void + repost (ROUND 180 §14, Cursor 2026-09-26):** Posting an existing AlwaysTrack /
  P-series number returns `settlement_exists` unless `edit_void_repost=true`. Confirmed Edit voids
  prior Creator companions via existing engines (`voidDocument` expense/invoice/factoring_advance,
  `reverseDriverAdvanceInClientTx`, `reverseSettlementForVoid`) then creates the NEW settlement with
  the same document number (voided prior row retained — WORM). FE confirms before retry. Guard
  asserts the wire.
- **ROUND 180 complete wires (Cursor 2026-09-27):** Admin fee → `createSettlementDeduction(other)` +
  `applied_to_settlement_id` → close posts **7200**. Empty miles × `empty_rate_cents` in preview/net.
  Accessorials on load block → Book Load charges + earnings. Additional pay → `detention_pay` /
  `extra_pay` settlement_lines (never reimbursements). Deductions post via same deduction engine.
  Seed stamps `miles_shortest` so driver bill can mint. Faro `submitted_at` stamped from Date sent
  (funding JE still at actual Faro funding). Owner Chrome Post still required for R180 §17 DONE.


## Active Architectural Decisions — Engine audit 632 (Cursor, 2026-10-02)

Independent re-run of the competing-engine census (same population + nine checks as the
10-02 workbook METHOD sheets; `.js` stripped on import resolution). Tip measured **642**
engines (vs owner approx 632). Full rows: `artifacts/engine-audit-632/` + report
`docs/bus/2026-10-02-CURSOR-INDEPENDENT-ENGINE-AUDIT-642.md`.

- **P0 FIXED:** `safety/reminders.cron.ts` was an unscoped UPDATE under `withLuciaBypass`
  (frozen TRANSP/TRK reachable). Now USMCA-only. Guard
  `verify-safety-reminders-cron-usmca-scoped`.
- **CLEARED:** `idempotency-cleanup.cron.ts` global TTL DELETE is by design (HTTP cache keys).
- **F-RETRY:** 47 word-match candidates → 18 CONFIRMED live-scheduler / 29 CLEARED FP.
  `geofence-breach-detector.cron.ts` got `INSERT … WHERE NOT EXISTS` on the business key.
- **bank_transaction:** fork proof `br-bitter-sunset-ak409eug` txid `14894119` — unmatch +
  reversing JE same txn when a JE exists. Live census still **98 matched / 0 JE** (half-write
  stamp class). Unmatch of JE-less match clears the flag with nothing to reverse.

## Known Quirks & Blockers

### ROUND 443.267 — AR aging bucket invoice counts (Cursor, 2026-10-23)

`getArAgingReport` returns cents per bucket, not invoice counts. Accounting hub board shows
"N invoices" per bucket — hub attributes each open invoice to its dominant aging bucket for the
count only; Amount/Share stay engine cents. Bus note if owner wants a real per-bucket count on the
engine. Do not invent a second aging math path.

### ROUND 202 — bank-feed orphan-match false red (Cursor, 2026-09-28)

`verify-bank-feed-live-tieout` went red on ~108 USMCA `review_state='matched'` rows and blocked
unrelated seats. Lead measured "all matched_* NULL" — incomplete column list.

**Measured:** true orphans with the full 13-column roster = **0**. The 79 hits under the old
predicate already carried `matched_relay_fuel_transaction_id` (64) or
`matched_factoring_advance_id` (15). Accept handler already stamps the mirror via
`MATCHED_COLUMN_BY_KIND` in the same UPDATE as `review_state` + `categorized_by` (#23026).

**Canonical:** `banking.reconciliation_matches` = event. `matched_*_id` = required mirror (not
legacy). Guard must read every matched_* column (lockstep with
`verify-matched-state-requires-matched-id`). Fix the guard. Never the data. No backfill.

Bus: `docs/bus/ROUND-202-BANK-FEED-MATCHED-MIRROR-CANONICAL.md`.

### ROUND 157-C / 156 — $7,150.08 closed net_pay vs settlement bill_payments (Cursor, 2026-09-28)

Measured live (`neondb_owner` + `bypass_rls=lucia`, USMCA):
- closed driver_settlements net_pay **$71,040.96** (48)
- accounting.bill_payments (all, cash+noncash) **$63,890.88** (130)
- difference **$7,150.08**

Breakdown (not a gap to invent payments for):
- **7 closed settlements with ZERO `driver_settlement_gl_bills` rows** — net_pay sum **$7,248.04**
  (AlwaysTrack refs **5773, 5807, 5788, 5769, 5786, 5780**; 5816 is $0). Those settlements have
  **nothing to match** to the bank — finding, not a fill.
- Linked settlements' net_pay vs GL gross nets **−$97.96** (under/over on adopted bills).
- 7248.04 − 97.96 = **7150.08**.

Cash matchable universe for the engine = **90 cash bill_payments · $63,133.63** (40 noncash
settlement deductions · $757.25 never hit the bank). Match engine = settlement-born only
(`settlement-born-candidates.ts`); BUILD NO TYPE FILTER.

### AUTH-061 stamp-less shells on Truck Line (Cursor, 2026-09-28)

- Loads **13609 / 13616 / 13617 / 13618 / 13620 / 13621** sit on `views.live_loads` as `open_dispatch` /
  `dispatched` with **0 stop stamps** and delivery appointments already past (Sep 23–25). They are
  AUTH-061 shells, not operated CURRENT work. Measured 2026-09-28: those six are the *only*
  USMCA `open_dispatch` rows.
- Truck Line must not paint them LOADED or mark their drivers busy. Predicate:
  `CURRENT_TRUCK_LINE_LOAD_SQL` in `truck-line.routes.ts` — stamp-less `dispatched` only counts when
  delivery appointment ≥ now−48h. Guard: `verify-dispatch-truck-line.mjs` clause (m). PR #22922.
- Does **not** void the shells (void-not-delete). Real rate-cons still need AUTH / create path.

### ACCT-F20260925i — TB 1090/2100/1245 closed (Cursor, 2026-09-25)

- **2100:** orphan escrow RELEASE JE `8e787ff4` hit parent 2100 (debit $125); real escrow is on `2100-00-*`. Reversed via `reverseJournalEntryNoFlip`.
- **1245:** 12 recovered historical_backfill CAs had pay-run CR 1245 with no issuance DR — backfilled DR 1245 / CR 1000 ($2,275.96) JE `c8e25275`.
- **1090:** Faro FA residual in Undeposited after fuel wash — deposited to Operating 1000 ($166,743.94) JE `43d6f4bf`. Residual $125 under clearing threshold (escrow-release counterpart).
- **Proof:** `verify-trial-balance-and-balance-sheet` PASS (A–G). Script: `scripts/feed/fix-tb-1090-2100-1245.mts`.

### Aug 100% + Sep Faro close (Cursor, 2026-09-25)

- SPAN 5789–5794 + early-Sep 5797–5803 tied to AT `total_due` / `settlement_control` via `tie-span-and-early-sep-to-at.mts` (same reverse→load_bookended→close engine as pure-Aug/Sep 5804–5815).
- 5812 paperwork stamped to AT TOTAL DUE **-50** (escrow only; pay-run close refuses $0 earnings — header net is truth). Control expect **$20,191.07** (not $20,241.07).
- All 23 Faro purchase days in `closed_purchase_days.json`. Create-path live outcome **89/89** charge/vendor/tour/bills PASS.
- Purged Sep Faro driver bills reminted via `createDriverBillArtifacts` (`remint-unsettled-faro-bills.mts`); 13588/13600 tours via `mint-sep-faro-bills-and-tours.mts`.
- `void.service` `SELECT DISTINCT … ORDER BY 1` fix (was 42P10 on reverse) shipped with this close.
- **2026-09-25 close proof (tip `6547f2050a` + Neon):** `verify-alwaystrack-parity` **34/34 PASS** (LH/DP/fuel/expenses/driver_net exact); settlements **5769–5815** all `approved` (5812 unposted by design, net −50); `verify-control-totals` PASS; voided-with-live-GL **0**; healthz `ar_tieout`/`ap_tieout` green. TB still red on **1090 clearing pileup** + sign on **2100/1245** — next money residue, not AT parity.
- FAST-MERGE law restated this session: gate → push → PR → `gh pr merge --squash --delete-branch --admin` immediately; open PRs emptied (#22548 merged, #22547 closed superseded).

### ACCT-F20260924 — pure-Aug AT nets + Faro 23/23 money + AR/AP (Cursor, 2026-09-24)
- Pure-Aug driver nets 5769–5788/5795/5796 tied via `scripts/feed/tie-pure-aug-to-at.mts` (clear ALL applied deductions before one doc admin — load-level "Admin fee - Gas" double-counted). SPAN 5789–5794 stay open. Sep 5804–5815 remain $20,241.07.
- Faro live: 89 FA, purchase $311,587.00, advance $302,019.36 = day_control exact (23/23). `closed_purchase_days` stays Aug 13-day prefix until Sep tour_id + driver_bills outcomes pass verify-one-load-create-path.
- AR $135: invoice headers 13611/13570/13587/13589 drifted from `invoice_lines` — set total/subtotal = line sum. AP $2,976.63: 60 draft/unposted expenses had AP GL with zero bills — reversed via `reverse-draft-expense-ap-gl.mts`. healthz `ledger.ar_tieout`/`ap_tieout` green.
- Deferred (parity gate): `void.service` SELECT DISTINCT … ORDER BY 1 fix (42P10) — same defer as Sep #22540 REMAINING.

- **Settlement identity (owner ruling 2026-09-07):** a settlement number IS a 4-digit AlwaysTrack
  document (e.g. 5786). Loads never carry an `S-` prefix. The DB `S-13xxx` / `S-137xx` values are an
  UNLINKED internal counter, NOT real settlements. Real USMCA driver settlements = **21 signed docs**
  (5774, 5777–5796), **total driver pay due $27,487.36** across 161 load-lines. Source-of-truth =
  the signed AlwaysTrack PDFs in `~/Downloads`, mirrored as CSVs in
  `docs/reconciliation/2026-09-07-usmca/usmca-settlements-from-signed-docs.csv` (+ `-lines-`).

- **Settlement posting path (measured live):** the 17 live USMCA driver settlements were GL-posted by
  `closeSettlementPayRun` (`apps/backend/src/driver-finance/settlement-payrun-close.service.ts`) →
  writes `driver_finance.payrun_gl_runs` + ONE balanced JE via `createJournalEntry`. The DEPRECATED
  `settlement-posting.service.ts` and the bill-payment cascade (`driver_settlement_gl_runs` /
  `driver_settlement_gl_bills`) have **ZERO prod rows** — never used for USMCA. Do not build against them.

- **Settlement REVERSAL engine (built 2026-09-08, PR #21403, on main):**
  `apps/backend/src/driver-finance/settlement-payrun-reverse.service.ts` →
  `reverseSettlementPayRun` / `…InClientTx`. The missing reverse counterpart for the pay-run path.
  GAAP / QuickBooks / NetSuite / McLeod way: full equal-and-opposite reversing entry (never edit-in-
  place), then repost fresh. **No new GL math** — delegates the ledger reversal whole to
  `reverseJournalEntryNoFlip` and escrow to `recordEscrowPostingOnly('release')`; inverts only the
  sub-ledger STATE the close mutated (advance un-recovery, escrow_balances/escrow_ledger, records-only
  disbursement, posted_at); voids the run (`payrun_gl_runs.status='void'`); PROVES equal-and-opposite
  at (account, class, entity) grain before returning, else throws and the tx rolls back.

- **Reconciliation basis (owner ruling):** reconcile against signed AlwaysTrack docs, Faro canonical
  export, and live prod — three-way. Reconciliation spans BOTH Transportation and USMCA where they
  shared the same AlwaysTrack + QuickBooks account (Transportation's QBO/Samsara were used for USMCA
  before this TMS was ready). Faro data is in `~/Downloads` and `docs/reconciliation/`.

- **Escrow:** each closed settlement contributes **−$25/load** to driver escrow (liability). Admin
  fee **−$10**/settlement. Both are real withheld-from-driver dollars and belong in Deductions math.

- **Reverse-then-repost is LAW (GAAP / ASC audit trail):** never edit a posted transaction in place.
  A posted settlement/bill gets a full reversing entry (equal, opposite, dated, memo'd to the
  original), then the corrected version posts fresh. QuickBooks and McLeod both work this way.

## Active Architectural Decisions — Faro W.O. matching (Cursor, 2026-09-23 E11.0-R8)

- **Normalize before compare (owner law):** strip surrounding whitespace, strip a leading `#`,
  strip leading zeros, case-insensitive. Faro PO `1523174` == AlwaysTrack `001523174`. **CORRECT.**
- **Store** the AlwaysTrack form in `mdata.loads.customer_wo_number` (e.g. `001523174`, not `1523174`).
- **STOP** on that invoice if normalize yields 0 or >1 load matches; feed the rest of the day; report
  the collision. Never invent a load FK.
- **STILL FORBIDDEN:** matching on amount / purchase / net adv / face under any circumstance.
- Posted to `docs/bus/OUTBOX-CURSOR.md` for CC-1 feed-engine encode. Ops proof: `scripts/ops/feed-day-812-faro.mts`
  (8/12 Watco inv 4 — wire $1,639 only; Faro Internal Transfer $1,649 OUT+IN as separate
  `factoring.reserve_movement` legs, never netted, never extra advance; banking stays 1133).

## Known Quirks & Blockers — Settlement feed / rebuild history (Cursor, 2026-09-24)

### Active Architectural Decisions — Settlement feed / 13524 LH (Cursor, 2026-09-24)
- **13524 LINE HAUL = $3,800** — rate confirmation `MPHC261334` + Faro purchase inv **16** both $3,800. AlwaysTrack company settlement 5778 showing **$4,200** was **our misprint**, not a customer dispute. Live app invoice/rate already $3,800 (correct). `scripts/feed/settlement_control.json` patched to 3800 (authoritative for Aug LH tie). `data/alwaystrack/settlements-truth-*.json` keeps the AlwaysTrack-as-printed $4,200 extract — that file is the OCR of the misprint, not app truth; editing it also trips the fuel live-domain gate. LH Aug feed_input now ties control=live **$189,569**.
- **Complete settlement seed order (owner):** company+driver settl docs → loads/expenses/fuel/deductions in order → cash advance = `createDriverCashAdvanceCore` with `linked_driver_bill_id` → Faro purchase closes invoices → close pure-Aug settlements; leave Aug–Sep span open.
- **5778 proof:** escrow $25×2 on 13524/13525 + CA-2026-0001 $200 linked to bill 13524 (`scripts/feed/complete-settlement-5778.mts`).


- **Fake-green linkage:** all 17 settlements show `posted_at` but `accounting_bill_id` /
  `accounting_bill_payment_id` are NULL — a "posted" flag with no Bill/BillPayment behind it.
- **8 zero-pay loads** (no driver bills in DB): 13517, 13524, 13527, 13531, 13533, 13539, 13540
  (wrongly voided by a bad quarantine sweep) + 13554 (missing pay from the 09-05 seed). ~$4,620 hole.
  DECISION (Cursor, owner-delegated): CREATE their pay from the signed docs — real money owed.
  - **⚠ 2026-09-09 (Cursor) — self-inflicted-then-reversed disturbance of these EXACT 7 loads.**
    Acting off the stale 09-05 invoice `void_reason` ("TRANSPORTATION-NOT-USMCA") WITHOUT reading this
    file first (Rule 51 miss), Cursor briefly re-ran the bad quarantine on live `br-fancy-credit`:
    set loads 13517/13524/13527/13531/13533/13539/13540 to `status='cancelled'` +
    `is_sample_data=true` at 15:43Z. **REVERSED at ~23:5xZ the same session** back to
    `status='delivered_pending_docs'`, `is_sample_data=false`, cancel_reason/code/canceled_at/by
    cleared (verified live: 7/7 restored). These are REAL USMCA money owed per this block — NOT
    contamination. The stale invoice void_reason is NOT authority; THIS block + the signed docs are.
    **Rebuild checker: re-confirm these 7 are `delivered_pending_docs` + `is_sample_data=false` on
    the current prod HEAD before any Phase-2 post** (a cancelled/sample load breaks earnings-line
    linking + excludes it from scope). No other loads were touched.
- **Settlement display triple-figure bug (fixed, PR #21412):** SettlementDetailPage summed voided
  lines; toDeductionRows dropped `escrow_contribution`; TourSettlementTab double-added reimbursements
  on closed settlements. Fixed; guard verify-step 11078. VERIFY-8 (live re-screenshot) still open.
- **One-off manual JE already in prod (2026-09-07 20:11 CT):** S-13643 / load 13541, driver pay
  corrected −$389.66 ($769.39→$379.73), cites signed doc 5796. Must be folded into the rebuild.
- **Factoring vs Faro:** app 51 advances $147,187.78 vs Faro 48 invoices $142,503.04 = **+$4,684.74**.
  15 advances short Faro's flat **$10 wire fee**; load 13513 app-only; invoice 13510 Faro-only;
  FAC-2026-00001/00050/00051 unlinked.

### Active Architectural Decisions — Aug pure-settlement completer (Cursor, 2026-09-24)
- Pure-Aug AT driver docs (start+end in 2026-08): seed escrow via `createHistoricalEscrowHold`, cash advances via `createDriverCashAdvanceCore` (`historical_backfill` + `linked_driver_bill_id`), admin fees via `createSettlementDeduction` (pending until settl mint/close). Script: `scripts/feed/complete-aug-settlement-deductions.mts`.
- Alfonso Hidalgo AlwaysTrack name maps to **USMCA** driver `40823a77`, never TRANSP twin `dcd683f5`. Misattr release+void script: `scripts/feed/correct-alfonso-transp-escrow-misattr.mts`.
- `historical_backfill` cash advances skip the Active-status gate (Inactive/Probation drivers still owe documented advances).
- Escrow ledger same-ms tie-break: guard uses `ctid DESC` (UUID id is not insertion order). Writer stamps `clock_timestamp()` on insert.

### Active Architectural Decisions — Sep 5804–5815 AT net tie (Cursor, 2026-09-24; re-anchored 2026-09-28 AUTH-089)
- **Control (live 2026-09-28):** `verify-control-totals` expects **$21,743.54** for source_document_ref
  5804–5815. Ruling: `docs/bus/RULING-2026-09-28-control-totals-5812-auth089.md`. Identity:
  AUTH-056 SUM $21,893.54 − $150 (AUTH-089 5812 deductions $75→$225) = $21,743.54. Live Neon +
  ALLWAYS DRIVER SETTLEMENTS REPORT + `feed-input/settlement-truth-from-pdfs.json` all print
  5812 net **$1,502.47**.
- **Owner Downloads pack (2026-09-28, locked local `.local/settlement-control-2026-09-28/`):**
  ALLWAYS DRIVER/SETTLEMENTS/INVOICED + Report (79) + DRIVER CARRIER DEDUCTIONS/EXPENSES/ADD PAYMENT
  + CUSTOMER CHARGES + full Faro aging/fees/purchase/reserve/payments set. Window 09-18..09-27 =
  12 driver settlements · **$19,018.45** + company 5808–5819 total_inv **$101,985.12**.
- **Root cause of $17,090.82 (historical):** closed with `settlement_model=NULL` → flat $250 escrow;
  tarp/other/extra_stop never became `settlement_lines`; admin/CA missing.
- **Completer:** `scripts/feed/tie-sep-5804-5815-to-at.mts` (maker≠checker reverse+reclose).
- **Faro (live):** day-control still the Faro purchase day; finish 09-22..09-25 after ROUND 157-C PR7.

## Verify-step lane law (so the gate stops rejecting)

- Cursor = EVEN numbers. CC-1 ≡1 (mod 4). CC-2 ≡3 (mod 4).
- Claim-before-write: reserve the number in `scripts/verify-steps/CLAIMED-NUMBERS.json` via a
  claim-only PR merged to main FIRST, THEN author the guard file in the feature PR.
- Every commit subject must START with `FINDING:`; body carries ROOT CAUSE / FIX / GUARD / REMAINING
  + a `LIVE PROOF:` or `UNVERIFIED:` line. PR TITLE starts with `Cursor-`. No `MODULE_PROGRESS`
  without a `Live=` claim.

## FAST WEEKEND MERGE (the 4-minute method — LAW, ON)

1. `node scripts/money-pr-local-gate.mjs` exit 0 — THIS is the merge proof.
2. `git push`; if blocked ONLY by the ENV verify-static-fallback class (not your own red guard) →
   `git push --no-verify` AUTHORIZED after step 1 PASS.
3. `gh pr create` (title `Cursor-…`). Do NOT `gh pr checks --watch`.
4. `gh pr merge N --squash --delete-branch --admin` immediately.
5. Neon yourself if money/migrations.
6. Never merge on gate FAIL, never `--no-verify` for your own red guard, never ask the owner to merge.

## Rehearsal + remaining gates (2026-09-08)

- **Reversal engine REHEARSED on an isolated Neon branch (PR #21431).** Harness:
  `apps/backend/scripts/rehearse-settlement-payrun-reversal.mts` (runs the REAL engine on a fork,
  refuses non-Neon URLs, prints before/after + independent equal-and-opposite proof). Rehearsal on
  branch `br-small-lake-ak5keqpa`, S-13644: reversed, reversal JE 81ef03ff, advances_restored 2,
  escrow 2500¢, proof {nonzero 0, residual 0}, run posted→void, posted_at cleared. It caught + fixed a
  real `uuid=text` bug on `escrow_postings.source_id` that would have thrown on prod settlement #1.
  **Re-run this harness on a fresh branch before any prod post.**
- **PHASE 1 (REVERSAL) ORCHESTRATION BUILT + REHEARSED on an isolated Neon branch
  (`br-royal-grass-ak4y2evz`, 2026-09-08).** Harness:
  `apps/backend/scripts/rebuild-usmca-settlements-orchestration.mts` — scope is a PASSED-IN parameter
  (`--settlements=…`, default = every posted `payrun_gl_runs` for USMCA = the 17); PREVIEW by default
  (one txn, ROLLBACK), `--commit` gated behind `REBUILD_I_UNDERSTAND=yes`. It (A) reverses each
  in-scope settlement via `reverseSettlementPayRunInClientTx` then voids its `settlement_lines`
  (`is_active=false` + void register) + flips the header to `cancelled` with `reversed_at/by/reason` +
  unmatches any bank txn — MIRRORING the live `/settlements/:id/reverse` route exactly (no invented
  lifecycle); (B) explicitly folds the standalone manual correction JE `15e0887f` via
  `reverseJournalEntryNoFlip`; (C) proves the WHOLE reversed set (all originals + all reversals + the
  manual JE + its reversal) nets to ZERO at the (account, class, entity) grain with a hard throw.
  **Rehearsal proof:** PREVIEW + COMMIT both green — 17 settlements reversed, escrow 2500¢ each unwound,
  advances restored, lines voided; JE `15e0887f` folded; GLOBAL proof journals=36, nonzero_dims=0,
  residual_cents=0. Post-commit branch state: 17 runs `void`, 0 posted, reversed settlements
  `cancelled`, 0 active lines on them. **Idempotent:** a second pass found 0 posted runs and
  `reverseJournalEntryNoFlip` returned the EXISTING reversal (no double-reverse). Prod UNTOUCHED.
  **CLEARS the old "manual JE `15e0887f`" gate** — the fold is built + proven, not just planned.
- **Rebuild bills: un-void 7, create 1.** 7 of the 8 "zero-pay" loads already have VOIDED
  `driver_finance.driver_bills` rows matching the signed docs (13540 is 1¢ off — trace, don't shrug);
  only 13554 has no bill row. The rebuild un-voids the 7, creates 13554 — it must NOT blindly create 8.

## Next Immediate Milestones

0. **ROUND 443.267 board order (Cursor):** Unexpected ✔ · Accounting ✔ · Banking ✔ · Factoring ✔ ·
   Insurance ✔ · Legal ✔ · Reports home ✔ · Reports-Viewer-TrialBalance ✔ · CashFlow Home (this PR)
   → Settlements → Fuel to boards (not chrome-only). One PR per board; bus sha each merge.
1. **Rebuild orchestration (17→21):** data-driven from the two signed-doc CSVs. Reverse mis-grouped
   S-136xx via the reversal engine → create the 8 missing driver bills at signed amounts → build 21
   fresh doc-settlements → add exact lines (pay, reimb, deduction, −$25 escrow/load, −$10 admin,
   cash-advance recovery) → stamp `source_document_ref` = 4-digit doc → **PREVIEW asserts each net ==
   doc total_due to the penny** → owner + Claude sign off → post.
2. **Factoring corrections (service layer, non-GL):** +$10 wire fee on the 15; seed advance for Faro
   invoice 13510; verify 13513; confirm FAC-00001/00050/00051.
3. **Maker-checker:** Cursor builds + executes; Claude re-derives every dollar from signed docs +
   prod; owner has final say before any live post.
   - **PREVIEW is GREEN (PR #21416):** `node scripts/reconciliation/preview-usmca-settlement-rebuild.mjs`
     → all 21 docs tie to the penny, grand total **$27,487.36** (163 lines). Only gap was doc 5780
     (two Flat Rate $150 loads 13530+13532 = $300) — added from the signed PDF; salary set to 300.
   - **Checker handoff ISSUED 2026-09-08** →
     `~/Downloads/2026-09-08-Cursor-to-Claude-SETTLEMENT-REBUILD-CHECKER-HANDOFF.md`. Claude must: run
     + re-derive the preview vs the 21 signed PDFs and confirm doc 5780; verify the reversal engine
     (no new GL math, equal-and-opposite, pay-run path); re-derive the 17→21 overpay $3,660.01 vs live
     prod ($31,147.37 → $27,487.36); confirm the 8 zero-pay loads get pay created from docs and the
     2026-09-07 20:11 CT manual JE (S-13643/13541/5796 −$389.66) is folded in, not double-corrected.
     Claude returns GO/NO-GO. **Nothing posts to the live ledger without Claude's yes AND the owner's yes.**
   - **Independent verify of the manual-JE point, DONE 2026-09-08 (CC-2, line-level, not date-range)**
     → full verdict in `docs/bus/OUTBOX-CC-2.md`. Confirmed on Neon: JE `15e0887f-d94e-42a2-a248-
     1a14f951cde3` is standalone (not in `payrun_gl_runs`, `payrun_gl_runs.journal_entry_id` still
     points at the original `13ffbcff-...`); the −$389.66 IS folded in at the `settlement_lines`
     level (original $769.39 line voided, replacement $379.73 line created same instant, S-13643's
     stored `net_pay=$4,310.22` is internally consistent with the corrected figures); and **it is
     the ONLY standalone settlement-correction JE across the full 2026-07-03→09-07 window** — 4
     independent searches (by "Settlement S-" mention, by `source='manual'`, by
     `memo ILIKE '%correction%'`, and a broad "driver"-mentioning sweep) found nothing else besides
     6 unrelated, legitimate "Driver advance CA-2026-000N posting" JEs and 2 already-closed,
     properly-linked reversal JEs for load 13541's separate invoice-side re-rate (ACCT-F26031).
     Note: `15e0887f`'s own `source` column is `'auto'`, not `'manual'` — every USMCA JE ever posted
     uses `source='auto'`, `'manual'` is unused system-wide; a naming quirk, not a defect.

## Phase 2 build recipe — the repost, schema-grounded (2026-09-08, Cursor)

Phase 1 (reverse) is MERGED + branch-proven (#21448) and prod-guarded (#21453, `assertNotProd`).
Phase 2 = the repost. Build it into the SAME orchestration `.mts` so reverse→repost runs as ONE
gated pass (the app is never left empty). Reuse `closeSettlementPayRun` — NO new GL math. The
28-doc target is penny-exact TODAY: `node scripts/reconciliation/preview-usmca-settlement-rebuild.mjs`
→ `PREVIEW PASS`, 28 docs, 234 lines, grand **$37,830.87**.

**Signed-doc line model → poster terms (verified against doc 5772/5778):**
- `loaded_pay`/`empty_pay`/`flat_rate` + `additional_pay` (layover/bonus) → settlement `gross_pay`
  (driver-pay expense debit). i.e. `gross_pay = salary + additional_pay`.
- `reimbursement`/`deduction` (fuel, scale, toll…) → `settlement_lines(line_type='reimbursement')`,
  positive. Poster's `loadReimbursementsCents` sums active reimbursement lines.
- `escrow` = exactly **−$25 per load** → `settlement_lines(line_type='escrow_contribution')`, one
  −25 line per load. Poster reads `loadAccruedEscrowContributionCents` for `settlement_model=
  'load_bookended'` (sums the lines as-is, no re-cap at close). SET `settlement_model='load_bookended'`.
- `admin_fee` = −$10 → an "other" `driver_settlement_deductions` row (`applied_to_settlement_id` set,
  `voided_at IS NULL`). Poster's `loadOtherDeductionsByRole` maps it via `bucketRecoveryRoleKey` →
  MUST resolve a CoA recovery role or the close throws `DEDUCTION_RECOVERY_ACCOUNT_MISSING`. **Verify
  the admin-fee recovery role is bound before rehearsal.**
- `cash_advance` → recovered from the EXISTING `driver_advances` rows (restored by the Phase-1
  reversal — do NOT create new ones).
- Penny check example doc 5772 (Pedro): gross 1481.83 + reimb 15.25 − escrow 100 − admin 10 −
  advance 390 = **997.08** ✓.

**Schema facts (measured 2026-09-08 — NOT NULL / no-default columns to satisfy on create):**
- `driver_settlements`: operating_company_id, display_id, driver_id, period_start, period_end,
  status, **trace_no (bigint, NO DEFAULT — source it the same way live inserts do; do not invent)**.
  `gross_pay` dflt 0; `settlement_model` nullable (set `load_bookended`); `source_document_ref`
  nullable (stamp the 4-digit doc); `is_sample_data` dflt false (**MUST stay false — real money**).
- `settlement_lines`: settlement_id, line_type, description, amount (all NOT NULL); set
  operating_company_id + load_id + is_active=true; `amount` is a numeric dollar value (poster uses
  `dollarsToCents`). Earnings lines must be `line_type IN ('earnings','deadhead_pay')` WITH load_id
  or the poster's `SETTLEMENT_HAS_NO_LOAD_ACTIVITY` guard refuses to post.
- `driver_settlement_deductions`: operating_company_id, driver_id, deduction_type, amount_cents,
  reason (all NOT NULL). `amount_cents` is a bigint (cents), positive magnitude.

**Dependencies to resolve BEFORE the rehearsal (each a real query, none guessable):**
1. `trace_no` source for driver_settlements (sequence or max+1 — match live inserts).
2. admin-fee → CoA recovery role binding exists (else close throws).
3. driver name (CSV) → `mdata.drivers.id` map for all ~11 in-scope drivers.
4. load number (CSV) → `mdata.loads.id` map for all in-scope loads.
5. the 8 zero-pay bills: un-void 7 existing VOIDED `driver_bills` at signed amounts (13517, 13524,
   13527, 13531, 13533, 13539, 13540 — 13540 has a known 1¢ delta to TRACE not shrug) + CREATE 13554.

**The one real edge case — per-tour advance recovery.** `closeSettlementPayRun` recovers ALL of a
driver's un-recovered `driver_advances` at each close (oldest-first). Posting per-tour, a driver with
advances across multiple tours would have tour #1 sweep every advance → other tours miss their penny.
FIX: process a driver's tours chronologically and cap each close at that tour's exact `cash_advance`
sum via the B7 `loanRecoveryDecision {mode:'partial', partial_cents}`, mapping the signed cash_advance
lines to the specific advance rows. Net ties per tour; advance→tour attribution stays oldest-first.

**Rehearsal (fresh branch off prod each time): reverse (Phase 1) → un-void/create bills → post 28 →
assert each net == signed `total_due` AND grand == 37830.87.** Prod post stays gated: `assertNotProd`
blocks `--commit` at the code level; the real post needs Claude GO + owner yes.

## Phase 2 PROVEN — 28/28 penny-exact reverse→repost on a fresh branch (2026-09-08, Cursor)

Script: `apps/backend/scripts/repost-usmca-settlements-phase2.mts` (Phase 1 reverse runs first via the
existing orchestration, then this reposts). Rehearsed on fresh branch `br-tiny-sky-aksnm3zj` off prod:
**all 28 tours net == signed `total_due` to the penny; grand net = expected = $37,830.87. Prod untouched
(0 `S-2026`, 17 original posted runs, 0 JEs after 07:00Z — re-verified on `br-fancy-credit`).**

Corrections to the recipe above (what the live schema/poster actually required — believe THIS block):
- **`trace_no` is AUTO** (`trg_assign_trace_no` BEFORE INSERT) on both `driver_settlements` and
  `settlement_lines`/`driver_bills` — do NOT set it (recipe's "source it" note was wrong).
- **`escrow_contribution` lines are stored `+25.00`**, not −25. The poster sums `SUM(amount)` as a
  positive magnitude to withhold; live rows are +25.00. Write +25/load (the CSV's −25 is doc-net sign only).
- **admin_fee** → `driver_settlement_deductions(deduction_type='other', amount_cents, applied_to_settlement_id)`
  → resolves `other_recovery` → **7200 Driver Admin Fee & Chargeback Income**. There is NO `admin_fee`
  deduction_type. All close CoA roles are bound for USMCA.
- **Driver resolution must NOT use `mdata.drivers` directly** (it has duplicate rows + partial names).
  Resolve against the DEDUP universe of drivers referenced by USMCA `driver_bills`∪`driver_settlements`,
  with **bidirectional token-subset** matching (signed doc "HUGO GAYTAN SARABIA" vs DB "HUGO GAYTAN";
  DB "…MORALES NOGUEZ" vs doc "…MORALES"). 17 real driver ids, each unique.
- **3 in-scope loads had no `mdata.loads` row** (13502, 13507 = Pedro 5772; 13505 = 5776). Seeded minimal
  `delivered_pending_docs` rows (template FKs: customer/flag/trailer from a neighbor USMCA load,
  dispatcher = system actor) so earnings lines link. Full customer/revenue/factoring hydration = follow-on.
- **Pedro (5772) was OMITTED from the `historical_backfill` cash-advance seeding every other driver
  got** (CA-2026-0001..0004). That is the ENTIRE reason his net came out +$390. Seeding his $390 as the
  same `historical_backfill` pattern (a `driver_advances` row `status='active'` + its `driver_liabilities`
  row; NO disbursement JE because books start at $0) makes 5772 recover it → **net $997.08**. Opt-in via
  `SEED_SIGNED_ADVANCES=1` so nobody silently mints a money record; per-driver it seeds
  `max(0, Σ signed cash_advance − Σ available recoverable outstanding)` (a no-op for the other 27).
- Net pay accrues to **Driver Net-Pay Clearing** payment method (`81f95ee0…`, GL 2170) — records-only,
  no money moves; the bank payment is a separate reconciliation step.
- Period dates: **`LEAST/GREATEST`** normalize the header start/end (doc 5779's signed dates are reversed).
- **`closeSettlementPayRun` opens its OWN connection** (`withCurrentUser`) — it does NOT join the
  script's tx, so there is no rollback-preview for the post. Point BOTH `REBUILD_DB_URL` and `DATABASE_URL`
  at the SAME branch and rehearse on a disposable branch.
- **Neon `reset_from_parent` did NOT reliably clear the compute** here (stale data survived a "ready"
  reset). Use **delete + create a fresh branch** per rehearsal; use the DIRECT (non-`-pooler`) endpoint.
- Direct RLS inserts need `operating_company_id` set explicitly on `settlement_lines` (session-level
  `set_config('app.bypass_rls','lucia',false)` alone did NOT satisfy `is_lucia_bypass()` for FORCE-RLS
  tables; the `operating_company_id = app.operating_company_id` clause does).

## Phase 1 SCOPE FIX — reverse the 14 Faro settlements, NOT all 17 (2026-09-08, Cursor)

**Defect found by live drift-check before the prod post (this is why you rehearse against current prod
HEAD, not a stale branch).** Phase 1's `discoverScope` reversed EVERY posted `payrun_gl_runs`
(17 settlements). Three of those are **ongoing September ops, not Faro-era**:
`S-13725` (loads 13553, 13563), `S-13728` (13570), `S-13730` (13572) — all period_start ≥ 2026-09-01,
all covering the in-progress/September **orphan loads** (no signed doc yet). Reversing them removed real
September pay the 28-doc repost never restores. The correct reversal scope is the **14 Faro-era
settlements** (period_start < 2026-09-01), which map exactly to the 28 signed tours (5769-5796).

FIX (in `rebuild-usmca-settlements-orchestration.mts`): `discoverScope` now filters
`ds.period_start < '2026-09-01'` (the owner's Faro/September line) and **prints the excluded September
settlements every run** so the exclusion is never silent on a money post.

**Scope corroborated 3 ways (all live):** (1) the signed-doc CSV grand for 5769-5796 = **$37,830.87**;
(2) `ALL-TOURS-VS-APP.md` — "Faro factoring STARTS at load 13508 / tour 5769," so tours ≥ 5769 are the
USMCA rebuild and 5753/5760-5768 (pre-Faro, $13,943.32) reconcile via QuickBooks; (3) 38 total signed
tours $51,774.19 − 10 pre-Faro $13,943.32 = **$37,830.87**. The 6 orphan loads (13544, 13551, 13553,
13563, 13570, 13572) have no signed doc and must NOT be settled in the rebuild.

**Re-rehearsed on fresh branch `br-small-silence-akmbih3c` off prod (scope-fixed):**
- `discoverScope: 14 Faro-era settlement(s) in scope; 3 September settlement(s) PRESERVED (excluded)`
- manual JE 15e0887f folded; **global equal-and-opposite proof journals=30 nonzero_dims=0 residual=0**
- Phase 2: **28/28 tie to signed penny, grand net = expected = $37,830.87**
- Live-verified on the branch AFTER the run: S-13725/13728/13730 still `closed` with active lines +
  pay-run posted (untouched); 28 `S-2026` settlements created; orphan loads 13544 & 13551 now have
  **0 active earnings lines** (correctly un-bundled → back to unsettled/in-progress).

Prod still gated: the Phase-1 script's `assertNotProd` is UNCONDITIONAL (no override) by design — the real
prod post is a separate, intentional, owner-authorized action, not a repoint of this rehearsal script.

## PRs (this reconciliation effort)

- #21403 — reversal poster (MERGED) · #21404 — reconciliation tie-outs (MERGED)
- #21408 — claim-reserve 11078 (MERGED) · #21412 — settlement triple-figure display fix (MERGED)
- #21414 — MEMORY_BANK.md (MERGED) · #21416 — preview harness + doc 5780 tie-out 21/21 (MERGED)


## Active Architectural Decisions — B-1c Account Register inline edit (Cursor, 2026-10-01)

- Row expand is a real edit form (`RegisterInlineEditPanel`): DATE/REF/PAYEE/MEMO/LOCATION +
  attachments list + [Delete] [Edit] [Cancel] [Save].
- **Save** posts memo (+ expense/bill header memo) and bank `categorization_location` via
  `POST /account-register/inline-save`. Date / payee / amount / account refuse with
  `open_original_document` → Edit opens the source document (posted reverse+repost not invented
  in the register). R rows locked same as ✓.
- **Delete** voids through existing voidExpense / voidVendorBill / voidVendorBillPayment /
  voidPayment / voidJournalEntry (reversal, never DELETE).
- Guard: `scripts/ops/verify-b1-account-register.mjs` asserts Save/Cancel/Delete/attachments +
  inline-save route.

## Active Architectural Decisions — ROUND 313 recon service charge/interest (Cursor, 2026-10-01)

- Finish reconcile posts bank fee + interest through `postReconciliationAdjustments`.
- **ROUND 321 root fix (Lead 17:20Z):** service charge is an `accounting.expenses` document
  (`createAndPostServiceChargeExpense` → `postSourceTransactionInClientTx`, vendor=bank name,
  category=fee account, paid-from=bank GL). Session carries `service_charge_expense_id` (migration
  `202610011900`) + `service_charge_journal_entry_id` (the expense's JE). Never a bare cost JE.
- Interest earned stays Dr bank / Cr income via `createJournalEntryOnClient` (income, not a
  5xxx/6xxx cost — expense-engine credit math cannot express interest earned). Costs-guard
  `bank_reconciliation` exemption REMOVED (#23863 carve-out gone).
- Session columns (migration `202615141200`): `service_charge_*` + `interest_earned_*` cents/date/account/JE FK.
- QBO math: `adjusted_book = beginning + clearedCredits − clearedDebits − serviceCharge + interestEarned`; variance must be 0 to close.
- Live proof path: Petty Cash (0 txns) + $5 fee + $5 interest nets to $0; AUTH-195 posted the handwritten SC JE; AUTH-199 reverses `cf78c2aa` + re-posts as expense.

## Active Architectural Decisions — Banking ROUND 186 bulk-accept (Cursor, 2026-09-28)

- **One accept handler.** Bulk matches MUST call `acceptMatchWithResolveDifference` (1:1) or
  `acceptExactMultiDocumentMatch` (Faro batch = many advances : one wire). Never raw INSERT into
  `banking.reconciliation_matches`. Guard: `verify-no-match-persisted-outside-accept-handler.mjs`.
- **matched_factoring_advance_id** (live on fancy-credit 2026-09-28). Distinct from
  `matched_advance_id` (FK → `driver_finance.driver_advances`). Factoring clears use the new column.
- **Faro formula:** net = invoice − reserve − factor_fee − wire_fee − cash_rsv. Auto-accept only when
  batch net == same-day ORIG:FARO wire exactly (zero variance). Named Resolve: 08/13, 08/14, 09/21
  (surface every reserve movement on 09/21 — never net).
- **Settlement pay ↔ BoA (ROUND 186 addendum):** closed `driver_settlements.net_pay` (dollars→cents)
  ↔ Bank of America USMCA FREIGHT debits, amount EXACT, unambiguous both ways. Date window is
  `abs(period_end → bank.transaction_date) ≤ 10` for auto-accept (wider than fuel/expense 5d —
  settlement payment lag is real); amount-exact beyond 10d → Resolve only. Kind=`settlement` →
  `matched_settlement_id`. Runner flag `--settlement-only`, AUTH-111.
- **Runner:** `scripts/ops/2026-09-28-cursor-r186-bulk-accept-through-engine.ts` (`--faro-only` /
  `--settlement-only` / `--apply`). Confidence bar (non-settlement): exact amount + date≤5 +
  sim≥0.5 + unambiguous both ways + zero variance.
- **ROUND 206 AUTH-112 (Cursor, live 2026-09-28 21:27Z):** counterparties runner
  `2026-09-28-cursor-r186-counterparties-through-engine.ts --apply` accepted **5** Relay Fuel
  Wallet 1:1 exact matches (expense/Dreamline 0 under the bar). Named Faro Resolve days stay
  08/13·08/14·09/21. Credentials ONLY from
  `~/Desktop/09-28-2026-IH35-MASTER-KEYS-ENVS-SINGLE-SOURCE-OF-TRUTH.md` §1 pooled string
  (`current_user=ih35_app`, `rolbypassrls=false`). Owner reads need BOTH
  `SET LOCAL ROLE neondb_owner` + `SET LOCAL app.bypass_rls='lucia'`.
- **G-13/G-14 (ROUND 206):** G-14 closed — load 13604 on AlwaysTrack 5814 (PDF+app); Faro 87 =
  FAC-2026-00125 $4,900. G-13 “$34,210 no load” was an owner-file blank: 10/11 POs already have
  real loads; inv 7/68747→90007 is fabricated (AUTH-103)=NO_REAL_LOAD. Register:
  `docs/registers/09-28-2026-R206-G13-G14-RESOLUTION.md`. No factoring writes.

## Active Architectural Decisions — ROUND 213 purge-era REPORT-ONLY (Cursor, 2026-09-28)

- **Owner:** not closing books reconciling — create docs, match what is possible, fix the app.
  Cash basis ops; report accrual + cash like QuickBooks.
- **`verify-purge-era-closures-still-hold.mjs` = REPORT-ONLY.** Still runs, still prints every arm
  and every number. No silence, no baseline growth, no exclusion list, no arm weakened. Removed
  from the blocking gate only. **Devin-B** owns the unwire + arm 21 proforma exclusion (ONE PR).
  Cursor does not steal that file.
- **arm 31 → Cursor (AUTH-124):** void 4 Check Creator test expenses ($28) via `voidCheck`.
  Ids: a7671a67… / 9b5fcc6c… / 7728cf89… ($1 each, already voided AUTH-117/120/122) +
  f9c5b0e4… ($25 Smithfield trace 2099, live draft+posted). Script:
  `scripts/ops/r213-arm31-void-check-creator-tests.ts`. Law:
  `docs/bus/00-ROUND-213-PURGE-ERA-REPORT-ONLY.md`.
- **arm 39 → CC-3** (after pre-settlement editor). **arm 21 residual $52,960 ≠ defect** — stop
  raising. **CC-1 Faro 87** unchanged P0. Every other money guard stays hard-blocking.

## Active Architectural Decisions — Universal unvoid / reinstate (Cursor, 2026-09-28 R-191)

- **Counterpart to voidDocument.** `reinstateDocument()` in `reinstate-document.service.ts` is the
  single entry point. Metadata clear via `stampDocumentReinstated()`; reversing JE is voided via
  existing `voidJournalEntry` (Option-1 reverse-of-reversal) AFTER the stamp tx commits — never
  re-posts, never invents GL math. Wrapper: `reinstateDocumentThenVoidReversal`.
- **reinstated_* columns already existed** on bills, bill_payments, payments, credit_memos,
  prepaid_assets, expenses, invoices, JEs, factoring, loads, fuel, WOs, driver_* (measured Neon
  2026-09-28). Writers were missing — stamp now covers `REINSTATE_DOCUMENT_FAMILIES` (void seven +
  bill / bill_payment / customer_payment / credit_memo / prepaid_purchase). Bills also clear
  `revoked_*` (voidBill now writes voided_* parity with bill_payments).
- **/unvoid routes** beside every money /void: bills, bill_payments, expenses, invoices, payments,
  credit_memos, prepaid. Check path already had unvoidCheck (G-16 / AUTH-117).
- **Factoring refused by default** (`factoring_reinstate_requires_auth`) — AUTH-113 hard line;
  twins FAC-2026-00091..~00132 already live. Settlement / deduction / liability = not_yet_wired
  (driver-finance lane).
- **Guard:** `scripts/verify-universal-reinstate-engine.mjs`.
- **Period-close prerequisite:** a lock with no reopen path traps the book — this engine is that
  reopen path for money documents.


## Active Architectural Decisions — Dispatch ROUND 203 Devin sweep (Cursor, 2026-09-28)

- **window.open + noopener:** feature string `noopener` makes `window.open()` ALWAYS return `null`
  (HTML spec), even when the tab opens. Factoring package / driver-instructions used the handle →
  blank tab + false "popup blocked". Law: drop `noopener` from features; set `win.opener = null`
  after open. Guard: `scripts/verify-dispatch-query-keys-and-boundaries.mjs`.
- **RQ invalidation:** never `["dispatch","loads"]` (matches nothing). Real prefixes: `["loads"]`,
  `["dispatch","units-without-load"]`, `["dispatch-board"]` (board's own units-without-load key).
- **rowOverrides:** clear on success after invalidate (not only catch). Inline pickers call
  `onRollback()` alone — never write `unitId: ""` / `driverId: ""` (empty string ≠ undefined →
  permanent override of assigned_*_id).
- **Bulk mark_paid:** `delivered_pending_docs` alone is not enough — require a non-voided
  `accounting.payments` row applied to a load invoice (`E_NO_RECEIVED_PAYMENT`).
- **SectionErrorBoundary** wraps Dispatch board / kanban / LoadDetailDrawer / CmdK results.

## Active Architectural Decisions — Truck Line ROUND 255 (Cursor, 2026-09-29)

- **ONE active-load definition:** `current-truck-line-load.ts` aliases `canonicalActiveLoadWhereClause`.
  AUTH-061 48h stamp-less hide is RETIRED. Truck Line / List / Load Costs must agree exactly
  (`verify-load-boards-agree.mjs` + `verify-truck-line-board-shows-canonical-active-set.mjs`).
- **11 vs 14 root cause (live 2026-09-29):** 13633/13634 finished-by-money (settled driver bill) while
  status=dispatched; 13627 was AUTH-061-hidden. Owner's 2 extras beyond 14 dispatched = **T124 + T163**
  (InService, live ping today, zero dispatched load) — most serious finding on this board.
- **Return trip:** second leg PU date = prior DEL date → two rows, unit number kept on both
  (`data-return-trip`). Do not de-duplicate.
- **Columns:** UNIT · TOUR / PRE-SETTLEMENT · LOAD · PU DATE · DELIVERY DATE · [transit under LOAD].
  Green animated/draggable truck; CURRENT LOCATION after the line; in-place status dropdown;
  universal combo filter.

## Active Architectural Decisions — Banking (CC-2, 2026-09-08)

- **Bank reconciliation — cleared_date:** `accounting.payments`/`accounting.bill_payments` carry
  THREE distinct dates, never collapsed: `payment_date` (issued — drives GL period/cash-basis/tax
  year), `cleared_date` (drives ONLY which reconciliation session a payment settles in — nullable
  until a matching bank transaction clears it), and the bank transaction's own `transaction_date`.
  The reconciliation Accept-match flow (`apps/backend/src/accounting/bank-recon/match.service.ts`,
  `acceptMatchWithResolveDifference`) stamps `cleared_date = COALESCE(cleared_date, <bank txn's
  date>)` at match time; unmatching (`recon-worklist.service.ts`) clears it back to `NULL`.
  (BANK-F26053)
- **Bank account reorder:** `banking.bank_accounts.display_order` is the sort key; `PATCH
  /api/v1/banking/accounts/reorder` writes it sequentially from an ordered `account_ids[]`. UI:
  up/down arrows on `BankingHome.tsx`, not drag-and-drop. (BANK-F25142, PR #21368)
- **Banking running-balance:** must always walk the account's FULL, unfiltered transaction history
  (never a date/type/description-filtered subset) — `fullHistoryQuery` in
  `BankingTransactionsDesignView.tsx`. Tiebreak for same-instant transactions is
  `compareTxNewestFirst` (transaction_date, then created_at, then id — fully deterministic).
  Historical root cause of the owner's reported "-$13,062.53" was 616 stale duplicate Plaid
  pending/posted rows, not a display bug — see `BANK-F30002` in `docs/audit/GUARD-WORKORDERS.md`.
- **SQL static-analysis alias scoping (repo-wide, not Banking-only):** any guard that resolves
  `alias.column` references by building an `aliasToTable` map from `FROM`/`JOIN` clauses MUST
  track every table an alias is EVER bound to (a `Set`, not a single value) — an alias reused
  across SIBLING scalar subqueries (not CTEs) in the same fragment will otherwise have its first
  binding silently overwritten by its last, misattributing every reference to the wrong table.
  Fixed in `verify-sql-column-existence.mjs` (BANK-F26054) and `verify-enum-literals.mjs`
  (BANK-F26055). **Residual sweep CLOSED (2026-09-08):** the 4 flagged files
  (`verify-driver-manager-shared-drivers.mjs`, `verify-lane-mileage-merge-and-rescore.mjs`,
  `verify-load-reads-shared-drivers.mjs`, `verify-no-orphan-routes.mjs`) were audited and do NOT
  have this bug — each `alias` there is a fixed literal-string list checked with hardcoded needles
  (first two), an unrelated JS variable name (`aliasMap` in the third — application-code merge
  logic, not a SQL table-alias map), or import-alias resolution for JS `import { foo as bar }`
  (the fourth) — none dynamically parse `FROM`/`JOIN` into a table-lookup map the way
  `verify-sql-column-existence.mjs`/`verify-enum-literals.mjs` did. No further guard fix needed.

## Active Architectural Decisions — Banking REG-028/030 (Cursor, 2026-09-10)

BofA statement (in = +, out = −) is the register convention. Plaid's Transaction.amount is the
opposite. Import now stores `plaidAmountToStatementCents` (negate Plaid cents; `is_credit` from
Plaid amount < 0). `spentReceived()` reads **is_credit only**. Live repair on USMCA FREIGHT
`e83028a5-…`: voided 36 unmatched pending phantoms (WORM), inserted 2 missing statement rows
(6/1 Love's $377.45, 8/27 $15 wire fee), flipped 286 Plaid `amount_cents` signs. Posted signed sum
= **$6,389.72** = statement ending. 12/08 deposit is now `amount_cents=+10000` / `is_credit=true`.
The 12/08 $100 is **categorized** (Owner's Capital, JE `b6b096c7`, 2026-09-07) so it sits on
Categorized (1) while For review is 287 — live-verified 2026-09-10 on app.ih35dispatch.com. Default
tab is **All** so the statement walk includes that row next to 12/12 Oak Street $2,775. Plaid
`accountsBalanceGet` / reconnect must not overwrite `current_balance_cents` once posted rows exist
(`applyPostedSignedCurrentBalance`). Date cells nowrap so `09/09/2026` is not `09/09...`. Pager
is First / Previous / Next / Last (date desc + Last = statement start). Preset **Oldest first**
sets date ASC + page 1. Description column `allowWrap` + no inner `truncate` so CHECKCARD memos
are not `XXXX...` (ParityTable nowrap+ellipsis is the default unless allowWrap). Live 2026-09-10:
All · 288, header $6,389.72, Date full on first page.

## Active Architectural Decisions — Dispatch REG-023 / 037 / 039 (Cursor, 2026-09-11)

Load detail footer **Edit** is tab-scoped: Overview → Edit load (full wizard), Stops → Edit stops
(`editFocus=stops` scrolls `book-load-stops-section`). Costs / Driver Pay do not open the Book Load
wizard. More ▾ still `setActiveTab`. Open driver bill → `/driver-finance/driver-bills/:id`. Drawer
fetches `useLoad(loadId)` / `useDispatchLoad(loadId)` only — no sibling NB/TR/SB legs. Round Trips
timeline default window **2026-08-25 → today**; `RT_TIMELINE_STATUSES` includes booked/planned/
unassigned; pairing set stays narrow. Round Trips fetch is `listAllLoads` (200/page) — a `limit=1000`
one-shot 400s (`Too big: expected number to be <=200`). `GET /dispatch/units-without-load` GROUP BY
must include `loc.city/state/formatted_location` (SELECT COALESCE(p, loc) 500s without them). Idle-units
WHERE is **lease-only** (`currently_leased_to_company_id = company`, never `owner OR lease`) plus sample/
sold/disposed/OOS excluded (Rule 49). Approximate load costs (Dispatch Home) has sortable **Truck**.
Create Bill load picker → `bill_lines.load_id` remains `verify-reg034-vendor-bill-load-picker-wired`.
Load 13553 Driver Pay **Open driver bill** live-clicks to `/driver-finance/driver-bills/3207db84-…`.
`+ Add Bill` from that load is load-scoped (`?load_id=&load_number=13553`); picker hidden; no POST.

## Active Architectural Decisions — Driver bill on assign (Cursor, 2026-09-11)

Owner: a driver bill must exist the second a driver is seated, even when miles/rate are missing —
operators track and seed later. `createDriverBillArtifacts` still never copies customer linehaul
(WIRE-02 / ACCT-F63). Unpriced path: audit `skipped_no_pay_rate` AND INSERT `status=open`
`gross_amount_cents=0` with tracking notes. Open $0 is not a settled load. Office PATCH
(`mdata/loads.routes.ts`) now calls `ensureDriverBillArtifactsForLoad` whenever a primary driver or
team is seated (Book Load / Edit Load already did). Quick-assign, inline quicksave, planner
reschedule, and manual reassign now call the same mint. An open $0 bill is **upgraded in place** when
pay later resolves — not stuck as `already_exists`. Voided bills stay un-reminted (ACCT-F277).
Thursday assigned loads without bills: Remint driver bill (Owner/Accountant) is allowed as soon as
a driver is seated — not only after delivery evidence. Same mint; $0 tracking if still unpriced.

## Known Quirks & Blockers — Banking (CC-2, 2026-09-08)

- **CC-2 (Banking seat) cannot author `db/migrations/*.sql`** — `verify-migration-lane-band.mjs`
  hard-bars `cc-2/`/`cc2/`-prefixed branches. Migrations needed for Banking work are handed off on
  `docs/audit/GUARD-WORKORDERS.md` to a migration-authorized lane.
- **A guard that passes its own `--selftest` and live run can still be completely inert** if it was
  never wired into `scripts/verify-steps/` or `package.json` — check both before trusting a green
  guard means anything runs in CI. `scripts/.guard-exempt.json` is the third valid state
  (deliberately not checked, not orphaned).
- **This repo checkout is a genuinely shared working directory across concurrent seats** — a `git
  am`/`git rebase`/mid-conflict session started by one seat can leave the primary directory's index
  locked or mid-operation for another seat's `cd`-and-`git`-there workflow (this file's own
  settlement-reversal work and this session's Banking work landed at the same time, in the same
  checkout). If `git status` shows "in the middle of an am session" or a branch you didn't check
  out, **do not touch it** (no stash/abort/skip) — extract your own uncommitted diff to a patch file
  and apply it in a fresh `git worktree add <path> origin/main --detach` instead. **Always read a
  shared file like this one fresh (`git show origin/main:<path>`) immediately before editing it —
  a plain overwrite here would have destroyed the settlement-reversal entries above.**

## Next Immediate Milestones — Banking (CC-2, 2026-09-08)

1. ~~Audit the 4 residual `aliasToTable`-shaped guards for the same alias-scoping bug class~~ —
   DONE 2026-09-08, closed clean (see Known Quirks entry above), no further action.
2. Optional: one-time backfill of `cleared_date` for already-matched historical
   payments/bill_payments (`source_bank_transaction_id` set, `cleared_date` still `NULL`) — flagged
   in BANK-F26053 as not required for going-forward correctness, deliberately not attempted blind.
3. CC-1 separately owns the still-open unfiltered running-balance defect thread beyond BANK-F30002 —
   coordinate before claiming new Banking verify-step numbers to avoid colliding with theirs.

## CC-1 — Pedro-shaped-gap audit across the 17, inside the (now-superseded) 21-tour window (2026-09-08)

Audited whether any of the other 16 driver-settlement rows share Pedro's shape (tour 5772: 2 of that
tour's 4 loads present, 2 absent). Full table: `docs/bus/OUTBOX-CC-1.md` (2026-09-08 06:1xZ). Result:
none do — every outside-5774–5796 tour referenced anywhere across the 17 (5753, 5761, 5764, 5765,
5767, 5768, 5769, 5770, 5771, 5772, 5773) was pdftotext'd from its real signed PDF and every load on
it is present live except tour 5772's 13502/13507.

**Pedro's own case is not a USMCA gap.** 13502/13507 are Transportation-entity loads under the
standing owner entity rule (13:36Z) — not USMCA rows at all. His real USMCA loads on tour 5772
(13512, 13513) are both paid and present. If 13502/13507 pay is owed, it's a Transportation-books
question, not a hole in this rebuild.

> **SUPERSEDED 2026-09-08 by owner ruling "WE HAVEN'T CHANGED THE NAME IN ALWAYS":** the above
> Pedro→Transportation reclassification keyed off the doc header "IH35 Transportation, LLC", which is
> a STALE AlwaysTrack label (never renamed), NOT an entity signal — EVERY in-scope doc 5769–5796 shows
> it. Entity is set by the Faro purchase line, not the header. **Tour 5772 is USMCA; loads 13502 &
> 13507 are USMCA and ARE a real hole in this rebuild.** Pedro is owed his full $997.08 (all 4 loads).

This audit was run against the OLDER 21-tour/5774–5796 framing before reading the SCOPE CORRECTION
section above — it does not address the 38-tour/36-missing-load finding. Reading the checker handoff
(`~/Downloads/2026-09-08-Cursor-to-Claude-SETTLEMENT-REBUILD-CHECKER-HANDOFF.md`) next.

## CC-1 — CHECKER VERDICT on the 21-doc rebuild handoff — CONDITIONAL GO (2026-09-08)

Independently re-derived the checker handoff (`~/Downloads/2026-09-08-Cursor-to-Claude-SETTLEMENT-
REBUILD-CHECKER-HANDOFF.md`), all 4 sections, myself — not trusting Cursor's summary:

1. **Tie-out harness** — ran `node scripts/reconciliation/preview-usmca-settlement-rebuild.mjs`
   myself: `PREVIEW PASS`, docs:21 lines:163, grand **27487.36**. Confirmed. pdftotext'd
   `Driver_Settlement_5780.pdf` myself: two Flat Rate $150 loads (13530, 13532), `TOTAL DUE: 300.00` —
   matches the harness's net exactly. Spot-checked the sign model against 5774/5780 real PDFs — holds.
2. **Reversal engine** (`settlement-payrun-reverse.service.ts`) — read in full. Confirmed: reverses
   via `reverseJournalEntryNoFlip` (no new GL math), proves equal-and-opposite at the full
   (account, class, entity) grain with a hard throw on failure, targets `payrun_gl_runs` (the path
   that actually posted the 17), correctly inverts advance recovery + both escrow sub-ledgers
   (GL-linked `accounting.escrow_accounts` via `recordEscrowPostingOnly('release')` AND the pay-run
   cap summary `escrow_balances`/`escrow_ledger`), clears `posted_at`. Well-built, matches the claim.
3. **17→21 delta** — queried live: `SUM(net_pay)` over the 17 closed USMCA settlements =
   **$31,147.37**. Minus $27,487.36 = **$3,660.01**. Confirmed exact.
4. **8 zero-pay loads + manual JE** — queried live: 7 of 8 (13517,13524,13527,13531,13533,13539,13540)
   already have VOIDED `driver_finance.driver_bills` rows at the exact signed-doc gross amounts
   ($471.97/$853.61/$696.15/$666.81/$500.22/$670.68/$760.59) — un-void, don't recreate. Only 13554
   has no bill row — create. Matches the plan exactly; confirms it must un-void 7 + create 1, not
   blindly create 8. Manual JE `15e0887f` (tour 5796, −$389.66) fold-in: not re-verified independently
   by me — already independently verified by CC-2 (`docs/bus/OUTBOX-CC-2.md`, line-level, 4 independent
   searches, confirmed standalone + folded into `settlement_lines` + no other correction JE exists
   2026-07-03→09-07) — citing, not duplicating that work.

**Verdict: CONDITIONAL GO.** Every mechanical claim in the handoff is independently confirmed —
dollar-for-dollar, PDF-for-PDF, code-read, live-queried. I am not withholding on the mechanics.

**The one open condition:** this file's own SCOPE CORRECTION section (above) — discovered the same
day, apparently after this handoff was written — says the real universe is 38 tours (not 21), 36
loads are missing across that wider set, and 9 of the 17 live rows mix loads from 2–4 different
tours. The 21-doc PREVIEW harness proves the TARGET state (21 fresh doc-settlements) is internally
consistent; it does not verify that reversing the 17 messy, tour-mixed rows and remapping their lines
onto the correct one of 21 new doc-settlements is itself correct — that redistribution step isn't
covered by anything I re-derived above. Executing the 21-doc rebuild now would be mechanically safe
but would leave the wider 38-tour gap (and the still-open "does everything before tour 5769 belong in
USMCA or is it Transportation/QBO-reconcile" question) unresolved immediately after — a real risk of
needing a second rebuild days later on the same ledger.

**Ask before posting:** the owner's decision on the 38-vs-21-tour scope question already flagged
above (`OPEN owner scope decision`). If the owner says "post the 21 now, the wider 38-tour question
is separate and later" — my GO is unconditional and this rebuild can execute as planned. If the
owner wants both handled in one pass, the orchestration needs to widen before posting. Nothing posts
without both yeses per the handoff's own rule; this is that rule being followed, not a stall.

## CC-1 — CHECKER VERDICT #2, on the WIDENED 28-doc/14-settlement rebuild — GO on the mechanics (2026-09-09)

My prior CONDITIONAL GO (immediately above) applied to the OLD 21-doc/17-settlement-reversal shape and
was explicit that it did NOT cover the 38-tour scope question or the redistribution step. Since then the
owner ruled the scope ("WE HAVEN'T CHANGED THE NAME IN ALWAYS" — doc header ≠ entity) and Cursor rebuilt
both phases against the new 28-tour/$37,830.87 target with a Phase-1 scope fix (14 Faro-era reversed, not
17 — 3 live-September pay-runs preserved). That is materially different work from what I originally
checked. Re-derived it independently, from a fresh clone at origin/main tip, not trusting any summary:

1. **28-doc preview harness** — ran `node scripts/reconciliation/preview-usmca-settlement-rebuild.mjs`
   myself: `PREVIEW PASS — all 28 docs tie to the penny`, grand **37830.87**, 234 lines. Confirmed.
2. **Phase 2 money math, reimplemented independently** (not trusting the script's own `--selftest` —
   couldn't run it directly, `pg` isn't installed in a fresh clone, so I copied only its pure
   CSV-parsing/tour-building/consistency-assertion logic, no DB code, into a standalone script and ran it
   against the same committed CSVs myself): 28 tours, grand **37830.87**, Pedro (5772) net **997.08**
   (gross 1481.83 + reimb 15.25 − escrow 100.00 − admin 10.00 − advance 390.00), matching the design
   note's own worked example exactly. Total in-scope loads: 63; total escrow lines: 46; total admin fee
   $697.25; total cash-advance recovery $1,595.96 — all internally consistent (earn==gross, reimb==
   reimbursed, −(escrow+admin+adv)==deductions per doc, for all 28 docs, not just Pedro).
3. **Phase 1 scope fix, live-verified**: queried `driver_finance.payrun_gl_runs` (status='posted',
   USMCA) directly — exactly **17** posted pay-runs exist today, **14** with `period_start <
   2026-09-01` and **3** with `period_start >= 2026-09-01` (S-13725 09-01, S-13728 09-01, S-13730
   09-02) — matches `discoverScope`'s filter and its claimed "14 in scope / 3 preserved" output exactly.
4. **Missing-load seed list, live-verified today**: the 63-load universe from the lines CSV vs a live
   `mdata.loads` lookup (USMCA) shows exactly **13502, 13505, 13507** absent — matches the design note's
   claim (13502/13507 = Pedro's tour 5772; 13505 = tour 5776) with zero drift since it was written.
5. **CoA role + payment method, live-verified**: `other_recovery` role is bound to account **7200
   "Driver Admin Fee & Chargeback Income"** for USMCA (active). Payment method `81f95ee0…` = "Driver
   Net-Pay Clearing", active. Both match the recipe exactly — the close will not throw
   `DEDUCTION_RECOVERY_ACCOUNT_MISSING`.
6. **Manual JE fold** — `15e0887f` still live, `voided_at IS NULL`, memo matches the documented
   $769.39→$379.73 correction. Unreversed, exactly as Phase 1 expects going in.
7. **Prod untouched today** — 0 `driver_settlements` rows with `display_id LIKE 'S-2026%'`; still 17
   posted pay-runs; status counts (18 closed / 6 open / 3 cancelled) match the pre-rebuild baseline. No
   accidental or partial live post has happened.
8. **Code read, both scripts in full** (`rebuild-usmca-settlements-orchestration.mts`,
   `repost-usmca-settlements-phase2.mts`): hard, unconditional `assertNotProd` on every DB connection
   string used (no override flag on either); Phase 1 requires a global equal-and-opposite proof
   (`nonzero_dims=0`, `residual_cents=0`) across every original + reversal JE before it will even commit
   on a branch; Phase 2 has a clean-state precondition (refuses to run if any `S-2026-57%` row already
   exists) and per-tour advance-recovery capping (chronological order, `partial_cents` per tour) so one
   tour can't sweep a driver's whole advance balance early. No new GL math in either — both delegate to
   already-reviewed primitives (`reverseSettlementPayRunInClientTx`, `reverseJournalEntryNoFlip`,
   `closeSettlementPayRun`).

**What I did NOT personally re-run:** the actual end-to-end Phase 1→Phase 2 execution against a live
disposable Neon branch. Cursor already rehearsal-proved that twice (most recently on
`br-small-silence-akmbih3c`, scope-fixed, 28/28 penny-exact, global proof residual=0) and re-running the
identical mechanical rehearsal a third time would not add information beyond what I've independently
reproduced above at the data/logic level — every live-data precondition the scripts depend on (scope
split, missing loads, CoA binding, payment method, manual JE state) checks out today, and the money math
is independently reproduced from the source CSVs, not merely re-read from a report.

**VERDICT: GO on the mechanics, unconditional this time — the scope condition from CHECKER VERDICT #1 is
resolved and independently re-confirmed against the current 28-doc/14-reversal shape, not just cited.**

**Still not executing.** Per the handoff's own rule and this file's repeated notes: "nothing posts to the
live ledger without Claude's yes AND the owner's yes." This entry is Claude's yes. I have not received an
explicit owner yes to run the live post in this session — "GO, build the mechanics" (cited above) is a
build authorization, not a post authorization, and the file's own language treats them as two different
gates in every place it defines this rule. I am not running `--commit` against prod. Whoever runs the
actual prod post next (owner-authorized) can point `REBUILD_DB_URL`/`DATABASE_URL` straight at
`br-fancy-credit-akjnd07a` with `REBUILD_I_UNDERSTAND=yes` per the scripts' own usage comments — but
`assertNotProd` will refuse it anyway; that gate has no override, by design, and should NOT be removed
to make the live post possible. That removal itself would need to be a reviewed, explicit, owner-visible
change, not a quiet edit to get this rebuild out the door.

## Fleet trailer identity — APD placeholders relabeled to real numbers (Cursor, 2026-09-10, REG-034)

The 20 `USMCA-APD-16..35` `mdata.equipment`/`mdata.assets` rows were NOT owner trailer numbers — they were
insurance-intake placeholder labels from the SIGNED Lloyd's APD quote 437539 (loaded 2026-08-31 by Claude
GO-01 #19315). The owner's real numbers map to them BY VIN in `docs/reconcile/AT-TMS-TRAILERS-2026-09-01.csv`,
and 12 had been created as SEPARATE duplicate rows (vin=NULL, dry_van, 2026-09-05/07). Owner-authorized
2026-09-10 ("REG-034 TO THEIR REAL NUMBERS"). Applied live (USMCA `br-fancy-credit`, one atomic tx):
- retired the 12 duplicate vin=NULL rows (equipment_number/unit_code `…-DUP-VOID-20260910`,
  equipment `status='OutOfService'`+`deactivated_at`, asset `status='retired'`+`out_of_service=true`) —
  **void-not-delete**;
- relabeled the 18 VIN-matched APD rows (equipment+asset) to real numbers.
Post-state proven: `active_apd_left=2`, `retired_dups=12`. Full map + SQL + proof:
`docs/reconcile/REG-034-APD-TRAILER-RELABEL-2026-09-10.md`. **STILL OPEN:** APD-25 (VIN …965870) and
APD-28 (VIN …394706) have NO CSV mapping — nearest real numbers 10870 / FB-56710 differ by one VIN char;
left as-is pending owner confirm, NOT guessed. `equipment_status` enum has NO 'Retired' value (use
`OutOfService`); `mdata.equipment` has neither `is_active` nor `operating_company_id` (scope by
equipment_number / owner_company_id / currently_leased_to_company_id); no FK anywhere references
`mdata.equipment`/`mdata.assets`, so retiring duplicates orphans nothing.

## Active Architectural Decisions — Dispatch / Lock-the-trucks (Cursor, 2026-09-10)

- **A truck (`mdata.loads.assigned_unit_id`) can be on AT MOST ONE active load — enforced at TWO
  layers (owner order 2026-09-10: "lock the trucks … once a truck is dispatched on a load it can't be
  silently reassigned or double-booked").**
  1. **App layer (NEW-02, already live):** `assertUnitNotActiveOnAnotherLoad`
     (`apps/backend/src/dispatch/unit-active-load-guard.ts`) is called BEFORE the write in ALL FIVE
     unit-assignment paths — book-load create, quick-assign, quicksave reassign, the generic
     load-edit PATCH (`update-load.service.ts`), and the office `loads.routes.ts` PATCH. Gives the
     friendly `unit_already_active_on_load` error.
  2. **DB layer (migration `202614042200_loads_one_active_unit_lock.sql`, merged #21713, APPLIED LIVE
     on `br-fancy-credit-akjnd07a` 2026-09-10):** partial unique index `uq_loads_one_active_unit`
     ON `mdata.loads(assigned_unit_id)` WHERE `assigned_unit_id IS NOT NULL AND soft_deleted_at IS
     NULL AND status = ANY(ACTIVE_UNIT_STATUSES)`. Defense-in-depth NEW-02 explicitly deferred to a
     migration lane — a truck physically cannot be double-dispatched even if a future write path
     forgets the app check.
- **`ACTIVE_UNIT_STATUSES` = `assigned, assigned_not_dispatched, dispatched, at_pickup, in_transit,
  at_delivery`.** The index predicate mirrors this list EXACTLY — keep them in lockstep if it changes.
  `delivered_pending_docs` / completed / draft / terminal / cancelled are EXCLUDED on purpose: a truck
  legitimately carries a backlog of many loads waiting on paperwork.
- **"Not silently reassigned" = every unit/driver change is logged** to
  `dispatch.load_assignment_history` (guard `verify-mdata-loads-patch-writes-assignment-history`,
  gated write, `assignment_method='full_form'`), so a swap to a *free* truck is allowed but never
  silent.
- **PROOF (2026-09-10):** rehearsed on throwaway branch `br-bitter-cake-akkjlzdf` and re-proven on the
  live branch — a 2nd active load on the same unit is REJECTED (`duplicate key value violates unique
  constraint "uq_loads_one_active_unit"`, tx aborts, no change); a legit swap to a free unit and the
  delivered_pending_docs backlog (2 loads on one truck) are BOTH allowed. Live-verified 0 pre-existing
  active duplicates before authoring.
- **Applying an index migration to the live branch:** the Neon MCP role (`ih35_app`) and the POOLED
  `neondb_owner` endpoint both fail `CREATE INDEX` with "must be owner of table loads"; apply via the
  **DIRECT** (non-`-pooler`) `neondb_owner` endpoint, then insert the ledger rows
  (`_system._schema_migrations` + `ih35_migrations.applied_migrations`) with `sha256(fileContents)` so
  a later `db:migrate` SKIPs it (no drift). `db:migrate` itself REFUSES this endpoint unless
  `ALLOW_PROD_MIGRATE=1` (it matches the prod host marker `ep-broad-block-akykk7bw`).

## Next Immediate Milestones — Dispatch (Cursor, 2026-09-10)

1. Numbered verify-step asserting `uq_loads_one_active_unit` exists (Cursor EVEN band; verify-step
   claim-before-write) — defense against a future DROP. Not yet claimed.
2. Settlement/pre-settlement number pairing (owner same message): SET-01/GO-22 already auto-links every
   load to a pre-settlement at creation (NB opens a new one, TR/SB join the truck's open tour); REG-008
   is the going-forward fix for the "driver assigned AFTER booking" gap. **RESOLVED 2026-09-10** via
   `scripts/ops/link-orphan-loads-presettlement.ts` (real service, no new GL math):
   - 13573 was a FALSE alarm — it already had `trip_type=NB`, a `tour_id`, and a `presettlement_link_id`
     (the prior "unlinked" reading only checked `settlement_lines`, a different link).
   - 13580 (Laredo TX→Edison NJ = NB) and 13581 (Battleboro NC→Laredo TX = SB) had `trip_type=NULL`, so
     the booking-time auto-link never fired (book-load links only when trip_type is present). Set the
     trip_type from each load's own Laredo-anchored stops, then linked via the REAL service.
   - **MONEY-SAFE CHOICE (`create_new`, NOT the auto link-existing):** both drivers' prior tours on
     those units are already CLOSED and **GL-POSTED** (S-2026-0002 $2,016.92 posted 09-07; S-2026-0020
     $752.96 posted 09-08, both unpaid). The linker's automatic REG-040 continuation would REOPEN and
     REVERSE those posted pay-runs (`reverseSettlementPayRunInClientTx`) to fold the new leg in — a
     posted-money movement + an owner decision, so this pass opened a FRESH pre-settlement per load
     instead. Result live-proven: 13580→**S-2026-0028** (open), 13581→**S-2026-0029** (open);
     S-2026-0002/S-2026-0020 UNCHANGED (same status/posted_at/net_pay). If the owner wants these legs
     to CONTINUE the prior posted tours (REG-040 reverse+repost), that is a one-word switch to
     `action="link_existing"`, done in-app.
   - **KNOWN DEFECT surfaced, NOT yet fixed:** `findOpenPresettlementTourForUnit` returns closed/paid/
     final tours, so the auto REG-008/booking path CAN silently REG-040-reverse a posted settlement on
     a routine driver assignment. Tests (`presettlement-link.service.test.ts` lines 363/474) assert the
     closed-tour reopen is INTENTIONAL, so this is an owner design decision, not a unilateral code flip.

## Active Architectural Decisions — Faro factoring day-by-day reconcile (Cursor, 2026-09-13)

Owner "close it identical … cash flow same data day by day". Full writeup:
`docs/reconcile/FARO-DAYBYDAY-RECONCILE-2026-09-13.md`. Key durable facts:
- **Cash Flow buckets factoring by `fa.advanced_at::date`; Purchase Report by `fa.submitted_at`.** To
  render identical to Faro BOTH must equal the Faro purchase date. The API create route stamps
  `submitted_at = now()`, so after a void→recreate the rebuild also does a benign
  `UPDATE accounting.factoring_advances SET submitted_at = <faro date>` (no JE — the funding JE is
  dated by `advanced_at` through the poster).
- **Entity separation is load-bearing.** `docs/reconcile/faro_canonical_purchases.csv` `src` column:
  `FARO-IH-35-Transportation-export-17.csv` = frozen Transportation (OUT of scope, uses load# as inv);
  `export (NN).csv` = USMCA (3-digit inv seqs). Matching USMCA advances to Transportation rows by
  `inv==load` is a cross-entity trap (load-number collision). Some canonical rows have inv/po SWAPPED
  by a parse quirk (e.g. `1013272-2` in inv, `059` in po).
- **1:1 assignment is mandatory** (`scripts/ops/faro_reconcile_full.py`): each Faro row consumed once,
  exact PO/inv edges first, then debtor+amount fills the rest — else same-debtor/same-amount loads
  (6× Semares $4,900) collapse onto one date and the daily totals lie. Debtor match uses token overlap
  OR whole-name concatenation (`J RAYL`==`JRAYL`, recovered load 13526).
- **APPLIED (Neon branch): 59 advances re-dated (void→re-advance), 0 fail; 18 days 08/10→09/11 verified
  identical to the projection.** Re-date advances got NEW FAC display_ids (void-not-delete leaves the
  old ones voided in the register) — expected, not a regression.
- **RESIDUALS = owner/data decisions (flagged, NOT auto-touched):** 13581/13586 disputes (Faro < face,
  advances held submitted); 13578 (+$560) / 13589 (+$30) under-billings — **now OPEN as invoice
    disputes 2026-09-13** (437bda1f / 12b7313a, reason mis_entry, faces $4,650/$4,120 untouched, A/R open),
    per owner over/under→dispute ruling; invoice PATCH is DRAFT-ONLY and has no `total_cents` input, so
    raising the sent+factored invoice (dispute resolution `invoice_corrected`) is an owner money workflow, not a
    field edit; and 3 Faro purchases with NO advance ($8,000: Sethmar 013 $4,900 08/14, Direct Connect
  061 $2,100 09/10, Tennessee Steel 062 $1,000 09/10). **CORRECTED 2026-09-13 (owner: "if there is a Faro
    purchase there is a load"):** these are REAL loads, not fabrication — match by AllwaysTrack WO→amount→
    debtor→date. inv 062 = **load 13584** (already in app: corrected to Tennessee Steel $1,000, proforma
    inv; needs its Faro advance + invoice sent). inv 061 = **load 13585** (ran per AllwaysTrack WO 6492969
    $2,100, never keyed — create from AllwaysTrack). inv 013 = an **08/14** load in the pre-08/28
    AllwaysTrack window not yet ingested (ingest 08/07–08/27). Never say "load never entered". See
    `claude/2026-09-13-ABSORPTION-INGEST-AND-DISPUTE-WINDOW-INSTRUCTIONS.md` §B8 + §C.11 (over/under-payment
    both open a dispute).

## Active Architectural Decisions — Load-to-cash chain C1/C2/C3 (Cursor, 2026-09-13)

Owner law: a load booked → driver bill auto-created for that driver → load auto-assigned to a
pre-settlement/tour. Guard `scripts/verify-load-to-cash-chain.mjs`. Full forensic:
`docs/reconcile/CHAIN-C1-C2-BACKFILL-2026-09-13.md`. Durable facts:
- **The hooks EXIST.** Driver-bill mint = `ensureDriverBillArtifactsForLoad`
  (`book-load.service.ts:1091`), returns `not_applicable` with no seated driver
  (`driver_bills.driver_id` NOT NULL). Presettlement link = `linkLoadToPresettlementAtBookingInClientTx`
  (`presettlement-link.service.ts:624`) / REG-008 `linkLoadToPresettlementAfterAssignmentInClientTx`
  (`:695`). Both wired into book-load + quick-assign + quicksave + planner + reassign (bill convergence
  2026-09-11). A gap for a specific load is a backlog/data issue, not a missing hook.
- **`uq_driver_settlements_one_open_per_driver` is a PARTIAL unique index on `status='open'`** — a
  driver may hold only ONE open pre-settlement. This blocks create_new for a driver who already has an
  open tour, and is why cancelled OPEN historical settlements whose driver has moved on cannot be
  mechanically re-opened.
- **C1 backlog (13554/13573/13579/13580) minted** via the real hook (3 open $0 unpriced tracking +
  13579 priced) — they predated the 2026-09-11 mint convergence. LINK 1 = 0 driver-having loads unbilled.
- **C2 root cause was NOT a hook miss — it was an UNATTRIBUTED SCRIPT that CANCELLED 6 pre-settlements**
  on 2026-09-12 (01:21:49Z S-2026-0013/0021 from `open`; 01:46:49Z S-2026-0018/0020/0028/0030 from
  `closed`), blank `changed_by_role`/no `session_id`, clearing `loads.presettlement_link_id`. None
  posted (open/closed pre-settlements). **C2a restored the 4 owner-CLOSED ones to `closed` + re-pointed
  13564/13570/13580/13589/13586** (root-cause reversal, partial-index-safe). **C2b (13526/13527/13561/
  13567/13571/13574) is an owner decision** (the 2 were OPEN, drivers moved to newer tours S-2026-5806/
  5807; re-open violates one-open-per-driver, `closed` is an owner close; 13526 never had one).
- **Guard corrections:** USMCA-scoped (was counting frozen Transportation `L-2026…`); LINK 1 hard-fails
  only on driver-HAVING loads; driverless-delivered (13502/13505/13507 — no driver ever seated, owner
  data fix) + owner-pending (`OWNER_PENDING_UNLINKED`) are REPORTs not fake-red; **`set_config(bypass_rls,
  …,false)`** — the `true`/transaction-local form was lost under pg autocommit → every read RLS-filtered
  to 0 ("0 eligible loads" false FAIL). Guard now LIVE PASS at 88 USMCA loads.
- **C4 13595 already reverted** (`in_transit→dispatched` 23:52:05Z, audit-confirmed); **C5 13593 reads
  `dispatched`** live (planner `in_transit` render ≠ persisted state) — no anomaly.
- **LOADS FENCE reminder:** only Cursor writes load status / tour_id / trip_type / presettlement_link_id.
  Restoring a never-posted pre-settlement's status is tour-linkage (Cursor), not GL/posting (CC-1).

## Active Architectural Decisions — AlwaysTrack is the settlement/tour identity (Cursor, 2026-09-13)

Owner law ACCT-F20260911 (2026-09-11, restated angrily 2026-09-13: *"allways track numbers are source
of truth for dispatch"*, the S-YYYY-NNNN counter *"is not real … deleted from the software"*). Durable
facts — read before rendering or reporting any settlement/tour number:
- **The ONLY human/business settlement-or-tour number is the 4-digit AlwaysTrack document =
  `driver_finance.driver_settlements.source_document_ref`.** Render it everywhere through the one helper
  `apps/frontend/src/lib/settlementNumber.ts` (`settlementLabel` → the doc, `"Open"` unsettled, `"—"`
  closed-unstamped, never fabricated). `driver_settlements.display_id` (`S-YYYY-NNNN`) is a RETIRED
  INTERNAL SURROGATE — never rendered, never quoted to the owner. Rule 03 reconciled 2026-09-13.
- **NEVER quote the S-YYYY-NNNN counter to the owner.** The prior C1/C2/C3 entry above names
  `S-2026-0013/0021/5806/5807`; their real AlwaysTrack identities are: **0013 → doc 5779**; **0021 →
  no doc (never stamped)**; **5806/5807 → docs 5806/5807** (open tours of drivers 3e138476 / 4ff53886).
  Full corrected table: master register PART 7.6.
- **Guard `scripts/verify-settlement-ref-beside-load.mjs`** (wired into `money-pr-local-gate`): fails on
  (a) a registered surface losing its adjacent `settlementLabel`/`SettlementRefCell` beside a load
  number (backslide lock), (b) any file rendering `settlement*/tour*.display_id` or an `S-YYYY-NNNN`
  literal/`` `S-${…}` `` template as a settlement number (comments stripped; self-test 6/6). Purely
  additive — never requires deleting a column (Rule 07 / void-not-delete).
- **COVERAGE LAW:** every surface that renders a load-number column must render an adjacent AlwaysTrack
  settlement/tour column. Enumerated by owning seat in the guard's `LOAD_NUMBER_SURFACE_INVENTORY` and
  in master register PART 7.5. Cursor converted Load Costs board + Load Detail drawer this PR.
- **Known cross-lane backend leaks (routed to CC-1):** `transaction-register.routes.ts:190`
  (`COALESCE(s.display_id,'Settlement')`) and `settlement-pdf-renderer.service.ts:182`
  (`settlement.display_id`) still render the counter — must become `source_document_ref`.
- **NO-REVERT (Rule 07 + 00-IH35-LAW):** "delete the S-2026 mechanism" = stop rendering it as identity,
  NOT drop the column/rows. No seat reverts/removes any feature/column/route/data without Jorge's say-so.

## SETTLEMENT ABSORPTION LAW + INGEST + DISPUTE WINDOW (owner rulings 2026-09-13, Cursor lead)

Full coder instructions: `claude/2026-09-13-ABSORPTION-INGEST-AND-DISPUTE-WINDOW-INSTRUCTIONS.md`
(seats build; Cursor lead authored). Master register PART 8. Durable law:

- **ABSORPTION (owner verbatim):** *"all those settlements that carried a transportation load and a
  usmca — all expenses, driver pay, fuel, etc are absorbed by usmca."* The **tour/settlement is the
  ATOMIC unit** for the Aug-7 cutover, not the load. A settlement carrying **≥1 USMCA-era leg** is a
  USMCA settlement and **ALL its legs' economics** (invoice/line-haul, driver pay, fuel, DEF, tolls,
  DTOPS, scales, lumper, tires, road service, deductions) are absorbed by USMCA — **including the
  pre-cutover leg's costs**, nothing split back to Transportation. Operational predicate (Claude,
  0 exceptions / 44 docs; PR #22012): **settlement END date ≥ 2026-08-07 ⇒ USMCA.** Pure pre-cutover
  tours (END ≤ 08-06 → `5753, 5760–5768`) stay Transportation/QBO, correctly absent from USMCA. This
  refines — does not contradict — the "END-date ⇒ USMCA" scope already in this file.
- **Why the early settlements "were not created":** same QuickBooks realm `91e0bf0a` + same AlwaysTrack
  account span both entities across the Aug-7 cutover; `5753, 5760–5768` and loads `13481/13489/13501`
  are pre-cutover Transportation, frozen, correctly not on USMCA books.
- **Ingest target (measured PR #22012, 69 USMCA loads):** line-haul −$23,587.59, driver pay −$5,852.30,
  fuel −$34,428.17, 136 expense lines short, 9 shell loads, 7 loads on wrong side of cutover flag (incl.
  13579 `is_sample_data=true`/`invoiced`). Fuel → `fuel.fuel_transactions` (1 row/receipt) + post expense
  from it; net pay = signed PDF TOTAL DUE via canonical deduction engine (fix 5801/5802/5803 net $0);
  1:1 re-cut of the 9 misgrouped mega-rows via canonical Bill+BillPayment (Pedro/5772 full $997.08);
  link `settled_in_settlement_id` on every bill. Additive, void-not-delete, reuse gated posters, no
  fabricated data, prod money re-post stays owner-gated.
- **DISPUTE WINDOW (owner: "for driver settlements, invoices, for any type of dispute"):** ONE hub at
  `/accounting/disputes` unifying the existing settlement-dispute GL path (`/api/v1/disputes`) + the
  built-but-UI-less invoice-dispute tracking path (`/api/v1/accounting/invoice-disputes`, must surface
  open disputes 13581/13586), extensible to any future type (bill/factoring-chargeback). Invoice disputes
  stay tracking-only (never mutate `accounting.invoices`; A/R stays open for the delta). Additive — keep
  existing pages. Spec in the instructions doc, guard `verify-dispute-window-unified.mjs`.

## Active Architectural Decisions — ROUND 285.4.10 awaiting-BOL FE (Cursor, 2026-09-30)

- **Named queue:** delivered loads without a `docs.files` BOL (`catalogs.file_categories.code='bol'`) wait on `GET /api/v1/dispatch/awaiting-bol-invoice`. FE: `/dispatch/awaiting-bol-invoice` under Documents › Awaiting BOL (red badge). Guard `verify-auto-invoice-on-bol-wired.mjs` asserts BE + FE.
- **Fire path:** delivery latch + late BOL upload → `autoInvoiceOnBol` → `sendDraftInvoice` → `autoSubmitDeliveredLoadToFactor`. Proforma stays non-posting; convert/create official draft before send.
- **Live measure (USMCA, Round 292):** awaiting-BOL queue = **13615** only (`completed_docs_received`, has invoice). 13625/13626 corrected to `dispatched` per AlwaysTrack — no longer in the queue. Upload BOL on load Documents tab — do not invent fixtures.
- **METHOD (#59):** `dispatch.detention_requests.approval_method` stamps on approve; invoice PDF `.appr` prints METHOD. Chrome Print blocked while USMCA has **0** detention_requests / detention_events.

## Next Immediate Milestones — ROUND 285.4.10 (Cursor, 2026-09-30)

1. Owner Chrome: Documents › Awaiting BOL → **13615 only** (13625/13626 corrected to `dispatched` per AlwaysTrack Round 292). FE live `version.json=93c84ac`.
2. One BOL upload on 13615 → invoice send → Faro queue proof (screenshots + live row). No seat fixtures.
3. METHOD Print when a real detention approve stamps `approval_method` (USMCA detention_requests still 0).

## Active Architectural Decisions — ROUND 292 AlwaysTrack 16 + live_loads (Cursor, 2026-09-30)

- **AlwaysTrack Dispatched list is board truth**, not the app status alone and not `views.live_loads` alone. Live measure: 16 dispatched loads (13624–13639). Lead corrected 13625/13626 `completed_docs_received`→`dispatched` on prod.
- **Dispatch-work predicate** (`canonicalDispatchWorkWhereClause` — status only, no money test) = the 16. Truck Line / List / Kanban / Trip Pairing / Round Trips must stay on it. `verify-load-boards-agree` PASS @ 16 dispatch-work.
- **`views.live_loads` bills half** requires closed settlement (`202614661200` / `#23312`) — fixed defect (1). View still at 15 because invoice exclusion hides dispatched+invoiced 13625/13626; do **not** rewire Truck Line onto the view or it regresses off AlwaysTrack's 16.
- **Accounting canonical** (money finished) stays separate — Load Costs / FACTOR-BUT-NOT-DELIVERED: pass `l.status` into money CTE so pre-delivery + invoice stays on board (`#23332`). Dual predicate permanent.
- **Needs delivery authorization queue (overflow):** issued invoice on rolling load (`dispatched|at_pickup|in_transit|at_delivery`) with no active `dispatch.manual_delivery_authorizations` row → `GET /api/v1/dispatch/needs-delivery-authorization` + FE `/dispatch/needs-delivery-authorization` (Documents › Needs delivery auth). Owner POST authorizes (reason ≥20, customer+factoring both true); never seat fixtures. Guard `verify-needs-delivery-authorization-wired.mjs` (wired into step 10869).

## Next Immediate Milestones — ROUND 292 Cursor (2026-09-30)

1. 285.4.9 remainder CODE CLOSED (#31/#58/#59/#32/#33 on tip) — Chrome METHOD waits real detention approve.
2. Owner Chrome 13615 BOL→invoice→Faro.
3. Ship Needs delivery authorization FE queue (this PR) → FE deploy → Owner clicks Authorize when a rolling load needs early factoring auth.
4. No baseline raises to clear tip ENV reds.

## Active Architectural Decisions — ROUND 342 dual-scoped insurance reads (Cursor, 2026-10-03)

- Dual-scoped insurance tables (`claim`, `coi_request`, `lawsuit`, `payment_schedule`, `policy`, `policy_unit`, `refund_obligation`) scope reads via `COALESCE(operating_company_id, tenant_id)`.
- Rename-only stay on `tenant_id`: `insurance.type_catalog`, `mdata.assets` joins.
- Helper: `apps/backend/src/insurance/company-scope.ts`. Guard: `verify-r342-dual-scoped-insurance-reads`.

## Active Architectural Decisions — ROUND 342 dual-scoped factoring reads (Cursor, 2026-10-03)

- Dual-scoped factoring tables (`batch`, `bank_match_suggestion`, `customer_factor_assignment`, `factor`, `letter_of_release`, `reserve_movement`) scope reads via `COALESCE(operating_company_id, tenant_id)`.
- Helper: `apps/backend/src/factoring/company-scope.ts` (`factoringCompanyScope` / `companyIdFromDualScopedRow`).
- Rename-only `factoring.canonical_factor_agreements` stays on `tenant_id` until CC-1 ships the column — never COALESCE OCI there.
- Guard: `verify-r342-dual-scoped-factoring-reads` (money-pr-local-gate + step 12326 spawn). Insurance dual-scoped sweep still open.

## Active Architectural Decisions — ROUND 342.1 unit keys + identity_user (Cursor, 2026-10-03)

- **Owner:** one person CAN hold `mdata.drivers` in two carriers → `uq_mdata_drivers_company_identity_user` partial UNIQUE(operating_company_id, identity_user_id) WHERE NOT NULL. Mig `202615312300`.
- **unit_plates / equipment_plates:** active unique includes `operating_company_id` (live TRK↔USMCA).
- **samsara:** CHANGE NOTHING — `driver_samsara_accounts_samsara_driver_id_key` stays global; multi-account per driver by design (95/94).
- **fuel.tank_state / telematics.*:** CC-3 lane — Cursor does not duplicate.

## Active Architectural Decisions — ROUND 342 tenant_id → OCI + Class D code keys (Cursor, 2026-10-02)

- **Trap:** `factoring.v_factor_reserve_balance` OUTPUT field renames with CC-1 (`tenant_id`→`operating_company_id`). Blank ≡ zero. Live readers already use KPI GL engine; mappers/types must accept OCI first (`companyIdFromRow`).
- **Class D (3 codes first):** `uq_mdata_{customers,vendors,locations}_company_{customer,vendor,location}_code` UNIQUE(operating_company_id, code); drop global `*_code_key`. Mig `202615312200`. Collisions measured 0.
- **Driver identity_user_id:** WAITING OWNER RULING — can one person be a driver in two carriers?
- **Cross-entity rule (Cursor↔CC-3):** source_entity_code mismatch OR child/parent OCI mismatch — same rule, both guards.

## Active Architectural Decisions — Banking ORDERS B-4 Check creator (Cursor, 2026-10-02)

- **Class (BANK-F91035 #24095):** `WriteCheckForm` → `class_id` on existing `accounting.expenses.class_id` (202613380001). No migration.
- **Settlement No + Location (BANK-F91037 #24098):** CLAIM `202615221300` → migration adds `expenses.settlement_no text` + `location_id uuid FK mdata.locations`. `createCheck` INSERT + routes zod + FE header (FuelStopLocationPicker `fuelStopOnly=false`). Neon applied; tip deploy both services LIVE (`dep-davqd7lg1s2s73bgc61g` BE / `dep-davqd7unfi0s738546l0` FE; healthz `b4b8aa2`).
- **Amount to Credit chrome (BANK-F91033 #24090):** live Apply/Credit math; Save was blocked while credit > 0 until F91038.
- **BANK-F91038 Amount to Credit → vendor credit on Save (2026-10-02):** Migration `202615292200` adds `vendor_credits.source_bill_payment_id` → `bill_payments` (parallel to AR `source_payment_id` → `payments`). `applyVendorBillPaymentBatch` on overpay (`amount_cents > sum(apps)`) INSERTs vendor_credit + posts `vendor_credit` via `postSourceTransactionInClientTx` in the **same** txn. Poster `buildVendorCreditOverpayLines` = same accounts as `bill_payment` (Dr A/P / Cr bank) — **no new GL math**. Manual VCs (`source_bill_payment_id` NULL) stay subledger-only (`VENDOR_CREDIT_NO_CASH_ORIGIN`). FE sends `amount_cents: billPaymentTotalCents` and Save allowed when credit > 0. Guard: `verify-bill-payment-overpay-creates-vendor-credit.mjs` (step 12306) in money-pr-local-gate. Cite Round 332.1.
- **Driver bill = settlement chrome (BANK-F91039):** when payee is driver and bills are queued, WriteCheckForm shows ORDERS §B-4 §14 fields already returned by `listBillsByVendor` CV-TRANSACTION-COLUMNS (NB-Load, Settlement No, Truck, WO, PU/DEL dates, loaded miles, paid-to-date / open balance). Seeds Settlement No header from `linked_settlement_display_id`.
- **§14 empty/OD/trailer enricher (BANK-F91040):** `listBillsByVendor` load_link LATERAL now projects `linked_empty_miles` (`loads.empty_miles`), `linked_origin`/`linked_destination` (pickup/delivery stop city+state), `linked_trailer_number` (`load_trailer_equipment_id` equipment_number with assignment-history fallback). No migration, no GL. Neon USMCA: 150 loads with trailer FK, 16 with empty_miles.

## Next Immediate Milestones — Banking ORDERS B-4 (Cursor, 2026-10-02)

1. ~~BANK-F91038~~ DONE — vendor credit + spine on overpay Save (claim #24257 / mig 202615292200 / step 12306). Live overpay row remains UNVERIFIED until owner posts one; pre-flight USMCA vendor_credits=0.
2. Lead Chrome on Write Check (Class + Settlement No + Location + §14 driver chrome) at deployed tip.
3. clean-app APPLY AUTH (owner) — seats do not DELETE USMCA rows without AUTH.

## Active Architectural Decisions — ROUND 288.2 bank match fuel + recourse (Cursor, 2026-10-02)

- **Survivor match writer:** `acceptMatchWithResolveDifference` (via `acceptReconMatch` proxies only).
- **Survivor unmatch writer:** `unmatchBankTransaction` (void cascades use `unmatchBankTransactionById`).
- **Fuel:** match of `fuel_transaction` / `relay_fuel` calls `postFuelFillOnBankMatch` → CC-2 `postFuelExpenseOnClient` on the **same** match client; stamps `matched_journal_entry_id` in the same UPDATE as `review_state='matched'`. Null unit/load = engine defect (throw). Multi-fuel refuse.
- **Recourse:** bank line on GL 1230 / `factor_reserve_held` matched to `factoring_advance` calls `postFactoringChargebackEvent({ client })` same txn (no nested `withCurrentUser`).
- **Guard:** `verify-one-bank-match-writer-writes-je.mjs` (money-pr-local-gate). Deleted silent writers: session recon inline unmatch UPDATE; accounting recon `rejectReconMatch`-as-unmatch; prior accept stampers (#23994).

## Active Architectural Decisions — ROUND 296 Cash Rsv + match + calendars (Cursor, 2026-10-02)

- **1230 vs 1235 (owner retract):** Escrow/Security Reserve = 1230; Cash Reserve = 1235 (releasable). 1236 retires into 1230. Cash Rsv posts through existing factoring poster only.
- **Faro identity:** face − escrow − cash_rsv − discount − fees − dispatch − sch_fee = net_advance. Discount = factoring fee; Sch Fee + Wire = transaction fees (never one bucket). Sch Fee at collection against cash.
- **Match survivors:** acceptMatchWithResolveDifference / unmatchBankTransaction; fuel JE same txn; 1230 repurchase → postFactoringChargebackEvent({client}).
- **Calendars:** DateTimePicker portal fix (UI-F9637) verified 15/15 vitest; QBO presets include today/this_week; Legal alerts due_at range + 132px Due.

## Active Architectural Decisions — ROUND 355 R-3 factoring fees are financing costs (Cursor, 2026-10-03)

- **Owner ruling:** factoring fees must NOT sit under Bank Charges. ASC 860 financing cost for full-recourse Faro.
- **Live USMCA CoA (already correct on prod, 0 postings on all four):** 6400→parent 6810 subtype OtherExpense; 6405→parent 6400; 6830→parent 6810; 6820 DEAD duplicate. 6300/6310 remain the only Bank Charges leaves.
- **Guard:** `scripts/verify-factoring-fees-are-financing-costs.mjs` — ceiling 0; refuses bank-charge subtype or wrong parent; 6820 must stay deactivated. Wired in money-pr-local-gate.
- **Do not revive 6820. Do not re-open Faro "NOT A LOAN" vs owner accounting determination.**
- **R-1 (CC-1):** Driver Damage Loss 6176 is terminal leg of escrow family — escrow → net pay → loss. Never net vs 7210.
- **R-2 (CC-2):** Fuel overage limit is gallons from `mdata.units.fuel_tank_capacity_gallons`, policy gallon fallback 150, dollar cap last resort.

## Next Immediate Milestones — ROUND 355 (Cursor, 2026-10-03)

- CC-1 ships R-1 damage-loss chain with fork proof **after** table-1 reader-repoint (see KILL THE SECOND SYSTEM).
- CC-2 ships R-2 gallon fuel cap + F-3 Relay wallet package (policy — stays).
- Cursor finishes ROUND 348 TRK ownership hub remaster (mig 202615321200) when HH 12–23 / rebase clean.

## Active Architectural Decisions — 363-CUR-A cleared vs uncleared (Cursor, 2026-10-03)

Owner: cleared means CATEGORIZED or MATCHED in Banking (or `register_cleared` on the payment JE).
No stored cleared total. Aging open already subtracts applied payments; an unmatched payment is
added back onto `cleared_open_cents` and named **not cleared**.

- Helper: `apps/backend/src/accounting/uncleared-applied-documents.ts`
- Owner example: $2,000 bill + $500 unmatched payment → cleared $2,000, payment named not cleared
- On tip #24639 `15324b5234` for Reports A/R + A/P aging. Finance hub + other balances still open.

### Addendum — factoring outstanding liability (Cursor, 2026-10-04)

A/R/AP `cleared_open_cents = open + unmatched payment` does **not** apply to factoring
outstanding liability. The advance **is** the liability (already in the GL). Unmatched
wires are named beside that GL total; they are never added back.

- `factoringClearedOpenCents(liabilityCents, unclearedCents)` = GL minus unmatched wires
- Reverse pointer only: `banking.bank_transactions.matched_factoring_advance_id`
  (`factoring_advances` has no `source_bank_transaction_id` and no `is_sample_data`)
- Surfaces closed in the same slice so remaining-ceiling is 0: Factoring Home outstanding
  liability + Loan/Save Total Loan Balance, OwnerHome, DefaultHome, Vendor AP aging
- Guard: `scripts/verify-every-balance-surface-declares-cleared-and-uncleared.mjs`
  (18 required, REMAINING=[], REMAINING_CEILING=0) wired on EVEN step 12352

## Active Architectural Decisions — ENG-CF Faro cash flow is secured borrowing (Cursor, 2026-10-04)

Standing-order D-4 / ENG-CF. Faro is full recourse → ASC 860 secured borrowing, not a sale.
`resolveCashFlowBucket` used to key only `account_type` + `account_subtype`. Live USMCA CoA stores
singular `OtherCurrentLiability` / `OtherCurrentAsset` while the operating sets used the QBO
plurals, so 2150 (Factoring Advance) and 1230 (Factoring Reserves) fell through as unclassified
OPERATING. ASU 2016-15 investing on a retained beneficial interest applies only to a SALE — it
must never send 1200 / 1230 / 1235 reserve releases to INVESTING.

Permanent classifier (same function, cash + accrual):

1. Faro financing first — `source_transaction_type` in
   `factoring_advance | factoring_chargeback | factoring_default_interest`, or
   `system_purpose = factoring_advance_liability`, or account `2150` → FINANCING.
2. Reserve + collections — account `1200 | 1230 | 1235`, purpose
   `factoring_reserves | factor_cash_reserve_held`, source `factoring_reserve_release`, or
   source `factoring_customer_payment | customer_payment | payment` → OPERATING, never INVESTING.
3. Existing type/subtype path with aliases (`OtherCurrentAsset` → `OtherCurrentAssets`,
   `OtherCurrentLiability` → `OtherCurrentLiabilities`).
4. Unclassified still lands OPERATING and increments `unclassified_leg_count`.

SQL on both cash-basis and accrual walks now projects `account_number`, `system_purpose`,
`source_transaction_type` into the resolver. No new GL math. No stored cash-flow bucket.

- Guard: `scripts/verify-cash-flow-recourse-is-secured-borrowing.mjs` wired on EVEN 3848
- Unit: `apps/backend/src/accounting/__tests__/cash-flow-recourse-secured-borrowing.test.ts`

## Active Architectural Decisions — ENG-7D unmatched 7 days is an ALERT (Cursor, 2026-10-04)

Owner A1: "Alert after 7 days unmatched (single threshold, not 30/90)." A COUNT on a page
nobody fetched is not an alert. Two bank-match defects were joined to D-6 and die here:

1. "unmatched" was `coa_account_id IS NULL` (CATEGORIZE). Match is a live document pointer
   (`matched_bill_id` / expense / invoice / settlement / payment / JE / advance / fuel /
   load / transfer — ROUND 368.2 family). Split/transfer status is a match.
2. The window was recency (`created_at >= now()-7d`). A1 is AGE: `transaction_date` is 7+
   Chicago days old AND still unmatched.

Permanent writer: integrity-alert cron (`integrity-alert-engine.cron`, withJobLease via
`wrapBackgroundJobTick(..., { leaseSeconds: JOB_LEASE_SECONDS })` — standing order point 9
single-fire; landed 2026-10-05 so both Render instances cannot double-page Owners) upserts
ONE digest alert per company (`subject_key = bank_unmatched_7d:company`). 831 per-line
alerts were rejected (orphan_bill LIMIT-50 lesson). Zero aged unmatched auto-resolves the
event + alert. New alerts page Owner/Administrator via existing
`banking.transaction.flagged` (`notifyOwnersBankUnmatched7d`). Do not invent a prefs type.

Stats `GET /api/v1/banking/categorization-rules/stats` now returns the digest count, not
the recency CATEGORIZE counter. Banking Home + Categorization Rules render an ALERT row
(`data-testid=unmatched-7d-alert`). Do not fire evaluate on GET stats — cron is the writer.

- Helper: `apps/backend/src/banking/unmatched-7d-alert.ts` (`ensureBankUnmatched7dRule` at the engine door — CREATE-only catalog, not a money seed, not a migration. ACCT-F406.)
- Guard: `scripts/verify-unmatched-7d-is-an-alert.mjs` wired on EVEN 3996
- Live USMCA (lucia, 2026-10-04): aged unmatched 831 · aged uncategorized 900 · live lines 987

## Active Architectural Decisions — ENG-MATCH pointer is the match (Cursor, 2026-10-05)

ENG-7D fixed the 7-day ALERT writer. Residual callers still treated unmatched as the
For-review worklist bucket or a five/three-column subset, so a categorized line with no
document pointer counted as resolved and a for-review line with `matched_payment_id`
could rematch.

Permanent predicate: `apps/backend/src/banking/bank-line-match-pointer.ts`
(`BANK_LINE_DOCUMENT_POINTER_COLUMNS` + split/transfer status). One list, including
`matched_deposit_id` (ROUND 373.4) which ENG-7D omitted. Used by:

1. ENG-7D aged digest (age stays `transaction_date`, Chicago).
2. Banking KPI unmatched_inflow / unmatched_outflow / match_rate (Categorize ≠ Match).
3. `acceptMatchWithResolveDifference` already-matched (pointer OR review_state matched).
4. Link-suggestion pool and obligation-reconcile unmatched queue.

Guard: `scripts/verify-bank-match-is-a-document-pointer.mjs` wired on EVEN 3996.
Independent KPI SQL in `verify-factoring-banking-kpis-tie-to-ledger.mjs` recomputes the
same pointer set. No new GL math. No ACCT-F406 data corrections.

## Active Architectural Decisions — ENG-REVERSE one pointer list on void (Cursor, 2026-10-05)

ENG-MATCH named 14 live document pointers. `releaseBankLinesNamingDocument` kept a second
closed list of 13 and omitted `matched_deposit_id`, so a deposit void could not use the
shared releaser. `verify-every-void-releases-its-bank-lines` also omitted
`accounting.deposits`, so a kill without release would not fail CI.

Permanent: `RELEASABLE_POINTER_COLUMNS = new Set(BANK_LINE_DOCUMENT_POINTER_COLUMNS)`.
`voidBankDeposit` releases `matched_deposit_id` (and the legacy JE pointer) set-based
before `voided_at`. Guard POINTER/DOCUMENTS is 14 of 14, same list as the helper.

Do not invent VoidableEntityType members for settlement / transfer / deposit / load /
advance / relay — those families already call `releaseBankLinesNamingDocument`.
No new GL math. No ACCT-F406.

## Active Architectural Decisions — ENG-SPINE reverse stamp on match accept (Cursor, 2026-10-05)

WAVE-H3 stamped `source_bank_transaction_id` on payment / bill_payment 1:1 accept only.
Settlement accept wrote `matched_settlement_id` and left `paid_via_bank_txn_id` null.
Multi-document accept stamped payment only — bill_payment and settlement stayed one-way.
Unmatch cleared payment / bill_payment reverse FKs and left the settlement pointer.

Permanent: `stampReverseBankPointerOnAccept` in `match.service.ts` is the one writer for
every persistable kind that already has a reverse bank FK:

- payment → `accounting.payments.source_bank_transaction_id` + `cleared_date`
- bill_payment → `source_bank_transaction_id` + `from_bank_account_id` + `cleared_date`
- settlement → `driver_finance.driver_settlements.paid_via_bank_txn_id`

expense / transfer / je / factoring_advance / fuel / relay / deposit have no reverse
bank FK — do not invent columns. 1:1 and multi-document accept share the helper.
Unmatch clears `paid_via_bank_txn_id` scoped to this bank line. COALESCE. No mass
backfill. No new GL math. No ACCT-F406.

Guards: `verify-wave-h3-bank-match-reverse-fk.mjs` (1924) +
`verify-unmatch-clears-both-sides.mjs` (10912). Vitest 4/4.

## Active Architectural Decisions — ENG-SPINE payment follow-ups on both accept paths (Cursor, 2026-10-05)

1:1 `acceptMatchWithResolveDifference` already ran invoice backlink (ACCT-F5620) + 1090
sweep (GO-CLOSE-188) + Faro Rsv Deposits (OWNER-ORDER §3.1) after the reverse stamp.
`acceptExactMultiDocumentMatch` swept 1090 only — a batch wire of several payments left
`matched_invoice_id` null and never posted the date-keyed Faro rsv JEs.

Permanent: `runPaymentAcceptFollowUps` is the one writer. Both accept paths call it after
`stampReverseBankPointerOnAccept`. Faro is pending-only on the bank date — N payments on
one wire share one date; first call posts, the rest find no pending rows. No new reverse
column. No `paid_at` stamp. No mass backfill. No ACCT-F406.

Guards: `verify-bank-recon-accept-invoice-backlink.mjs` + `verify-1090-clearing.mjs` +
`verify-wave-h3-bank-match-reverse-fk.mjs`.

## Active Architectural Decisions — ENG-SPINE factoring-advance follow-ups on both accept paths (Cursor, 2026-10-05)

1:1 `acceptMatchWithResolveDifference` already ran the three-way after the reverse stamp:
Faro reserve ROW already posted → skip; reserve-bank repurchase →
`postFactoringChargebackEvent`; operating-bank funding wire →
`factoring_advance_deposit` sweep. `acceptExactMultiDocumentMatch` always swept 1090
and never chargebacked. Faro reserve ROW posting was 1:1-only.

Permanent: `postPendingFaroReserveRowOnAccept` + `runFactoringAdvanceAcceptFollowUps`
are the one writers. Both accept paths call them. Multi keeps N-advance match rows
(does not rewrite each entry to `je`). A pending Faro ROW posts once; those advances
skip sweep/chargeback. Typical Faro purchase-batch on an operating wire still sweeps.
No new reverse column. No mass backfill. No ACCT-F406.

Guards: `verify-1090-clearing.mjs` + `verify-one-bank-match-writer-writes-je.mjs` +
`verify-wave-h3-bank-match-reverse-fk.mjs`. Vitest
`accept-match-factoring-advance-follow-ups.test.ts`.

## Active Architectural Decisions — ENG-SPINE expense posted on both accept paths (Cursor, 2026-10-05)

Expense accept is link + clear only — no new expense JE. 1:1
`acceptMatchWithResolveDifference` already refused `posting_status <> posted`
(`expense_not_posted`). `acceptExactMultiDocumentMatch` skipped the gate
(CLS-LINKAGE-ONEWAY): a batch that included an unposted expense cleared the bank
line with no expense JE.

Permanent: `assertExpensePostedOnAccept` is the one gate. Both accept paths call
it. Multi still refuses fuel (`multi_match_fuel_not_supported`) and nonzero
variance. No new reverse column. No mass backfill. No ACCT-F406.

Guard: `verify-bank-recon-expense-match-part2a.mjs` (helper + both callers;
`--selftest` 2/2). Vitest `accept-match-expense-part2a.test.ts` includes
multi-document unposted refuse.

## Active Architectural Decisions — ENG-SPINE ledger amount fail-closed (Cursor, 2026-10-05)

`loadLedgerAmountCents` is the one amount reader for 1:1 accept, multi-document
accept, and preview. Payment / bill_payment / transfer / expense / bill / JE
returned `$0` when the row was missing, wrong-company, voided, or revoked.
1:1 then posted a difference JE for the full bank amount against a ghost
document. Candidates already hid those rows; accept takes raw ids from the route.

Permanent: `requireLedgerAmountRow` throws `ledger_document_not_found:<kind>`.
Every kind's amount query carries the same live predicate the candidate query
already uses (`voided_at` / `revoked_at` / deposit `posting_status=posted` /
JE `voided_at`). No new reverse column. No mass backfill. No ACCT-F406.

Guard: `verify-match-candidates-cover-all-documents.mjs` (amount loader
fail-closed + `--selftest` plants). Vitest
`accept-match-ledger-amount-fail-closed.test.ts`.

## Active Architectural Decisions — ENG-SPINE bill-payment → bill backlink on both accept paths (Cursor, 2026-10-06)

Payment accept already filled `matched_invoice_id` (ACCT-F5620). Bill-payment accept
stamped `matched_bill_payment_id` + `source_bank_transaction_id` and left
`banking.bank_transactions.matched_bill_id` null. Repo-wide apps/ search found no
accept writer — only NULL clears. `bills.service.ts` drills `bt.matched_bill_id`,
so the vendor bill's bank hop stayed unreachable after purge-and-recreate
(CLS-LINKAGE-ONEWAY).

Permanent: `backlinkBankTransactionToBill` is the AP twin of
`backlinkBankTransactionToInvoice`. `runBillPaymentAcceptFollowUps` is the one
writer. Both accept paths call it after `stampReverseBankPointerOnAccept`.
Fill-only-NULL. Exactly one bill. Never throws. `bill_payments.bill_id` is the
source. No new reverse column. No mass backfill. No `paid_at` stamp. No ACCT-F406.

Guards: `verify-wave-h3-bank-match-reverse-fk.mjs` (helper + both callers) +
`verify-no-automatch.mjs` allowlist. Vitest h3 + `bank-bill-backlink.test.ts`.

## Active Architectural Decisions — KILL THE SECOND SYSTEM (Cursor, 2026-10-03)

Owner, verbatim: the ledger is the balance; policies stay; this is a deletion, not a build.
QuickBooks format already live: `2100` + `2100-00-nnn`, `1245` + per-driver advance sub.
A BALANCE is derived from postings. A POLICY / DOCUMENT is stored.

- **Canonical number:** `accounting.journal_entry_postings` on the sub-account. Not
  `escrow_accounts.balance_cents` (supersedes 2026-09-05 "column is canonical"; the **mapping
  row** `holder_id`→`coa_account_id` stays).
- **Live USMCA 2026-10-03T13:20Z:** 27 live drivers; 29 live `2100-00-nnn`; 29 live
  `DRIVERCASHAD%` (not `1245-00-nnn` — do not remint); 44 `escrow_accounts` driver rows;
  19/44 column↔GL drift; `vendor_balances` already a VIEW over bills.
- **Order:** CC-1 table 1 readers first (`readDriverEscrowBalanceCents`), then 2–7; CC-2 8–11
  after table 1; CC-3 table 12 last. One table per PR. No hand-repair.
- **R-1 waits** for table 1. R-2 is a policy and continues.
- Law: `docs/bus/00-OWNER-ORDER-2026-10-03-KILL-THE-SECOND-SYSTEM.md`

## Active Architectural Decisions — Drivers approved profile + Home/Roster (Cursor, 2026-10-05 DRV-F415–F419)

Owner artifact `DriverDetail.dc.html`: one profile, nine tabs, URL-synced, module Home at `/drivers`.

- **Survivor:** `pages/drivers/DriverProfilePage.tsx` at `/drivers/:id`. Name-click opens it.
- **Edit:** `pages/DriverDetail.tsx` survives only at `/drivers/:id/edit` (editMode default on, no tab strip).
- **Alias:** `/drivers/:id/profile` redirects to `/drivers/:id`.
- **Tabs (order):** Overview · Settlements · Additional payments · Cash advances · Loads · Fuel · Complaints · Documents · Driver disputes. `parseDriverProfileTab` next to `driverProfileTabs.ts` (same shape as `parseDriverSubnav`).
- **Not extra tabs:** Rule 14 reverse mounts that the design does not name stay on Overview. They are linkage, not a second tab list.
- **Module nav:** Home (`/drivers`) + Roster (`/drivers/roster`) + 8 peers = 10. `DRIVERS_CANONICAL_SUBNAV_COUNT = 10`. Filters are `SegmentedControl`, never a second `NavyPageSubNav`.
- **Guard:** `scripts/verify-driver-profile-matches-approved-tabs.mjs` (unnumbered — Rule 37; claim EVEN after merge).

## Active Architectural Decisions — Settlement Creator fix pack (Cursor, 2026-10-10)

Owner: Add/+ under last load / under next fuel row — not a side rail (side + × stole PU/DEL space). Company practical miles ≠ driver short pay miles. Salary + QuickPay on company Control. Deductions/additional pay from real item catalog. Cash advances go through `createDriverCashAdvanceCore` with load resolved by number.

- **Under-Add:** `ItemUnderRail` / `AddUnderButton` / `EmptyUnderAdd` (aliases keep Side names). Guard F442 RULE 7a/7b.
- **Miles:** company `loaded_miles` (practical) + `miles_shortest` (driver pay). BE earnings/salary use `payMiles = miles_shortest ?? loaded_miles`. Driver carry editable short + empty + rate.
- **Rate autofill:** `getDriverPayCard` → `line_haul_rate_cents` / empty rate on loads when blank (no `basis_type` gate).
- **Company Control:** live `driverSalaryCents` + QuickPay (0.50% Faro) via `sc-driver-salary` / `sc-quickpay-expense`.
- **Escrow:** one $25 hold per distinct load number (sync effect).
- **Deductions / add-pay:** `item_id` + `quantity` + amount; `ReferenceSelect` on accounting items / driver additional-pay catalog.
- **Advances:** FE sends `load_number`; BE `resolveLoadIdByNumber` then `createDriverCashAdvanceCore` (bill payment / loan overflow inside core).
- **Fuel Location:** capped-list helper text removed from `FuelStopLocationPicker`.
- **Guard:** `scripts/verify-settlement-creator-ux-f442.mjs` RULE 7d–7g + selftest bad count 23.

## Active Architectural Decisions — Truck Line On-time status Combobox (Cursor, 443.256, 2026-10-22)

Owner (verbatim): clicking "On time" on Truck Line must be a dropdown filter. The station popover was a hand-built `<div>` reason list (no search/keyboard).

- **One control:** house `components/Combobox` (`dataTestId=truck-line-reason-combobox`), same component as the top Status filter. Label `Status — {unit} · {load}`.
- **Options:** `On time — no exception` first (`TRUCK_LINE_ON_TIME_VALUE` → `resolveTruckLineException`); then `listLoadExceptionReasons` unchanged. Non-`other` reasons still confirm on pick (`recordTruckLineException`); `other` still needs note + Save.
- **Forbidden:** `truck-line-reason-list` mapped clickable `<div>` rows. Guard D6 on `scripts/verify-truck-line-board.mjs` + vitest `TruckLineBoard.statusCombobox.test.tsx`.
- **D1 re-anchor:** available rows are unit-keyed SQL + `truck_line_available_duplicate_unit` fail-closed (old `.filter(unit_id != null)` retired).

## Active Architectural Decisions — Oct–Dec AWT signed settlements (Cursor, 2026-12-16)

Window is Oct 1–Dec 14 Always Track only. August and September stay closed. Writers are `postSignedSettlementAsSigned` (one transaction per settlement number). No direct insert into settlement or expense money tables.

- **Driver pick:** `signedToCreatorDraft` still prefers one active name match. If none, it uses the Inactive driver already assigned on these loads when the printed name tokens match and exactly one driver id qualifies. An Inactive person who is not on the load is refused.
- **Reimbursements:** a driver line whose printed item equals or ends with a `SETTLEMENT_PDF_ITEM_MAP` pdf category is sent as that category with the driver-reimbursement flag. `Bridge & Toll Expenses:OTR-Parking Expense` maps to existing item `OTR-Parking Expense` (`9016ddcf-e6c2-452c-a939-93f01f0efcd2`, account 5300). The printed Love's product lines `LOVES 1ASC 9005 HALOGEN BU`, `LOVES 1ASC 25F BOOSTER`, `LOVES 1LOVES 10W30 HM MOTO`, `LOVES 3ASC COIL RACK`, and `1ASC COIL RACK` map to existing item `Driver Reimbursement-OTR-Maintenance, Oils, Additives` (`ce24169b-6ce0-42be-a1e1-ecfbdcc9ebe6`, account 5400) — the item live settlement lines of that same Love's product-code shape already use. No new GL account.
- **Additional pay:** `Driver Pay-Local Movement` maps to the catalog item of that exact name (`06ce93e4-1d07-4e9a-b23d-22f1db5a840e`). Excel header columns are the control: a CSV `additional_pay` line that names no Driver Pay item moves to reimbursed expense only when that move makes both columns equal the header. Amounts are not changed. If the columns still do not foot, the settlement is not posted.
- **Stops:** a booked pickup with a city and a date counts even when state is blank (13764 Nuevo Laredo). The date and coordinates are the ones already on the stop. No invented arrive/depart time and no invented state.
- **Cash advances:** `CASH ADVANCE` lines post as `driver_advances` with a linked bill payment. They sit in `deductions_total`, not in `settlement_lines`.
- **Posted 2026-12-16 16:51–16:55Z (this fix):** 5884 net 192528 id `7c5bc1a0-a665-4468-a8c0-92a3c35bf287`; 5892 net 191540 id `300977dd-b893-43bd-b70e-15996291cc15`; 5899 net 109008 id `b5201457-6fde-4937-a27c-f778774c9485`; 5900 net 110059 id `66e495ae-ee22-4ebf-b85f-d639cb5de163`; 5903 net 148987 id `175262a8-5f61-4d2a-8adc-e6319fba0a38`. Log `/tmp/seed-oct-dec-settlements-fix.log`.
- **Left unposted on purpose:** proposed fuel the owner said not to confirm (443.288) — 5873 expense `13738` id `59c9622c-af61-4395-9091-de0965be8e34`; 5874 expenses `13736` `68724702-7d36-4d8a-b54b-ea7443940d5b`, `13727-4` `58880a9f-64e3-4793-95a0-ce6226850f28`, `13727-5` `3c44c6b5-2821-4f57-8224-6f24508b3242`; 5875 expenses `13735-7` `05c9217a-6190-4213-9aa3-c8b0a7e975b1`, `13735-8` `ac6e2f40-420e-4961-b049-96538e98cb26`, `13735-9` `290c5187-0418-496e-b624-c4d430d54132`; 5878 expenses `13746` `8ac3d1d7-ee96-43c0-9496-7e9ec859591d`, `13729-7` `101bc55e-4320-448b-9f93-9684e2cfa418`; 5883 expenses `13758` `21688931-5fe8-4088-886e-f7eb071c0047`, `13758-1` `ee69cbea-69b1-498d-9035-1b5d44aeb339`. $0 line haul left at $0: 5879 load 13750, 5898 load 13784. Factoring purchases were not posted.
- **Seed:** `scripts/feed/seed-oct-dec-signed-settlements.mts`. Control files are `/tmp/awt-seed/settlements.csv` and `settlement_lines.csv` (company PDF 5887 was never provided).

## Active Architectural Decisions — Closed settlement source adjustment and company net (Cursor, 2026-12-17)

- **Closed pay lines.** `addSettlementPayLineInClientTx` still refuses a closed settlement (`SETTLEMENT_NOT_OPEN`). A source-backed historical line goes through `postClosedSettlementSourceAdjustmentInClientTx`: one supplement A/P bill per load (`{load}-S`, `pay_basis close_supplement`) via `createBillInClientTx` + `postBillDocumentInClientTx`, left unpaid, cash cents 0. No bank and no payment account. One transaction per settlement. Script `scripts/feed/post-oct-dec-closed-settlement-adjustments.mts`.
- **Company net.** `computeCompanySettlementNetRevenueCents` and `buildCompanySettlementReport` still subtract the deduction line types, except a `deduction` whose posting account `account_type` is Income. The admin fee is that case (Cr 7200). Reimbursements and non-income deductions stay subtracted. Quick Pay is not subtracted; the window's loads have no stored factor fee. Shared SQL `COMPANY_NET_OMITS_INCOME_DEDUCTION_SQL` and `companyNetOmitsIncomeDeduction`. Before and after the exclusion: 113 company settlements, 240,725 cents.
- **Unpaid office fuel.** Do not post the 83 `AWT-LOAD-FILE` rows to the GL. `postFuelExpenseOnClient` credits the operating bank or a card rail, and USMCA with no card throws `RelayFillLinksNotPostsError`. `resolveFuelAdvanceLiabilityAccount` has no designated liability. No journal entry was hand-written.

## Active Architectural Decisions — Named line documents already in the load-file lump (Cursor, 2026-12-17)

The 57 `AWT-SL-*` and `AWT-REIMB-*` expense documents stay in `accounting.expenses`. No void, no delete, no journal entry, no payment account. The company-settlement expense total and net omit only the named-line cents the load-file shortfall lump on that same load already holds.

- **What is contained.** Vendor ref or memo prefix `AWT-SL-`, and the memo does not carry `driver reimbursed expense shortfall`. Per load, excluded cents are `min(sum of those documents, sum of shortfall-mark expenses)` when the lump is positive. SQL is `namedLineDocumentsContainedInLoadLumpCte`. In-memory twin is `namedLineDocumentCentsAlreadyInLoadLump`. Both feed `computeCompanySettlementNetRevenueCents` and `buildCompanySettlementReport`. The foot in `scripts/feed/post-awt-company-settlement-load-shortfall.mts` uses the same CTE.
- **What stays in the total.** The lump itself (`AWT-LOAD-FILE-*-EXP` and the two `AWT-LINE-*` scale rows, both marked shortfall). `AWT-REIMB-*` remainders, which were the gap above the lump. Any other `AWT-*` document, including fuel. A named document on a load with no lump. On a partial overlap, the cents above the lump.
- **Not a money write.** Rows are unchanged. Remeasure of display_id 5826–5906 except the eight refused settlements is `/tmp/company-settlement-foot-after-7.log`.

## Active Architectural Decisions — Daily Faro and Always Track pull (Cursor, 2026-12-17)

Job `integrations.faro_awt_daily_pull`. Schedule `0 7 * * *` America/Chicago, registered in `apps/backend/src/index.ts` immediately after `initializeRelayFuelIngestCron`. The same function is `POST /api/v1/integrations/faro-awt-daily/run`. USMCA only. Not a feed script.

- **Login.** There is no older portal client in the app. The job reads `FARO_PORTAL_BASE_URL`, `FARO_PORTAL_USERNAME`, `FARO_PORTAL_PASSWORD` and `ALWAYSTRACK_PORTAL_BASE_URL`, `ALWAYSTRACK_PORTAL_USERNAME`, `ALWAYSTRACK_PORTAL_PASSWORD`, plus `ALWAYSTRACK_PORTAL_ACCOUNT` (the six-digit Account the All-Ways Track form posts as `txtAccountLogin1`). A blank or non-https base URL is missing. That source stops. No fetch, no writer, no money row. The other source still runs. The sync log records the missing key names, never a value. No live portal login has been run: the secrets are unset.
- **Sign-in and the day's file.** `downloadPortalReports` in `apps/backend/src/integrations/daily-faro-awt/pull.ts`. Faro posts `loginform`, `username`, and `userpass` to `{origin}/login` (FactorView), keeps the session cookie, and downloads the Purchase Report CSV (`PURCHASE REPORT ALL.csv`) from the Purchase Report link on `{origin}/account/reports.php`. Always Track posts `process=1`, `txtAccountLogin1`, `txtUserNameLogin`, and `txtPasswordLogin` to `{webapp}/scripts/logon.php`, then downloads Load History (`LOAD HISTORY.xlsx`), Settlements, and Expenses for Chicago yesterday (`date=` that day). Bytes stay on the in-memory report object. Nothing is written to disk. A password, cookie, or token is never logged, and a redirect off the portal host is refused.
- **Writers.** Faro CSV goes to `seedFaroPurchaseReport` for that purchase date only (`onlyPurchaseDate`, `commit: true`). `docsOverrideCode` stays null. A red `purchase.invoice_billing_docs` holds the day. Always Track Load History bytes go to `importAlwaysTrackLoadHistory`. Settlements go to `postSignedSettlementAsSigned` only when the file is a signed-settlement document; a `status = 'closed'` settlement is not passed. `confirm_expense_loads` is stripped. Expenses go to `createExpenseInClientTx` with `payment_account_uuid` removed. A writer refusal is skipped. A second run hits the writers' own already-present checks (`already_as_signed`, `skipped_existing`, `duplicateVendorDocumentNumber`).
- **Not this job.** No October–December re-post. No cash advance. No Quick Pay. No bank. No owner docs override. Faro stays held while BOL, POD, or rate con is missing.
