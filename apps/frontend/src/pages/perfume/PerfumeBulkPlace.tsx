/**
 * One action bar for the Leads review lists (owner 2026-11-29 17:19 CT: "in leads when selecting it should be assign to a company create a
 * company, etc. not only assign to a company"). Select one or several rows, then: Assign to a company on file (type to search) · Create
 * company · Create customer · Create vendor. The screen that hosts it runs the existing engines; the rows it places leave its list.
 */
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { Combobox } from "../../components/Combobox";
import { approvePerfumeContacts, createPerfumeCompany, listPerfumeContacts } from "../../api/perfume";
import { ctl } from "./perfumeDocParts";

export type PlaceRole = "lead" | "customer" | "vendor";

export function PerfumeBulkPlace({ count, busy, suggestedName, onAssign, onCreate, testId }: {
  count: number; busy: boolean; suggestedName?: string | null; testId: string;
  onAssign: (companyId: string, companyName: string) => void;
  onCreate: (name: string, role: PlaceRole) => void;
}) {
  const [text, setText] = useState("");
  const [deb, setDeb] = useState("");
  const [pick, setPick] = useState<string | null>(null);
  const [creating, setCreating] = useState<PlaceRole | null>(null);
  const [name, setName] = useState("");
  useEffect(() => { const t = setTimeout(() => setDeb(text.trim()), 250); return () => clearTimeout(t); }, [text]);
  const found = useQuery({ queryKey: ["perfume", "bulk-place-search", deb], queryFn: () => listPerfumeContacts({ q: deb, stage: "all", limit: 25 }), enabled: deb.length >= 2 });
  const options = useMemo(() => (found.data?.rows ?? []).filter((c) => !c.name.includes("@"))
    .map((c) => ({ value: c.id, label: c.name, sublabel: [c.role, c.city, c.state, c.country].filter(Boolean).join(" · ") })), [found.data]);
  const picked = options.find((o) => o.value === pick) ?? null;
  const n = count.toLocaleString("en-US");
  const startCreate = (r: PlaceRole) => { setCreating(r); setName(suggestedName?.trim() ?? ""); };
  const label = { lead: "company", customer: "customer", vendor: "vendor" } as const;
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-[#E5E7EB] pb-2" data-testid={testId}>
      <span className="text-xs font-semibold text-[#14314F]">{count ? `${n} selected` : "Select rows, then"}</span>
      {creating == null ? (
        <>
          <div className="min-w-[240px] flex-1">
            <Combobox ariaLabel="Company to assign the selected rows to" dataTestId={`${testId}-company`} value={pick} onChange={setPick} onSearch={setText}
              options={options} loading={found.isFetching} placeholder="Type a company on file…" allowClear clearCommittedOnEdit />
          </div>
          <Button type="button" variant="primary" className="h-[34px] px-3 text-xs" disabled={!count || !pick || busy}
            onClick={() => { if (pick && picked) onAssign(pick, picked.label); }} data-testid={`${testId}-assign`}>
            {picked ? `Assign ${n} to ${picked.label}` : "Assign to company"}
          </Button>
          {(["lead", "customer", "vendor"] as const).map((r) => (
            <Button key={r} type="button" variant="secondary" className="h-[34px] px-3 text-xs" disabled={!count || busy} onClick={() => startCreate(r)} data-testid={`${testId}-create-${r}`}>
              {`Create ${label[r]}`}
            </Button>
          ))}
        </>
      ) : (
        <>
          <input className={`${ctl} min-w-[240px] flex-1`} value={name} onChange={(e) => setName(e.target.value)} aria-label={`New ${label[creating]} name`}
            data-testid={`${testId}-name`} autoFocus />
          <Button type="button" variant="primary" className="h-[34px] px-3 text-xs" disabled={!name.trim() || busy}
            onClick={() => { onCreate(name.trim(), creating); setCreating(null); }} data-testid={`${testId}-create-confirm`}>
            {`Create ${label[creating]} with ${n}`}
          </Button>
          <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" disabled={busy} onClick={() => setCreating(null)}>Cancel</Button>
        </>
      )}
    </div>
  );
}

/** Creates the company the owner named (his click is the confirmation): a customer / vendor is approved at once so it leaves Leads and shows
 *  under Customers / Vendors (owner 2026-11-28 19:19 CT); "company" stays a lead. A name already on file opens that company (no second record). */
export async function createPlacedCompany(name: string, role: PlaceRole, from: string): Promise<{ id: string; existed: boolean }> {
  const r = await createPerfumeCompany({ company: { name, role: role === "lead" ? null : role, source: "Created in app", status: "active" }, people: [],
    origins: [{ how: "Created in app", source: from }] });
  if (!r.id) throw new Error("The company was not created");
  if (role !== "lead" && !r.existed) await approvePerfumeContacts([r.id], role);
  return { id: r.id, existed: r.existed };
}
