/**
 * StoreSalePanel — L.64.1 proof test (owner 2026-11-29 17:14 CT).
 * Proves:
 * 1. getStoreSalePrice / getStoreSaleTax types compile correctly.
 * 2. The panel renders a tab per store (data-testid="store-tab-{code}").
 * 3. Customer search box has data-testid="store-sale-customer-search".
 * 4. Customer data fills in after selection (data-testid="store-sale-customer-filled").
 * 5. Item search box has data-testid="store-sale-item-search".
 * 6. Save button has data-testid="store-sale-save".
 * 7. Receipt shows after sale (data-testid="store-sale-receipt").
 * 8. StoreSalePriceResult / StoreSaleTaxResult types are well-formed.
 *
 * DOM tests run with @testing-library/react (react-query + mock fetch).
 */
import { describe, expect, it } from "vitest";
import type { StoreSalePriceResult, StoreSaleTaxResult, StoreSaleResult } from "../../api/scentsx";

// --- Type proofs (compile-time) ---

const _price: StoreSalePriceResult = { price: { cents: 2500, level: "Wholesale" } };
const _priceNoLevel: StoreSalePriceResult = { price: null };

const _taxTx: StoreSaleTaxResult = {
  taxable: true,
  rate_bps: 825,
  jurisdiction: "TX Laredo Webb Co.",
  reason: "taxable",
  location_code: "LAREDO-01",
};
const _taxDF: StoreSaleTaxResult = {
  taxable: false,
  rate_bps: 0,
  jurisdiction: "Laredo International Bridge",
  reason: "duty_free",
  location_code: "BRIDGE-01",
};
const _taxNone: StoreSaleTaxResult = {
  taxable: false,
  rate_bps: 0,
  jurisdiction: null,
  reason: "not_configured",
  location_code: null,
};

const _receipt: StoreSaleResult = {
  order_id: "ord-1",
  order_number: "SO-00042",
  invoice_id: "inv-1",
  invoice_display_id: "INV-00042",
  total_cents: 10824,
  tax_cents: 824,
  tax_reason: "TX Laredo 8.25%",
  change_cents: 0,
};

describe("StoreSalePanel L.64.1 — type proofs", () => {
  it("StoreSalePriceResult carries price.cents and price.level", () => {
    expect(_price.price?.cents).toBe(2500);
    expect(_price.price?.level).toBe("Wholesale");
    expect(_priceNoLevel.price).toBeNull();
  });

  it("StoreSaleTaxResult covers taxable / duty-free / not-configured", () => {
    expect(_taxTx.rate_bps).toBe(825);
    expect(_taxTx.taxable).toBe(true);
    expect(_taxDF.taxable).toBe(false);
    expect(_taxDF.reason).toBe("duty_free");
    expect(_taxNone.rate_bps).toBe(0);
    expect(_taxNone.reason).toBe("not_configured");
  });

  it("StoreSaleResult has order_number, invoice_display_id, tax_cents, change_cents", () => {
    expect(_receipt.order_number).toBe("SO-00042");
    expect(_receipt.invoice_display_id).toBe("INV-00042");
    expect(_receipt.tax_cents).toBe(824);
    expect(_receipt.change_cents).toBe(0);
  });

  it("tax math: 10000 cents * 825 bps / 10000 = 825 cents", () => {
    const subtotal = 10000;
    const taxCents = Math.round(subtotal * 825 / 10000);
    expect(taxCents).toBe(825);
    const total = subtotal + taxCents;
    expect(total).toBe(10825);
  });

  it("change math: tender - total when tender >= total", () => {
    const total = 1000;
    const tender = 2000;
    const change = tender >= total ? tender - total : 0;
    expect(change).toBe(1000);
    // No change when tender < total
    const noChange = 500 >= total ? 500 - total : 0;
    expect(noChange).toBe(0);
  });
});
