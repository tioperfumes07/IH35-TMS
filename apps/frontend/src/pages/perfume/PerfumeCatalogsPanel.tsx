/**
 * PERFUME-CATALOGS — the type lists of TIO Perfumes (owner 2026-11-26 17:38 CT: "where is the lists or catalogs for types
 * etc for all that … for the who types, for the perfumes, sexes etc"). One box per list: vendor types, customer types,
 * categories, business types, lead source kinds, perfume product types, genders — each value with how many contacts use
 * it. Add, rename (the contacts carrying it move with it) or archive. The Excel download offers these as drop-downs.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { Modal } from "../../components/Modal";
import { useToast } from "../../components/Toast";
import { ListErrorState } from "../../components/ListErrorState";
import { userFacingApiError } from "../../lib/api-error-message";
import {
  addPerfumeCatalogValue, archivePerfumeCatalogValue, bulkSetPerfumeCompanyType, getPerfumeUntypedCount, reorderPerfumeCatalogValues,
  setPerfumeCatalogTaxExempt, listPerfumeCatalogs, mergePerfumeCatalogValue, renamePerfumeCatalogValue,
  getPerfumePersonTitles, renamePerfumePersonTitle, mergePerfumePersonTitle, archivePerfumePersonTitle,
  getPerfumeCatalogDuplicates, listPerfumePriceLevels, savePerfumePriceLevel,
  type CatalogDuplicateGroup, type PerfumeCatalogKind, type PerfumeCatalogs, type PerfumePersonTitle, type PerfumePriceLevel,
} from "../../api/perfume";
import {
  listPerfumePaymentMethods, addPerfumePaymentMethod, updatePerfumePaymentMethod, archivePerfumePaymentMethod,
  type PaymentMethodCatalogRow,
} from "../../api/scentsx";
import { tr } from "./perfumeI18n";
import { downloadXlsx } from "../../components/parity/useParityServerView";
import { PerfumeHistoryTable } from "./PerfumeHistoryTable";
import { PerfumeCatalogCleanup } from "./PerfumeCatalogCleanup";
import { countryLabel } from "./perfumeCountries";
import { perfumeHistoryOf } from "../../api/perfume";
import { SelectCombobox } from "../../components/Combobox";

const ctl = "h-[30px] rounded-sm border border-[#C6D1DC] bg-white px-2 text-xs";
const NOTES: Partial<Record<PerfumeCatalogKind, string>> = {
  source_kind: "Where each lead came from. Set by the app from the origin (email, leaked list, phone, each research source) — add a kind, archive one.",
  product_type: "Written out on every perfume list — never letter codes. The number is how many items carry it; a rename moves those items.",
  olfactory_family: "Scent families — what an item family can be (floral, woody, amber …). The number is how many item families carry it; a rename moves them.",
  item_category: "Item categories — what the item creator, the item editor and the bulk bar offer. The number is how many items carry it; a rename moves those items.",
  concentration: "Concentration — EDT, EDP, Parfum, Extrait, EDC, Mist … offered on the item creator, editor and bulk bar. The number is how many items carry it. Add or archive; a value is not renamed (it is part of the item's name).",
  size: "Sizes in ml — every size on an item is here (a new size on an item joins the list). The number is how many items are that size. Add or archive; a size is not renamed.",
  brand: "Every brand in the item file. The number is how many items carry it. Add or rename; a rename moves all items that carry that brand. Click a brand to see all its items.",
  packaging_unit: "Units / packaging — how an item is sold (each, box, case, display, set …). Set on the item file; shown on PO lines and order lines. Add or archive.",
};

/** Owner 2026-11-27 16:54 CT: "you need to have header for each type and not confuse … separate all the types and categories … not mix".
 *  One section per thing the list describes; each list is its own catalog. */
/** L.59 reverse-route: catalog kind → contacts list URL filter param. Items kinds have no contacts drill-through. */
const KIND_TO_CONTACT_PARAM: Record<string, string> = {
  customer_type: "ctypes[]", vendor_type: "vtypes[]", category: "categories[]",
  segment: "segments[]", source_kind: "sources[]", review_tag: "tags[]", industry: "hows[]",
};
const catalogDrillUrl = (kind: string, value: string) => {
  const param = KIND_TO_CONTACT_PARAM[kind]; if (!param) return null;
  return `/perfume?tab=contacts&${param}=${encodeURIComponent(value)}`;
};

