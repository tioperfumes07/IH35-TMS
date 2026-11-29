/**
 * Items › No brand (owner 2026-11-28 17:24 CT "wire all the data from the files … items … description engine").
 * One row per short form the item name starts with (NR, MO, CL, TF …) — the HK inventory file has no brand column. The brand is
 * never guessed: pick it once in the Brand box (brands on file show as you type; a new one: Add), press Apply. The short form is
 * remembered for every future list unless "Remember" is unticked (THE / EAU / PARIS are words, not brands). Each item gets its own
 * history row; an item that would become an item already on file under that brand is listed, not changed.
 */
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { Combobox } from "../../components/Combobox";
import { ParityTable } from "../../components/parity/ParityTable";
import { ListErrorState } from "../../components/ListErrorState";
import { useToast } from "../../components/Toast";
import { userFacingApiError } from "../../lib/api-error-message";
import { applyPerfumeNoBrand, getPerfumeItemOptions, getPerfumeNoBrand, type PerfumeNoBrandGroup } from "../../api/perfume";

const ctl = "h-[34px] rounded-sm border border-[#C6D1DC] bg-white px-2 text-xs";

function BrandCell({ g, brands, onDone }: { g: PerfumeNoBrandGroup; brands: string[]; onDone: () => void }) {
  const { pushToast } = useToast();
  const [brand, setBrand] = useState<string | null>(g.alias_brand);
  const [added, setAdded] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [remember, setRemember] = useState(g.alias_brand == null);
  const [busy, setBusy] = useState(false);
  const options = useMemo(() => {
    const t = text.trim().toUpperCase();
    const all = [...(added ? [added] : []), ...brands];
    return all.filter((b) => !t || b.toUpperCase().includes(t)).slice(0, 40).map((b) => ({ value: b, label: b }));
  }, [brands, added, text]);
  // Owner 2026-11-28 19:19 CT: "I TYPED BRANDS AND THEN IT DOES NOT SAVE THEM. THERE IS NO SAVE BUTTON" — a typed brand counts even
  // when it was not picked from the list, and a brand already on file is used as written there ("FERRAGAMO" → SALVATORE FERRAGAMO),
  // so no second spelling is ever made ("MAKE SURE BRANDS ARE NOT DUPLICATED").
  const chosen = useMemo(() => {
    if (brand) return brand;
    const t = text.trim().toUpperCase();
    if (!t) return null;
    const exact = brands.find((b) => b.toUpperCase() === t);
    if (exact) return exact;
    const near = brands.filter((b) => b.toUpperCase().split(/\s+/).includes(t) || (t.length >= 4 && b.toUpperCase().includes(t)));
    return near.length === 1 ? near[0]! : t;
  }, [brand, text, brands]);
  const apply = async () => {
    if (!chosen) return; setBusy(true);
    try {
      const r = await applyPerfumeNoBrand({ prefix: g.prefix, brand: chosen, remember });
      pushToast(`${r.updated.toLocaleString("en-US")} items are now ${r.brand}${r.already_an_item.length ? ` · ${r.already_an_item.length} already an item under ${r.brand} — merge them in Item file` : ""}`,
        r.already_an_item.length ? "info" : "success");
      onDone();
    } catch (e) { pushToast(userFacingApiError(e, "Could not set the brand"), "error"); }
    finally { setBusy(false); }
  };
  return (
    <div className="flex min-w-[380px] flex-wrap items-center gap-1" onClick={(e) => e.stopPropagation()} data-testid={`perfume-nobrand-cell-${g.prefix}`}>
      <div className="min-w-[200px] flex-1">
        <Combobox ariaLabel={`Brand for items starting with ${g.prefix}`} dataTestId={`perfume-nobrand-brand-${g.prefix}`} value={brand} onChange={setBrand}
          onSearch={setText} options={options} placeholder="Type the brand…" allowClear
          allowAddNew={{ label: "Add brand", onAdd: (q) => { const v = (q || text).trim().toUpperCase(); if (v) { setAdded(v); setBrand(v); } } }} />
      </div>
      <label className="flex items-center gap-1 text-xs text-[#334155]">
        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} aria-label={`Remember ${g.prefix} as this brand`} data-testid={`perfume-nobrand-remember-${g.prefix}`} />
        Remember
      </label>
      <Button type="button" variant="primary" className="h-[34px] px-3 text-xs" disabled={!chosen || busy} onClick={() => void apply()} data-testid={`perfume-nobrand-apply-${g.prefix}`}>
        {chosen ? `Save ${chosen} on ${g.items.toLocaleString("en-US")}` : `Save on ${g.items.toLocaleString("en-US")}`}
      </Button>
    </div>
  );
}

