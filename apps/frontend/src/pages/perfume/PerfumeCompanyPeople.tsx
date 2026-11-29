/**
 * PERFUME — a company's people and its name, edited from the company profile (owner 2026-11-28 14:05 CT: "I AM TRYING TO EDIT BRIAN
 * OBERLENDER, AND I AM NOT ABLE TO ADD COMPANY NAME … PEOPLES NAMES SHOULD BE ABLE TO BE ADDED TO A COMPANY PROFILE, I CAN HAVE 10
 * DIFFERENT CONTACTS IN A COMPANY").
 *   · Rename company — PATCH /companies/:id/name (renameCompany: history row, never a second record).
 *   · Add person / Edit person — one right drawer; name, title, email, other emails, phones, role.
 *   · Remove person — asked in the page (never a browser dialog), archived with a reason, shown in History.
 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { Modal } from "../../components/Modal";
import { useToast } from "../../components/Toast";
import { userFacingApiError } from "../../lib/api-error-message";
import { addPerfumePerson, getPerfumeContactPicker, movePerfumePerson, removePerfumePerson, renamePerfumeCompany, updatePerfumePerson, type PerfumeContactRole, type PerfumePersonInput, type PerfumePickerPerson, type PerfumePickerPhone } from "../../api/perfume";
import { ctl } from "./perfumeDocParts";
import { SelectCombobox } from "../../components/Combobox";

export type EditablePerson = { id: string; name: string | null; title?: string | null; email: string | null; other_emails?: string[] | null; phones: string[]; role: PerfumeContactRole | null };
const split = (v: string) => v.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);

export function RenameCompanyButton({ id, name, onSaved }: { id: string; name: string; onSaved: () => void }) {
  const { pushToast } = useToast();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(name);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await renamePerfumeCompany(id, v.trim()); pushToast("Company name saved", "success"); setOpen(false); onSaved(); }
    catch (e) { pushToast(userFacingApiError(e, "Not saved"), "error"); } finally { setBusy(false); }
  };
  return (
    <>
      <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" onClick={() => { setV(name); setOpen(true); }} data-testid="perfume-profile-rename">Company name</Button>
      {open ? (
        <Modal open onClose={() => setOpen(false)} title="Company name" size="sm" variant="drawer" data-testid="perfume-profile-rename-modal">
          <div className="space-y-3 text-xs">
            <label className="block">Company name<input className={`${ctl} mt-0.5 block w-full`} value={v} onChange={(e) => setV(e.target.value)} data-testid="perfume-profile-rename-input" /></label>
            <p className="text-[#64748B]">The people stay as they are — a person's name is changed on the person.</p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="button" variant="primary" className="h-[34px] px-3 text-xs" disabled={busy || !v.trim() || v.trim() === name} onClick={() => void save()} data-testid="perfume-profile-rename-save">Save</Button>
            </div>
          </div>
        </Modal>
      ) : null}
    </>
  );
}

export function PersonDrawer({ companyId, person, onClose, onSaved }: { companyId: string; person: EditablePerson | null; onClose: () => void; onSaved: () => void }) {
  const { pushToast } = useToast();
  const [name, setName] = useState(person?.name ?? "");
  const [title, setTitle] = useState(person?.title ?? "");
  const [email, setEmail] = useState(person?.email ?? "");
  const [others, setOthers] = useState((person?.other_emails ?? []).join(", "));
  const [phones, setPhones] = useState((person?.phones ?? []).join(", "));
  const [role, setRole] = useState<PerfumeContactRole | "">(person?.role ?? "");
  const [busy, setBusy] = useState(false);
  const [phoneContactId, setPhoneContactId] = useState<string | null>(null);
  const ok = Boolean(name.trim() || email.trim() || phones.trim());
  const moveHere = async (personId: string, who: string) => {
    setBusy(true);
    try { await movePerfumePerson(personId, companyId); pushToast(`${who} moved to this company`, "success"); onSaved(); onClose(); }
    catch (e) { pushToast(userFacingApiError(e, "Not moved"), "error"); } finally { setBusy(false); }
  };
  const save = async () => {
    const body: PerfumePersonInput = { name: name.trim() || null, title: title.trim() || null, email: email.trim() || null, other_emails: split(others), phones: split(phones), role: role || null,
      ...(phoneContactId && !person ? { phone_contact_id: phoneContactId } : {}) };
    setBusy(true);
    try {
      if (person) await updatePerfumePerson(person.id, body); else await addPerfumePerson(companyId, body);
      pushToast(person ? "Person saved" : "Person added", "success"); onSaved(); onClose();
    } catch (e) { pushToast(userFacingApiError(e, "Not saved"), "error"); } finally { setBusy(false); }
  };
  const field = (label: string, v: string, set: (x: string) => void, k: string, hint?: string) => (
    <label className="block">{label}<input className={`${ctl} mt-0.5 block w-full`} value={v} onChange={(e) => set(e.target.value)} data-testid={`perfume-person-${k}`} />
      {hint ? <span className="text-[#64748B]">{hint}</span> : null}</label>
  );
  return (
    <Modal open onClose={onClose} title={person ? "Edit person" : "Add person"} size="sm" variant="drawer" data-testid="perfume-person-drawer">
      <div className="space-y-3 text-xs">
        {person ? null : (
          <ContactFinder busy={busy}
            onPickPhone={(pc) => {
              setPhoneContactId(pc.id); setName(pc.name ?? ""); setEmail(pc.emails[0] ?? ""); setOthers(pc.emails.slice(1).join(", ")); setPhones(pc.phones.join(", "));
            }}
            onPickPerson={(p) => void moveHere(p.id, p.name ?? p.email ?? "The person")} companyId={companyId} />
        )}
        {phoneContactId && !person ? <div className="rounded-[3px] bg-[#EEF4FB] px-2 py-1 text-[#14314F]" data-testid="perfume-person-from-phone">From your phone contacts — check the boxes, then Add person.</div> : null}
        {field("Name", name, setName, "name")}
        {field("Title", title, setTitle, "title", "Buyer, owner, accounting …")}
        {field("Email", email, setEmail, "email")}
        {field("Other emails", others, setOthers, "others", "Separate with commas")}
        {field("Phones", phones, setPhones, "phones", "Separate with commas")}
        <label className="block">Role
          <SelectCombobox className={`${ctl} mt-0.5 block w-full`} value={role} onChange={(e) => setRole(e.target.value as PerfumeContactRole | "")} data-testid="perfume-person-role">
            <option value="">Not set</option><option value="customer">Customer</option><option value="vendor">Vendor</option><option value="both">Vendor + customer</option>
          </SelectCombobox>
        </label>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" onClick={onClose}>Cancel</Button>
          <Button type="button" variant="primary" className="h-[34px] px-3 text-xs" disabled={busy || !ok} onClick={() => void save()} data-testid="perfume-person-save">{person ? "Save" : "Add person"}</Button>
        </div>
      </div>
    </Modal>
  );
}

export function RemovePersonModal({ person, onClose, onSaved }: { person: EditablePerson; onClose: () => void; onSaved: () => void }) {
  const { pushToast } = useToast();
  const [note, setNote] = useState(""); // a note on why the person left this company — not a void / cancel reason (no money)
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try { await removePerfumePerson(person.id, note.trim() || undefined); pushToast("Person removed", "success"); onSaved(); onClose(); }
    catch (e) { pushToast(userFacingApiError(e, "Not removed"), "error"); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`Remove ${person.name ?? person.email ?? "this person"}?`} size="sm" data-testid="perfume-person-remove-modal">
      <div className="space-y-3 text-xs">
        <p>The person leaves this company's contacts. The company's History records it.</p>
        <label className="block">Note (optional)<input className={`${ctl} mt-0.5 block w-full`} aria-label="Note on why the person leaves" value={note} onChange={(e) => setNote(e.target.value)} data-testid="perfume-person-remove-reason" /></label>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" onClick={onClose}>Cancel</Button>
          <Button type="button" variant="danger" className="h-[34px] px-3 text-xs" disabled={busy} onClick={() => void go()} data-testid="perfume-person-remove-confirm">Remove</Button>
        </div>
      </div>
    </Modal>
  );
}

/** Owner 2026-11-28 15:12 CT: "when assigning a contact to a company we should be able to have a filter combobox search … select from
 *  phone contacts". One search box: people already on file (pick → moves that person here) and the phone contacts of both phones
 *  (pick → fills the form; Add person stamps the phone contact with who it became). Phone-book section filter; unassigned first. */