const GROUPS: Array<{ key: string; title: string; note: string; kinds: string[] }> = [
  { key: "contacts", title: "Contacts & leads", note: "Every company and lead: its relationship to us, its industry, its business type, where it came from, and review tags (notes to check).", kinds: ["category", "industry", "segment", "source_kind", "review_tag"] },
  { key: "customers", title: "Customers", note: "The kind of customer (on companies with role customer or both).", kinds: ["customer_type"] },
  { key: "vendors", title: "Vendors", note: "The kind of vendor (on companies with role vendor or both).", kinds: ["vendor_type"] },
  { key: "items", title: "Items", note: "Product type is the kind only (Regular, Tester, Set, Mini …); the gender is its own list.", kinds: ["product_type", "gender", "item_category", "olfactory_family", "origin_country"] },
  { key: "items_ext", title: "Items — brands, concentration, size & packaging", note: "Brand is on every item and drives the brand → items drill-through. Concentration and size are part of the item name. Units/packaging is how an item is sold (each, box, case…).", kinds: ["brand", "concentration", "size", "packaging_unit"] },
  { key: "shipping", title: "Shipping methods", note: "Offered on quotes, sales orders, and purchase orders.", kinds: ["shipping_method"] },
];

const DEPARTMENTS = ["Executive", "Sales", "Purchasing", "Accounting & Finance", "Operations & Logistics", "Marketing", "Administration & Legal", "General"] as const;

export function PerfumeCatalogsPanel() {
  const qc = useQueryClient();
  const cats = useQuery({ queryKey: ["perfume", "catalogs"], queryFn: listPerfumeCatalogs });
  const people = useQuery({ queryKey: ["perfume", "person-titles"], queryFn: getPerfumePersonTitles });
  const dupes = useQuery({ queryKey: ["perfume", "catalog-duplicates"], queryFn: getPerfumeCatalogDuplicates });
  const refetchAll = () => { void cats.refetch(); void people.refetch(); void qc.invalidateQueries({ queryKey: ["perfume", "catalog-duplicates"] }); };
  const exportAll = () => void downloadXlsx("TIO catalogs.xlsx", ["List", "Value", "Contacts / items using it"],
    (cats.data?.kinds ?? []).flatMap((k) => k.values.map((v) => [k.label, v.value, v.contacts])));
  if (cats.isError) return <ListErrorState title={tr("perfume.cat.error", "Couldn't load the catalogs")} status={0} message={(cats.error as Error)?.message} onRetry={() => void cats.refetch()} />;
  return (
    <div className="space-y-2" data-testid="perfume-catalogs-panel">
    <div className="flex justify-end gap-2">
      <PerfumeCatalogCleanup onDone={refetchAll} />
      <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" onClick={exportAll} disabled={!cats.data} data-testid="perfume-catalogs-export">
        {tr("perfume.cat.export", "Export all lists (Excel)")}</Button>
    </div>
    <DuplicateDetector groups={dupes.data?.groups ?? []} loading={dupes.isLoading} onChanged={refetchAll} />
    {cats.isLoading ? <div className="text-xs text-gray-500">{tr("perfume.cat.loading", "Loading…")}</div> : null}
    {GROUPS.map((g) => {
      const kinds = (cats.data?.kinds ?? []).filter((k) => g.kinds.includes(k.kind));
      if (!kinds.length) return null;
      return (
        <section key={g.key} className="space-y-2" aria-label={g.title} data-testid={`perfume-catalog-group-${g.key}`}>
          <div className="text-page-title">{tr(`perfume.cat.group_${g.key}`, g.title)}</div>
          <div className="text-xs text-[#64748B]">{tr(`perfume.cat.group_${g.key}_note`, g.note)}</div>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {kinds.map((k) => <CatalogBox key={k.kind} cat={k} onChanged={refetchAll} />)}
          </div>
        </section>
      );
    })}
    <PriceLevelsCatalogSection />
    <PaymentMethodsCatalogSection />
    <PersonTitlesSection titles={people.data?.titles ?? []} divisions={people.data?.divisions ?? []} loading={people.isLoading} onChanged={refetchAll} />
    </div>
  );
}

