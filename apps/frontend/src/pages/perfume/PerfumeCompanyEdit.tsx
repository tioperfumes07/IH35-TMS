/**
 * TIO Perfumes · Company profile · Edit — owner 2026-11-27 18:21 CT "the correct pop up and profile creator"; 16:54 CT "not mix". A pop-up
 * that edits the company's contact fields and its four contact lists (Relationship, Industry, Review tags, Business type), each offered
 * from its own catalog. Saved with one history row listing every change (backend company-details.service.ts).
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { Modal } from "../../components/Modal";
import { useToast } from "../../components/Toast";
import { ListErrorState } from "../../components/ListErrorState";
import { userFacingApiError } from "../../lib/api-error-message";
import { addPerfumePerson, listPerfumeCatalogs, movePerfumePerson, removePerfumePerson, updatePerfumeCompanyDetails, updatePerfumePerson,
  type PerfumePickerPerson, type PerfumePickerPhone } from "../../api/perfume";
import { ContactFinder } from "./PerfumeCompanyPeople";
import { ctl } from "./perfumeDocParts";
import { tr } from "./perfumeI18n";
import { CompanyFields, SOCIAL_FIELDS, type CompanyFormValues, type SocialKey } from "./PerfumeCompanyForm";

type Co = Record<string, unknown>;
const s = (v: unknown) => (v == null ? "" : String(v));
const arr = (v: unknown) => (Array.isArray(v) ? (v as string[]) : []);

/** A person as the profile has it (only the fields the editor touches). */
export type EditPerson = { id: string; name?: string | null; title?: string | null; email?: string | null; phones?: string[] | null };

export function PerfumeCompanyEdit({ id, co, people = [], onSaved }: { id: string; co: Co; people?: EditPerson[]; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" onClick={() => setOpen(true)} data-testid="perfume-company-edit">{tr("perfume.coedit.edit", "Edit company")}</Button>
      {open ? <EditModal id={id} co={co} people={people} onClose={() => setOpen(false)} onSaved={onSaved} /> : null}
    </>
  );
}

/** Owner 2026-11-28 20:53 CT: "i edited Abdul Shamim to skg duty free, when i tried to put the contact, there is no contact data in the edit
 *  company modal … design properly". The company's contacts are edited in the same pop-up: every person on file (name, title, email,
 *  phones — change or remove), new ones typed in, or found on file (a person elsewhere moves here, a phone contact fills a new row). */
type Row = { key: string; id: string | null; name: string; title: string; email: string; phones: string; removed: boolean; phone_contact_id?: string | null;
  move?: { from: string } };
const toRow = (p: EditPerson): Row => ({ key: p.id, id: p.id, name: s(p.name), title: s(p.title), email: s(p.email), phones: (p.phones ?? []).join(", "), removed: false });
const phonesOf = (x: string) => x.split(/[,;]/).map((t) => t.trim()).filter((t) => t.length >= 3);
let rowSeq = 0;

