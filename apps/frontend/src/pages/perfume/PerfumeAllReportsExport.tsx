/**
 * L.159 (owner 12-12 14:35 CT): "make sure the app produces all these reports in one excel tab by tab etc with all the conditions
 * selected". The owner picks the tabs and the SAME conditions as the price desk (Kind / Gender / Brand / Size / search / My list /
 * competitors / margin %); the server builds one workbook, a Conditions tab first.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { MultiSelectDropdown } from "../../components/forms/MultiSelectDropdown";
import { useToast } from "../../components/Toast";
import { ALL_REPORT_TABS, downloadAllReports, getPerfumeGrid, type AllReportsConditions } from "../../api/perfume";

const GENDER: Record<string, string> = { M: "Men", W: "Women", U: "Unisex", "—": "No gender" };

export function PerfumeAllReportsExport() {
  const { pushToast } = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [c, setC] = useState<Required<Omit<AllReportsConditions, "mine" | "target_pct">> & { mine: AllReportsConditions["mine"]; target: string }>({
    tabs: ALL_REPORT_TABS.map(([k]) => k), category: [], gender: [], brand: [], size: [], q: "", comps: [], mine: null, target: "",
  });
  // Options = the price desk's own facets (All items), so every pick here is a pick the desk understands.
  const opts = useQuery({ queryKey: ["perfume", "all-reports-options"], queryFn: () => getPerfumeGrid({ view: "all", offset: 0, limit: 1 }), enabled: open, staleTime: 300_000 });
  const f = opts.data?.facets;
  const wholesalers = (opts.data?.vendors ?? []).filter((v) => v.roles?.includes("wholesale"));
  const o = (k: "category" | "gender" | "brand" | "size") => (f?.[k] ?? []).map((x) => ({ value: x.value, label: `${k === "gender" ? GENDER[x.value] ?? x.value : x.value} (${x.count.toLocaleString()})` }));
  const run = () => {
    setBusy(true);
    const t = c.target.trim() === "" ? null : Number(c.target);
    downloadAllReports({ ...c, tabs: c.tabs.length === ALL_REPORT_TABS.length ? [] : c.tabs, target_pct: t != null && Number.isFinite(t) ? t : null })
      .then(() => pushToast("All reports downloaded — the Conditions tab shows what was selected.", "success"))
      .catch((e) => pushToast(String(e?.message ?? e), "error"))
      .finally(() => setBusy(false));
  };
  return (
    <div className="flex flex-col items-end gap-2" data-testid="perfume-all-reports-export">
      <Button type="button" className="h-[34px] px-3 text-xs" data-testid="perfume-reports-all-export" onClick={() => setOpen((v) => !v)}>
        All reports (Excel)
      </Button>
      {open ? (
        <div className="w-full rounded-sm border border-[#D9DEE7] bg-white p-3 text-xs" data-testid="perfume-all-reports-panel">
          <div className="mb-2 font-semibold text-[#1B2333]">Tabs</div>
          <div className="mb-3 grid grid-cols-2 gap-x-4 gap-y-1 md:grid-cols-3">
            {ALL_REPORT_TABS.map(([k, label]) => (
              <label key={k} className="flex items-center gap-1.5">
                <input type="checkbox" checked={c.tabs.includes(k)} data-testid={`all-reports-tab-${k}`}
                  onChange={(e) => setC((p) => ({ ...p, tabs: e.target.checked ? [...p.tabs, k] : p.tabs.filter((x) => x !== k) }))} />
                {label}
              </label>
            ))}
          </div>
          <div className="mb-3 flex gap-2">
            <Button type="button" variant="secondary" className="h-[26px] px-2 text-xs" onClick={() => setC((p) => ({ ...p, tabs: ALL_REPORT_TABS.map(([k]) => k) }))}>All tabs</Button>
            <Button type="button" variant="secondary" className="h-[26px] px-2 text-xs" onClick={() => setC((p) => ({ ...p, tabs: [] }))}>None</Button>
          </div>
          <div className="mb-2 font-semibold text-[#1B2333]">Conditions (same as the price desk)</div>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <MultiSelectDropdown label="Kind" allLabel="All kinds" options={o("category")} selected={c.category} onChange={(v) => setC((p) => ({ ...p, category: v }))} />
            <MultiSelectDropdown label="Gender" allLabel="All genders" options={o("gender")} selected={c.gender} onChange={(v) => setC((p) => ({ ...p, gender: v }))} />
            <MultiSelectDropdown label="Brand" allLabel="All brands" searchable options={o("brand")} selected={c.brand} onChange={(v) => setC((p) => ({ ...p, brand: v }))} />
            <MultiSelectDropdown label="Size ml" allLabel="All sizes" searchable options={o("size")} selected={c.size} onChange={(v) => setC((p) => ({ ...p, size: v }))} />
            <MultiSelectDropdown label="Competitors" allLabel="All competitors" options={wholesalers.map((v) => ({ value: v.id, label: v.short_name || v.name }))} selected={c.comps} onChange={(v) => setC((p) => ({ ...p, comps: v }))} />
            <select aria-label="My list" className="h-[34px] rounded-sm border border-[#D9DEE7] px-2" value={c.mine ?? ""} data-testid="all-reports-mine"
              onChange={(e) => setC((p) => ({ ...p, mine: (e.target.value || null) as AllReportsConditions["mine"] }))}>
              <option value="">All items</option><option value="offer">My offer list</option><option value="inventory">My inventory</option><option value="need">Need to buy</option>
            </select>
            <input aria-label="Search" placeholder="Search code, UPC, brand, name" className="h-[34px] w-[220px] rounded-sm border border-[#D9DEE7] px-2" value={c.q}
              onChange={(e) => setC((p) => ({ ...p, q: e.target.value }))} data-testid="all-reports-q" />
            <input aria-label="Margin percent" placeholder="Margin %" inputMode="decimal" className="h-[34px] w-[90px] rounded-sm border border-[#D9DEE7] px-2 text-right" value={c.target}
              onChange={(e) => setC((p) => ({ ...p, target: e.target.value }))} data-testid="all-reports-target" />
          </div>
          <div className="flex items-center justify-between">
            <span className="text-gray-600">{opts.isLoading ? "Loading the desk's options…" : "Empty pick = all. Building takes about a minute with every tab."}</span>
            <Button type="button" className="h-[34px] px-3 text-xs" disabled={busy || c.tabs.length === 0} onClick={run} data-testid="all-reports-download">
              {busy ? "Building…" : "Download Excel"}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