function PersonTitlesSection({ titles, divisions, loading, onChanged }: { titles: PerfumePersonTitle[]; divisions: Array<{ division: string; people: number }>; loading: boolean; onChanged: () => void }) {
  if (loading) return <div className="text-xs text-gray-500">Loading people catalog…</div>;
  const byDept = DEPARTMENTS.map((dept) => ({ dept, rows: titles.filter((t) => t.department === dept) })).filter((g) => g.rows.length > 0);
  return (
    <section className="space-y-2" aria-label="People" data-testid="perfume-catalog-group-people">
      <div className="text-page-title">People</div>
      <div className="text-xs text-[#64748B]">Job titles on file and departments at your contacts. The number is how many people carry each; click to see them in the contacts list.</div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {byDept.map(({ dept, rows }) => (
          <TitleDeptBox key={dept} dept={dept} titles={rows} allTitles={titles} onChanged={onChanged} />
        ))}
        {divisions.length > 0 ? (
          <section className="space-y-1 rounded-[3px] border border-[#D8E0E8] bg-white p-3" aria-label="Divisions" data-testid="perfume-catalog-divisions">
            <div className="text-card-title">Divisions</div>
            <ul className="max-h-[260px] divide-y divide-[#EEF2F6] overflow-y-auto">
              {divisions.map((d) => (
                <li key={d.division} className="flex items-center justify-between gap-2 py-1 text-xs">
                  <span className="min-w-0 flex-1 truncate font-semibold text-[#1F2A44]">{d.division}</span>
                  <a href={`/perfume?tab=contacts&divisions[]=${encodeURIComponent(d.division)}`} className="tabular-nums text-[#14314F] underline" title="Contacts in this division">{d.people.toLocaleString()}</a>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </section>
  );
}

const ITEM_FILTER_PARAM: Partial<Record<string, string>> = {
  product_type: "filter_product_type", gender: "filter_gender", item_category: "filter_item_category", origin_country: "filter_origin",
};

function TitleDeptBox({ dept, titles, allTitles, onChanged }: { dept: string; titles: PerfumePersonTitle[]; allTitles: PerfumePersonTitle[]; onChanged: () => void }) {
  const { pushToast } = useToast();
  const [edit, setEdit] = useState<{ id: string; value: string } | null>(null);
  const [mergeOf, setMergeOf] = useState<{ id: string; value: string; n: number } | null>(null);
  const [mergeInto, setMergeInto] = useState("");
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); onChanged(); pushToast(ok, "success"); } catch (e) { pushToast(userFacingApiError(e, "Not saved"), "error"); }
  };
  return (
    <section className="space-y-2 rounded-[3px] border border-[#D8E0E8] bg-white p-3" aria-label={dept} data-testid={`perfume-catalog-titles-${dept}`}>
      <div className="text-card-title">{dept}</div>
      <ul className="max-h-[320px] divide-y divide-[#EEF2F6] overflow-y-auto">
        {titles.map((t) => (
          <li key={t.id} className="flex items-center gap-2 py-1 text-xs">
            {edit?.id === t.id ? (
              <>
                <input className={`${ctl} min-w-0 flex-1`} value={edit.value} aria-label={`Rename ${t.name}`} onChange={(e) => setEdit({ id: t.id, value: e.target.value })} />
                <Button type="button" className="h-[28px] px-2 text-xs" disabled={!edit.value.trim()}
                  onClick={() => void run(async () => { const r = await renamePerfumePersonTitle(t.id, edit.value.trim()); setEdit(null); return r; }, `${t.name} → ${edit.value.trim()}`)}>
                  Save</Button>
                <Button type="button" variant="secondary" className="h-[28px] px-2 text-xs" onClick={() => setEdit(null)}>Cancel</Button>
              </>
            ) : (
              <>
                <span className="min-w-0 flex-1 truncate font-semibold text-[#1F2A44]">{t.name}</span>
                <a href={`/perfume?tab=contacts&title_ids[]=${encodeURIComponent(t.id)}`} className="tabular-nums text-[#14314F] underline" title="Contacts with this title">{t.people.toLocaleString()}</a>
                <button type="button" className="text-xs text-[#14314F] underline" onClick={() => setEdit({ id: t.id, value: t.name })}>Rename</button>
                {allTitles.length > 1 ? (
                  <button type="button" className="text-xs text-[#14314F] underline" data-testid={`perfume-title-merge-${t.id}`}
                    onClick={() => { setMergeOf({ id: t.id, value: t.name, n: t.people }); setMergeInto(""); }}>Merge into…</button>
                ) : null}
                <button type="button" className="text-xs text-[#64748B] underline" data-testid={`perfume-title-archive-${t.id}`}
                  onClick={() => void run(() => archivePerfumePersonTitle(t.id), `${t.name} archived`)}>Archive</button>
              </>
            )}
          </li>
        ))}
      </ul>
      {mergeOf ? (
        <Modal open onClose={() => setMergeOf(null)} title={`Merge "${mergeOf.value}"`} size="sm" data-testid="perfume-title-merge-modal">
          <div className="space-y-3 text-xs">
            <p>{`${mergeOf.n.toLocaleString("en-US")} ${mergeOf.n === 1 ? "person moves" : "people move"} to the title you pick, each with a history row. The merged title is archived, never deleted.`}</p>
            <label className="block">Merge into
              <SelectCombobox className={`${ctl} block w-full`} value={mergeInto} onChange={(e) => setMergeInto(e.target.value)} data-testid="perfume-title-merge-into">
                <option value="">Pick a title…</option>
                {allTitles.filter((x) => x.id !== mergeOf.id).map((x) => <option key={x.id} value={x.id}>{`${x.name} (${x.people.toLocaleString("en-US")})`}</option>)}
              </SelectCombobox>
            </label>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" onClick={() => setMergeOf(null)}>Cancel</Button>
              <Button type="button" className="h-[34px] px-3 text-xs" disabled={!mergeInto} data-testid="perfume-title-merge-confirm"
                onClick={() => void run(async () => { const r = await mergePerfumePersonTitle(mergeOf.id, mergeInto); setMergeOf(null); return r; }, `${mergeOf.value} merged`)}>
                Confirm — merge</Button>
            </div>
          </div>
        </Modal>
      ) : null}
    </section>
  );
}

function DuplicateDetector({ groups, loading, onChanged }: { groups: CatalogDuplicateGroup[]; loading: boolean; onChanged: () => void }) {
  const { pushToast } = useToast();
  const [merging, setMerging] = useState<{ kind: string; fromId: string; fromValue: string; intoId: string; intoValue: string } | null>(null);
  if (loading || groups.length === 0) return null;
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); onChanged(); pushToast(ok, "success"); setMerging(null); } catch (e) { pushToast(userFacingApiError(e, "Not merged"), "error"); }
  };
  return (
    <section className="space-y-2 rounded-[3px] border border-[#F59E0B] bg-[#FFFBEB] p-3" aria-label="Duplicate detector" data-testid="perfume-catalog-duplicates">
      <div className="flex items-baseline justify-between gap-2">
        <div className="text-card-title text-[#92400E]">Near-duplicate values found</div>
        <span className="text-xs text-[#92400E]">{groups.length} group{groups.length !== 1 ? "s" : ""} · case/space-insensitive</span>
      </div>
      <div className="text-xs text-[#78350F]">These values look like duplicates. Use "Merge" to consolidate — people and contacts move to the value you keep.</div>
      <ul className="space-y-1">
        {groups.map((g) => (
          <li key={`${g.kind}:${g.norm}`} className="rounded-[2px] border border-[#FDE68A] bg-white p-2 text-xs">
            <span className="font-semibold text-[#78350F]">{g.label}: </span>
            {g.entries.map((e, i) => (
              <span key={e.id}>
                {i > 0 ? <span className="mx-1 text-[#9CA3AF]">/</span> : null}
                <span className="text-[#1F2A44]">"{e.value}"</span>
                {e.contacts > 0 ? <span className="ml-1 tabular-nums text-[#64748B]">({e.contacts})</span> : null}
              </span>
            ))}
            <span className="ml-2 space-x-1">
              {g.entries.map((keep, ki) => (
                <button key={keep.id} type="button" className="text-[#14314F] underline"
                  data-testid={`perfume-dup-merge-into-${keep.id}`}
                  onClick={() => {
                    const other = g.entries.find((_, j) => j !== ki)!;
                    setMerging({ kind: g.kind, fromId: other.id, fromValue: other.value, intoId: keep.id, intoValue: keep.value });
                  }}>
                  Keep "{keep.value}"
                </button>
              ))}
            </span>
          </li>
        ))}
      </ul>
      {merging ? (
        <Modal open onClose={() => setMerging(null)} title={`Merge duplicate`} size="sm" data-testid="perfume-dup-merge-modal">
          <div className="space-y-3 text-xs">
            <p>Move everything from <strong>"{merging.fromValue}"</strong> into <strong>"{merging.intoValue}"</strong>. The merged value is archived, never deleted.</p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" onClick={() => setMerging(null)}>Cancel</Button>
              <Button type="button" className="h-[34px] px-3 text-xs" data-testid="perfume-dup-merge-confirm"
                onClick={() => {
                  const m = merging;
                  void run(
                    () => m.kind === "person_title"
                      ? mergePerfumePersonTitle(m.fromId, m.intoId)
                      : mergePerfumeCatalogValue(m.fromId, m.intoId),
                    `"${m.fromValue}" merged into "${m.intoValue}"`,
                  );
                }}>
                Confirm — merge</Button>
            </div>
          </div>
        </Modal>
      ) : null}
    </section>
  );
}

