/**
 * L.61 (owner 2026-11-29 14:45 CT "make sure all kpis in the app take you where you need to go"): a KPI tile opens the rows that
 * make up its number. Same-page tiles set a row filter and scroll to the list; the list shows "Showing: <tile> · Show all".
 */
import { useState } from "react";
import { Button } from "../../components/Button";

export const KPI_ON = "#14314F";

/** Scroll the list a tile drills into (by element id) into view. */
export function scrollToList(id: string) {
  if (typeof document === "undefined") return;
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

/** Which tile is drilled into on this panel; `open(key)` sets it and scrolls to the list. */
export function useKpiDrill<K extends string>(listId: string) {
  const [on, setOn] = useState<K | null>(null);
  return {
    on,
    open: (key: K) => { setOn(key); scrollToList(listId); },
    clear: () => setOn(null),
    accent: (key: K) => (on === key ? KPI_ON : undefined),
  };
}

/** "Showing: No price yet (37) · Show all" — above the drilled list. */
export function KpiDrillBar({ label, count, onClear }: { label: string | null; count?: number; onClear: () => void }) {
  if (!label) return null;
  return (
    <div className="flex items-center gap-2 text-xs text-[#14314F]" data-testid="perfume-kpi-drill-bar">
      <span className="font-semibold">Showing: {label}{count == null ? "" : ` (${count.toLocaleString("en-US")})`}</span>
      <Button type="button" variant="secondary" className="h-[24px] px-2 text-xs" onClick={onClear}>Show all</Button>
    </div>
  );
}
