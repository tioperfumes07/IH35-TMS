/**
 * L.54 — Compliance tab on the company profile page.
 * Shows KYC checklist (done / missing / expiring), AML declaration status and history,
 * and inline add for both customer role (contact_company_id) and vendor role (linked perfume vendors).
 * "No full SSN/ITIN/ID — last 4 + copy only" (spec rule).
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { useToast } from "../../components/Toast";
import { userFacingApiError } from "../../lib/api-error-message";
import { uploadSourceDocumentFromFile } from "../../api/docs";
import { DatePicker } from "../../components/forms/DatePicker";
import { VoidReasonModal } from "../../components/accounting/VoidReasonModal";
import {
  getScentsxPartyKyc, addScentsxAmlDeclaration, voidScentsxAmlDeclaration, getScentsxCompany, listScentsxVendorLinks,
  type ScentsxAmlDecl,
} from "../../api/scentsx";
import { downloadAmlTemplate } from "./amlTemplate";
import { ScentsxKycBlock } from "./ScentsxKycBlock";
import type { PerfumeContactRole } from "../../api/perfume";

const day = (iso: string | null) => (iso ? String(iso).slice(0, 10) : "—");

function AmlSection({ contactId, vendorId, companyId, partyName }: { contactId?: string | null; vendorId?: string | null; companyId: string | null; partyName?: string }) {
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const kind = contactId ? "customer" : "vendor";
  const partyId = (contactId ?? vendorId)!;
  const kycQ = useQuery({ queryKey: ["scentsx", "kyc", kind, partyId], queryFn: () => getScentsxPartyKyc(kind as "customer" | "vendor", partyId) });
  const [adding, setAdding] = useState(false);
  const [signedBy, setSignedBy] = useState("");
  const [title, setTitle] = useState("");
  const [signedOn, setSignedOn] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [voiding, setVoiding] = useState<ScentsxAmlDecl | null>(null);
  const amlDecls = (kycQ.data?.aml_declarations ?? []) as ScentsxAmlDecl[];
  const liveAml = amlDecls.filter((d) => !d.voided_at).sort((a, b) => b.signed_on.localeCompare(a.signed_on));
  const today = new Date().toISOString().slice(0, 10);
  const soon = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);

  const upload = async (f: File) => {
    if (!companyId) throw new Error("ScentsX company not loaded");
    const id = await uploadSourceDocumentFromFile(f, { operating_company_id: companyId });
    if (!id) throw new Error("File did not upload");
    return id;
  };

  const save = async () => {
    if (!signedBy.trim() || !signedOn || !file) { pushToast("Signed by, date, and document are required", "error"); return; }
    setBusy(true);
    try {
      const fileId = await upload(file);
      await addScentsxAmlDeclaration({
        contact_company_id: contactId ?? null, perfume_vendor_id: vendorId ?? null,
        signed_by_name: signedBy.trim(), signed_by_title: title.trim() || null,
        signed_on: signedOn, expires_on: expiresOn || null, file_id: fileId,
      });
      pushToast("AML declaration added", "success");
      setAdding(false); setSignedBy(""); setTitle(""); setSignedOn(""); setExpiresOn(""); setFile(null);
      void qc.invalidateQueries({ queryKey: ["scentsx", "kyc", kind, partyId] });
    } catch (e) { pushToast(userFacingApiError(e, "Not saved"), "error"); } finally { setBusy(false); }
  };

  const doVoid = async (reason: string) => {
    if (!voiding) return;
    try {
      await voidScentsxAmlDeclaration(voiding.id, reason);
      pushToast("AML declaration voided", "success");
      setVoiding(null);
      void qc.invalidateQueries({ queryKey: ["scentsx", "kyc", kind, partyId] });
    } catch (e) { pushToast(userFacingApiError(e, "Not voided"), "error"); }
  };

  const amlStatus = !liveAml.length ? "none" : liveAml[0]!.expires_on < today ? "expired" : liveAml[0]!.expires_on <= soon ? "expiring" : "complete";
  const statusColor = amlStatus === "complete" ? "text-[#15803D]" : amlStatus === "expiring" ? "text-[#A16207]" : "text-[#B91C1C]";

  return (
    <div className="rounded-[3px] border border-[#D8E0E8] bg-white p-3 space-y-2" data-testid="scentsx-aml-section">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="text-section-header">AML Declaration (No Association with Money Laundering)</div>
        <div className="flex items-center gap-2">
          <span className={`text-xs font-semibold ${statusColor}`}>{amlStatus === "complete" ? "Active" : amlStatus === "expiring" ? `Expiring ${liveAml[0]!.expires_on}` : amlStatus === "expired" ? "Expired" : "None on file"}</span>
          <Button type="button" variant="secondary" className="h-[26px] px-2 text-xs" onClick={() => downloadAmlTemplate(partyName, contactId ? "customer" : "vendor")} title="Download blank EN/ES template to print and sign">↓ Template</Button>
        </div>
      </div>
      {liveAml.length > 0 ? (
        <div className="space-y-1">
          {liveAml.map((d) => (
            <div key={d.id} className="flex items-center justify-between gap-2 border-b border-[#E8EDF2] py-1 text-xs">
              <div>
                <span className="font-semibold">{d.signed_by_name}</span>{d.signed_by_title ? ` · ${d.signed_by_title}` : ""}
                <span className="ml-2 text-[#64748B]">Signed {day(d.signed_on)} · Expires {day(d.expires_on)}</span>
              </div>
              <Button type="button" variant="secondary" className="h-[26px] px-2 text-xs" onClick={() => setVoiding(d)}>Void</Button>
            </div>
          ))}
        </div>
      ) : <div className="text-xs text-[#64748B]">No active AML declaration — required for all customers and vendors.</div>}
      {adding ? (
        <div className="space-y-2 border-t border-[#D8E0E8] bg-[#F8FAFC] p-2 text-xs">
          <div className="flex flex-wrap gap-2">
            <input aria-label="Signed by name" className="h-9 flex-1 min-w-[180px] rounded-sm border border-[#C6D1DC] px-2 text-xs" placeholder="Signed by name *" value={signedBy} onChange={(e) => setSignedBy(e.target.value)} data-testid="aml-signed-by" />
            <input aria-label="Signer title" className="h-9 flex-1 min-w-[140px] rounded-sm border border-[#C6D1DC] px-2 text-xs" placeholder="Title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="flex flex-wrap gap-2 items-center">
            <DatePicker aria-label="Signed on" value={signedOn} onChange={(v) => setSignedOn(v ?? "")} data-testid="aml-signed-on" />
            <DatePicker aria-label="Expires on (blank = +1 year)" value={expiresOn} onChange={(v) => setExpiresOn(v ?? "")} data-testid="aml-expires-on" />
            <label className="flex items-center gap-1 text-[#64748B]">
              <span>Document *{file ? " ✓" : ""}</span>
              <input type="file" accept="image/*,application/pdf" aria-label="AML document" onChange={(e) => { const f = e.target.files?.[0]; if (f) setFile(f); }} data-testid="aml-file" />
            </label>
          </div>
          <div className="flex gap-2 justify-end">
            <Button type="button" variant="secondary" className="h-[30px] px-3 text-xs" onClick={() => setAdding(false)}>Cancel</Button>
            <Button type="button" className="h-[30px] px-3 text-xs" disabled={busy} onClick={() => void save()} data-testid="aml-save">Save</Button>
          </div>
        </div>
      ) : (
        <Button type="button" variant="secondary" className="h-[30px] px-3 text-xs" onClick={() => setAdding(true)} data-testid="aml-add">+ Add AML declaration</Button>
      )}
      {voiding ? <VoidReasonModal open title="Void AML declaration" onSubmit={(reason) => doVoid(reason)} onClose={() => setVoiding(null)} /> : null}
    </div>
  );
}

export function ComplianceTab({ contactId, role, name }: { contactId: string; role: PerfumeContactRole | null; name: string }) {
  const co = useQuery({ queryKey: ["scentsx", "company"], queryFn: getScentsxCompany });
  const companyId = co.data?.company.id ?? null;
  const isCustomer = role === "customer" || role === "both";
  const isVendor = role === "vendor" || role === "both";
  const vendorLinks = useQuery({
    queryKey: ["scentsx", "vendor-link", contactId],
    queryFn: () => listScentsxVendorLinks(contactId),
    enabled: isVendor,
  });
  const liveVendor = (vendorLinks.data?.links ?? []).find((l) => !l.voided_at) ?? null;

  if (!isCustomer && !isVendor) {
    return (
      <div className="rounded-[3px] border border-[#D8E0E8] bg-white p-4 text-xs text-[#64748B]" data-testid="compliance-no-role">
        This company is not yet a customer or vendor. Set the role in Customer details to unlock compliance requirements.
      </div>
    );
  }

  return (
    <div className="space-y-3" data-testid="perfume-profile-compliance">
      {isCustomer ? (
        <div className="space-y-3">
          <div className="text-section-header uppercase tracking-wide px-0.5">Customer compliance</div>
          <ScentsxKycBlock kind="customer" partyId={contactId} companyId={companyId} defaultName={name} />
          <AmlSection contactId={contactId} companyId={companyId} partyName={name} />
        </div>
      ) : null}
      {isVendor ? (
        <div className="space-y-3">
          <div className="text-section-header uppercase tracking-wide px-0.5">Vendor compliance</div>
          {liveVendor ? (
            <>
              <ScentsxKycBlock kind="vendor" partyId={contactId} companyId={companyId} defaultName={name} />
              <AmlSection vendorId={contactId} companyId={companyId} partyName={name} />
            </>
          ) : (
            <div className="rounded-[3px] border border-[#D8E0E8] bg-white p-3 text-xs text-[#64748B]">
              Vendor is not yet linked to ScentsX books. Link it in Account &amp; credit to unlock vendor compliance.
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