function CatalogBox({ cat, onChanged }: { cat: PerfumeCatalogs["kinds"][number]; onChanged: () => void }) {
  const { pushToast } = useToast();
  const [add, setAdd] = useState("");
  const [edit, setEdit] = useState<{ id: string; value: string } | null>(null);
  const [histOf, setHistOf] = useState<string | null>(null);
  const [mergeOf, setMergeOf] = useState<{ id: string; value: string; n: number } | null>(null);
  const [mergeInto, setMergeInto] = useState("");
  const [archiving, setArchiving] = useState<{ id: string; value: string } | null>(null);
  const [archiveNote, setArchiveNote] = useState("");
  const [massAssignVal, setMassAssignVal] = useState<{ id: string; value: string } | null>(null);
  const history = useQuery({ queryKey: ["perfume", "catalog", histOf, "history"], queryFn: () => perfumeHistoryOf("catalogs", histOf!), enabled: Boolean(histOf) });
  const isMassKind = cat.kind === "vendor_type" || cat.kind === "customer_type";
  const untypedQ = useQuery({
    queryKey: ["perfume", "untyped-count", cat.kind],
    queryFn: () => getPerfumeUntypedCount(cat.kind as "vendor_type" | "customer_type"),
    enabled: isMassKind,
  });
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); onChanged(); pushToast(ok, "success"); } catch (e) { pushToast(userFacingApiError(e, "Not saved"), "error"); }
  };
  const moveSort = async (idx: number, dir: -1 | 1) => {
    const vals = cat.values;
    const target = vals[idx + dir];
    if (!target) return;
    const a = vals[idx]!;
    const items = [{ id: a.id, sort: target.sort ?? (idx + dir) * 10 }, { id: target.id, sort: a.sort ?? idx * 10 }];
    await run(() => reorderPerfumeCatalogValues(items), `${a.value} moved`);
  };
  return (
    <section className="space-y-2 rounded-[3px] border border-[#D8E0E8] bg-white p-3" aria-label={cat.label} data-testid={`perfume-catalog-${cat.kind}`}>
      <div className="flex items-baseline justify-between gap-2">
        <div className="text-card-title">{tr(`perfume.cat.${cat.kind}`, cat.label)}</div>
        <span className="text-xs text-[#64748B]">{cat.values.length} {tr("perfume.cat.values", "values")}</span>
      </div>
      {NOTES[cat.kind] ? <div className="text-xs text-[#64748B]">{tr(`perfume.cat.note_${cat.kind}`, NOTES[cat.kind]!)}</div> : null}
      <ul className="max-h-[320px] divide-y divide-[#EEF2F6] overflow-y-auto">
        {cat.values.map((v, idx) => (
          <li key={v.id} className="flex items-center gap-2 py-1 text-xs">
            {edit?.id === v.id ? (
              <>
                <input className={`${ctl} min-w-0 flex-1`} value={edit.value} aria-label={`Rename ${v.value}`} onChange={(e) => setEdit({ id: v.id, value: e.target.value })} />
                <Button type="button" className="h-[28px] px-2 text-xs" disabled={!edit.value.trim()}
                  onClick={() => void run(async () => { const r = await renamePerfumeCatalogValue(v.id, edit.value.trim()); setEdit(null); return r; }, `${v.value} → ${edit.value.trim()}`)}>
                  {tr("perfume.cat.save", "Save")}</Button>
                <Button type="button" variant="secondary" className="h-[28px] px-2 text-xs" onClick={() => setEdit(null)}>{tr("perfume.cat.cancel", "Cancel")}</Button>
              </>
            ) : (
              <>
                <span className="flex shrink-0 flex-col gap-0">
                  <button type="button" aria-label={`Move ${v.value} up`} disabled={idx === 0} className="leading-none text-[#9CA3AF] hover:text-[#374151] disabled:opacity-30" data-testid={`perfume-catalog-up-${v.id}`} onClick={() => void moveSort(idx, -1)}>▲</button>
                  <button type="button" aria-label={`Move ${v.value} down`} disabled={idx === cat.values.length - 1} className="leading-none text-[#9CA3AF] hover:text-[#374151] disabled:opacity-30" data-testid={`perfume-catalog-down-${v.id}`} onClick={() => void moveSort(idx, 1)}>▼</button>
                </span>
                <span className="min-w-0 flex-1 truncate font-semibold text-[#1F2A44]">{cat.kind === "origin_country" ? countryLabel(v.value) : v.value}</span>
                {(() => {
                  const title = cat.used_by === "families" ? tr("perfume.cat.used_families", "Item families with this value") : cat.used_by === "items" ? tr("perfume.cat.used_items", "Items with this value") : tr("perfume.cat.used", "Contacts with this value");
                  const itemParam = cat.used_by === "items" ? ITEM_FILTER_PARAM[cat.kind] : undefined;
                  if (itemParam) return <a href={`/perfume?tab=itemfile&${itemParam}=${encodeURIComponent(v.value)}`} className="tabular-nums text-[#14314F] underline" title={title}>{v.contacts.toLocaleString()}</a>;
                  const drill = catalogDrillUrl(cat.kind, v.value);
                  return drill ? <a href={drill} className="tabular-nums text-[#14314F] underline" title={title}>{v.contacts.toLocaleString()}</a> : <span className="tabular-nums text-[#64748B]" title={title}>{v.contacts.toLocaleString()}</span>;
                })()}
                {cat.kind !== "source_kind" ? (
                  <button type="button" className="text-xs text-[#14314F] underline" onClick={() => setEdit({ id: v.id, value: v.value })}>{tr("perfume.cat.rename", "Rename")}</button>
                ) : null}
                {cat.kind !== "source_kind" && cat.values.length > 1 ? (
                  <button type="button" className="text-xs text-[#14314F] underline" data-testid={`perfume-catalog-merge-${v.id}`}
                    onClick={() => { setMergeOf({ id: v.id, value: v.value, n: v.contacts }); setMergeInto(""); }}>{tr("perfume.cat.merge", "Merge into…")}</button>
                ) : null}
                {isMassKind ? (
                  <button type="button" className="text-xs text-[#14314F] underline" data-testid={`perfume-catalog-mass-assign-${v.id}`}
                    onClick={() => setMassAssignVal({ id: v.id, value: v.value })}>
                    {tr("perfume.cat.set_all", "Set on untyped")}
                    {untypedQ.data ? ` (${untypedQ.data.count})` : ""}
                  </button>
                ) : null}
                {cat.kind === "item_category" ? (
                  <label className="flex items-center gap-1 text-xs" title={tr("perfume.cat.no_tax_help", "Items of this category carry no sales tax on any sale (liquor)")}>
                    <input type="checkbox" checked={Boolean(v.sales_tax_exempt)} data-testid={`perfume-catalog-taxexempt-${v.id}`}
                      onChange={(e) => void run(() => setPerfumeCatalogTaxExempt(v.id, e.target.checked), `${v.value}: ${e.target.checked ? "no sales tax" : "taxed"}`)} />
                    {tr("perfume.cat.no_tax", "No sales tax")}
                  </label>
                ) : null}
                <button type="button" className="text-xs text-[#64748B] underline" onClick={() => setHistOf(histOf === v.id ? null : v.id)}>{tr("perfume.cat.history", "History")}</button>
                <button type="button" className="text-xs text-[#64748B] underline" data-testid={`perfume-catalog-archive-${v.id}`}
                  onClick={() => { setArchiving({ id: v.id, value: v.value }); setArchiveNote(""); }}>{tr("perfume.cat.archive", "Archive")}</button>
              </>
            )}
          </li>
        ))}
      </ul>
      {archiving ? (
        <Modal open onClose={() => setArchiving(null)} title={`${tr("perfume.cat.archive_title", "Archive")} "${archiving.value}"`} size="sm" data-testid="perfume-catalog-archive-modal">
          <div className="space-y-3 text-xs">
            <p>{tr("perfume.cat.archive_help", "The value is hidden from drop-downs; existing contacts keep it in their history. Never deleted.")}</p>
            <label className="block">{tr("perfume.cat.archive_note_label", "Reason (optional)")}
              <input className={`${ctl} mt-1 block w-full`} placeholder={tr("perfume.cat.archive_note_ph", "Why are you archiving this value?")}
                aria-label={tr("perfume.cat.archive_note_label", "Reason (optional)")}
                value={archiveNote} onChange={(e) => setArchiveNote(e.target.value)} data-testid="perfume-catalog-archive-note" />
            </label>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" onClick={() => setArchiving(null)}>{tr("perfume.cat.cancel", "Cancel")}</Button>
              <Button type="button" className="h-[34px] px-3 text-xs" data-testid="perfume-catalog-archive-confirm"
                onClick={() => void run(async () => { await archivePerfumeCatalogValue(archiving.id, archiveNote.trim() || undefined); setArchiving(null); }, `${archiving.value} archived`)}>
                {tr("perfume.cat.archive_confirm", "Confirm — archive")}</Button>
            </div>
          </div>
        </Modal>
      ) : null}
      {massAssignVal && isMassKind ? (
        <Modal open onClose={() => setMassAssignVal(null)} title={`Set "${massAssignVal.value}" on untyped`} size="sm" data-testid="perfume-catalog-mass-assign-modal">
          <div className="space-y-3 text-xs">
            <p>{`Set "${massAssignVal.value}" as the ${cat.kind === "vendor_type" ? "vendor type" : "customer type"} on all ${cat.kind === "vendor_type" ? "vendors" : "customers"} that have no type yet${untypedQ.data ? ` (${untypedQ.data.count} companies)` : ""}. Each company moves with a history row.`}</p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" onClick={() => setMassAssignVal(null)}>{tr("perfume.cat.cancel", "Cancel")}</Button>
              <Button type="button" className="h-[34px] px-3 text-xs" data-testid="perfume-catalog-mass-assign-confirm"
                onClick={() => void run(async () => { const r = await bulkSetPerfumeCompanyType(cat.kind as "vendor_type" | "customer_type", massAssignVal.value, "owner"); setMassAssignVal(null); return r; }, `${massAssignVal.value} set on untyped companies`)}>
                {tr("perfume.cat.set_all_confirm", "Set on all untyped")}</Button>
            </div>
          </div>
        </Modal>
      ) : null}
      {mergeOf ? (
        <Modal open onClose={() => setMergeOf(null)} title={`${tr("perfume.cat.merge_title", "Merge")} "${mergeOf.value}"`} size="sm" data-testid="perfume-catalog-merge-modal">
          <div className="space-y-3 text-xs">
            <p>{`${mergeOf.n.toLocaleString("en-US")} ${cat.used_by === "items" ? "items" : cat.used_by === "families" ? "item families" : "contacts"} ${tr("perfume.cat.merge_help", "move to the value you pick, each with a history row. The merged value is archived, never deleted.")}`}</p>
            <label className="block">{tr("perfume.cat.merge_into", "Merge into")}
              <SelectCombobox className={`${ctl} block w-full`} value={mergeInto} onChange={(e) => setMergeInto(e.target.value)} data-testid="perfume-catalog-merge-into">
                <option value="">{tr("perfume.cat.pick", "Pick a value…")}</option>
                {cat.values.filter((x) => x.id !== mergeOf.id).map((x) => <option key={x.id} value={x.id}>{`${x.value} (${x.contacts.toLocaleString("en-US")})`}</option>)}
              </SelectCombobox>
            </label>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" onClick={() => setMergeOf(null)}>{tr("perfume.cat.cancel", "Cancel")}</Button>
              <Button type="button" className="h-[34px] px-3 text-xs" disabled={!mergeInto} data-testid="perfume-catalog-merge-confirm"
                onClick={() => void run(async () => { const r = await mergePerfumeCatalogValue(mergeOf.id, mergeInto); setMergeOf(null); return r; }, `${mergeOf.value} merged`)}>
                {tr("perfume.cat.merge_confirm", "Confirm — merge")}</Button>
            </div>
          </div>
        </Modal>
      ) : null}
      {histOf ? <PerfumeHistoryTable events={history.data?.events ?? []} loading={history.isLoading} storageKey="perfume-catalog-history-v1" exportName="TIO catalog value history" /> : null}
      <div className="flex gap-2">
        <input className={`${ctl} min-w-0 flex-1`} placeholder={tr("perfume.cat.add_ph", "Add a value")} value={add} onChange={(e) => setAdd(e.target.value)}
          data-testid={`perfume-catalog-add-${cat.kind}`} />
        <Button type="button" className="h-[30px] px-3 text-xs" disabled={!add.trim()}
          onClick={() => void run(async () => { const r = await addPerfumeCatalogValue({ kind: cat.kind, value: add.trim() }); setAdd(""); return r; }, `${add.trim()} added`)}>
          {tr("perfume.cat.add", "Add")}</Button>
      </div>
    </section>
  );
}