// TABLE_DATE_OMIT: one row per name short form (NR, MO …) — a grouping, not a dated record; each item's own history keeps the date.
export function PerfumeNoBrandPanel() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["perfume", "no-brand"], queryFn: getPerfumeNoBrand });
  const opts = useQuery({ queryKey: ["perfume", "item-file-options"], queryFn: getPerfumeItemOptions });
  const [q, setQ] = useState("");
  const [onlyInventory, setOnlyInventory] = useState(true);
  const done = () => { void qc.invalidateQueries({ queryKey: ["perfume", "no-brand"] }); void qc.invalidateQueries({ queryKey: ["perfume", "item-file-options"] }); };
  if (list.error) return <ListErrorState title="Couldn't load the items with no brand" status={0} message={(list.error as Error)?.message} onRetry={() => void list.refetch()} />;
  const ql = q.trim().toLowerCase();
  const rows = (list.data?.groups ?? []).filter((g) => (!onlyInventory || g.on_inventory > 0)
    && (!ql || g.prefix.toLowerCase().includes(ql) || g.samples.some((s) => s.toLowerCase().includes(ql))));
  const brands = opts.data?.brands ?? [];
  return (
    <div className="space-y-2" data-testid="perfume-nobrand">
      <p className="text-xs text-[#475569]">
        {`${(list.data?.total ?? 0).toLocaleString("en-US")} items have no brand — ${(list.data?.on_inventory ?? 0).toLocaleString("en-US")} of them on my inventory. Each row is the short form the name starts with. Pick the brand once and Apply: every item gets it with its own history row, and the short form is remembered for future lists (untick Remember for a word that is not a brand).`}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <input type="search" aria-label="Search items with no brand" className={`${ctl} w-full max-w-[360px]`} placeholder="Search a short form or an item" value={q}
          onChange={(e) => setQ(e.target.value)} data-testid="perfume-nobrand-search" />
        <label className="flex items-center gap-1 text-xs text-[#334155]">
          <input type="checkbox" checked={onlyInventory} onChange={(e) => setOnlyInventory(e.target.checked)} aria-label="Only items on my inventory" data-testid="perfume-nobrand-only-inventory" />
          Only items on my inventory
        </label>
      </div>
      <ParityTable<PerfumeNoBrandGroup> selectable
        rows={rows}
        rowKey={(g) => g.prefix}
        loading={list.isLoading}
        storageKey="perfume-nobrand-v1"
        exportFilename="TIO items with no brand"
        exportExcel
        emptyText={ql ? "No short form matches." : "Every item has a brand."}
        columns={[
          { key: "prefix", label: "Starts with", sortable: true, className: "text-left", cellClass: "text-left", render: (g) => <span className="font-semibold text-[#14314F]">{g.prefix}</span> },
          { key: "brand", label: "Brand", sortable: false, className: "text-left", cellClass: "text-left", render: (g) => <BrandCell key={`${g.prefix}-${g.items}`} g={g} brands={brands} onDone={done} />, exportValue: (g) => g.alias_brand ?? "" },
          { key: "items", label: "Items", sortable: true, cellClass: "text-right tabular-nums", render: (g) => g.items.toLocaleString("en-US") },
          { key: "on_inventory", label: "On my inventory", sortable: true, cellClass: "text-right tabular-nums", render: (g) => g.on_inventory.toLocaleString("en-US") },
          { key: "samples", label: "Examples", sortable: false, className: "text-left", cellClass: "text-left",
            render: (g) => <span className="block max-w-[420px] truncate text-xs text-[#334155]" title={g.samples.join("\n")}>{g.samples.join(" · ")}</span>, exportValue: (g) => g.samples.join(" | ") },
        ]}
      />
    </div>
  );
}
