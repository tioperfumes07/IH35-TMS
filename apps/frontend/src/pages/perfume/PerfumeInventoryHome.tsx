/**
 * PERFUME-INVENTORY HOME — owner 2026-11-28 20:53 CT: "in inventory, i gave you the file inv file for hk, that is the items and inventory that
 * should be in the app, with all the relevant data, and sales of items for the past months, aging inventory, etc. so create a better inventory
 * home page with kpis, and aging inventory and correct filters, searchboxes, etc."
 *
 * Reads the CURRENT HK "Inventory aging report" snapshot (+ the item sales for its period). Every number is a sum of the report's lines —
 * nothing is typed here. KPIs, the aging bar and the site rows are clickable filters; the item table under them follows every filter.
 */
import { useRef, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { ParityTable } from "../../components/parity/ParityTable";
import { KpiCard } from "../../components/layout/KpiCard";
import { ListErrorState } from "../../components/ListErrorState";
import { getPerfumeInventoryHome, importPerfumeHkSalesLines, type PerfumeInvHome, type PerfumeAgingBucket, type PerfumeInvHomeFilters, type PerfumeInvHomeRow, type PerfumeInvHomeTop } from "../../api/perfume";
import { tr } from "./perfumeI18n";
import { scrollToList } from "./perfumeKpiDrill";
import { ctl, DASH, DocLink, money, usDate } from "./perfumeDocParts";
import { SelectCombobox } from "../../components/Combobox";

const BUCKETS: Array<{ id: PerfumeAgingBucket; label: string; color: string }> = [
  { id: "0_30", label: "0–30 days", color: "#2E7D5B" },
  { id: "31_60", label: "31–60 days", color: "#7FA650" },
  { id: "61_90", label: "61–90 days", color: "#D9A23A" },
  { id: "91_120", label: "91–120 days", color: "#D9733A" },
  { id: "120", label: "Over 120 days", color: "#B83A3A" },
];
const SITE_KIND: Record<string, string> = { warehouse: "Warehouse", store: "Retail store", transit: "In transit", consignment: "Consignment", quarantine: "Quarantine",
  airport_duty_free: "Airport duty free", border_duty_free: "Border duty free" };
const GENDER: Record<string, string> = { M: "Men", W: "Women", U: "Unisex" };
const MOVEMENT: Record<NonNullable<PerfumeInvHomeFilters["movement"]>, string> = { selling: "Sold in the period", no_sales: "No sales in the period", aged_no_sales: "Over 120 days and no sales",
  store_selling: "Selling in the stores", wholesale_only: "Sold only wholesale (008)" };
/** Ricardo (HKG) 2026-11-23: wholesale is basically warehouse 008; the rest are the stores. Fragrance & beauty is this desk's group. */
const DEFAULT_GROUP = "03";
const n0 = (v: unknown) => (v == null ? DASH : Number(v).toLocaleString("en-US", { maximumFractionDigits: 0 }));
const pct = (v: number | null | undefined) => (v == null ? DASH : `${(v * 100).toFixed(1)}%`);
const big = (c: unknown) => { const d = Number(c) / 100; return Math.abs(d) >= 1e6 ? `$${(d / 1e6).toFixed(2)}M` : Math.abs(d) >= 1e4 ? `$${(d / 1e3).toFixed(1)}K` : money(c); };
type SiteRow = PerfumeInvHome["sites"][number];
const section = "space-y-2 rounded-[3px] border border-[#D8E0E8] bg-white p-3";
const h2 = "text-card-title";

export function PerfumeInventoryHome() {
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [importMsg, setImportMsg] = useState<string | null>(null);

  const handleHkImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    setImporting(true); setImportMsg(null);
    try {
      const r = await importPerfumeHkSalesLines(file);
      setImportMsg(`Imported ${r.inserted} lines (${r.linked} linked), ${r.date_min} – ${r.date_max}`);
      void qc.invalidateQueries({ queryKey: ["perfume", "inventory"] });
    } catch (err) {
      setImportMsg(`Import failed: ${(err as Error).message ?? "unknown error"}`);
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const [q, setQ] = useState("");
  const [sites, setSites] = useState<string[]>([]);
  const [bucket, setBucket] = useState<PerfumeAgingBucket | "">("");
  const [brand, setBrand] = useState("");
  const [gender, setGender] = useState<"" | "M" | "W" | "U">("");
  const [ptype, setPtype] = useState("");
  const [movement, setMovement] = useState<"" | NonNullable<PerfumeInvHomeFilters["movement"]>>("");
  const [sort, setSort] = useState<NonNullable<PerfumeInvHomeFilters["sort"]>>("value");
  const [group, setGroup] = useState<string>(DEFAULT_GROUP);
  const f: PerfumeInvHomeFilters = { q: q.trim() || undefined, sites: sites.join(",") || undefined, bucket: bucket || undefined, brand: brand || undefined,
    gender: gender || undefined, product_type: ptype || undefined, group: group || undefined, movement: movement || undefined, sort, dir: sort === "name" || sort === "days_supply" ? "asc" : "desc", limit: 5000 };
  const home = useQuery({ queryKey: ["perfume", "inventory", "home", f], queryFn: () => getPerfumeInventoryHome(f), placeholderData: (p) => p });
  // The site list, the aging bar's totals for "all" and the filter lists come from the unfiltered report.
  const all = useQuery({ queryKey: ["perfume", "inventory", "home", "all", group], queryFn: () => getPerfumeInventoryHome({ limit: 1, group: group || undefined }) });
  const d = home.data; const k = d?.kpis;
  const filtered = Boolean(f.q || f.sites || f.bucket || f.brand || f.gender || f.product_type || f.movement);
  const clear = () => { setQ(""); setSites([]); setBucket(""); setBrand(""); setGender(""); setPtype(""); setMovement(""); };
  const groups = all.data?.filters.groups ?? d?.filters.groups ?? [];
  const agingTotal = useMemo(() => (d?.aging ?? []).reduce((t, a) => t + a.value_cents, 0), [d]);
  const toggleSite = (code: string) => setSites((s) => (s.includes(code) ? s.filter((x) => x !== code) : [...s, code]));

  if (home.isError) return <ListErrorState title={tr("perfume.invhome.error", "Couldn't load the inventory home")} status={0} message={(home.error as Error)?.message} onRetry={() => void home.refetch()} />;
  if (home.isLoading) return <div className="p-4 text-xs text-[#5B6B7A]" data-testid="perfume-invhome-loading">{tr("perfume.invhome.loading", "Loading the inventory report…")}</div>;
  if (!d?.snapshot) {
    return (
      <section className={section} data-testid="perfume-invhome-empty">
        <h2 className={h2}>{tr("perfume.invhome.empty_title", "No HK inventory report loaded yet")}</h2>
        <p className="text-xs text-[#5B6B7A]">{tr("perfume.invhome.empty_body", "The inventory home reads the HK system's Inventory aging report and the item sales for the same period. Once one is loaded it shows here.")}</p>
      </section>
    );
  }
  const s = d.snapshot;
  const siteRows = all.data?.sites ?? d.sites;
  const siteTotal = siteRows.reduce((t, x) => t + Number(x.value_cents), 0);
  const brands = all.data?.filters.brands ?? d.filters.brands;
  const types = all.data?.filters.product_types ?? d.filters.product_types;

  return (
    <div className="space-y-3" data-testid="perfume-invhome">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-page-title text-[#1B2B3A]" style={{ textWrap: "balance" }}>{tr("perfume.invhome.title", "Inventory home")}</h1>
          <p className="text-xs text-[#5B6B7A]" data-testid="perfume-invhome-source">
            {s.label} · {tr("perfume.invhome.asof", "on hand as of")} {usDate(s.as_of)}
            {s.sales_from && s.sales_to ? <> · {tr("perfume.invhome.sales", "sales")} {usDate(s.sales_from)} – {usDate(s.sales_to)} ({k?.period_days ?? DASH} {tr("perfume.invhome.days", "days")})</> : null}
            {s.source_file ? <> · {s.source_file}</> : null}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {filtered ? <Button type="button" variant="secondary" className="h-[30px] px-3 text-xs" onClick={clear} data-testid="perfume-invhome-clear">{tr("perfume.invhome.clear", "Clear all filters")}</Button> : null}
          <input ref={fileRef} type="file" accept=".xlsx,.xlsb,.xls" className="hidden" data-testid="perfume-invhome-hk-import-input" onChange={(e) => void handleHkImport(e)} />
          <Button type="button" variant="secondary" className="h-[30px] px-3 text-xs" disabled={importing} onClick={() => fileRef.current?.click()} data-testid="perfume-invhome-hk-import-btn">
            {importing ? tr("perfume.invhome.importing", "Importing…") : tr("perfume.invhome.import_hk_sales", "Import HK Sales")}
          </Button>
        </div>
      </div>
      {importMsg ? <p className="rounded-sm border border-[#D8E0E8] bg-white px-3 py-1.5 text-xs text-[#1B2B3A]" data-testid="perfume-invhome-import-msg">{importMsg}</p> : null}
      {groups.length ? (
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label={tr("perfume.invhome.groups", "Item group")} data-testid="perfume-invhome-groups">
          {[{ code: "", name: "All groups", n: groups.reduce((t, g) => t + g.n, 0), value_cents: groups.reduce((t, g) => t + Number(g.value_cents), 0) }, ...groups].map((g) => (
            <button key={g.code || "all"} type="button" onClick={() => { setGroup(g.code); setBrand(""); setPtype(""); }} aria-pressed={group === g.code}
              className={`h-[30px] rounded-sm border px-2 text-xs ${group === g.code ? "border-[#1F5FA8] bg-[#EEF5FC] font-semibold text-[#14314F]" : "border-[#C6D1DC] bg-[var(--surface-unselected)] text-[#33414E] hover:bg-[var(--surface-hover)]"}`}
              data-testid={`perfume-invhome-group-${g.code || "all"}`}>
              {g.code ? `${g.code} · ` : ""}{g.name} <span className="tabular-nums text-[#5B6B7A]">· {big(g.value_cents)}</span>
            </button>
          ))}
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-[10px] md:grid-cols-4 xl:grid-cols-8" data-testid="perfume-invhome-kpis">
        <KpiCard label={tr("perfume.invhome.k_value", "Value on hand (avg cost)")} number={big(k?.value_cents)} onClick={() => { setSort("value"); scrollToList("perfume-invhome-items"); }} />
        <KpiCard label={tr("perfume.invhome.k_units", "Units on hand")} number={n0(k?.units)} onClick={() => { setSort("qty"); scrollToList("perfume-invhome-items"); }} />
        <KpiCard label={tr("perfume.invhome.k_skus", "Items in stock")} number={n0(k?.skus)} onClick={() => { setMovement(""); scrollToList("perfume-invhome-items"); }} />
        <KpiCard label={tr("perfume.invhome.k_avg", "Average unit cost")} number={money(k?.avg_cost_cents)} onClick={() => { setSort("unit_cost"); scrollToList("perfume-invhome-items"); }} />
        <KpiCard label={tr("perfume.invhome.k_aged", `Over 120 days · ${pct(k?.aged_120_pct)}`)} number={big(k?.aged_120_cents)} accent="#B83A3A" onClick={() => { setBucket("120"); setSort("aged_120"); scrollToList("perfume-invhome-items"); }} />
        <KpiCard label={tr("perfume.invhome.k_sales", `Sales · ${n0(k?.sold_qty)} units · margin ${pct(k?.margin_pct)}`)} number={big(k?.sales_cents)} onClick={() => { setMovement("selling"); setSort("sales"); scrollToList("perfume-invhome-items"); }} />
        <KpiCard label={tr("perfume.invhome.k_dos", `Days of supply · sell-through ${pct(k?.sell_through_pct)}`)} number={k?.days_of_supply == null ? DASH : n0(k.days_of_supply)} onClick={() => { setSort("days_supply"); scrollToList("perfume-invhome-items"); }} />
        <KpiCard label={tr("perfume.invhome.k_dead", `No sales · ${n0(k?.no_sale_skus)} items`)} number={big(k?.no_sale_value_cents)} accent="#D9733A" onClick={() => { setMovement("no_sales"); setSort("value"); scrollToList("perfume-invhome-items"); }} />
      </div>

      {k && (k.wholesale.sales_cents || k.stores.sales_cents) ? (
        <section className={section} aria-label={tr("perfume.invhome.channels", "Wholesale vs stores")} data-testid="perfume-invhome-channels">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className={h2}>{tr("perfume.invhome.channels", "Wholesale vs stores")} <span className="font-normal text-[#5B6B7A]">· {tr("perfume.invhome.channels_sub", "invoiced sales in the period, margin = (sales − cost) ÷ sales")}</span></h2>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]">
            {([["wholesale", tr("perfume.invhome.ch_wh", "Wholesale · warehouse 008"), k.wholesale, "wholesale_only"], ["stores", tr("perfume.invhome.ch_st", "Stores · every other warehouse"), k.stores, "store_selling"]] as const).map(([id, label, ch, mv]) => {
              const share = k.sales_cents ? ch.sales_cents / k.sales_cents : 0;
              return (
                <button key={id} type="button" className="min-w-0 space-y-1 text-left" onClick={() => { setMovement(mv); setSort(id === "stores" ? "store_sales" : "sales"); }} data-testid={`perfume-invhome-ch-${id}`}>
                  <span className="block text-section-header uppercase tracking-[0.04em] text-[#5B6B7A]">{label}</span>
                  <span className="block text-card-title tabular-nums">{money(ch.sales_cents)}</span>
                  <span className="block text-xs tabular-nums text-[#33414E]">{n0(ch.qty)} {tr("perfume.invhome.units", "units")} · {tr("perfume.invhome.margin", "margin")} <b>{pct(ch.margin_pct)}</b> · {pct(share)} {tr("perfume.invhome.of_sales", "of sales")}</span>
                  <span className="flex h-[6px] w-full overflow-hidden rounded-sm bg-[#EEF2F6]"><span style={{ width: `${share * 100}%`, background: id === "stores" ? "#2E7D5B" : "#1F5FA8" }} /></span>
                </button>
              );
            })}
            <div className="min-w-0 space-y-1 text-xs text-[#33414E]" data-testid="perfume-invhome-ch-gap">
              <span className="block text-section-header uppercase tracking-[0.04em] text-[#5B6B7A]">{tr("perfume.invhome.ch_gap", "Margin gap")}</span>
              <span className="block text-card-title tabular-nums">{k.stores.margin_pct != null && k.wholesale.margin_pct != null ? `${((k.stores.margin_pct - k.wholesale.margin_pct) * 100).toFixed(1)} pts` : DASH}</span>
              <span className="block">{tr("perfume.invhome.ch_hint", "The stores earn more per unit than wholesale. Before selling an item in bulk from 008, check what the stores sell of it (list \"Selling in the stores\" below).")}</span>
            </div>
          </div>
        </section>
      ) : null}

      <section className={section} aria-label={tr("perfume.invhome.aging", "Inventory aging")} data-testid="perfume-invhome-aging">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className={h2}>{tr("perfume.invhome.aging", "Inventory aging")} <span className="font-normal text-[#5B6B7A]">· {tr("perfume.invhome.aging_sub", "value on hand by age of the stock — click a band to filter")}</span></h2>
          {bucket ? <button type="button" className="text-xs text-[#1F5FA8] underline" onClick={() => setBucket("")}>{tr("perfume.invhome.all_ages", "All ages")}</button> : null}
        </div>
        <div className="flex h-[22px] w-full overflow-hidden rounded-sm bg-[#EEF2F6]" role="img" aria-label={tr("perfume.invhome.aging_bar", "Aging bar")}>
          {d.aging.map((a) => {
            const b = BUCKETS.find((x) => x.id === a.bucket)!; const w = agingTotal ? (a.value_cents / agingTotal) * 100 : 0;
            return w > 0 ? <button key={a.bucket} type="button" title={`${b.label}: ${money(a.value_cents)}`} aria-label={`${b.label}: ${money(a.value_cents)}`}
              onClick={() => setBucket(bucket === a.bucket ? "" : a.bucket)} data-testid={`perfume-invhome-band-${a.bucket}`}
              style={{ width: `${w}%`, background: b.color, opacity: bucket && bucket !== a.bucket ? 0.35 : 1 }} className="h-full" /> : null;
          })}
        </div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-5">
          {d.aging.map((a) => {
            const b = BUCKETS.find((x) => x.id === a.bucket)!;
            return (
              <button key={a.bucket} type="button" onClick={() => setBucket(bucket === a.bucket ? "" : a.bucket)} className="flex min-w-0 items-start gap-2 text-left"
                data-testid={`perfume-invhome-legend-${a.bucket}`}>
                <span className="mt-[3px] inline-block h-[10px] w-[10px] shrink-0 rounded-[2px]" style={{ background: b.color }} />
                <span className="min-w-0">
                  <span className={`block text-section-header uppercase tracking-[0.04em] ${bucket === a.bucket ? "font-semibold text-[#1B2B3A]" : "text-[#5B6B7A]"}`}>{b.label}</span>
                  <span className="block text-xs font-semibold tabular-nums text-[#1B2B3A]">{money(a.value_cents)}</span>
                  <span className="block text-section-header tabular-nums text-[#5B6B7A]">{n0(a.qty)} {tr("perfume.invhome.units", "units")} · {agingTotal ? pct(a.value_cents / agingTotal) : DASH}</span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section className={`${section} min-w-0`} aria-label={tr("perfume.invhome.sites", "By site")} data-testid="perfume-invhome-sites">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className={h2}>{tr("perfume.invhome.sites", "By site")} <span className="font-normal text-[#5B6B7A]">· {tr("perfume.invhome.sites_sub", "tick sites to filter everything")}</span></h2>
            {sites.length ? <button type="button" className="text-xs text-[#1F5FA8] underline" onClick={() => setSites([])}>{tr("perfume.invhome.all_sites", "All sites")}</button> : null}
          </div>
          <ParityTable<SiteRow> selectable suppressToolbar
            rows={siteRows} rowKey={(r) => r.site} storageKey="perfume-invhome-sites-v2" exportFilename="TIO inventory by site" exportExcel emptyText="No sites in the report."
            selectedKeys={sites} onSelectionChange={setSites} rowClassName={(r) => (sites.includes(r.site) ? "bg-[#EEF5FC]" : "")}
            columns={[
              { key: "site", label: "Site", sortable: true, render: (r) => (
                <button type="button" className="text-left" onClick={() => toggleSite(r.site)} data-testid={`perfume-invhome-site-${r.site}`}>
                  <span className="font-semibold text-[#1B2B3A]">{r.site}</span>{r.name ? <span className="text-[#33414E]"> · {r.name}</span> : null}
                  {r.wholesale || r.kind ? <span className="block text-section-header text-[#5B6B7A]">{[r.wholesale ? "Wholesale" : null, r.kind ? SITE_KIND[r.kind] ?? r.kind : null, r.report_site && r.report_site !== r.site ? `HK site ${r.report_site}` : null].filter(Boolean).join(" · ")}</span> : null}
                </button>), exportValue: (r) => `${r.site}${r.name ? ` ${r.name}` : ""}` },
              { key: "skus", label: "Items", kind: "number", sortable: true, cellClass: "text-right tabular-nums", render: (r) => n0(r.skus) },
              { key: "units", label: "Units", kind: "number", sortable: true, cellClass: "text-right tabular-nums", render: (r) => n0(r.units) },
              { key: "value_cents", label: "Value", kind: "number", sortable: true, cellClass: "text-right tabular-nums font-semibold", render: (r) => money(r.value_cents), exportValue: (r) => Number(r.value_cents) / 100 },
              { defaultHidden: true, key: "share", label: "Share", sortValue: (r) => Number(r.value_cents), render: (r) => { const sh = siteTotal ? Number(r.value_cents) / siteTotal : 0; return (
                <span className="flex items-center gap-1"><span className="inline-block h-[6px] rounded-sm bg-[#1F5FA8]" style={{ width: `${Math.max(2, sh * 80)}px` }} /><span className="tabular-nums text-[#5B6B7A]">{pct(sh)}</span></span>); },
                exportValue: (r) => (siteTotal ? Number(r.value_cents) / siteTotal : 0) },
              { key: "aged_120_cents", label: "Over 120 d", kind: "number", sortable: true, cellClass: "text-right tabular-nums text-[#B83A3A]", render: (r) => (Number(r.aged_120_cents) ? money(r.aged_120_cents) : DASH), exportValue: (r) => Number(r.aged_120_cents) / 100 },
              { key: "sold_qty", label: "Sold", kind: "number", sortable: true, cellClass: "text-right tabular-nums", render: (r) => (Number(r.sold_qty) ? n0(r.sold_qty) : DASH) },
              { key: "sales_cents", label: "Sales", kind: "number", sortable: true, cellClass: "text-right tabular-nums", render: (r) => (Number(r.sales_cents) ? money(r.sales_cents) : DASH), exportValue: (r) => Number(r.sales_cents) / 100 },
              { defaultHidden: true, key: "margin_pct", label: "Margin", kind: "number", sortable: true, cellClass: "text-right tabular-nums", render: (r) => pct(r.margin_pct), exportValue: (r) => r.margin_pct ?? "" },
            ]}
          />
        </section>
        <TopList title={tr("perfume.invhome.top_sellers", "Best sellers in the period")} rows={d.top.sellers} testId="perfume-invhome-top-sellers"
          value={(r) => money(r.sales_cents)} sub={(r) => `${n0(r.sold_qty)} sold · ${n0(r.qty)} on hand`} />
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        <TopList title={tr("perfume.invhome.top_stores", "Selling in the stores — keep stock for them")} rows={d.top.stores} testId="perfume-invhome-top-stores" tone="#2E7D5B"
          value={(r) => money(r.store_sales_cents)} sub={(r) => `${n0(r.store_qty)} sold in stores · ${n0(r.wh_qty ?? 0)} wholesale · ${n0(r.qty)} on hand`} />
        <TopList title={tr("perfume.invhome.top_aged", "Oldest stock — over 120 days")} rows={d.top.aged} testId="perfume-invhome-top-aged" tone="#B83A3A"
          value={(r) => money(r.aged_120_cents)} sub={(r) => `${n0(r.qty)} on hand · ${Number(r.sold_qty) ? `${n0(r.sold_qty)} sold` : "no sales"}`} />
        <TopList title={tr("perfume.invhome.top_dead", "No sales in the period — most money tied up")} rows={d.top.dead} testId="perfume-invhome-top-dead" tone="#D9733A"
          value={(r) => money(r.value_cents)} sub={(r) => `${n0(r.qty)} on hand${Number(r.aged_120_cents) ? ` · ${money(r.aged_120_cents)} over 120 d` : ""}`} />
      </div>

      <section id="perfume-invhome-items" className={section} aria-label={tr("perfume.invhome.items_title", "Items")} data-testid="perfume-invhome-items">
        <div className="flex flex-wrap items-center gap-2" data-testid="perfume-invhome-filters">
          <input type="search" className={`${ctl} min-w-[240px] flex-1`} aria-label={tr("perfume.invhome.search", "Search items")}
            placeholder={tr("perfume.invhome.search_ph", "Search name, item number, brand or UPC")} value={q} onChange={(e) => setQ(e.target.value)} data-testid="perfume-invhome-search" />
          <SelectCombobox className={ctl} aria-label={tr("perfume.invhome.f_age", "Age")} value={bucket} onChange={(e) => setBucket(e.target.value as PerfumeAgingBucket | "")} data-testid="perfume-invhome-f-age">
            <option value="">{tr("perfume.invhome.f_age_all", "Any age")}</option>
            {BUCKETS.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
          </SelectCombobox>
          <SelectCombobox className={ctl} aria-label={tr("perfume.invhome.f_move", "Movement")} value={movement} onChange={(e) => setMovement(e.target.value as typeof movement)} data-testid="perfume-invhome-f-move">
            <option value="">{tr("perfume.invhome.f_move_all", "Any movement")}</option>
            {Object.entries(MOVEMENT).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </SelectCombobox>
          <SelectCombobox className={`${ctl} max-w-[200px]`} aria-label={tr("perfume.invhome.f_brand", "Brand")} value={brand} onChange={(e) => setBrand(e.target.value)} data-testid="perfume-invhome-f-brand">
            <option value="">{tr("perfume.invhome.f_brand_all", "All brands")}</option>
            {brands.map((b) => <option key={b.brand} value={b.brand}>{b.brand} ({b.n})</option>)}
          </SelectCombobox>
          <SelectCombobox className={ctl} aria-label={tr("perfume.invhome.f_gender", "Gender")} value={gender} onChange={(e) => setGender(e.target.value as typeof gender)} data-testid="perfume-invhome-f-gender">
            <option value="">{tr("perfume.invhome.f_gender_all", "Men, women, unisex")}</option>
            {Object.entries(GENDER).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </SelectCombobox>
          <SelectCombobox className={ctl} aria-label={tr("perfume.invhome.f_type", "Product type")} value={ptype} onChange={(e) => setPtype(e.target.value)} data-testid="perfume-invhome-f-type">
            <option value="">{tr("perfume.invhome.f_type_all", "All product types")}</option>
            {types.map((t) => <option key={t.product_type} value={t.product_type}>{t.product_type} ({t.n})</option>)}
          </SelectCombobox>
          <SelectCombobox className={ctl} aria-label={tr("perfume.invhome.f_sort", "Sort")} value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} data-testid="perfume-invhome-f-sort">
            <option value="value">{tr("perfume.invhome.s_value", "Most value on hand")}</option>
            <option value="aged_120">{tr("perfume.invhome.s_aged", "Most over 120 days")}</option>
            <option value="sales">{tr("perfume.invhome.s_sales", "Most sales $")}</option>
            <option value="sold">{tr("perfume.invhome.s_sold", "Most units sold")}</option>
            <option value="store_sales">{tr("perfume.invhome.s_store", "Most store sales $")}</option>
            <option value="margin">{tr("perfume.invhome.s_margin", "Best margin")}</option>
            <option value="days_supply">{tr("perfume.invhome.s_dos", "Fewest days of supply")}</option>
            <option value="qty">{tr("perfume.invhome.s_qty", "Most units on hand")}</option>
            <option value="name">{tr("perfume.invhome.s_name", "Name A–Z")}</option>
          </SelectCombobox>
        </div>
        {sites.length ? <p className="text-xs text-[#5B6B7A]" data-testid="perfume-invhome-site-chips">{tr("perfume.invhome.sites_on", "Sites")}: {sites.join(", ")}</p> : null}
        <ParityTable<PerfumeInvHomeRow> selectable
          title={`${tr("perfume.invhome.items_title", "Items")} · ${d.total.toLocaleString("en-US")}${filtered ? ` ${tr("perfume.invhome.match", "match")}` : ""}`}
          rows={d.rows} rowKey={(r) => r.item_number} loading={home.isFetching && !home.data} storageKey="perfume-invhome-items-v4" exportFilename="TIO inventory home" exportExcel
          initialPageSize={50} emptyText={filtered ? "Nothing matches these filters." : "The report has no lines."}
          columns={[
            { key: "name", label: "Item", sortable: true, minWidth: 260, render: (r) => (r.item_id ? <DocLink tab="items" id={r.item_id}>{r.name}</DocLink> : <span title="Not linked to an item profile yet">{r.name}</span>), exportValue: (r) => r.name },
            { defaultHidden: true, key: "item_number", label: "Item #", sortable: true, render: (r) => <span className="tabular-nums">{r.item_number}</span> },
            { key: "brand", label: "Brand", sortable: true, render: (r) => r.brand ?? DASH, exportValue: (r) => r.brand ?? "" },
            { key: "gender", sortable: true, label: "Gender", render: (r) => (r.gender ? GENDER[r.gender] ?? r.gender : DASH), exportValue: (r) => r.gender ?? "", defaultHidden: true },
            { key: "product_type", sortable: true, label: "Type", render: (r) => r.product_type ?? DASH, exportValue: (r) => r.product_type ?? "", defaultHidden: true },
            { key: "upc", sortable: true, label: "UPC", render: (r) => r.upc ?? DASH, exportValue: (r) => r.upc ?? "", defaultHidden: true },
            { key: "sites", label: "Sites", kind: "number", sortable: true, cellClass: "text-right tabular-nums", render: (r) => n0(r.sites) },
            { key: "qty", label: "On hand", kind: "number", sortable: true, cellClass: "text-right tabular-nums", render: (r) => n0(r.qty) },
            { key: "value_cents", label: "Value", kind: "number", sortable: true, cellClass: "text-right tabular-nums font-semibold", render: (r) => money(r.value_cents), exportValue: (r) => Number(r.value_cents) / 100 },
            { key: "age", label: "Age profile", minWidth: 120, render: (r) => <AgeStrip row={r} />, exportValue: () => "" },
            ...BUCKETS.map((b) => ({ key: `aged_${b.id}_cents`, label: b.label, kind: "number" as const, sortable: true, defaultHidden: true, cellClass: `text-right tabular-nums${b.id === "120" ? " text-[#B83A3A]" : ""}`,
              render: (r: PerfumeInvHomeRow) => (Number(r[`aged_${b.id}_cents`]) ? money(r[`aged_${b.id}_cents`]) : DASH), exportValue: (r: PerfumeInvHomeRow) => Number(r[`aged_${b.id}_cents`]) / 100 })),
            { defaultHidden: true, key: "sold_qty", label: "Sold", kind: "number", sortable: true, cellClass: "text-right tabular-nums", render: (r) => (Number(r.sold_qty) ? n0(r.sold_qty) : DASH), exportValue: (r) => Number(r.sold_qty ?? 0) },
            { key: "sales_cents", label: "Sales", kind: "number", sortable: true, cellClass: "text-right tabular-nums", render: (r) => (Number(r.sales_cents) ? money(r.sales_cents) : DASH), exportValue: (r) => Number(r.sales_cents ?? 0) / 100 },
            { defaultHidden: true, key: "margin_pct", label: "Margin", kind: "number", sortable: true, cellClass: "text-right tabular-nums", render: (r) => pct(r.margin_pct), exportValue: (r) => r.margin_pct ?? "" },
            { defaultHidden: true, key: "wh_qty", label: "Sold wholesale", kind: "number", sortable: true, cellClass: "text-right tabular-nums", render: (r) => (Number(r.wh_qty) ? n0(r.wh_qty) : DASH), exportValue: (r) => Number(r.wh_qty ?? 0) },
            { defaultHidden: true, key: "wh_margin_pct", label: "Wholesale margin", kind: "number", sortable: true, cellClass: "text-right tabular-nums", render: (r) => pct(r.wh_margin_pct), exportValue: (r) => r.wh_margin_pct ?? "" },
            { defaultHidden: true, key: "store_qty", label: "Sold in stores", kind: "number", sortable: true, cellClass: "text-right tabular-nums", render: (r) => (Number(r.store_qty) ? n0(r.store_qty) : DASH), exportValue: (r) => Number(r.store_qty ?? 0) },
            { defaultHidden: true, key: "store_margin_pct", label: "Store margin", kind: "number", sortable: true, cellClass: "text-right tabular-nums", render: (r) => pct(r.store_margin_pct), exportValue: (r) => r.store_margin_pct ?? "" },
            { defaultHidden: true, key: "days_of_supply", label: "Days of supply", kind: "number", sortable: true, cellClass: "text-right tabular-nums", render: (r) => (r.days_of_supply == null ? DASH : n0(r.days_of_supply)), exportValue: (r) => r.days_of_supply ?? "" },
          ]}
        />
        {k?.unlinked_skus ? <p className="text-section-header text-[#5B6B7A]" data-testid="perfume-invhome-unlinked">{n0(k.unlinked_skus)} {tr("perfume.invhome.unlinked", "items in the report are not linked to an item profile yet (no brand / gender / type filter for them).")}</p> : null}
      </section>
    </div>
  );
}

function AgeStrip({ row }: { row: PerfumeInvHomeRow }) {
  const total = BUCKETS.reduce((t, b) => t + Number(row[`aged_${b.id}_cents`] ?? 0), 0);
  if (!total) return <span className="text-[#5B6B7A]">{DASH}</span>;
  return (
    <span className="flex h-[8px] w-[110px] overflow-hidden rounded-sm bg-[#EEF2F6]" title={BUCKETS.map((b) => `${b.label}: ${money(row[`aged_${b.id}_cents`])}`).join("\n")}>
      {BUCKETS.map((b) => { const w = (Number(row[`aged_${b.id}_cents`] ?? 0) / total) * 100; return w ? <span key={b.id} style={{ width: `${w}%`, background: b.color }} /> : null; })}
    </span>
  );
}

function TopList({ title, rows, value, sub, testId, tone = "#1B2B3A" }: { title: string; rows: PerfumeInvHomeTop[]; value: (r: PerfumeInvHomeTop) => string;
  sub: (r: PerfumeInvHomeTop) => string; testId: string; tone?: string }) {
  return (
    <section className={`${section} min-w-0`} aria-label={title} data-testid={testId}>
      <h2 className={h2}>{title}</h2>
      {rows.length ? (
        <ol className="divide-y divide-[#EEF2F6]">
          {rows.map((r, i) => (
            <li key={r.item_number} className="flex items-baseline gap-2 py-[5px] text-xs">
              <span data-quantity className="w-[16px] shrink-0 text-right tabular-nums text-[#8A99A8]">{i + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[#1B2B3A]" title={r.name}>{r.name}</span>
                <span className="block truncate text-section-header text-[#5B6B7A]">{r.item_number}{r.brand ? ` · ${r.brand}` : ""} · {sub(r)}</span>
              </span>
              <span className="shrink-0 font-semibold tabular-nums" style={{ color: tone }}>{value(r)}</span>
            </li>
          ))}
        </ol>
      ) : <p className="text-xs text-[#5B6B7A]">{DASH}</p>}
    </section>
  );
}