function PriceLevelsCatalogSection() {
  const { pushToast } = useToast();
  const levels = useQuery({ queryKey: ["perfume", "price-levels"], queryFn: listPerfumePriceLevels });
  const qc = useQueryClient();
  const [editing, setEditing] = useState<{ id: string | null; name: string; pct: string; method: "markup" | "margin" }>({ id: null, name: "", pct: "", method: "markup" });
  const [open, setOpen] = useState(false);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); void qc.invalidateQueries({ queryKey: ["perfume", "price-levels"] }); pushToast(ok, "success"); setOpen(false); }
    catch (e) { pushToast(userFacingApiError(e, "Not saved"), "error"); }
  };
  const METHOD_LABELS = { markup: "Markup %", margin: "Margin %" };
  const rows = levels.data?.levels ?? [];
  return (
    <section className="space-y-2" aria-label="Price levels" data-testid="perfume-catalog-price-levels">
      <div className="text-page-title">Price levels</div>
      <div className="text-xs text-[#64748B]">The 4 pricing tiers (Laredo, Distributors, Retailers, Wholesalers). Customer profiles pick one; quotes and orders use it to price items.</div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <section className="space-y-1 rounded-[3px] border border-[#D8E0E8] bg-white p-3" aria-label="Price levels catalog" data-testid="perfume-catalog-price-levels-box">
          <div className="flex items-baseline justify-between">
            <div className="text-card-title">Price levels</div>
            <Button type="button" className="h-[26px] px-2 text-xs" onClick={() => { setEditing({ id: null, name: "", pct: "", method: "markup" }); setOpen(true); }} data-testid="perfume-price-level-add">+ Add</Button>
          </div>
          {levels.isLoading ? <div className="text-xs text-gray-400">Loading…</div> : null}
          <ul className="divide-y divide-[#EEF2F6]">
            {rows.map((l: PerfumePriceLevel) => (
              <li key={l.id} className="flex items-center gap-2 py-1 text-xs">
                <span className="min-w-0 flex-1 truncate font-semibold text-[#1F2A44]" data-testid={`perfume-price-level-row-${l.id}`}>{l.name}</span>
                <span className="tabular-nums text-[#64748B]">{l.pct != null ? `${l.pct}% ${METHOD_LABELS[l.method]}` : "—"}</span>
                <span className="tabular-nums text-[#64748B]">{l.customers} customer{l.customers !== 1 ? "s" : ""}</span>
                <button type="button" className="text-xs text-[#14314F] underline" onClick={() => { setEditing({ id: l.id, name: l.name, pct: l.pct != null ? String(l.pct) : "", method: l.method }); setOpen(true); }} data-testid={`perfume-price-level-edit-${l.id}`}>Edit</button>
              </li>
            ))}
          </ul>
          {open ? (
            <Modal open onClose={() => setOpen(false)} title={editing.id ? "Edit price level" : "Add price level"} size="sm" data-testid="perfume-price-level-modal">
              <div className="space-y-3 text-xs">
                <label className="block">Name<input className={`${ctl} mt-1 block w-full`} value={editing.name} onChange={(e) => setEditing((x) => ({ ...x, name: e.target.value }))} data-testid="perfume-price-level-name" /></label>
                <label className="block">Method
                  <SelectCombobox className={`${ctl} mt-1 block`} value={editing.method} onChange={(e) => setEditing((x) => ({ ...x, method: e.target.value as "markup" | "margin" }))} data-testid="perfume-price-level-method">
                    <option value="markup">Markup %</option>
                    <option value="margin">Margin %</option>
                  </SelectCombobox>
                </label>
                <label className="block">%<input className={`${ctl} mt-1 block w-24`} value={editing.pct} onChange={(e) => setEditing((x) => ({ ...x, pct: e.target.value }))} data-testid="perfume-price-level-pct" /></label>
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" onClick={() => setOpen(false)}>Cancel</Button>
                  <Button type="button" className="h-[34px] px-3 text-xs" disabled={!editing.name.trim()}
                    onClick={() => void run(() => savePerfumePriceLevel(editing.id, { name: editing.name.trim(), method: editing.method, pct: editing.pct ? Number(editing.pct) : null }), editing.id ? "Price level saved" : "Price level added")}
                    data-testid="perfume-price-level-save">Save</Button>
                </div>
              </div>
            </Modal>
          ) : null}
        </section>
      </div>
    </section>
  );
}

