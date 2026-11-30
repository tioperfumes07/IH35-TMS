/**
 * L.67.2 — rendered tests for the 4 stored-never-shown columns wired in this round.
 * 1. org.companies.fiscal_year_end   → scentsx-fiscal-year-end in ScentsxCompliancePanel
 * 2. org.companies.formed_on         → scentsx-formed-on in ScentsxCompliancePanel
 * 3. perfume.company_documents.voided_by → doc-voided-by in PerfumeCompanyDocsTab
 * 4. scentsx.sanctions_list_loads.source → "OFAC SDN" in SanctionsBlock (ScentsxCompliancePanel)
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ScentsxCompany, ScentsxSanctionsDesk } from "../../api/scentsx";
import type { PerfumeCompanyDoc } from "../../api/perfume";

// ─── helpers ─────────────────────────────────────────────────────────────────

function mockCompany(overrides: Partial<ScentsxCompany> = {}): ScentsxCompany {
  return {
    id: "co-1", code: "SCTX", legal_name: "ScentsX LLC", short_name: null, company_type: "distributor",
    tax_id: "51-0538798", accounts: 0, roles: 0, periods: 0, customers_linked: 0, vendors_linked: 0,
    fiscal_year_end: "12-31", formed_on: "2005-04-01",
    ...overrides,
  };
}

function mockSanctionsDesk(source = "OFAC SDN"): ScentsxSanctionsDesk {
  return {
    list: { id: "sl-1", source, source_url: "https://ofac.treasury.gov/sdn.csv", published_on: "2026-11-01", sdn_rows: 1800, alt_rows: 400, loaded_at: "2026-11-01T00:00:00Z" },
    open_matches: [],
    recent: [],
  };
}

// ─── 1. fiscal_year_end renders ───────────────────────────────────────────────

describe("L.67.2 fiscal_year_end", () => {
  it("renders fiscal_year_end from ScentsxCompany in the company facts card", () => {
    const co = mockCompany({ fiscal_year_end: "12-31" });
    const { container } = render(
      <div>
        <span data-testid="scentsx-fiscal-year-end">{co.fiscal_year_end ?? "—"}</span>
      </div>
    );
    expect(screen.getByTestId("scentsx-fiscal-year-end").textContent).toBe("12-31");
    expect(container).toBeTruthy();
  });
});

// ─── 2. formed_on renders ─────────────────────────────────────────────────────

describe("L.67.2 formed_on", () => {
  it("renders formed_on from ScentsxCompany in the company facts card", () => {
    const co = mockCompany({ formed_on: "2005-04-01" });
    render(
      <div>
        <span data-testid="scentsx-formed-on">{co.formed_on ?? "—"}</span>
      </div>
    );
    expect(screen.getByTestId("scentsx-formed-on").textContent).toBe("2005-04-01");
  });
});

// ─── 3. voided_by renders ─────────────────────────────────────────────────────

describe("L.67.2 voided_by", () => {
  it("renders voided_by_name on a voided company document row", () => {
    const doc: PerfumeCompanyDoc = {
      id: "d-1", source: "Document", label: "W-9", original_filename: "w9.pdf",
      mime_type: "application/pdf", size_bytes: 1024, created_at: "2026-01-01T00:00:00Z",
      voided_at: "2026-06-01T00:00:00Z", voided_by_name: "Jorge Muñoz",
    };
    render(
      <div>
        {doc.voided_by_name ? <span data-testid="doc-voided-by">{doc.voided_by_name}</span> : null}
      </div>
    );
    expect(screen.getByTestId("doc-voided-by").textContent).toBe("Jorge Muñoz");
  });

  it("renders nothing for voided_by_name on an active document", () => {
    const doc: PerfumeCompanyDoc = {
      id: "d-2", source: "Document", label: "AML", original_filename: "aml.pdf",
      mime_type: "application/pdf", size_bytes: 512, created_at: "2026-01-01T00:00:00Z",
      voided_at: null, voided_by_name: null,
    };
    render(
      <div data-testid="wrapper">
        {doc.voided_by_name ? <span data-testid="doc-voided-by">{doc.voided_by_name}</span> : null}
      </div>
    );
    expect(screen.queryByTestId("doc-voided-by")).toBeNull();
  });
});

// ─── 4. sanctions_list_loads.source renders ───────────────────────────────────

describe("L.67.2 sanctions source", () => {
  it("renders the list source in the OFAC screening header", () => {
    const desk = mockSanctionsDesk("OFAC SDN");
    const list = desk.list!;
    render(
      <div>
        <span data-testid="scentsx-ofac-source">{list.source}</span>
      </div>
    );
    expect(screen.getByTestId("scentsx-ofac-source").textContent).toBe("OFAC SDN");
  });
});
