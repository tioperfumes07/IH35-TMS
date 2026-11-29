/**
 * SCENTSX L.57.1 — Compliance module Home tab.
 * Pattern: same as PerfumeLeadsHome.tsx — live KPI tiles, one chart (missing
 * documents by type), one table (parties with N missing).
 * Data: GET /api/v1/scentsx/compliance/home
 */
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { KpiCard } from "../../components/layout/KpiCard";
import { ListErrorState } from "../../components/ListErrorState";
import { ParityTable } from "../../components/parity/ParityTable";
import { getScentsxComplianceHome, type ScentsxComplianceHomeRow } from "../../api/scentsx";

const n = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString("en-US"));
const NAVY = "#1B2333";
const RED = "#B91C1C";
const AMBER = "#A16207";
const GREEN = "#16A34A";

const DOC_LABELS: Record<string, string> = {
  kyc_profile: "KYC profile", legal_name: "Legal name", contact: "Phone / email", address: "Address",
  rfc: "RFC", curp: "CURP", passport: "Passport", visa: "US visa / BCC",
  w8ben: "W-8BEN", w8bene: "W-8BEN-E", w9: "W-9", ein: "EIN",
  constancia_fiscal: "Constancia Fiscal", sales_tax_permit: "Sales tax permit",
  aml_declaration: "AML (missing)", aml_declaration_expired: "AML (expired)",
  ssn_itin: "SSN / ITIN last 4",
};
const docLabel = (k: string) => DOC_LABELS[k] ?? k.replace(/_/g, " ");
const kycColor = (s: string) => s === "complete" ? GREEN : s === "incomplete" ? AMBER : RED;

