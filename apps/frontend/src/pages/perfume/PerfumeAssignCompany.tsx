/**
 * Owner 2026-11-28 20:04 CT: "select one or select multiple and not only approve as customer or vendor, but assign a company".
 * One company picker for every Leads view: type → every company on file shows (names that are only an email are left out) → Assign.
 */
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { Combobox } from "../../components/Combobox";
import { listPerfumeContacts } from "../../api/perfume";

export function AssignCompanyPicker({ count, busy, exclude = [], onAssign, testId }: {
  count: number; busy: boolean; exclude?: string[]; onAssign: (companyId: string, companyName: string) => void; testId: string;
}) {
  const [text, setText] = useState("");
  const [deb, setDeb] = useState("");
  const [pick, setPick] = useState<string | null>(null);
  useEffect(() => { const t = setTimeout(() => setDeb(text.trim()), 250); return () => clearTimeout(t); }, [text]);
  const found = useQuery({ queryKey: ["perfume", "assign-company-search", deb], queryFn: () => listPerfumeContacts({ q: deb, stage: "all", limit: 25 }), enabled: deb.length >= 2 });
  const options = useMemo(() => (found.data?.rows ?? []).filter((c) => !exclude.includes(c.id) && !c.name.includes("@"))
    .map((c) => ({ value: c.id, label: c.name, sublabel: [c.role, c.city, c.state, c.country].filter(Boolean).join(" · ") })), [found.data, exclude]);
  const picked = options.find((o) => o.value === pick) ?? null;
  return (
    <div className="flex min-w-[360px] flex-wrap items-center gap-1" data-testid={testId}>
      <div className="min-w-[240px] flex-1">
        <Combobox ariaLabel="Assign to company" dataTestId={`${testId}-company`} value={pick} onChange={setPick} onSearch={setText} options={options}
          loading={found.isFetching} placeholder="Assign to a company on file…" allowClear clearCommittedOnEdit />
      </div>
      <Button type="button" variant="primary" className="h-[34px] px-3 text-xs" disabled={!pick || !count || busy}
        onClick={() => { if (pick && picked) onAssign(pick, picked.label); }} data-testid={`${testId}-go`}>
        {`Assign ${count ? count.toLocaleString("en-US") + " " : ""}to ${picked ? picked.label : "company"}`}
      </Button>
    </div>
  );
}
