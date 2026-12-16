/**
 * PERFUME — the company profile page (owner 2026-11-28 13:57 CT: "I AM IN CUSTOMERS, I CLICK ON COMPANY A OR B TO SEE THE PROFILE,
 * THE DATA, THE EMAIL ETC, AND THERE IS NO PROFILE PAGE … AS IN THE CONTROL I SHOWED YOU, COMPANY NAME ADDRESS, EMAILS ASSOCIATED TO
 * THAT COMPANY … TRANSACTIONS IS ANOTHER REPORT").
 *
 * Owner 14:02 CT: "IT SHOULD LOOK SIMILAR TO QUICKBOOKS THE CUSTOMER PROFILE, THEN UNDER THAT YOU HAVE THE TABS TO VIEW THE
 * TRANSACTIONS ETC … YOU ARE MIXING SO MANY THINGS IN ONE".
 * One page per company, opened in place from Customers / Vendors / All leads (never sent to another tab). QuickBooks customer page:
 *   header — the profile: company name, what it is, billing address, main email, phone, website; on the right the open balance,
 *            overdue and what we owe them; Edit · Back.
 *   tabs   — ONE subject each: Transactions (default, as QuickBooks) · Statement · Customer details · Emails & contacts ·
 *            Account & credit · Notes · History.
 * Read from the one company record (GET /api/v1/perfume/contacts/:id); edits go through PerfumeCompanyEdit (the one writer).
 */