export function ContactFinder({ companyId, busy, onPickPhone, onPickPerson, title, onlyUnassigned = false }: {
  companyId: string | null; busy: boolean; title?: string; /** creator: people still in Leads only, phone contacts not assigned only */ onlyUnassigned?: boolean;
  onPickPhone: (pc: PerfumePickerPhone) => void;
  onPickPerson: (p: PerfumePickerPerson) => void;
}) {
  const [text, setText] = useState("");
  const [deb, setDeb] = useState("");
  const [section, setSection] = useState("");
  useEffect(() => { const t = setTimeout(() => setDeb(text.trim()), 250); return () => clearTimeout(t); }, [text]);
  const r = useQuery({ queryKey: ["perfume", "contact-picker", deb, section], queryFn: () => getPerfumeContactPicker({ q: deb, section: section || undefined, limit: 25 }), enabled: deb.length >= 2 || Boolean(section) });
  const sections = r.data?.sections ?? [];
  const people = (r.data?.people ?? []).filter((p) => p.company_id !== companyId && (!onlyUnassigned || p.in_leads));
  const phone = (r.data?.phone ?? []).filter((pc) => !onlyUnassigned || !pc.assigned_company_id);
  return (
    <div className="space-y-2 rounded-[3px] border border-[#D8E0E8] bg-[var(--surface-unselected)] p-2" data-testid="perfume-person-finder">
      <div className="text-card-title">{title ?? "Find a contact"}</div>
      <div className="grid grid-cols-12 gap-2">
        <input type="search" className={`${ctl} col-span-12 md:col-span-7 w-full`} placeholder="Name, company, email or phone digits" value={text} onChange={(e) => setText(e.target.value)}
          aria-label="Search people and phone contacts" data-testid="perfume-person-finder-q" />
        <SelectCombobox className={`${ctl} col-span-12 md:col-span-5 w-full`} value={section} onChange={(e) => setSection(e.target.value)} aria-label="Phone book section" data-testid="perfume-person-finder-section">
          <option value="">Every phone-book section</option>
          {sections.filter((x) => x.section).map((x) => <option key={x.section!} value={x.section!}>{`${x.section} (${x.total - x.assigned} of ${x.total} unassigned)`}</option>)}
        </SelectCombobox>
      </div>
      {r.isFetching ? <div className="text-[#64748B]">Searching…</div> : null}
      {people.length ? (
        <div className="space-y-1" data-testid="perfume-person-finder-people">
          <div className="text-section-header text-[#334155]">People on file — pick to move here</div>
          {people.map((p) => (
            <button key={p.id} type="button" disabled={busy} onClick={() => onPickPerson(p)} data-testid={`perfume-person-finder-person-${p.id}`}
              className="block w-full rounded-sm border border-[#E5E7EB] bg-white px-2 py-1 text-left hover:bg-[var(--surface-hover)]">
              <span className="font-semibold">{p.name ?? p.email ?? "—"}</span>
              <span className="text-[#64748B]">{` · ${[p.email, p.phones[0], `now at ${p.company}`].filter(Boolean).join(" · ")}`}</span>
            </button>
          ))}
        </div>
      ) : null}
      {phone.length ? (
        <div className="space-y-1" data-testid="perfume-person-finder-phone">
          <div className="text-section-header text-[#334155]">Your phone contacts — pick to fill the form</div>
          {phone.map((pc) => (
            <button key={pc.id} type="button" disabled={busy} onClick={() => onPickPhone(pc)} data-testid={`perfume-person-finder-phone-${pc.id}`}
              className="block w-full rounded-sm border border-[#E5E7EB] bg-white px-2 py-1 text-left hover:bg-[var(--surface-hover)]">
              <span className="font-semibold">{pc.name ?? pc.phones[0] ?? "—"}</span>
              <span className="text-[#64748B]">{` · ${[pc.company_text, pc.phones.join(", "), pc.emails[0], pc.section].filter(Boolean).join(" · ")}`}</span>
              {pc.assigned_company ? <span className="ml-1 text-[#8A4208]">{`already at ${pc.assigned_company}`}</span> : null}
            </button>
          ))}
        </div>
      ) : null}
      {r.data && !people.length && !phone.length ? <div className="text-[#64748B]">No person or phone contact matches.</div> : null}
    </div>
  );
}
