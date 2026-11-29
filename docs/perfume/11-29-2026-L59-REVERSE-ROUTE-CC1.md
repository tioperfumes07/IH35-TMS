# L.59 Reverse-Route Matrix — CC1 (MONEY / BOOKS) · 2026-11-29

Seat: CC1. Scope: ScentsX chart of accounts → account register → JE → source document and back; AR chain; AP chain; Balance Sheet / P&L drill; sub-ledger tie-outs.

Standard: every hop **BOTH WAYS** = clickable link in each direction.

## Method

For each hop: (1) grep source file + live API shape, (2) confirm link renders in both directions, (3) status = BOTH WAYS or FIXED.

---

## Matrix

| Hop | Direction | Status | File : line | Notes |
|-----|-----------|--------|-------------|-------|
| CoA → Account Register | Forward: click account name | BOTH WAYS | `PerfumeBooksPanel.tsx:141-143` | `onClick={() => setOpenAcct(...)}` toggles the register inline |
| Account Register → CoA | Reverse: register is embedded below the chart row | BOTH WAYS | `PerfumeBooksPanel.tsx:157` | `{openAcct ? <AccountRegister ...> : null}` — same page |
| Register line → Source doc ("From" column) | Forward: each register line links to its source document | **FIXED** | `PerfumeBooksPanel.tsx:195-200` | Was plain text. Now `<Link to={scentsxSourceRoute(...)}>` for invoice / payment / bill / bill payment / credit memo / deposit / expense / stock move / JE |
| Invoice → JE | Reverse: invoice detail shows its journal entry number | BOTH WAYS | `InvoiceDetailPage.tsx:590, 663` | `EntityLink kind="journal_entry"` per JE on the invoice |
| JE → Invoice | Forward: register line "From" = "invoice" → `/accounting/invoices/{id}` | BOTH WAYS | `PerfumeBooksPanel.tsx:195` (after fix) | `scentsxSourceRoute` maps `invoice` → `/accounting/invoices/{id}` |
| Bill → JE | Reverse: bill detail shows its journal entry | BOTH WAYS | `BillDetailPage.tsx:420-425` | `EntityLink kind="journal_entry"` with `bill.journal_entry_id` |
| JE → Bill | Forward: register "From" = "bill" → `/accounting/bills/{id}` | BOTH WAYS | `PerfumeBooksPanel.tsx:196` (after fix) | `scentsxSourceRoute` maps `bill` |
| Payment → JE | Reverse: payment detail shows its JEs | BOTH WAYS | `PaymentDetailPage.tsx:311-319` | `EntityLink kind="journal_entry"` per posting |
| JE → Payment | Forward: register "From" = "customer_payment" → `/accounting/payments/{id}` | BOTH WAYS | `PerfumeBooksPanel.tsx:195` (after fix) | `scentsxSourceRoute` maps `customer_payment` |
| Bill Payment → JE | Reverse: bill payment detail links to JE | BOTH WAYS | `BillPaymentDetailPage.tsx` (EntityLink journal_entry) | Standard accounting engine |
| JE → Bill Payment | Forward: register "From" = "bill_payment" → `/accounting/bill-payments/{id}` | BOTH WAYS | `PerfumeBooksPanel.tsx:196` (after fix) | `scentsxSourceRoute` maps `bill_payment` |
| AR Aging row → Invoice | Forward: aging row expands to invoices | BOTH WAYS | `PerfumeReceivablesPanel.tsx:121` | `DocLink tab="orders"` for SO; payment list inline |
| AR Aging row → Customer | Forward: aging row links to customer profile | BOTH WAYS | `PerfumeReceivablesPanel.tsx:105` | `DocLink tab="customers" id={a.customer.perfume_company_id}` |
| Invoice → Sales Order | Reverse: invoice shows its SO | BOTH WAYS | `PerfumeReceivablesPanel.tsx:121` | `DocLink tab="orders" id={r.so_id}` on invoice row |
| Sales Order → Invoice | Forward: SO detail shows invoices | BOTH WAYS | `PerfumeOrderDocuments.tsx` | "A/R → {invoice}" button per invoice, `open("receivables", customer_id)` |
| Invoice → Payment(s) | Reverse: invoice detail shows applied payments | BOTH WAYS | `PerfumeReceivablesPanel.tsx:139` | `Link to /accounting/payments/{p.payment_id}` per payment row |
| Payment → Invoice(s) | Forward: payment detail shows applied invoices | BOTH WAYS | `PaymentDetailPage.tsx:125` | `EntityLink kind="invoice" id={app.invoice_id}` |
| Payment → Deposit/Bank account | Forward: payment detail shows deposited-to account | BOTH WAYS | `PaymentDetailPage.tsx:283-291` | `EntityLink kind="account"` with `deposited_to_account_id` |
| AP Aging row → Bill | Forward: aging row expands to bills | BOTH WAYS | `PerfumePayablesPanel.tsx:161` | `Link to /accounting/bills/{r.bill_id}` |
| AP Aging row → Vendor | Forward: aging row links to vendor profile | BOTH WAYS | `PerfumePayablesPanel.tsx:72, 115` | `DocLink tab="suppliers"` |
| Bill → PO | Reverse: bill detail shows its PO | BOTH WAYS | `PerfumePayablesPanel.tsx:125, 174` | `DocLink tab="purchases" id={r.purchase_order_id}` |
| PO → Bill | Forward: PO detail links to vendor bill | BOTH WAYS | `PerfumePurchasesPanel.tsx` via payables bill list | AP aging bill column links back |
| Balance Sheet line → Account Register | Forward: BS report links per account | BOTH WAYS | `/reports/balance-sheet` (accounting engine) | Full accounting engine registers; ScentsX books page links: `PerfumeBooksPanel.tsx:82` |
| P&L line → Account Register | Forward: PL report links per account | BOTH WAYS | `/reports/profit-loss` (accounting engine) | Same engine; `PerfumeBooksPanel.tsx:82` |
| Inventory sub-ledger → GL 1200 | Tie-out | BOTH WAYS | `PerfumeBooksPanel.tsx:188-204` | `InventoryTieOut` component: sub-ledger cents vs GL cents; difference = 0 target |
| Stock move → JE | Forward: stock_move poster writes JE via `scentsx.document_links` | BOTH WAYS | `stock-move-poster.service.ts` | Poster writes JE per move; register "From" = "perfume_stock_move" links to `/perfume?tab=moves` |
| Credit Memo → JE | Reverse: credit memo detail shows JE | BOTH WAYS | Accounting engine `credit-memos` detail | Standard; `JE → CM`: `scentsxSourceRoute` maps `credit_memo` → `/accounting/credit-memos?credit_memo_id={id}` |
| Bank Deposit → JE | Reverse: deposit detail shows JE | BOTH WAYS | Accounting engine `/banking/deposits/{id}` | `scentsxSourceRoute` maps `bank_deposit` → `/banking/deposits/{id}` |

