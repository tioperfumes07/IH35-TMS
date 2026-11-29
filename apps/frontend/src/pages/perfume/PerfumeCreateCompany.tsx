/**
 * TIO Perfumes · Vendors / Customers · Create — owner 2026-11-27 18:21 CT: "we are missing create vendor create customer, and the correct pop
 * up and profile creator". A QuickBooks-style drawer: the company (name, type, several relationships / business types, phone, web,
 * address sized like an address) and SEVERAL contact people (owner 2026-11-28 14:58 CT — the one shared form, PerfumeCompanyForm). Saved through the contacts import engine, so a company already on file (same name key, phone or domain) is never created twice —
 * the pop-up says so and opens that profile instead.
 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { Modal } from "../../components/Modal";
import { useToast } from "../../components/Toast";
import { userFacingApiError } from "../../lib/api-error-message";
import { approvePerfumeContacts, assignPerfumePhoneContacts, createPerfumeCompany, listPerfumeCatalogs, listPerfumeContacts, mergeOnePerfumeDuplicate, movePerfumePerson, savePerfumeVendor, setPerfumeVendorCompany } from "../../api/perfume";
import { ContactFinder } from "./PerfumeCompanyPeople";
import { tr } from "./perfumeI18n";
import { ctl } from "./perfumeDocParts";
import { CompanyFields, ContactsFields, EMPTY_COMPANY_FORM, EMPTY_CONTACT, SOCIAL_FIELDS, type CompanyFormValues, type ContactRow } from "./PerfumeCompanyForm";
import { SelectCombobox } from "../../components/Combobox";
import { ScentsxCustomerLink } from "./ScentsxCustomerLink";
import { ScentsxVendorLink } from "./ScentsxVendorLink";
import { PriceLevelBlock } from "./PerfumeCompanyProfile";

type Role = "vendor" | "customer" | "both" | "lead";
type Entry = "vendor" | "customer" | "lead";
export function PerfumeCreateCompany({ role, onCreated, onOpen }: { role: Entry; onCreated: (name: string) => void; onOpen: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex justify-end">
      <Button type="button" className="h-[34px] px-3 text-xs" onClick={() => setOpen(true)} data-testid={`perfume-create-${role}`}>
        {role === "vendor" ? tr("perfume.create.vendor", "+ Create vendor") : role === "customer" ? tr("perfume.create.customer", "+ Create customer") : tr("perfume.create.lead", "+ New company")}</Button>
      {open ? <CreateModal role={role} onClose={() => setOpen(false)} onCreated={onCreated} onOpen={onOpen} /> : null}
    </div>
  );
}

function CreateModal({ role, onClose, onCreated, onOpen }: { role: Entry; onClose: () => void; onCreated: (name: string) => void; onOpen: (id: string) => void }) {
  const { pushToast } = useToast();
  const cats = useQuery({ queryKey: ["perfume", "catalogs"], queryFn: listPerfumeCatalogs });
  const [name, setName] = useState("");
  const [isA, setIsA] = useState<Role>(role);
  const [type, setType] = useState("");
  const [co, setCo] = useState<CompanyFormValues>({ ...EMPTY_COMPANY_FORM });
  const [people, setPeople] = useState<ContactRow[]>([{ ...EMPTY_CONTACT }]);
  const [busy, setBusy] = useState(false);
  // Owner 2026-11-29 17:14 CT "when i cerated new company the creator did not bring the vendor or customer creator wizard": a new
  // vendor / customer / both continues into its setup step here (ScentsX customer or A/P vendor through the existing engines,
  // price level), then opens the profile. A lead, or a company already on file, opens the profile as before.
  const [setup, setSetup] = useState<{ id: string; name: string; role: "vendor" | "customer" | "both"; email: string | null; phone: string | null } | null>(null);
  // Owner 2026-11-28 17:17 CT: "when i am typing a new name or contact, it should be combobox, showing those that are still not assigned …
  // this way we clear the contacts". Company name → the leads on file with that name (approve one instead of creating a second record);
  // contacts → picked from the phone contacts not assigned, the emails without a company and the people still in leads.
  const [deb, setDeb] = useState("");
  useEffect(() => { const t = setTimeout(() => setDeb(name.trim()), 250); return () => clearTimeout(t); }, [name]);
  const leadHits = useQuery({ queryKey: ["perfume", "create-lead-hits", deb], queryFn: () => listPerfumeContacts({ stage: "lead", q: deb, limit: 6 }), enabled: deb.length >= 3 });
  type Picked = { kind: "phone"; id: string; label: string } | { kind: "person"; id: string; label: string; companyId: string; companyIsEmail: boolean };
  const [picked, setPicked] = useState<Picked[]>([]);
  const approveLead = async (id: string, leadName: string) => {
    setBusy(true);
    // Creating a lead and the lead is already on file → open it (never a second record, nothing approved).
    if (isA === "lead") { pushToast(`${leadName} is already in Leads — opened it (no second record)`, "info"); onCreated(leadName); onOpen(id); onClose(); setBusy(false); return; }
    try { await approvePerfumeContacts([id], isA); pushToast(`${leadName} approved as ${isA === "both" ? "vendor + customer" : isA} — it left Leads (no second record)`, "success"); onCreated(leadName); onOpen(id); onClose(); }
    catch (e) { pushToast(userFacingApiError(e, "Not approved"), "error"); } finally { setBusy(false); }
  };
  const values = (kind: string) => (cats.data?.kinds?.find((k) => k.kind === kind)?.values ?? []).map((x) => x.value);
  const lists = { category: values("category"), segment: values("segment"), industry: values("industry"), review_tag: values("review_tag") };
  const typeKind = isA === "customer" ? "customer_type" : "vendor_type";
  // A lead is not approved yet: it goes in with no role (it stays in Leads until approved as vendor / customer).
  const asRole = isA === "lead" ? null : isA;
  const nul = (x: string) => (x.trim() ? x.trim() : null);
  const filled = people.filter((p) => p.name.trim() || p.email.trim() || p.phone.trim());
  const badEmail = filled.find((p) => p.email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p.email.trim()));
  const save = async () => {
    setBusy(true);
    try {
      const firstEmail = filled.find((p) => p.email.trim())?.email.trim().toLowerCase() ?? "";
      // A free mailbox (gmail, yahoo …) is not the company's web domain — never used as one (it would match unrelated companies).
      const mailDomain = firstEmail.includes("@") ? firstEmail.split("@")[1]! : null;
      const freeMail = /^(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|aol|icloud|me|mac|prodigy|protonmail)\./i;
      const domain = nul(co.website.replace(/^https?:\/\//i, "").replace(/^www\./i, "").split("/")[0] ?? "") ?? (mailDomain && !freeMail.test(mailDomain) ? mailDomain : null);
      const r = await createPerfumeCompany({
        company: { name: name.trim(), role: asRole, source: "Created in app", domain, website: nul(co.website), phone: nul(co.phone), address: nul(co.address), city: nul(co.city),
          state: nul(co.state), zip: nul(co.zip), country: nul(co.country), notes: nul(co.notes),
          main_category: co.relationships[0] ?? null, segment: co.business_types[0] ?? null,
          relationships: co.relationships, business_types: co.business_types, categories: co.categories,
          ...Object.fromEntries(SOCIAL_FIELDS.map((f) => [f.key, nul(co[f.key])])),
          vendor_type: isA === "vendor" || isA === "both" ? nul(type) : null, customer_type: isA === "customer" || isA === "both" ? nul(type) : null, status: "active" },
        people: filled.map((p) => ({ name: nul(p.name), title: nul(p.title), email: nul(p.email.toLowerCase()), phones: p.phone.trim() ? [p.phone.trim()] : [], role: asRole })),
        origins: [{ how: "Created in app", source: role === "vendor" ? "Vendors · Create vendor" : role === "customer" ? "Customers · Create customer" : "Leads · New company" }],
      });
      // The contacts picked from the review lists join this company (never re-typed, never twice).
      if (r.id) {
        const phoneIds = picked.filter((x) => x.kind === "phone").map((x) => x.id);
        if (phoneIds.length) await assignPerfumePhoneContacts(phoneIds, r.id);
        for (const x of picked) {
          if (x.kind !== "person") continue;
          if (x.companyIsEmail) await mergeOnePerfumeDuplicate(r.id, [x.companyId]); else await movePerfumePerson(x.id, r.id);
        }
      }
      pushToast(r.existed ? `${name.trim()} is already on file — opened its profile (no second record)` : `${name.trim()} created with ${filled.length} contact${filled.length === 1 ? "" : "s"}`, r.existed ? "info" : "success");
      onCreated(name.trim());
      if (r.id && !r.existed && asRole) {
        const first = filled.find((p) => p.email.trim()) ?? filled[0];
        setSetup({ id: r.id, name: name.trim(), role: asRole, email: first?.email.trim().toLowerCase() || null, phone: first?.phone.trim() || co.phone.trim() || null });
        return;
      }
      if (r.id) onOpen(r.id); onClose();
    } catch (e) { pushToast(userFacingApiError(e, "Not created"), "error"); } finally { setBusy(false); }
  };
  if (setup) return <SetupStep s={setup} onDone={() => { onOpen(setup.id); onClose(); }} />;
  return (
    <Modal open onClose={onClose} title={role === "vendor" ? tr("perfume.create.vendor_title", "New vendor") : role === "customer" ? tr("perfume.create.customer_title", "New customer") : tr("perfume.create.lead_title", "New company")} size="lg" variant="drawer" drawerWidth="wide" data-testid="perfume-create-modal">
      <div className="space-y-3 text-xs">
        <div className="text-card-title">{tr("perfume.create.company", "Company")}</div>
        <div className="grid grid-cols-12 gap-2">
          <label className="col-span-12 block">{`${tr("perfume.create.name", "Company name")} *`}
            <input className={`${ctl} mt-0.5 w-full`} value={name} maxLength={300} onChange={(e) => setName(e.target.value)} data-testid="perfume-create-name" /></label>
          {(leadHits.data?.rows ?? []).length ? (
            <div className="col-span-12 space-y-1 rounded-[3px] border border-[#D8E0E8] bg-[var(--surface-unselected)] p-2" data-testid="perfume-create-lead-hits">
              <div className="text-section-header text-[#334155]">{isA === "lead" ? "Already in Leads — open it instead of creating a second record" : "Already in Leads — approve it instead of creating a second record"}</div>
              {(leadHits.data?.rows ?? []).map((l) => (
                <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] bg-white px-2 py-1">
                  <span><span className="font-semibold">{l.name}</span><span className="text-[#64748B]">{` · ${[l.main_contact, l.main_email, l.main_phone, l.city, l.country].filter(Boolean).join(" · ")}`}</span></span>
                  <Button type="button" variant="primary" className="h-[30px] px-2 text-xs" disabled={busy} onClick={() => void approveLead(l.id, l.name)} data-testid={`perfume-create-approve-${l.id}`}>
                    {isA === "lead" ? "Open it" : `Approve as ${isA === "both" ? "vendor + customer" : isA} and open`}
                  </Button>
                </div>
              ))}
            </div>
          ) : null}
          <label className="col-span-12 block md:col-span-4">{tr("perfume.create.role", "Is a")}
            <SelectCombobox className={`${ctl} mt-0.5 w-full`} value={isA} onChange={(e) => { setIsA(e.target.value as Role); setType(""); }} data-testid="perfume-create-role">
              <option value="lead">Lead (not approved yet)</option><option value="vendor">Vendor</option><option value="customer">Customer</option><option value="both">Vendor + customer</option>
            </SelectCombobox></label>
{isA === "lead" ? null : (<label className="col-span-12 block md:col-span-8">{isA === "customer" ? tr("perfume.create.ctype", "Customer type") : tr("perfume.create.vtype", "Vendor type")}
            <SelectCombobox className={`${ctl} mt-0.5 w-full`} value={type} onChange={(e) => setType(e.target.value)} data-testid="perfume-create-type">
              <option value="">—</option>{values(typeKind).map((x) => <option key={x} value={x}>{x}</option>)}
            </SelectCombobox></label>)}
        </div>
        <CompanyFields v={co} set={setCo} lists={lists} showTags={false} testPrefix="perfume-create" />
        <div className="text-card-title">{`${tr("perfume.create.people", "Contacts")} (${filled.length + picked.length})`}</div>
        <ContactFinder companyId={null} busy={busy} onlyUnassigned title="Pick a contact not assigned yet (phone contacts, emails without a company, people in Leads)"
          onPickPhone={(pc) => setPicked((x) => (x.some((y) => y.kind === "phone" && y.id === pc.id) ? x : [...x, { kind: "phone", id: pc.id, label: [pc.name, pc.phones[0], pc.emails[0]].filter(Boolean).join(" · ") }]))}
          onPickPerson={(p) => setPicked((x) => (x.some((y) => y.kind === "person" && y.id === p.id) ? x : [...x, { kind: "person", id: p.id, companyId: p.company_id, companyIsEmail: p.company.includes("@"),
            label: [p.name, p.email, p.phones[0], `from ${p.company}`].filter(Boolean).join(" · ") }]))} />
        {picked.length ? (
          <div className="space-y-1" data-testid="perfume-create-picked">
            {picked.map((x) => (
              <div key={`${x.kind}-${x.id}`} className="flex items-center justify-between gap-2 rounded-sm border border-[#E5E7EB] bg-white px-2 py-1">
                <span>{x.label}<span className="text-[#64748B]">{x.kind === "phone" ? " · phone contact" : " · moves here"}</span></span>
                <button type="button" className="text-xs underline" onClick={() => setPicked((y) => y.filter((z) => !(z.kind === x.kind && z.id === x.id)))} aria-label={`Remove ${x.label}`}>Remove</button>
              </div>
            ))}
          </div>
        ) : null}
        <ContactsFields rows={people} set={setPeople} testPrefix="perfume-create" />
        {badEmail ? <p className="text-[#B91C1C]" data-testid="perfume-create-bad-email">{`"${badEmail.email}" is not an email address.`}</p> : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" onClick={onClose}>{tr("perfume.cat.cancel", "Cancel")}</Button>
          <Button type="button" className="h-[34px] px-3 text-xs" disabled={busy || !name.trim() || Boolean(badEmail)} onClick={() => void save()} data-testid="perfume-create-save">
            {isA === "vendor" ? tr("perfume.create.save_vendor", "Create vendor") : isA === "customer" ? tr("perfume.create.save_customer", "Create customer")
              : isA === "both" ? tr("perfume.create.save_both", "Create vendor + customer") : tr("perfume.create.save_lead", "Create lead")}</Button>
        </div>
      </div>
    </Modal>
  );
}

/** Step 2 of the creator — the vendor / customer setup (owner 2026-11-29 17:14 CT). Every action runs an existing engine:
 *  customer → ScentsxCustomerLink (canonical customer route + link + OFAC, resale certificate, credit) and the price level;
 *  vendor → a supplier profile for this company (POST /perfume/vendors, linked with PATCH /vendors/:id/company — one company
 *  record) and ScentsxVendorLink (canonical vendor route + A/P link + OFAC, W-9 / W-8). Skip opens the profile; nothing is forced. */