function PaymentMethodsCatalogSection() {
  const { pushToast } = useToast();
  const methods = useQuery({ queryKey: ["perfume", "payment-methods-catalog"], queryFn: listPerfumePaymentMethods });
  const qc = useQueryClient();
  const [adding, setAdding] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); void qc.invalidateQueries({ queryKey: ["perfume", "payment-methods-catalog"] }); pushToast(ok, "success"); }
    catch (e) { pushToast(userFacingApiError(e, "Not saved"), "error"); }
  };
  const rows = (methods.data?.methods ?? []).filter((m: PaymentMethodCatalogRow) => !m.voided_at);
  return (
    <section className="space-y-2" aria-label="Payment methods" data-testid="perfume-catalog-payment-methods">
      <div className="text-page-title">Payment methods</div>
      <div className="text-xs text-[#64748B]">How customers pay and how vendors are paid (Cash, Check, ACH, Wire, Card, Zelle …). Set a default on the company profile; it pre-fills on payments and bill payments.</div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <section className="space-y-1 rounded-[3px] border border-[#D8E0E8] bg-white p-3" data-testid="perfume-catalog-payment-methods-box">
          <div className="text-card-title">Payment methods ({rows.length})</div>
          {methods.isLoading ? <div className="text-xs text-gray-400">Loading…</div> : null}
          <ul className="max-h-[280px] divide-y divide-[#EEF2F6] overflow-y-auto">
            {rows.map((m: PaymentMethodCatalogRow) => (
              <li key={m.id} className="flex items-center gap-2 py-1 text-xs">
                {editing?.id === m.id ? (
                  <>
                    <input className={`${ctl} min-w-0 flex-1`} value={editing.name} onChange={(e) => setEditing({ id: m.id, name: e.target.value })} data-testid={`perfume-pm-edit-input-${m.id}`} />
                    <Button type="button" className="h-[26px] px-2 text-xs" disabled={!editing.name.trim()} onClick={() => void run(async () => { await updatePerfumePaymentMethod(m.id, { name: editing.name.trim() }); setEditing(null); }, `${m.display_name} → ${editing.name.trim()}`)}>Save</Button>
                    <Button type="button" variant="secondary" className="h-[26px] px-2 text-xs" onClick={() => setEditing(null)}>Cancel</Button>
                  </>
                ) : (
                  <>
                    <span className="min-w-0 flex-1 truncate font-semibold text-[#1F2A44]" data-testid={`perfume-pm-row-${m.id}`}>{m.display_name}</span>
                    {!m.is_active ? <span className="text-[#64748B]">(inactive)</span> : null}
                    <button type="button" className="text-xs text-[#14314F] underline" onClick={() => setEditing({ id: m.id, name: m.display_name })} data-testid={`perfume-pm-edit-${m.id}`}>Rename</button>
                    <button type="button" className="text-xs text-[#64748B] underline" onClick={() => void run(() => archivePerfumePaymentMethod(m.id), `${m.display_name} archived`)} data-testid={`perfume-pm-archive-${m.id}`}>Archive</button>
                  </>
                )}
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <input className={`${ctl} min-w-0 flex-1`} aria-label="New payment method" placeholder="Add a payment method" value={adding} onChange={(e) => setAdding(e.target.value)} data-testid="perfume-pm-add-input" />
            <Button type="button" className="h-[30px] px-3 text-xs" disabled={!adding.trim()}
              onClick={() => void run(async () => { await addPerfumePaymentMethod({ name: adding.trim() }); setAdding(""); }, `${adding.trim()} added`)}
              data-testid="perfume-pm-add-btn">Add</Button>
          </div>
        </section>
      </div>
    </section>
  );
}
