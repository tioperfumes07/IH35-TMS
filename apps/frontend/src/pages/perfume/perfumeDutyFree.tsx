/**
 * Duty-free stores (owner 2026-11-29 18:10 CT): "Hidalgo and laredo … licor has no sales tax perfumes do if they stay in USA. So the
 * vendor must assign at the time of sale if for export or not." A site is duty free by its kind (Inventory › Sites); a sale there names
 * For export (no sales tax) or Stays in the USA (taxed at the store's rate) — never defaulted.
 */
import { useQuery } from "@tanstack/react-query";
import { listPerfumeSites, type PerfumeSite } from "../../api/perfume";
import { SelectCombobox } from "../../components/Combobox";
import { ctl } from "./perfumeDocParts";
import { tr } from "./perfumeI18n";

export const isDutyFreeKind = (kind: PerfumeSite["kind"] | null | undefined) => kind === "airport_duty_free" || kind === "border_duty_free";

/** Is this site a duty-free store? (the sites list is cached across the desk) */
export function useIsDutyFree(code: string | null | undefined) {
  const sites = useQuery({ queryKey: ["perfume", "inventory", "sites"], queryFn: listPerfumeSites, staleTime: 60_000 });
  return Boolean(code && isDutyFreeKind(sites.data?.sites?.find((s) => s.code === code)?.kind));
}

export function ExportChoice({ value, onChange, testId }: { value: boolean | null; onChange: (v: boolean | null) => void; testId: string }) {
  return (
    <label className="flex items-center gap-2 text-left">
      <span className="font-medium">{tr("perfume.dutyfree.sale", "Duty-free sale")}</span>
      <SelectCombobox className={ctl} aria-label={tr("perfume.dutyfree.sale", "Duty-free sale")} data-testid={testId}
        value={value == null ? "" : value ? "export" : "usa"}
        onChange={(e) => onChange(e.target.value === "" ? null : e.target.value === "export")}>
        <option value="">{tr("perfume.dutyfree.choose", "Choose — required")}</option>
        <option value="export">{tr("perfume.dutyfree.export", "For export (no sales tax)")}</option>
        <option value="usa">{tr("perfume.dutyfree.usa", "Stays in the USA (taxed)")}</option>
      </SelectCombobox>
    </label>
  );
}