export function ScentsxComplianceHome({ setTab }: { setTab: (tab: string) => void }) {
  const q = useQuery({ queryKey: ["scentsx", "compliance-home"], queryFn: getScentsxComplianceHome });
  if (q.isError) return <ListErrorState title="Couldn't load compliance home" status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  const k = q.data?.kpis;
  const chartData = (q.data?.missing_by_doc_type ?? []).map((d) => ({ ...d, label: docLabel(d.doc_type) }));

  return (
    <div className="space-y-4" data-testid="scentsx-compliance-home">
      <div className="text-card-title">Parties linked</div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <KpiCard label="Customers linked" number={q.isLoading ? "…" : n(k?.customers_linked)} onClick={() => setTab("kyc")} />
        <KpiCard label="Vendors linked" number={q.isLoading ? "…" : n(k?.vendors_linked)} onClick={() => setTab("kyc")} />
        <KpiCard label="KYC complete" number={q.isLoading ? "…" : n(k?.kyc_complete)} onClick={() => setTab("kyc")} />
        <KpiCard label="KYC incomplete / none" number={q.isLoading ? "…" : n((k?.kyc_incomplete ?? 0) + (k?.kyc_none ?? 0))} onClick={() => setTab("kyc")} />
      </div>

      <div className="text-card-title">AML &amp; documents</div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <KpiCard label="Missing AML declaration" number={q.isLoading ? "…" : n(k?.missing_aml)} onClick={() => setTab("aml")} />
        <KpiCard label="Docs expiring ≤ 60 days" number={q.isLoading ? "…" : n(k?.docs_expiring)} onClick={() => setTab("kyc")} />
        <KpiCard label="Open Form 8300 cases" number={q.isLoading ? "…" : n(k?.open_8300_cases)} onClick={() => setTab("cash")} />
        <KpiCard
          label={k?.days_to_closest_8300_due != null ? `Next 8300 due in ${k.days_to_closest_8300_due}d` : "Next 8300 due"}
          number={q.isLoading ? "…" : k?.days_to_closest_8300_due != null ? `${k.days_to_closest_8300_due}d` : "—"}
          onClick={() => setTab("cash")}
        />
      </div>

      <div className="text-card-title">FinCEN &amp; Sanctions</div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <KpiCard label="FinCEN 105 pending" number={q.isLoading ? "…" : n(k?.fincen105_pending)} onClick={() => setTab("fincen")} />
        <KpiCard label="Sanctions possible matches" number={q.isLoading ? "…" : n(k?.sanctions_possible_matches)} onClick={() => setTab("sanctions")} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-[3px] border border-[#D8E0E8] bg-white p-3">
          <div className="text-card-title mb-2">Missing documents by type</div>
          {chartData.length === 0 ? (
            <div className="flex h-[220px] items-center justify-center text-xs text-[#64748B]">{q.isLoading ? "Loading…" : "No missing documents — all parties are compliant."}</div>
          ) : (
            <div className="h-[220px]" data-testid="scentsx-compliance-missing-chart">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} layout="vertical" margin={{ left: 10 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" horizontal={false} />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 10 }} />
                  <YAxis type="category" dataKey="label" width={150} tick={{ fontSize: 10 }} />
                  <Tooltip formatter={(v) => [v, "Parties missing"]} />
                  <Bar dataKey="count" name="Parties missing">
                    {chartData.map((d) => <Cell key={d.doc_type} fill={d.doc_type.startsWith("aml") ? RED : NAVY} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        <section className="rounded-[3px] border border-[#D8E0E8] bg-white p-3">
          <div className="text-card-title mb-2">About ScentsX compliance</div>
          <ul className="space-y-1 text-xs text-[#64748B]">
            <li><button type="button" className="font-semibold text-[#1B2333] hover:underline" onClick={() => setTab("kyc")}>KYC &amp; tax forms</button> — RFC, CURP, passport, visa, EIN, W-9/W-8, Constancia Fiscal</li>
            <li><button type="button" className="font-semibold text-[#1B2333] hover:underline" onClick={() => setTab("aml")}>AML declarations</button> — every customer and vendor signs "no association with money laundering"</li>
            <li><button type="button" className="font-semibold text-[#1B2333] hover:underline" onClick={() => setTab("pagares")}>Pagarés</button> — promissory notes held as security for open credit</li>
            <li><button type="button" className="font-semibold text-[#1B2333] hover:underline" onClick={() => setTab("cash")}>Cash &amp; Form 8300</button> — log every cash receipt, file when over threshold, review structuring alerts</li>
            <li><button type="button" className="font-semibold text-[#1B2333] hover:underline" onClick={() => setTab("fincen")}>FinCEN 105</button> — Mexico payers declare and file when carrying currency across the border</li>
            <li><button type="button" className="font-semibold text-[#1B2333] hover:underline" onClick={() => setTab("sanctions")}>Sanctions / OFAC</button> — screen every party against the SDN list before sale</li>
          </ul>
        </section>
      </div>

      <ParityTable<ScentsxComplianceHomeRow> selectable
        cardTitle title="Parties with missing or expiring compliance documents"
        rows={q.data?.parties_with_missing ?? []}
        rowKey={(r) => r.party_id}
        loading={q.isLoading}
        storageKey="scentsx-compliance-home-missing-v1"
        exportFilename="ScentsX compliance — parties with missing docs"
        exportExcel
        emptyText="All parties are compliant — no missing documents."
        columns={[
          { key: "name", label: "Party", sortable: true, render: (r) => <button type="button" className="text-left hover:underline" onClick={() => setTab("kyc")}>{r.name}</button> },
          { key: "kind", label: "Side", sortable: true, render: (r) => r.kind === "customer" ? "Customer" : "Vendor" },
          { key: "kyc_status", label: "KYC", sortable: true, render: (r) => <span style={{ color: kycColor(r.kyc_status) }} className="font-semibold capitalize">{r.kyc_status}</span> },
          { key: "missing", label: "Missing", sortable: true, render: (r) => r.missing.length > 0 ? r.missing.map(docLabel).join(", ") : "—" },
          { key: "warnings", label: "Expiring", sortable: true, render: (r) => r.warnings.length > 0 ? r.warnings.map((w) => w.replace(/^[^_]+_expires_/, "")).join(", ") : "—" },
        ]}
      />
    </div>
  );
}
