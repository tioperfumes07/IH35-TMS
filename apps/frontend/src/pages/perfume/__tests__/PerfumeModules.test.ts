import { describe, expect, it } from "vitest";
import { PERFUME_MODULES, perfumeModuleOf } from "../perfumeModules";

// Owner 2026-11-27 17:25 CT: one company record, shown as a Vendors center and a Customers center (QuickBooks).
describe("perfume modules — Vendors and Customers centers on the one company record", () => {
  it("Vendors holds the vendor list, its price lists and payables; Customers holds customers, accounts, ranking, receivables", () => {
    expect(PERFUME_MODULES.find((m) => m.id === "vendors")?.tabs).toEqual(["vendorshome", "vendors", "bills", "payables", "suppliers", "vendorranking"]);
    expect(PERFUME_MODULES.find((m) => m.id === "customers")?.tabs).toEqual(["customershome", "customers", "accounts", "ranking", "salespeople", "receivables", "invoices", "salesbymonth", "salesbyyear"]);
    expect(PERFUME_MODULES.find((m) => m.id === "leads")?.tabs).toEqual(["sort", "contacts", "excel"]);
    expect(perfumeModuleOf("suppliers").id).toBe("vendors");
    expect(perfumeModuleOf("receivables").id).toBe("customers");
    expect(perfumeModuleOf("invoices").id).toBe("customers");
  });
  it("every tab sits in exactly one module", () => {
    const all = PERFUME_MODULES.flatMap((m) => m.tabs);
    expect(new Set(all).size).toBe(all.length);
  });
});

// L.57.3 — Catalogs and Mail home tabs first.
describe("perfume modules — Catalogs and Mail have home tabs first", () => {
  it("Catalogs first tab is catalogshome", () => {
    expect(PERFUME_MODULES.find((m) => m.id === "catalogs")?.tabs[0]).toBe("catalogshome");
  });
  it("Mail first tab is mailhome", () => {
    expect(PERFUME_MODULES.find((m) => m.id === "mail")?.tabs[0]).toBe("mailhome");
  });
});

// Owner 2026-11-28 21:37 CT: "every single module must follow the transp app format, a home page for each module".
describe("perfume modules — Sales, Purchasing, Items have home tabs first", () => {
  it("Sales first tab is saleshome", () => {
    expect(PERFUME_MODULES.find((m) => m.id === "sales")?.tabs[0]).toBe("saleshome");
  });
  it("Purchasing first tab is purchasinghome", () => {
    const ptabs = PERFUME_MODULES.find((m) => m.id === "purchasing")?.tabs ?? [];
    expect(ptabs[0]).toBe("purchasinghome");
  });
  // Owner 2026-11-29 17:14 CT: "receive inventory should be in inventory module".
  it("Receive inventory lives in the Inventory module, right after its home", () => {
    const itabs = PERFUME_MODULES.find((m) => m.id === "inventory")?.tabs ?? [];
    expect(itabs.slice(0, 2)).toEqual(["invhome", "receiving"]);
    expect(PERFUME_MODULES.find((m) => m.id === "purchasing")?.tabs).not.toContain("receiving");
  });
  it("Items first tab is itemshome", () => {
    expect(PERFUME_MODULES.find((m) => m.id === "items")?.tabs[0]).toBe("itemshome");
  });
});

// Owner 2026-11-28 19:28 CT: "we are still missing compliance module".
describe("perfume modules — Compliance is its own module", () => {
  it("the Compliance tab sits in the Compliance module, not in Books", () => {
    expect(PERFUME_MODULES.find((m) => m.id === "compliance")?.tabs).toEqual(["compliance"]);
    expect(perfumeModuleOf("compliance").id).toBe("compliance");
    expect(PERFUME_MODULES.find((m) => m.id === "books")?.tabs).not.toContain("compliance");
  });
});

// ROUND 144.1: PR #30785 linked the research review lists to tab=contacts&sub=needseye / rejectedfinds, but the All contacts panel was
// mounted without those sections, so the links opened "All contacts A–Z" and the two lists were on no screen.
describe("research review lists are reachable (ROUND 144.1)", () => {
  it("every /perfume?tab=contacts&sub= link of the research strip is a section the All contacts panel mounts and a Leads menu entry", async () => {
    const { readFileSync } = await import("node:fs");
    const dir = `${process.cwd().replace(/\/apps\/frontend$/, "")}/apps/frontend/src/pages/perfume`;
    const strip = readFileSync(`${dir}/PerfumeResearchQueue.tsx`, "utf8");
    const subs = [...strip.matchAll(/to="\/perfume\?tab=contacts&sub=(\w+)"/g)].map((m) => m[1]);
    expect(subs.sort()).toEqual(["needseye", "rejectedfinds"]);
    const desk = readFileSync(`${dir}/PerfumeDeskPage.tsx`, "utf8");
    const mounted = /<PerfumeContactsPanel key="all" sections=\{\[([^\]]+)\]\}/.exec(desk)?.[1] ?? "";
    const menu = (PERFUME_MODULES.find((m) => m.id === "leads")?.subtabs?.contacts ?? []).map(([k]) => k);
    for (const s of subs) { expect(mounted).toContain(`"${s}"`); expect(menu).toContain(s); }
    expect(readFileSync(`${dir}/PerfumeSortContacts.tsx`, "utf8")).toContain("<ResearchStrip />");
  });
});
