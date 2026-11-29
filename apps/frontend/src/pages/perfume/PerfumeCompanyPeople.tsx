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
import { addPerfumePerson, addPerfumePersonTitle, getPerfumePersonTitles, PERFUME_TITLE_DEPARTMENTS, type PerfumePersonTitle, getPerfumeContactPicker, getPerfumeUnassignedSuggest, type PerfumeUnassignedSuggestRow, assignPerfumeContactsToCompany, movePerfumePerson, removePerfumePerson, renamePerfumeCompany, updatePerfumePerson, type PerfumeContactRole, type PerfumePersonInput, type PerfumePickerPerson, type PerfumePickerPhone } from "../../api/perfume";
import { ctl } from "./perfumeDocParts";
import { SelectCombobox } from "../../components/Combobox";

export type EditablePerson = { id: string; name: string | null; title?: string | null; title_id?: string | null; division?: string | null; email: string | null; other_emails?: string[] | null; phones: string[]; role: PerfumeContactRole | null };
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
  const [titleId, setTitleId] = useState(person?.title_id ?? "");
  const [division, setDivision] = useState(person?.division ?? "");
  const [newDivision, setNewDivision] = useState("");
  const [addingTitle, setAddingTitle] = useState(false);
  const cat = useQuery({ queryKey: ["perfume", "person-titles"], queryFn: getPerfumePersonTitles, staleTime: 60_000 });
  const divisions = [...new Set(["Perfume", "Liquor", ...(cat.data?.divisions ?? []).map((d) => d.division), ...(person?.division ? [person.division] : [])])];
  const [email, setEmail] = useState(person?.email ?? "");
  const [others, setOthers] = useState((person?.other_emails ?? []).join(", "));
  const [phones, setPhones] = useState((person?.phones ?? []).join(", "));
  const [role, setRole] = useState<PerfumeContactRole | "">(person?.role ?? "");
  const [busy, setBusy] = useState(false);
  const [phoneContactId, setPhoneContactId] = useState<string | null>(null);
  const ok = Boolean(name.trim() || email.trim() || phones.trim());
  const nameSuggest = useQuery({ queryKey: ["perfume", "unassigned-suggest", "name", name.trim()], queryFn: () => getPerfumeUnassignedSuggest("name", name.trim()), enabled: !person && name.trim().length >= 2, staleTime: 10_000 });
  const emailSuggest = useQuery({ queryKey: ["perfume", "unassigned-suggest", "email", email.trim()], queryFn: () => getPerfumeUnassignedSuggest("email", email.trim()), enabled: !person && email.trim().length >= 2, staleTime: 10_000 });
  const phoneSuggest = useQuery({ queryKey: ["perfume", "unassigned-suggest", "phone", phones.trim()], queryFn: () => getPerfumeUnassignedSuggest("phone", phones.trim()), enabled: !person && phones.trim().length >= 4, staleTime: 10_000 });
  // Owner 21:13 CT: typing a name / email / phone shows the contacts not on a company yet. Picking one USES that record — a phone card
  // fills the form and is linked on save; a lead person moves to this company (an email-only record joins whole, with its leak origins)
  // — so no second copy of the same person is ever made.
  const pickSuggest = async (r: PerfumeUnassignedSuggestRow) => {
    if (r.source === "Tel contact") {
      setPhoneContactId(r.id); if (r.name) setName(r.name); if (r.emails[0]) setEmail(r.emails[0]); setOthers(r.emails.slice(1).join(", ")); if (r.phones.length) setPhones(r.phones.join(", "));
      return;
    }
    setBusy(true);
    try {
      await assignPerfumeContactsToCompany({ ids: [r.id], phone_card_ids: [], company_id: companyId });
      pushToast(`${r.name ?? r.emails[0] ?? "The contact"} joined this company${r.lead_company_name ? ` (from ${r.lead_company_name})` : ""}`, "success"); onSaved(); onClose();
    } catch (e) { pushToast(userFacingApiError(e, "Not moved"), "error"); } finally { setBusy(false); }
  };
  const SuggestList = ({ rows, show, testId }: { rows: PerfumeUnassignedSuggestRow[] | undefined; show: (r: PerfumeUnassignedSuggestRow) => string; testId: string }) =>
    !person && rows?.length ? (
      <div className="mt-0.5 max-h-40 overflow-y-auto bg-[#F8FAFC] text-xs" role="listbox" aria-label="Contacts not on a company yet" data-testid={testId}>
        {rows.map((r) => (
          <button key={`${r.source}:${r.id}`} type="button" role="option" aria-selected={false} disabled={busy} className="block w-full px-2 py-1.5 text-left hover:bg-[#EEF4FB]" onClick={() => void pickSuggest(r)}>
            <span className="font-medium">{show(r)}</span>
            <span className="ml-1 text-[#6B7280]">· {r.source}{r.lead_company_name && r.source !== "No company name" ? ` — ${r.lead_company_name}` : ""} · Use</span>
          </button>
        ))}
      </div>
    ) : null;
  const moveHere = async (personId: string, who: string) => {
    setBusy(true);
    try { await movePerfumePerson(personId, companyId); pushToast(`${who} moved to this company`, "success"); onSaved(); onClose(); }
    catch (e) { pushToast(userFacingApiError(e, "Not moved"), "error"); } finally { setBusy(false); }
  };
  const save = async () => {
    const div = division === "__new" ? newDivision.trim() || null : division || null;
    const body: PerfumePersonInput = { name: name.trim() || null, ...(titleId ? { title_id: titleId } : { title: title.trim() || null, title_id: null }), division: div, email: email.trim() || null, other_emails: split(others), phones: split(phones), role: role || null,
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
        <label className="block">Name
          <input className={`${ctl} mt-0.5 block w-full`} value={name} onChange={(e) => setName(e.target.value)} data-testid="perfume-person-name" />
          <SuggestList rows={nameSuggest.data} show={(r) => r.name ?? r.emails[0] ?? ""} testId="perfume-unassigned-suggest-name" />
        </label>
        <label className="block">Title
          <SelectCombobox className={`${ctl} mt-0.5 block w-full`} value={titleId} aria-label="Title" data-testid="perfume-person-title-pick"
            onChange={(e) => { const v = e.target.value; if (v === "__add") { setAddingTitle(true); return; } setTitleId(v); if (v) setTitle(cat.data?.titles.find((t) => t.id === v)?.name ?? ""); }}>
            <option value="">{title && !titleId ? `As written: ${title}` : "Not set"}</option>
            {PERFUME_TITLE_DEPARTMENTS.map((d) => (
              <optgroup key={d} label={d}>
                {(cat.data?.titles ?? []).filter((t) => t.department === d).map((t) => <option key={t.id} value={t.id}>{`${t.name} · ${d}`}</option>)}
              </optgroup>
            ))}
            <option value="__add">+ Add a title to the catalog…</option>
          </SelectCombobox>
          {title && !titleId ? <span className="text-[#64748B]">Not in the catalog — pick the matching title, or add it.</span> : null}
        </label>
        {addingTitle ? <AddTitleInline onDone={(t) => { setAddingTitle(false); if (t) { setTitleId(t.id); setTitle(t.name); void cat.refetch(); } }} /> : null}
        <label className="block">Division
          <SelectCombobox className={`${ctl} mt-0.5 block w-full`} value={division} aria-label="Division" data-testid="perfume-person-division" onChange={(e) => setDivision(e.target.value)}>
            <option value="">No division</option>
            {divisions.map((d) => <option key={d} value={d}>{d}</option>)}
            <option value="__new">+ New division…</option>
          </SelectCombobox>
          {division === "__new" ? <input className={`${ctl} mt-1 block w-full`} aria-label="New division name" value={newDivision} onChange={(e) => setNewDivision(e.target.value)} placeholder="Cosmetics, Watches …" data-testid="perfume-person-division-new" /> : null}
        </label>
        <label className="block">Email
          <input className={`${ctl} mt-0.5 block w-full`} value={email} onChange={(e) => setEmail(e.target.value)} data-testid="perfume-person-email" />
          <SuggestList rows={emailSuggest.data} show={(r) => r.emails[0] ?? r.name ?? ""} testId="perfume-unassigned-suggest-email" />
        </label>
        {field("Other emails", others, setOthers, "others", "Separate with commas")}
        <label className="block">Phones
          <input className={`${ctl} mt-0.5 block w-full`} value={phones} onChange={(e) => setPhones(e.target.value)} data-testid="perfume-person-phones" placeholder="Separate with commas" />
          <SuggestList rows={phoneSuggest.data} show={(r) => r.phones[0] ?? r.name ?? ""} testId="perfume-unassigned-suggest-phones" />
        </label>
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

/** Add one title to the catalog (department + name + other spellings). The server refuses a name or spelling already on file. */
function AddTitleInline({ onDone }: { onDone: (t: PerfumePersonTitle | null) => void }) {
  const { pushToast } = useToast();
  const [dept, setDept] = useState<string>("Sales");
  const [nm, setNm] = useState("");
  const [als, setAls] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try { const r = await addPerfumePersonTitle({ department: dept, name: nm.trim(), aliases: split(als) }); pushToast(`${r.title.name} added to the title catalog`, "success"); onDone(r.title); }
    catch (e) { pushToast(userFacingApiError(e, "Title not added"), "error"); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-2 rounded-[3px] border border-[#E5E7EB] bg-[var(--surface-unselected)] p-2" data-testid="perfume-title-add">
      <label className="block">Department
        <SelectCombobox className={`${ctl} mt-0.5 block w-full`} value={dept} aria-label="Department" onChange={(e) => setDept(e.target.value)}>
          {PERFUME_TITLE_DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}
        </SelectCombobox>
      </label>
      <label className="block">Title<input className={`${ctl} mt-0.5 block w-full`} aria-label="New title" value={nm} onChange={(e) => setNm(e.target.value)} /></label>
      <label className="block">Other spellings<input className={`${ctl} mt-0.5 block w-full`} aria-label="Other spellings" value={als} onChange={(e) => setAls(e.target.value)} placeholder="Separate with commas (Spanish too)" /></label>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" className="h-[30px] px-3 text-xs" onClick={() => onDone(null)}>Cancel</Button>
        <Button type="button" variant="primary" className="h-[30px] px-3 text-xs" disabled={busy || !nm.trim()} onClick={() => void go()}>Add title</Button>
      </div>
    </div>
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
