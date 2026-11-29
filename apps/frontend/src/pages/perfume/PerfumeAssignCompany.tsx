/**
 * Owner 2026-11-28 20:04 CT: "select one or select multiple and not only approve as customer or vendor, but assign a company".
 * One company picker for every Leads view: type → every company on file shows (names that are only an email are left out) → Assign.
 */
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { Combobox, SelectCombobox } from "../../components/Combobox";
import { getPerfumePersonTitles, listPerfumeContacts, PERFUME_TITLE_DEPARTMENTS } from "../../api/perfume";
import { ctl } from "./perfumeDocParts";

/** What the assigned people are at that company (owner 2026-11-29 14:45 CT: "assign that person, as sales, or whatever"). */
export type AssignAs = { title_id: string | null; division: string | null };

/** Title (the person-title catalog, by department) + Division, for every person the assign creates or moves. */
export function AssignAsFields({ value, onChange, testId }: { value: AssignAs; onChange: (v: AssignAs) => void; testId: string }) {
  const cat = useQuery({ queryKey: ["perfume", "person-titles"], queryFn: getPerfumePersonTitles, staleTime: 60_000 });
  const divisions = (cat.data?.divisions ?? []).map((d) => d.division);
  const divs = [...new Set(["Perfume", "Liquor", ...divisions])];
  return (
    <div className="flex flex-wrap items-center gap-1">
      <SelectCombobox className={`${ctl} h-[34px] min-w-[180px]`} aria-label="Assign as title" value={value.title_id ?? ""} data-testid={`${testId}-title`}
        onChange={(e) => onChange({ ...value, title_id: e.target.value || null })}>
        <option value="">Title — not set</option>
        {PERFUME_TITLE_DEPARTMENTS.map((d) => (
          <optgroup key={d} label={d}>
            {(cat.data?.titles ?? []).filter((t) => t.department === d).map((t) => <option key={t.id} value={t.id}>{`${t.name} · ${d}`}</option>)}
          </optgroup>
        ))}
      </SelectCombobox>
      <SelectCombobox className={`${ctl} h-[34px] min-w-[130px]`} aria-label="Assign as division" value={value.division ?? ""} data-testid={`${testId}-division`}
        onChange={(e) => onChange({ ...value, division: e.target.value || null })}>
        <option value="">Division — none</option>
        {divs.map((d) => <option key={d} value={d}>{d}</option>)}
      </SelectCombobox>
    </div>
  );
}

export function AssignCompanyPicker({ count, busy, exclude = [], onAssign, testId, withTitle = false }: {
  count: number; busy: boolean; exclude?: string[]; onAssign: (companyId: string, companyName: string, as: AssignAs) => void; testId: string;
  /** People / phone contacts being assigned: also pick their Title and Division at that company. */
  withTitle?: boolean;
}) {
  const [as, setAs] = useState<AssignAs>({ title_id: null, division: null });
  const [text, setText] = useState("");
  const [deb, setDeb] = useState("");
  const [pick, setPick] = useState<string | null>(null);
  useEffect(() => { const t = setTimeout(() => setDeb(text.trim()), 250); return () => clearTimeout(t); }, [text]);
  const found = useQuery({ queryKey: ["perfume", "assign-company-search", deb], queryFn: () => listPerfumeContacts({ q: deb, stage: "all", limit: 25 }), enabled: deb.length >= 2 });
  const options = useMemo(() => (found.data?.rows ?? []).filter((c) => !exclude.includes(c.id) && !c.name.includes("@"))
    .map((c) => ({ value: c.id, label: c.name, sublabel: [c.role, c.city, c.state, c.country].filter(Boolean).join(" · ") })), [found.data, exclude]);
  const picked = options.find((o) => o.value === pick) ?? null;
  return (
    <div className="flex w-full min-w-0 flex-wrap items-center gap-1 sm:w-auto sm:min-w-[360px]" data-testid={testId}>
      <div className="min-w-[240px] flex-1">
        <Combobox ariaLabel="Assign to company" dataTestId={`${testId}-company`} value={pick} onChange={setPick} onSearch={setText} options={options}
          loading={found.isFetching} placeholder="Assign to a company on file…" allowClear clearCommittedOnEdit />
      </div>
      {withTitle ? <AssignAsFields value={as} onChange={setAs} testId={testId} /> : null}
      <Button type="button" variant="primary" className="h-[34px] px-3 text-xs" disabled={!pick || !count || busy}
        onClick={() => { if (pick && picked) onAssign(pick, picked.label, as); }} data-testid={`${testId}-go`}>
        {`Assign ${count ? count.toLocaleString("en-US") + " " : ""}to ${picked ? picked.label : "company"}`}
      </Button>
    </div>
  );
}