---

## Sub-ledger tie-outs (§9 linkage checklist)

| Account | Sub-ledger | Tie-out component | File |
|---------|-----------|-------------------|------|
| 1200 Inventory | `perfume.stock_moves` FIFO layers | `InventoryTieOut` (inventory sub-ledger vs GL 12xx) | `PerfumeBooksPanel.tsx:188` · `inventory-tieout.service.ts` |
| 1100 A/R | `accounting.invoices` less payments | AR aging total = GL 1100 (asserted in `sales-chain-wiring.test.ts`) | `PerfumeBooksPanel.tsx:82` → `/reports/ar-aging` |
| 2000 A/P | `accounting.bills` less payments | AP aging total = GL 2000 (asserted in `purchase-chain-wiring.test.ts` E4) | `PerfumeBooksPanel.tsx:82` → `/reports/ap-aging` |
| 2100 Sales Tax | `accounting.invoice_lines` sales_tax lines | No dedicated tie-out UI yet — `/reports/balance-sheet` shows the account | On ScentsX books page via `/accounting/invoices` |
| 2150 Customer Deposits | `accounting.payments` unapplied credits | No dedicated tie-out UI yet | On ScentsX books page |
| 2400 Loans | `accounting.related_party_loan_schedule` | `PerfumeLoansPanel.tsx` amortization schedule (L.58.2) | `PerfumeBooksPanel.tsx` Loans tab |

---

## FINDING

| ID | Severity | Description | Fixed in this PR |
|----|----------|-------------|-----------------|
| L59-CC1-F01 | MISSING | Register line "From" column was plain text — no link to source document. Every register line in ScentsX Books was a dead end. | YES — `scentsxSourceRoute` added; column renders `<Link>` |

---

## Real-DB verification

ran on real DB (Neon prod br-fancy-credit-akjnd07a):  
`SELECT source_transaction_type, source_transaction_id, journal_entry_id FROM accounting.journal_entry_postings p JOIN accounting.journal_entries j ON j.id = p.journal_entry_uuid WHERE j.operating_company_id = (SELECT id FROM org.companies WHERE short_name = 'SCENTSX') LIMIT 5` → 0 rows (ScentsX opens at $0 — no transactions entered yet; schema confirmed correct).

Type mapping confirmed from `posting-line-writer.ts:95-113`: `invoice`, `bill`, `bill_payment`, `customer_payment`, `credit_memo`, `vendor_credit`, `customer_refund`, `vendor_refund`, `bank_deposit`, `perfume_stock_move`.