function SetupStep({ s, onDone }: { s: { id: string; name: string; role: "vendor" | "customer" | "both"; email: string | null; phone: string | null }; onDone: () => void }) {
  const { pushToast } = useToast();
  const isVendor = s.role === "vendor" || s.role === "both";
  const isCustomer = s.role === "customer" || s.role === "both";
  const [vendorId, setVendorId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const makeSupplier = async () => {
    setBusy(true);
    try {
      const v = await savePerfumeVendor({ name: s.name, kind: "buy" });
      await setPerfumeVendorCompany(v.id, s.id);
      setVendorId(v.id);
      pushToast(`${s.name} has a supplier profile — now make it a ScentsX vendor`, "success");
    } catch (e) { pushToast(userFacingApiError(e, "Supplier profile not created"), "error"); } finally { setBusy(false); }
  };
  const title = s.role === "vendor" ? "Vendor setup" : s.role === "customer" ? "Customer setup" : "Vendor + customer setup";
  return (
    <Modal open onClose={onDone} title={`${title} — ${s.name}`} size="lg" variant="drawer" drawerWidth="wide" data-testid="perfume-create-setup">
      <div className="space-y-3 text-xs">
        <p className="text-[#475569]">{`${s.name} is created. Finish the ${s.role === "both" ? "vendor and customer" : s.role} setup below, or open the profile and do it later.`}</p>
        {isCustomer ? (
          <div className="space-y-2 border-t border-[#E5E7EB] pt-2" data-testid="perfume-create-setup-customer">
            <div className="text-card-title">Customer</div>
            <ScentsxCustomerLink contactId={s.id} name={s.name} email={s.email} phone={s.phone} />
            <PriceLevelBlock companyId={s.id} />
          </div>
        ) : null}
        {isVendor ? (
          <div className="space-y-2 border-t border-[#E5E7EB] pt-2" data-testid="perfume-create-setup-vendor">
            <div className="text-card-title">Vendor</div>
            {vendorId ? <ScentsxVendorLink vendorId={vendorId} name={s.name} /> : (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[#64748B]">Step 1 — the supplier profile (price lists, purchases) for this company.</span>
                <Button type="button" className="h-[30px] px-2 text-xs" disabled={busy} onClick={() => void makeSupplier()} data-testid="perfume-create-setup-supplier">Create supplier profile</Button>
              </div>
            )}
          </div>
        ) : null}
        <div className="flex justify-end gap-2 border-t border-[#E5E7EB] pt-2">
          <Button type="button" className="h-[34px] px-3 text-xs" onClick={onDone} data-testid="perfume-create-setup-done">Open profile</Button>
        </div>
      </div>
    </Modal>
  );
}
