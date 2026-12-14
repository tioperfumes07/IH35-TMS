/** PERFUME-DESK — my list. Owner 2026-11-19: "add function to save … the current lists and comparisons, and then add
 *  another function so i can switch between this one and the new testers one etc. offer 1, 2 3 or import 1-2-3 or by date."
 *  L.158 (owner 2026-12-14 16:18 CT: "all lists should be merged into jsut one"): ONE picker. A list of mine is one name —
 *  its prices (my offer side) and its costs / stock (my inventory side) are chosen together. Older lists saved on one side
 *  only are still listed and switch only that side. Nothing is deleted — the others stay saved and one click brings them back. */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Combobox } from "../../components/Combobox";
import { useToast } from "../../components/Toast";
import { userFacingApiError } from "../../lib/api-error-message";
import { activatePerfumeMyList, listPerfumeSavedLists, type PerfumeSavedList } from "../../api/perfume";
import { tr } from "./perfumeI18n";

const NONE = "__none__";
const KIND_WORD: Record<PerfumeSavedList["kind"], string> = { offer: "Offer", inventory: "Import" };

/** "Offer 2 · LISTA IVA testers · Nov 19 2026 · 108 lines" (one side of a list). */
export function savedListLabel(s: PerfumeSavedList): string {
  return `${KIND_WORD[s.kind]} ${s.number} · ${s.name} · ${when(s.first_date, s.last_date)} · ${s.lines.toLocaleString()} lines`;
}
function when(a: string, b: string): string {
  const d = (x: string) => new Date(`${x}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  return a === b ? d(a) : `${d(a)} – ${d(b)}`;
}

/** One list of mine = every saved side sharing one name. */
export type MyList = { key: string; number: number; name: string; first_date: string; last_date: string; imported_at: string;
  price: PerfumeSavedList | null; cost: PerfumeSavedList | null; in_use: boolean };
export function groupMyLists(saved: PerfumeSavedList[]): MyList[] {
  const by = new Map<string, MyList>();
  for (const s of [...saved].sort((a, b) => a.imported_at.localeCompare(b.imported_at))) {
    const g = by.get(s.key) ?? { key: s.key, number: 0, name: s.name, first_date: s.first_date, last_date: s.last_date, imported_at: s.imported_at, price: null, cost: null, in_use: false };
    if (s.kind === "offer") g.price = s; else g.cost = s;
    if (s.first_date < g.first_date) g.first_date = s.first_date;
    if (s.last_date > g.last_date) g.last_date = s.last_date;
    by.set(s.key, g);
  }
  const out = [...by.values()];
  out.forEach((g, i) => { g.number = i + 1; g.in_use = [g.price, g.cost].every((x) => !x || x.in_use) && [g.price, g.cost].some((x) => x?.in_use); });
  return out;
}
/** "My list 7 · My list 12-14-2026 · Dec 14, 2026 · 1,056 priced · 4,841 with cost" */
export function myListLabel(g: MyList): string {
  const parts = [g.price ? `${g.price.lines.toLocaleString()} priced` : null, g.cost ? `${g.cost.lines.toLocaleString()} with cost` : null].filter(Boolean);
  return `My list ${g.number} · ${g.name} · ${when(g.first_date, g.last_date)} · ${parts.join(" · ")}`;
}

export function PerfumeSavedListsBar() {
  const qc = useQueryClient();
  const { pushToast } = useToast();
  const q = useQuery({ queryKey: ["perfume", "saved-lists"], queryFn: listPerfumeSavedLists });
  const [busy, setBusy] = useState(false);
  if (q.isError) return <div className="text-xs text-red-700" data-testid="perfume-saved-lists-error">{tr("perfume.saved.err", "Could not load my saved lists")}: {(q.error as Error)?.message}</div>;
  const saved = q.data?.saved ?? [];
  if (!saved.length) return null;
  const lists = groupMyLists(saved);
  const using = lists.find((g) => g.in_use);
  const priceInUse = saved.find((s) => s.kind === "offer" && s.in_use);
  const costInUse = saved.find((s) => s.kind === "inventory" && s.in_use);
  const choose = async (key: string | null) => {
    setBusy(true);
    try {
      await activatePerfumeMyList(key);
      await qc.invalidateQueries({ queryKey: ["perfume"] });
      const g = lists.find((x) => x.key === key);
      pushToast(g ? `In use: ${myListLabel(g)}` : "No list in use — the others stay saved", "success");
    } catch (e) { pushToast(userFacingApiError(e, "Not switched"), "error"); }
    finally { setBusy(false); }
  };
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-sm border border-gray-200 bg-white px-2 py-1.5" role="group" aria-label={tr("perfume.saved.aria", "My saved lists")} data-testid="perfume-saved-lists">
      <label className="flex min-w-0 max-w-full flex-wrap items-center gap-1 text-xs text-gray-600" data-testid="perfume-saved-mylist">
        <span className="font-semibold text-[#1F2A44]">{tr("perfume.saved.mylist", "My list")}</span>
        <span className="w-[520px] min-w-0 max-w-full">
          <Combobox ariaLabel="My list" size="sm" disabled={busy} value={using?.key ?? NONE} dataTestId="perfume-saved-pick-mylist"
            onChange={(k) => { if (k) void choose(k === NONE ? null : k); }}
            options={[...[...lists].reverse().map((g) => ({ value: g.key, label: myListLabel(g) })), { value: NONE, label: using ? "None in use (keep all saved)" : "Prices and costs come from different lists — pick one" }]} />
        </span>
      </label>
      <span className="text-xs text-gray-600" data-testid="perfume-saved-in-use">
        {tr("perfume.saved.prices", "Prices")}: {priceInUse ? priceInUse.name : "none"} · {tr("perfume.saved.costs", "Costs and stock")}: {costInUse ? costInUse.name : "none"}
      </span>
      <span className="text-xs text-gray-600">{tr("perfume.saved.help", "The list in use is the one every tab compares. The others stay saved — pick one to switch back.")}</span>
    </div>
  );
}
