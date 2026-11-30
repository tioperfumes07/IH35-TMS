/**
 * PERFUME — Documents tab on the company profile (CC3 L.58.6, applied by P1 2026-11-29).
 * Every file on the company: KYC files, signed pagarés, tax forms, and files uploaded here (linked to docs.files).
 */
import { useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getPerfumeCompanyDocs, linkPerfumeCompanyDoc, type PerfumeCompanyDoc } from "../../api/perfume";
import { getDownloadUrl, uploadSourceDocumentFromFile } from "../../api/docs";
import { getScentsxCompany } from "../../api/scentsx";
import { Button } from "../../components/Button";
import { ParityTable } from "../../components/parity/ParityTable";
import { ListErrorState } from "../../components/ListErrorState";
import { useToast } from "../../components/Toast";
import { userFacingApiError } from "../../lib/api-error-message";
import { tr } from "./perfumeI18n";
import { usDate } from "./perfumeDocParts";

const fmtBytes = (b: number) => (b > 1_048_576 ? `${(b / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

export function PerfumeCompanyDocsTab({ companyId }: { companyId: string }) {
  const qc = useQueryClient();
  const { pushToast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const co = useQuery({ queryKey: ["scentsx", "company"], queryFn: getScentsxCompany });
  const docs = useQuery({ queryKey: ["perfume-company-docs", companyId], queryFn: () => getPerfumeCompanyDocs(companyId) });
  const upload = useMutation({
    mutationFn: async (file: File) => {
      const fileId = await uploadSourceDocumentFromFile(file, { operating_company_id: co.data!.company.id });
      if (!fileId) throw new Error("upload_failed");
      await linkPerfumeCompanyDoc(companyId, fileId, file.name);
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["perfume-company-docs", companyId] }); pushToast("Document added"); },
    onError: (e) => pushToast(userFacingApiError(e, "Not saved"), "error"),
  });
  const open = async (d: PerfumeCompanyDoc) => {
    try { const r = await getDownloadUrl(d.id); window.open(r.presigned_url, "_blank", "noopener"); } catch (e) { pushToast(userFacingApiError(e, "Not saved"), "error"); }
  };

  return (
    <div className="space-y-3 py-3" data-testid="perfume-company-docs">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-[#64748B]">{tr("perfume.docs.desc", "KYC files, tax forms, signed pagarés and files uploaded for this company.")}</span>
        <Button type="button" className="h-[30px] px-3 text-xs" disabled={upload.isPending || !co.data} onClick={() => fileRef.current?.click()} data-testid="perfume-docs-upload">
          {upload.isPending ? "Uploading…" : tr("perfume.docs.upload", "Upload document")}
        </Button>
        <input ref={fileRef} type="file" className="hidden" aria-label="Upload document" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload.mutate(f); e.target.value = ""; }} />
      </div>
      {docs.isError ? <ListErrorState title={tr("perfume.docs.error", "Couldn't load the documents")} status={0} message={(docs.error as Error)?.message} onRetry={() => void docs.refetch()} /> : (
        <ParityTable<PerfumeCompanyDoc> selectable
          rows={docs.data ?? []} rowKey={(d) => `${d.source}-${d.id}`} loading={docs.isLoading} storageKey="perfume-company-docs-v1" exportFilename="Company documents" exportExcel
          emptyText="No documents on file yet."
          columns={[
            { className: "text-left", cellClass: "text-left font-semibold", key: "label", label: "Document", sortable: true, render: (d) => d.label, exportValue: (d) => d.label },
            { className: "text-left", cellClass: "text-left", key: "original_filename", label: "File", sortable: true, render: (d) => d.original_filename, exportValue: (d) => d.original_filename },
            { className: "text-left", cellClass: "text-left", key: "source", label: "Source", sortable: true, render: (d) => d.source, exportValue: (d) => d.source },
            { key: "size_bytes", label: "Size", kind: "number", sortable: true, cellClass: "text-right tabular-nums", render: (d) => fmtBytes(Number(d.size_bytes)), exportValue: (d) => Number(d.size_bytes) },
            { key: "created_at", label: "Added", sortable: true, cellClass: "text-right tabular-nums", render: (d) => usDate(d.created_at.slice(0, 10)), exportValue: (d) => d.created_at },
            { className: "text-left", cellClass: "text-left", key: "voided_by_name", label: "Voided by", sortable: true, render: (d) => d.voided_by_name ? <span className="text-[#B91C1C]" data-testid="doc-voided-by">{d.voided_by_name}</span> : null, exportValue: (d) => d.voided_by_name ?? "" },
            { key: "open", label: "", render: (d) => d.voided_at ? null : <Button type="button" variant="secondary" className="h-[28px] px-2 text-xs" onClick={(e) => { e.stopPropagation(); void open(d); }}>Open</Button> },
          ]}
        />
      )}
    </div>
  );
}