import { companyDisplayName } from "../../lib/perfume/companyDisplayName";
import { PerfumeCompanyBrandsTab } from "./PerfumeCompanyBrandsTab";
import { PerfumeCompanyTasksTab } from "./PerfumeCompanyTasksTab";
import { PerfumeCompanyDocsTab } from "./PerfumeCompanyDocsTab";
import { Fragment, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { ParityTable } from "../../components/parity/ParityTable";
import { ListErrorState } from "../../components/ListErrorState";
import { getPerfumeCompanyActivity, getPerfumeCompanyCenter, getPerfumeCompanyLocations, getPerfumeContact, getPerfumeCompanyCampaigns, getPerfumeCompanyPhoneContacts, perfumeContactHistory, getPerfumeCustomerAccount, listPerfumePriceLevels, savePerfumeCustomerAccount, getPerfumeContactTier, type PerfumeContactProfile, type PerfumeContactRole } from "../../api/perfume";
import { tr } from "./perfumeI18n";
import { PerfumeCompanyEdit } from "./PerfumeCompanyEdit";
import { PerfumeCompanyCenter } from "./PerfumeCompanyCenter";
import { CompanyRoleEditor } from "./PerfumeCompanyRole";
import { KpiCard } from "../../components/layout/KpiCard";
import { PerfumeCompanyLocations } from "./PerfumeDuplicatesCard";
import { PerfumeCompanyRelations } from "./PerfumeCompanyRelations";
import { PersonPhones, sourceText } from "./perfumePhoneLabels";
import { PerfumeHistoryTable } from "./PerfumeHistoryTable";
import { ScentsxCustomerLink } from "./ScentsxCustomerLink";
import { ComplianceTab } from "./ScentsxComplianceProfileTab";
import { PersonDrawer, RemovePersonModal, RenameCompanyButton, type EditablePerson } from "./PerfumeCompanyPeople";
import { SelectCombobox } from "../../components/Combobox";
import { useToast } from "../../components/Toast";
import { userFacingApiError } from "../../lib/api-error-message";
import { SOCIAL_FIELDS, socialHref } from "./PerfumeCompanyForm";

const DASH = "—";
const usDate = (d: string | null | undefined) => (d ? `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}` : DASH);
const ROLE_TEXT: Record<PerfumeContactRole, string> = { vendor: "Vendor", customer: "Customer", both: "Vendor + customer" };
const TIER_CLASS: Record<string, string> = { A: "bg-[#DCFCE7] text-[#166534]", B: "bg-[#FEF9C3] text-[#854D0E]", C: "bg-[#F1F5F9] text-[#475569]" };
type Person = PerfumeContactProfile["people"][number] & { title?: string | null; title_id?: string | null; division?: string | null; other_emails?: string[] | null; opted_out_at?: string | null; bounced_at?: string | null; sent_lists?: boolean | null;
  /** Owner 12-11 12:34 CT: LinkedIn as a source — the profile found for this person (ROUND 103.4 store). */
  linkedin_url?: string | null; linkedin_title?: string | null; linkedin_location?: string | null };
type EmailRow = { email: string; person: string; title: string | null; primary: boolean; status: string; last: string | null; count: number | null };

/** Every email on file for the company: each person's main email and their other emails, one row each, never repeated. */
export function companyEmails(people: Person[]): EmailRow[] {
  const seen = new Set<string>();
  const out: EmailRow[] = [];
  for (const p of people) {
    const status = p.bounced_at ? "Bounced" : p.opted_out_at ? "Opted out" : "Active";
    const all = [p.email, ...(p.other_emails ?? [])].filter((e): e is string => Boolean(e && e.trim()));
    all.forEach((e, i) => {
      const k = e.trim().toLowerCase();
      if (seen.has(k)) return;
      seen.add(k);
      out.push({ email: e.trim(), person: p.name ?? DASH, title: p.title ?? null, primary: i === 0 && e === p.email, status, last: i === 0 ? p.last_email_on : null, count: i === 0 ? p.email_count : null });
    });
  }
  return out;
}

type Tab = "txns" | "brands" | "statement" | "details" | "emails" | "account" | "compliance" | "tasks" | "documents" | "campaigns" | "notes" | "history";
const money = (c: number | null | undefined) => (c == null ? DASH : (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD" }));

export function PerfumeCompanyProfile({ id, onClose, backLabel }: { id: string; onClose: () => void; backLabel: string }) {
  const p = useQuery({ queryKey: ["perfume", "contact", id], queryFn: () => getPerfumeContact(id) });
  const [tab, setTab] = useState<Tab>("txns");
  const [editPerson, setEditPerson] = useState<EditablePerson | "new" | null>(null);
  const [removing, setRemoving] = useState<EditablePerson | null>(null);
  const center = useQuery({ queryKey: ["perfume", "company-center", id], queryFn: () => getPerfumeCompanyCenter(id) });
  const tierData = useQuery({ queryKey: ["perfume", "contact-tier", id], queryFn: () => getPerfumeContactTier(id), staleTime: 5 * 60_000 });
  if (p.isError) return <ListErrorState title={tr("perfume.profile.error", "Couldn't load the company")} status={0} message={(p.error as Error)?.message} onRetry={() => void p.refetch()} />;
  const co = p.data?.company;
  const s = (k: string) => { const v = co?.[k]; return v == null || v === "" ? null : Array.isArray(v) ? (v.length ? v.join(" · ") : null) : String(v); };
  const role = (co?.["role"] as PerfumeContactRole | null) ?? null;
  const usdTier = tierData.data?.["USD"];
  const cityLine = [s("city"), [s("state"), s("zip")].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const people = (p.data?.people ?? []) as Person[];
  const emails = companyEmails(people);
  const website = s("website");
  // Imported addresses often carry the whole line ("784 Main St, Johnson City, NY 13790"): show the city line only when it adds something.
  const addr = s("address");
  const cityShown = cityLine && !(addr ?? "").toLowerCase().includes((s("city") ?? "\u0000").toLowerCase()) ? cityLine : null;
  // The main phone: the company's, else its first person's (QuickBooks shows the customer's phone, wherever it was entered).
  // ROUND 171.3: a person's OWN number only (cell first) — a company number found on a person is never shown as theirs.
  const mainPhone = s("phone") ?? people.map((x) => (x.own_phones ?? x.phones)[0]).find(Boolean) ?? null;
  const officeSrc = sourceText(p.data?.sources?.phone), addrSrc = sourceText(p.data?.sources?.address);
  // Owner 16:47 CT: a merge keeps every company line (migration 202617350100) — show them all, never only the first.
  const otherPhones = Array.isArray(co?.other_phones) ? (co!.other_phones as string[]) : [];
  const tabBtn = (k: Tab, label: string) => (
    <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} data-testid={`perfume-profile-tab-${k}`}
      className={`h-[34px] border-b-2 px-3 text-xs ${tab === k ? "border-[#14314F] font-semibold text-[#14314F]" : "border-transparent text-[#64748B] hover:text-[#14314F]"}`}>{label}</button>
  );
  const field = (label: string, value: React.ReactNode) => (
    <div className="grid grid-cols-[130px_minmax(0,1fr)] gap-2 border-b border-[#E8EDF2] py-1.5 text-xs">
      <span className="text-[#64748B]">{label}</span><span className="break-words">{value ?? DASH}</span>
    </div>
  );

  return (
    <div className="space-y-3" data-testid="perfume-company-profile">
      <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" onClick={onClose} data-testid="perfume-profile-back">{`← ${backLabel}`}</Button>
      <header className="space-y-1 rounded-[3px] border border-[#D8E0E8] bg-white p-3" data-testid="perfume-profile-header">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-page-title break-words text-[#14314F]" data-testid="perfume-profile-name">{co ? companyDisplayName(co.name as string | null, co.legal_name as string | null, co.contact_code as number | null) : "…"}</h2>
            <div className="text-xs text-[#334155]" data-testid="perfume-profile-kind">
              {[role ? ROLE_TEXT[role] : "Lead (not a customer or vendor yet)", s("customer_type"), s("vendor_type")].filter(Boolean).join(" · ")}
              {usdTier ? <span className={`ml-2 rounded-sm px-2 py-[1px] text-xs font-semibold ${TIER_CLASS[usdTier.tier]}`} data-testid="perfume-profile-tier">{`Tier ${usdTier.tier} (USD)`}</span> : null}
            </div>
            <div className="text-xs text-[#64748B]" data-testid="perfume-profile-books-since">
              {center.data?.scentsx_books_since
                ? `On the books since ${usDate(center.data.scentsx_books_since.slice(0, 10))}`
                : "Not on the books yet — added with the first quote / PO"}
            </div>
          </div>
          {co ? (
            <div className="flex flex-wrap gap-2">
              <RenameCompanyButton id={id} name={String(co.name ?? "")} onSaved={() => void p.refetch()} />
              <PerfumeCompanyEdit id={id} co={co} people={people} onSaved={() => void p.refetch()} />
            </div>
          ) : null}
        </div>
        <div className="grid grid-cols-5 gap-[10px]" data-testid="perfume-profile-balances">
          <KpiCard label="Open A/R (they owe us)" number={money(center.data?.open_ar_cents)} onClick={() => setTab("statement")} />
          <KpiCard label="We owe them (A/P)" number={money(center.data?.open_ap_cents)} onClick={() => setTab("statement")} />
          <KpiCard label="Last order" number={center.data ? (center.data.last_order_date ? usDate(center.data.last_order_date) : "None yet") : "…"} onClick={() => setTab("txns")} />
          <KpiCard label="Last price list" number={center.data ? (center.data.last_list_date ? usDate(center.data.last_list_date) : "None yet") : "…"} onClick={() => setTab("account")} />
          <KpiCard label="Compliance missing" number={center.data != null ? String(center.data.compliance_missing) : "…"} onClick={() => setTab("compliance")} />
        </div>
        <div className="grid gap-x-6 gap-y-0.5 text-xs text-[#1F2A44] md:grid-cols-3" data-testid="perfume-profile-contactline">
          <div>{addr ?? DASH}{cityShown ? <><br />{cityShown}</> : null}{s("country") ? <><br />{s("country")}</> : null}</div>
          <div>{mainPhone ? <a className="underline" href={`tel:${mainPhone}`}>{mainPhone}</a> : "No phone"}
            {otherPhones.map((p) => <span key={p}>{" · "}<a className="underline" href={`tel:${p.replace(/^[^+\d(]*/, "")}`} data-testid="perfume-profile-other-phone">{p}</a></span>)}<br />
            {emails[0] ? <a className="underline" href={`mailto:${emails[0].email}`}>{emails[0].email}</a> : "No email"}</div>
          <div>{website ? <a className="underline" href={website} target="_blank" rel="noreferrer">{website.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}</a> : "No website"}
            {website && (s("website_status") === "dead" || s("website_status") === "parked") ? (
              <div className="text-xs text-[#64748B]" data-testid="perfume-profile-website-status" title={s("website_status_detail") ?? undefined}>
                {`${s("website_status") === "parked" ? "Site parked (for sale)" : "Site not answering"} since ${usDate(s("website_checked_at")?.slice(0, 10))}`}
              </div>
            ) : null}</div>
        </div>
        {(s("customer_type") || s("vendor_type") || s("region") || co?.["first_contact_on"]) ? (
          <div className="mt-2 border-t border-[#E8EDF2] pt-2" data-testid="perfume-profile-quick-details">
            <div className="text-card-title mb-1">Details</div>
            <div className="grid gap-x-6 gap-y-0.5 text-xs text-[#1F2A44] md:grid-cols-3">
              {s("customer_type") ? <div><span className="text-[#64748B]">Customer type: </span>{s("customer_type")}</div> : null}
              {s("vendor_type") ? <div><span className="text-[#64748B]">Vendor type: </span>{s("vendor_type")}</div> : null}
              {s("region") ? <div><span className="text-[#64748B]">Region: </span>{s("region")}</div> : null}
              {co?.["first_contact_on"] ? <div><span className="text-[#64748B]">First contact: </span>{usDate(String(co["first_contact_on"]))}</div> : null}
            </div>
          </div>
        ) : null}
      </header>

      <nav className="flex flex-wrap gap-1 border-b border-[#D8E0E8]" role="tablist" aria-label={tr("perfume.profile.sections", "Company sections")}>
        {tabBtn("txns", "Transactions")}
        {tabBtn("brands", "Brands")}
        {tabBtn("statement", "Statement")}
        {tabBtn("details", "Customer details")}
        {tabBtn("emails", `Emails & contacts (${emails.length})`)}
        {tabBtn("account", "Account & credit")}
        {tabBtn("compliance", "Compliance")}
        {tabBtn("tasks", "Tasks")}
        {tabBtn("documents", "Documents")}
        {tabBtn("campaigns", "Campaigns")}
        {tabBtn("notes", "Notes")}
        {tabBtn("history", "History")}
      </nav>

      {tab === "details" ? (
        <div className="space-y-3 lg:max-w-[760px]">
            <section className="rounded-[3px] border border-[#D8E0E8] bg-white p-3" aria-label="Company information" data-testid="perfume-profile-info">
              <div className="text-card-title mb-1">{tr("perfume.profile.info", "Company information")}</div>
              {field("Company name", co?.name)}
              {field("Address", s("address") ? `${s("address")}${addrSrc ? ` (office · ${addrSrc})` : ""}` : null)}
              {field("City · state · zip", cityLine || null)}
              {field("Country", s("country"))}
              {field("Main phone", mainPhone ? `${mainPhone}${s("phone") ? ` (office${officeSrc ? ` · ${officeSrc}` : ""})` : " (a person's own number)"}` : null)}
              {field("Other phones", otherPhones.length ? otherPhones.join(" · ") : null)}
              {field("Website", website)}
              {SOCIAL_FIELDS.map((f) => {
                const raw = s(f.key);
                return <Fragment key={f.key}>{field(f.label, raw ? <a className="underline" href={socialHref(f.key, raw)} target="_blank" rel="noreferrer" data-testid={`perfume-profile-${f.key}`}>{raw}</a> : null)}</Fragment>;
              })}
              {field("Customer type", s("customer_type"))}
              {field("Vendor type", s("vendor_type"))}
              {field("Industry", s("categories"))}
              {field("Owner", s("owner_name"))}
              {field("Region", s("region"))}
              {field("First contact", co?.["first_contact_on"] ? usDate(String(co["first_contact_on"])) : null)}
              {field("Last email", co?.["last_email_on"] ? usDate(String(co["last_email_on"])) : null)}
              {field("Notes", s("notes"))}
            </section>
            <RoleBlock id={id} />
            <PerfumeCompanyRelations companyId={id} />
        </div>
      ) : null}
      {tab === "emails" ? (
        <div className="space-y-3">
            <div className="flex justify-end">
              <Button type="button" variant="primary" className="h-[34px] px-3 text-xs" onClick={() => setEditPerson("new")} data-testid="perfume-profile-add-person">+ Add person</Button>
            </div>
            <ParityTable<EmailRow> selectable
              cardTitle title={`${tr("perfume.profile.emails", "Emails")} (${emails.length})`}
              rows={emails}
              rowKey={(e) => e.email}
              loading={p.isLoading}
              storageKey="perfume-profile-emails-v1"
              exportFilename={`${co?.name ?? "Company"} emails`}
              exportExcel
              suppressToolbarSearch
              emptyText="No email on file for this company."
              columns={[
                { key: "email", label: "Email", sortable: true, render: (e) => <a className="font-semibold text-[#14314F] underline" href={`mailto:${e.email}`}>{e.email}</a> },
                { key: "person", label: "Person", sortable: true, render: (e) => (e.title ? `${e.person} · ${e.title}` : e.person) },
                { key: "primary", label: "Main", sortable: true, render: (e) => (e.primary ? "Main" : "Other") },
                { key: "status", label: "Status", sortable: true, render: (e) => <span className={e.status === "Active" ? "" : "text-[#B91C1C]"}>{e.status}</span> },
                { key: "last", label: "Last email", sortable: true, cellClass: "text-right tabular-nums", render: (e) => usDate(e.last) },
                { key: "count", label: "Emails", sortable: true, kind: "number", cellClass: "text-right tabular-nums", render: (e) => (e.count == null ? DASH : e.count.toLocaleString("en-US")) },
              ]}
            />
            <ParityTable<Person> selectable
              cardTitle title={`${tr("perfume.profile.contacts", "Contacts")} (${people.length})`}
              rows={people}
              rowKey={(x) => x.id}
              loading={p.isLoading}
              storageKey="perfume-profile-people-v1"
              exportFilename={`${co?.name ?? "Company"} contacts`}
              exportExcel
              suppressToolbarSearch
              emptyText="No person on file yet."
              columns={[
                { key: "name", label: "Name", sortable: true, render: (x) => <span className="font-semibold">{x.name ?? DASH}</span> },
                { key: "title", label: "Title", sortable: true, render: (x) => x.title_id ? <a href={`/perfume?tab=contacts&title_ids[]=${encodeURIComponent(x.title_id)}`} className="text-[#14314F] underline">{x.title ?? DASH}</a> : (x.title ?? DASH) },
                { key: "division", label: "Division", sortable: true, render: (x) => x.division ? <a href={`/perfume?tab=contacts&divisions[]=${encodeURIComponent(x.division)}`} className="text-[#14314F] underline">{x.division}</a> : DASH },
                { key: "sent_lists", label: "Lists sent", sortable: true, cellClass: "", render: (x) => x.sent_lists ? <span className="text-[#16A34A]">✓</span> : DASH },
                { key: "email", label: "Email", sortable: true, render: (x) => (x.email ? <a className="underline" href={`mailto:${x.email}`}>{x.email}</a> : DASH) },
                { key: "phones", label: "Phones", sortable: true, exportValue: (x) => x.phones.join(" · "), render: (x) => <PersonPhones phones={x.phones} labels={x.phone_labels} /> },
                { key: "linkedin_url", label: "LinkedIn", sortable: true, exportValue: (x) => x.linkedin_url ?? "",
                  render: (x) => x.linkedin_url
                    ? <a className="text-[#14314F] underline" href={x.linkedin_url} target="_blank" rel="noreferrer" title={x.linkedin_title ?? undefined} data-testid={`perfume-person-linkedin-${x.id}`}>{x.linkedin_location ?? "Profile"}</a>
                    : DASH },
                { key: "role", label: "Role", sortable: true, render: (x) => (x.role ? ROLE_TEXT[x.role] : DASH) },
                { key: "last_email_on", label: "Last email", sortable: true, cellClass: "text-right tabular-nums", render: (x) => usDate(x.last_email_on) },
                { key: "actions", label: "", render: (x) => (
                  <span className="flex gap-1">
                    <Button type="button" variant="secondary" className="h-[26px] px-2 text-xs" onClick={(e) => { e.stopPropagation(); setEditPerson(x as EditablePerson); }} data-testid={`perfume-person-edit-${x.id}`}>Edit</Button>
                    <Button type="button" variant="secondary" className="h-[26px] px-2 text-xs" onClick={(e) => { e.stopPropagation(); setRemoving(x as EditablePerson); }} data-testid={`perfume-person-remove-${x.id}`}>Remove</Button>
                  </span>), exportValue: () => "" },
              ]}
            />
            {editPerson ? <PersonDrawer companyId={id} person={editPerson === "new" ? null : editPerson} onClose={() => setEditPerson(null)} onSaved={() => void p.refetch()} /> : null}
            {removing ? <RemovePersonModal person={removing} onClose={() => setRemoving(null)} onSaved={() => void p.refetch()} /> : null}
            <CompanyPhoneContactsSection companyId={id} />
        </div>
      ) : null}
      {tab === "account" ? (
        <div className="text-xs lg:max-w-[520px]" data-testid="perfume-profile-account">
          {co ? <ScentsxCustomerLink contactId={id} name={String(co.name ?? "")} email={emails[0]?.email ?? null} phone={s("phone")} /> : null}
          <PriceLevelBlock companyId={id} />
        </div>
      ) : null}
      {tab === "txns" ? <PerfumeCompanyCenter companyId={id} view="txns" /> : null}
      {/* Owner 15:40 CT: "for customers and vendors lets also add the brands as in traders" (CC2 L.41.2). */}
      {tab === "brands" ? <PerfumeCompanyBrandsTab companyId={id} /> : null}
      {tab === "statement" ? <PerfumeCompanyCenter companyId={id} view="statement" /> : null}
      {tab === "notes" ? <PerfumeCompanyCenter companyId={id} view="notes" /> : null}
      {tab === "compliance" ? <ComplianceTab contactId={id} role={role} name={String(co?.name ?? "")} /> : null}
      {tab === "tasks" ? <PerfumeCompanyTasksTab companyId={id} /> : null}
      {tab === "documents" ? <PerfumeCompanyDocsTab companyId={id} /> : null}
      {tab === "campaigns" ? <CompanyCampaignsTab companyId={id} /> : null}
      {tab === "history" ? <div className="space-y-3"><Origins rows={p.data?.origins ?? []} loading={p.isLoading} /><History id={id} /></div> : null}
    </div>
  );
}

/** Customer / vendor / both and its type — the one writer (PerfumeCompanyRole), on the details tab. */
function RoleBlock({ id }: { id: string }) {
  const a = useQuery({ queryKey: ["perfume", "company-activity", id], queryFn: () => getPerfumeCompanyActivity(id) });
  return a.data ? <CompanyRoleEditor company={a.data.company} /> : null;
}

function Origins({ rows, loading }: { rows: PerfumeContactProfile["origins"]; loading: boolean }) {
  return (
    <ParityTable<PerfumeContactProfile["origins"][number]> selectable
      cardTitle title={tr("perfume.contacts.how_and_when_this_relationship_started", "How and when this relationship started")}
      rows={rows} rowKey={(o) => o.id} loading={loading} storageKey="perfume-profile-origins-v1" exportFilename="Company origins" exportExcel suppressToolbarSearch
      emptyText="No origin recorded."
      columns={[
        { key: "occurred_on", label: "Date", sortable: true, cellClass: "text-right tabular-nums", render: (o) => usDate(o.occurred_on) },
        { key: "how", label: "How", sortable: true },
        { key: "source", label: "Where (source)", sortable: true, render: (o) => (o.source_url ? <a className="text-[#14314F] underline" href={o.source_url} target="_blank" rel="noreferrer">{o.source}</a> : o.source) },
        { key: "person_name", label: "Who", sortable: true, render: (o) => o.person_name ?? DASH },
        { key: "detail", label: "Detail", sortable: true, render: (o) => o.detail ?? DASH },
      ]}
    />
  );
}

function History({ id }: { id: string }) {
  const history = useQuery({ queryKey: ["perfume", "contact", id, "history"], queryFn: () => perfumeContactHistory(id) });
  const locs = useQuery({ queryKey: ["perfume", "contact-locations", id], queryFn: () => getPerfumeCompanyLocations(id) });
  return (
    <div className="space-y-3">
      <PerfumeCompanyLocations rows={locs.data?.locations ?? []} />
      <PerfumeHistoryTable events={history.data?.events ?? []} loading={history.isLoading} storageKey="perfume-profile-history-v1" exportName="Company history" />
    </div>
  );
}

/** L.58.4 — price level selector on the company profile Account & credit tab. */
export function PriceLevelBlock({ companyId }: { companyId: string }) {
  const { pushToast } = useToast();
  const acct = useQuery({ queryKey: ["perfume", "customer-account", companyId], queryFn: () => getPerfumeCustomerAccount(companyId) });
  const levels = useQuery({ queryKey: ["perfume", "price-levels"], queryFn: listPerfumePriceLevels });
  const save = async (price_level_id: string | null) => {
    try {
      await savePerfumeCustomerAccount(companyId, { price_level_id });
      void acct.refetch();
      pushToast("Price level saved", "success");
    } catch (e) { pushToast(userFacingApiError(e, "Not saved"), "error"); }
  };
  if (!acct.data) return null;
  const a = acct.data.account;
  return (
    <div className="mt-3 space-y-1 rounded-[3px] border border-[#E5E7EB] bg-white p-3" data-testid="perfume-profile-price-level">
      <div className="text-section-header font-bold uppercase text-[#4B5563]">Price level</div>
      <SelectCombobox
        className="h-[28px] w-full max-w-[280px] rounded-sm border border-[#C6D1DC] px-1 text-xs"
        value={a?.price_level_id ?? ""}
        onChange={(e) => void save(e.target.value || null)}
        disabled={acct.isLoading || levels.isLoading}
        data-testid="perfume-profile-price-level-select"
      >
        <option value="">(no price level)</option>
        {(levels.data?.levels ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
      </SelectCombobox>
      {!a && <div className="text-section-header text-[#64748B]">No customer account yet — assigning a level creates one.</div>}
    </div>
  );
}

/** L.59 reverse-route: phone contacts (from the owner's phone export) assigned to this company. */
function CompanyPhoneContactsSection({ companyId }: { companyId: string }) {
  type Row = { id: string; name: string | null; phones: string[]; emails: string[]; section: string | null; assigned_at: string | null };
  const q = useQuery({ queryKey: ["perfume", "company-phone-contacts", companyId], queryFn: () => getPerfumeCompanyPhoneContacts(companyId) });
  const rows = q.data?.rows ?? [];
  if (!q.isLoading && !rows.length) return null;
  return (
    <ParityTable<Row> selectable cardTitle title={`Phone contacts (${rows.length})`}
      rows={rows} rowKey={(r) => r.id} loading={q.isLoading}
      storageKey="perfume-profile-phone-contacts-v1" exportFilename="Company phone contacts" exportExcel suppressToolbarSearch
      emptyText="No phone contacts assigned here yet."
      columns={[
        { key: "name", label: "Name", sortable: true, render: (r) => r.name ?? DASH },
        { key: "phones", label: "Phones", sortable: true, render: (r) => r.phones.join(" · ") || DASH },
        { key: "emails", label: "Emails", sortable: true, render: (r) => r.emails.join(" · ") || DASH },
        { key: "section", label: "Section", sortable: true, render: (r) => r.section ?? DASH },
        { key: "assigned_at", label: "Assigned", sortable: true, cellClass: "text-right tabular-nums", render: (r) => usDate(r.assigned_at) },
      ]}
    />
  );
}

/** L.59 reverse-route: campaigns this company was sent (reverse of campaign → companies). */
function CompanyCampaignsTab({ companyId }: { companyId: string }) {
  type Row = { campaign_id: string; campaign_name: string; sent_at: string };
  const q = useQuery({ queryKey: ["perfume", "company-campaigns", companyId], queryFn: () => getPerfumeCompanyCampaigns(companyId) });
  const rows = q.data ?? [];
  return (
    <ParityTable<Row> selectable cardTitle title={`Campaigns sent to this company (${rows.length})`}
      rows={rows} rowKey={(r) => r.campaign_id} loading={q.isLoading}
      storageKey="perfume-profile-campaigns-v1" exportFilename="Company campaigns" exportExcel suppressToolbarSearch
      emptyText="This company was not in any campaign send yet."
      columns={[
        { key: "campaign_name", label: "Campaign", sortable: true, render: (r) => <span className="font-semibold">{r.campaign_name}</span> },
        { key: "sent_at", label: "Sent", sortable: true, cellClass: "text-right tabular-nums", render: (r) => usDate(r.sent_at) },
      ]}
    />
  );
}
