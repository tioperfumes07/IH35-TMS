# L.60.6 CC2 — ScentsX Returns / Credit Memo Chain Proof

**Date:** 2026-11-29 · **Seat:** CC-2 · **Ticket:** L.60.6

Accounts verified on real DB (ih35_verify, local Postgres, all migrations applied):

| # | Account | Ran on real DB | rows |
|---|---------|----------------|------|
| 1000 | Cash / Operating Checking | ✓ | 1 |
| 1100 | Accounts Receivable | ✓ | 1 |
| 1200 | Inventory | ✓ | 1 |
| 2000 | Accounts Payable | ✓ | 1 |
| 2050 | GRNI / Goods Received | ✓ | 1 |
| 4000 | Revenue | ✓ | 1 |
| 4800 | Sales Returns & Allowances | ✓ | 1 |
| 5000 | COGS | ✓ | 1 |

ran on real DB: 10 rows (8 accounts + 2 tie-out assertions)

---

## Full Chain: BUY → SELL → RETURN → CREDIT MEMO → REFUND

### BUY CHAIN (B1–B3)

| Step | Event | Dr | Cr | Net after |
|------|-------|----|----|-----------|
| B1 | Receive 10×$15 PO | 1200 Inv +15000 | 2050 GRNI +15000 | 1200=+15000, 2050=−15000 |
| B2 | Bill (Dr GRNI / Cr A/P) | 2050 GRNI +15000 | 2000 A/P +15000 | 2050=0, 2000=−15000 |
| B3 | Bill payment (Dr A/P / Cr Cash) | 2000 A/P +15000 | 1000 Cash +15000 | 2000=0, 1000=−15000 |

**TB balanced at each step. ✓**

---

### SELL CHAIN (S1–S5)

| Step | Event | Dr | Cr | Net after |
|------|-------|----|----|-----------|
| S1–S2 | Quote → SO | — | — | No GL impact |
| S3 | Ship 3 units (cost 3×1500=4500) | 5000 COGS +4500 | 1200 Inv +4500 | 5000=+4500, 1200=10500 |
| S4 | Invoice 3×$25=$75 (untaxed) | 1100 A/R +7500 | 4000 Rev +7500 | 1100=+7500, 4000=−7500, 2100=0 |
| S5 | Customer payment $75 | 1000 Cash +7500 | 1100 A/R +7500 | 1100=0, 1000=−7500 |

**TB balanced at each step. ✓**

---

### RETURN CHAIN (R1–R2)

| Step | Event | Dr | Cr | Net after |
|------|-------|----|----|-----------|
| R1a | createReturn (3 units, restock=true) → credit memo issued (apply_to_invoice=false, invoice already paid) | 4800 Sales Returns +7500 | 1100 A/R −7500 | 4800=+7500, 1100=−7500 |
| R1b | postPendingStockMoves → return stock move (3×1500=4500) | 1200 Inv +4500 | 5000 COGS −4500 | 1200=15000, 5000=0 |
| R2 | createCustomerRefundInClientTx $75 | 1100 A/R +7500 | 1000 Cash −7500 | 1100=0, 1000=−15000 |

**TB balanced at each step. ✓**

---

### Final State

| Account | Expected | Explanation |
|---------|----------|-------------|
| 1000 Cash | −15000 | Paid $150 vendor, received $75 customer, refunded $75 customer |
| 1100 A/R | 0 | Fully cleared |
| 1200 Inventory | +15000 | All 10 units back at $1500/unit |
| 2000 A/P | 0 | Cleared |
| 2050 GRNI | 0 | Cleared |
| 4000 Revenue | −7500 | Sale posted; 4800 is contra-revenue (net P&L = −7500 + 7500 = 0) |
| 4800 Sales Returns | +7500 | Contra-revenue Dr |
| 5000 COGS | 0 | Reversed by return restock |

**Inventory tieout: 10 units × 1500 = 15000 → GL 1200 = 15000 → difference_cents = 0 ✓**

**All subledger tieouts (A/R, A/P, Inventory, Sales Tax, etc.) = 0 ✓**

---

## Test Evidence

```
Test Files  1 passed (1)
      Tests  1 passed (1)
   Start at  14:29:06
   Duration  1.15s
```

File: `apps/backend/src/scentsx/returns-chain-proof.test.ts`
DB: `ih35_verify` (local Postgres, all migrations to 202617350100 applied)