function EditModal({ id, co, people, onClose, onSaved }: { id: string; co: Co; people: EditPerson[]; onClose: () => void; onSaved: () => void }) {
  const { pushToast } = useToast();
  const cats = useQuery({ queryKey: ["perfume", "catalogs"], queryFn: listPerfumeCatalogs });
  const values = (kind: string) => (cats.data?.kinds?.find((k) => k.kind === kind)?.values ?? []).map((x) => x.value);
  const lists = { category: values("category"), segment: values("segment"), industry: values("industry"), review_tag: values("review_tag") };
  const first = (list: unknown, single: unknown) => (arr(list).length ? arr(list) : s(single) ? [s(single)] : []);
  const [v, setV] = useState<CompanyFormValues>({
    phone: s(co["phone"]), website: s(co["website"]), address: s(co["address"]), city: s(co["city"]), state: s(co["state"]), zip: s(co["zip"]),
    country: s(co["country"]), notes: s(co["notes"]),
    relationships: first(co["relationships"], co["main_category"]), business_types: first(co["business_types"], co["segment"]),
    categories: arr(co["categories"]), review_tags: arr(co["review_tags"]),
    ...(Object.fromEntries(SOCIAL_FIELDS.map((f) => [f.key, s(co[f.key])])) as Record<SocialKey, string>),
  });
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<Row[]>(() => (people.length ? people.map(toRow) : []));
  const before = new Map(people.map((p) => [p.id, toRow(p)]));
  const upd = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const addBlank = (fill?: Partial<Row>) => setRows((rs) => [...rs, { key: `new-${++rowSeq}`, id: null, name: "", title: "", email: "", phones: "", removed: false, ...fill }]);
  const pickPerson = (p: PerfumePickerPerson) => setRows((rs) => rs.some((r) => r.id === p.id) ? rs
    : [...rs, { key: p.id, id: p.id, name: s(p.name), title: s(p.title), email: s(p.email), phones: p.phones.join(", "), removed: false, move: { from: p.company } }]);
  const pickPhone = (pc: PerfumePickerPhone) => addBlank({ name: s(pc.name), email: s(pc.emails[0]), phones: pc.phones.join(", "), phone_contact_id: pc.id });
  const saveContacts = async (): Promise<string[]> => {
    const problems: string[] = [];
    for (const r of rows) {
      const label = r.name || r.email || "a contact";
      const body = { name: r.name.trim() || null, title: r.title.trim() || null, email: r.email.trim().toLowerCase() || null, phones: phonesOf(r.phones) };
      try {
        if (r.move && r.id) {
          if (r.removed) continue;
          await movePerfumePerson(r.id, id);
          const b = before.get(r.id);
          if (!b || b.name !== r.name || b.title !== r.title || b.email !== r.email || b.phones !== r.phones) await updatePerfumePerson(r.id, body);
        } else if (r.id) {
          const b = before.get(r.id)!;
          if (r.removed) { await removePerfumePerson(r.id, "removed in Edit company"); continue; }
          if (b.name !== r.name || b.title !== r.title || b.email !== r.email || b.phones !== r.phones) await updatePerfumePerson(r.id, body);
        } else if (!r.removed && (body.name || body.email || body.phones.length)) {
          await addPerfumePerson(id, { ...body, phone_contact_id: r.phone_contact_id ?? null });
        }
      } catch (e) { problems.push(`${label}: ${userFacingApiError(e, "not saved")}`); }
    }
    return problems;
  };
  const save = async () => {
    setBusy(true);
    try {
      const t = (x: string) => x.trim() || null;
      const r = await updatePerfumeCompanyDetails(id, { phone: t(v.phone), website: t(v.website), address: t(v.address), city: t(v.city), state: t(v.state), zip: t(v.zip),
        country: t(v.country), notes: t(v.notes), relationships: v.relationships, business_types: v.business_types, categories: v.categories, review_tags: v.review_tags,
        ...Object.fromEntries(SOCIAL_FIELDS.map((f) => [f.key, t(v[f.key])])) });
      const problems = await saveContacts();
      if (problems.length) { pushToast(`Saved, but ${problems.length} contact(s) not: ${problems.slice(0, 2).join(" · ")}`, "error"); onSaved(); return; }
      pushToast(r.changed ? `${r.changed} field(s) saved — in the company's history` : "Saved", "success");
      onSaved(); onClose();
    } catch (e) { pushToast(userFacingApiError(e, "Not saved"), "error"); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`${tr("perfume.coedit.title", "Edit")} ${s(co["name"])}`} size="lg" variant="drawer" data-testid="perfume-coedit-modal">
      <div className="space-y-3 text-xs">
        {cats.isError ? <ListErrorState title={tr("perfume.coedit.catsError", "Couldn't load the catalog lists")} status={0} message={(cats.error as Error)?.message} onRetry={() => void cats.refetch()} /> : null}
        <CompanyFields v={v} set={setV} lists={lists} testPrefix="perfume-coedit" />
        <div className="space-y-2 border-t border-[#D8E0E8] pt-3" data-testid="perfume-coedit-contacts">
          <div className="flex items-center justify-between">
            <div className="text-card-title">{`Contacts (${rows.filter((r) => !r.removed).length})`}</div>
            <button type="button" className="h-[30px] rounded-sm border border-[#C6D1DC] bg-[var(--surface-unselected)] px-3 text-xs font-semibold text-[#14314F] hover:bg-[var(--surface-hover)]"
              onClick={() => addBlank()} data-testid="perfume-coedit-contact-add">+ Add contact</button>
          </div>
          {rows.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs" data-testid="perfume-coedit-contact-table">
                <thead><tr className="bg-[#14314F] text-white">
                  <th className="px-2 py-1 font-semibold">Name</th><th className="px-2 py-1 font-semibold">Title</th><th className="px-2 py-1 font-semibold">Email</th>
                  <th className="px-2 py-1 font-semibold">Phones (comma between)</th><th className="px-2 py-1 font-semibold" aria-label="Remove" />
                </tr></thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={r.key} className={`border-b border-[#E8EDF2] ${r.removed ? "bg-[#FEF2F2] text-[#94A3B8] line-through" : i % 2 ? "bg-[#F8FAFC]" : "bg-[var(--surface-unselected)]"}`} data-testid={`perfume-coedit-contact-${i}`}>
                      <td className="px-1 py-1"><input aria-label={`Contact ${i + 1} name`} className={`${ctl} w-full min-w-[140px]`} value={r.name} disabled={r.removed} onChange={(e) => upd(r.key, { name: e.target.value })} data-testid={`perfume-coedit-contact-${i}-name`} />
                        {r.move ? <div className="mt-0.5 text-section-header text-[#8A4208]">{`moves here from ${r.move.from}`}</div> : null}
                        {r.phone_contact_id ? <div className="mt-0.5 text-section-header text-[#15803D]">from your phone contacts</div> : null}</td>
                      <td className="px-1 py-1"><input aria-label={`Contact ${i + 1} title`} className={`${ctl} w-full min-w-[100px]`} value={r.title} disabled={r.removed} onChange={(e) => upd(r.key, { title: e.target.value })} data-testid={`perfume-coedit-contact-${i}-title`} /></td>
                      <td className="px-1 py-1"><input aria-label={`Contact ${i + 1} email`} type="email" className={`${ctl} w-full min-w-[180px]`} value={r.email} disabled={r.removed} onChange={(e) => upd(r.key, { email: e.target.value })} data-testid={`perfume-coedit-contact-${i}-email`} /></td>
                      <td className="px-1 py-1"><input aria-label={`Contact ${i + 1} phones`} inputMode="tel" className={`${ctl} w-full min-w-[160px]`} value={r.phones} disabled={r.removed} onChange={(e) => upd(r.key, { phones: e.target.value })} data-testid={`perfume-coedit-contact-${i}-phones`} /></td>
                      <td className="px-1 py-1 text-center">
                        {r.id && !r.move ? (
                          <button type="button" className="h-[30px] rounded-sm border border-[#C6D1DC] bg-white px-2 text-xs" onClick={() => upd(r.key, { removed: !r.removed })}
                            aria-label={r.removed ? `Keep contact ${i + 1}` : `Remove contact ${i + 1}`} data-testid={`perfume-coedit-contact-${i}-remove`}>{r.removed ? "Keep" : "Remove"}</button>
                        ) : (
                          <button type="button" className="h-[30px] rounded-sm border border-[#C6D1DC] bg-white px-2 text-xs" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                            aria-label={`Drop new contact ${i + 1}`} data-testid={`perfume-coedit-contact-${i}-drop`}>×</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="text-[#64748B]" data-testid="perfume-coedit-contacts-empty">No contacts yet — + Add contact, or find one on file below.</p>}
          <ContactFinder companyId={id} busy={busy} title="Find a contact on file (people and your phone contacts)" onPickPerson={pickPerson} onPickPhone={pickPhone} />
        </div>
        <p className="text-[#64748B]">{tr("perfume.coedit.note3", "The company name has its own \"Company name\" button. A removed contact leaves this company (restorable); a person picked on file moves here with its history.")}</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" onClick={onClose}>{tr("perfume.cat.cancel", "Cancel")}</Button>
          <Button type="button" className="h-[34px] px-3 text-xs" disabled={busy} onClick={() => void save()} data-testid="perfume-coedit-save">{tr("perfume.coedit.save", "Save")}</Button>
        </div>
      </div>
    </Modal>
  );
}
