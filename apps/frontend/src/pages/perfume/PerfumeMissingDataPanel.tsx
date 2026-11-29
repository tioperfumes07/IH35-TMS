/**
 * Items › Missing data (owner 2026-11-28 18:12 CT "items fill missing").
 * Four fields — Size, Conc, Gender, UPC — each in its own sub-tab with a count badge.
 * Proposed rows: items where all matched lines agree on a single value. Multi-select + Apply selected.
 * Conflict rows: read-only, items where matched lines disagree — link to item profile to resolve manually.
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { ParityTable } from "../../components/parity/ParityTable";
import { ListErrorState } from "../../components/ListErrorState";
import { useToast } from "../../components/Toast";
import { userFacingApiError } from "../../lib/api-error-message";
import { applyPerfumeFillMissing, getPerfumeFillMissing, type FillFieldId, type FillFieldPreview } from "../../api/perfume";

// TABLE_DATE_OMIT: proposed / conflict rows are derived from the item master — no business date on the fill operation itself.

const FIELD_LABEL: Record<FillFieldId, string> = {
  size_ml: "Size",
  conc: "Conc",
  gender: "Gender",
  upc: "UPC",
};

function FieldTab({ field, refetch }: { field: FillFieldPreview; refetch: () => void }) {
  const { pushToast } = useToast();
  const [selected, setSelected] = useState<string[]>([]);
  const mut = useMutation({
    mutationFn: (item_ids: string[]) => applyPerfumeFillMissing({ field: field.field, item_ids }),
    onSuccess: (r) => {
      pushToast(
        `${r.updated.toLocaleString("en-US")} items updated${r.already_an_item.length ? ` · ${r.already_an_item.length} collision(s) skipped` : ""}${r.no_proposal ? ` · ${r.no_proposal} with no proposal` : ""}`,
        r.already_an_item.length ? "info" : "success",
      );
      setSelected([]);
      refetch();
    },
    onError: (e) => pushToast(userFacingApiError(e, `Could not fill ${FIELD_LABEL[field.field]}`), "error"),
  });

  const isSize = field.field === "size_ml";
  const fmtProposed = (v: string | number) => isSize ? `${v} ml` : String(v);

  return (
    <div className="space-y-4" data-testid={`fill-tab-${field.field}`}>
      {/* proposed */}
      <div>
        <div className="mb-1 flex items-center justify-between">
          <span className="text-xs font-semibold text-[#1B2333]">
            {`${field.proposed.length.toLocaleString("en-US")} proposed`}
            <span className="ml-1 text-xs text-[#64748B]">(all matched lines agree)</span>
          </span>
          {selected.length > 0 && (
            <Button
              type="button"
              variant="primary"
              className="h-[30px] px-3 text-xs"
              disabled={mut.isPending}
              onClick={() => mut.mutate(selected)}
              data-testid={`fill-apply-${field.field}`}
            >
              {`Apply ${selected.length.toLocaleString("en-US")} selected`}
            </Button>
          )}
        </div>
        <ParityTable
          selectable
          rows={field.proposed}
          rowKey={(r) => r.item_id}
          loading={false}
          storageKey={`fill-missing-${field.field}-proposed-v1`}
          emptyText={`No ${FIELD_LABEL[field.field].toLowerCase()} can be proposed yet — no matched lines agree.`}
          onSelectionChange={setSelected}
          columns={[
            {
              key: "display_name",
              label: "Item",
              sortable: true,
              className: "text-left",
              cellClass: "text-left",
              render: (r) => <span className="text-xs text-[#14314F]">{r.display_name}</span>,
            },
            {
              key: "proposed",
              label: `Proposed ${FIELD_LABEL[field.field]}`,
              sortable: true,
              cellClass: "text-left",
              render: (r) => <span className="font-semibold text-[#14314F]">{fmtProposed(r.proposed)}</span>,
            },
            {
              key: "from_lines",
              label: "From lines",
              sortable: true,
              cellClass: "text-right tabular-nums",
              render: (r) => r.from_lines.toLocaleString("en-US"),
            },
          ]}
        />
      </div>

      {/* conflicts */}
      {field.conflicts.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-semibold text-[#1B2333]">
            {`${field.conflicts.length.toLocaleString("en-US")} conflict${field.conflicts.length !== 1 ? "s" : ""}`}
            <span className="ml-1 text-xs font-normal text-[#64748B]">(matched lines disagree — open the item profile to resolve)</span>
          </p>
          <ParityTable selectable
            rows={field.conflicts}
            rowKey={(r) => r.item_id}
            loading={false}
            storageKey={`fill-missing-${field.field}-conflicts-v1`}
            emptyText=""
            columns={[
              {
                key: "display_name",
                label: "Item",
                sortable: true,
                className: "text-left",
                cellClass: "text-left",
                render: (r) => <a href={`/perfume?tab=itemfile&item=${r.item_id}`} className="text-xs text-[#14314F] underline">{r.display_name}</a>,
              },
              {
                key: "possible",
                label: `Possible ${FIELD_LABEL[field.field]} values`,
                sortable: false,
                className: "text-left",
                cellClass: "text-left",
                render: (r) => (
                  <span className="text-xs text-[#64748B]">{r.possible.map((v) => isSize ? `${v} ml` : String(v)).join(" · ")}</span>
                ),
              },
              {
                key: "from_lines",
                label: "From lines",
                sortable: true,
                cellClass: "text-right tabular-nums",
                render: (r) => r.from_lines.toLocaleString("en-US"),
              },
            ]}
          />
        </div>
      )}
    </div>
  );
}

export function PerfumeMissingDataPanel() {
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["perfume", "fill-missing"], queryFn: getPerfumeFillMissing });
  const [activeField, setActiveField] = useState<FillFieldId>("size_ml");
  if (error) return <ListErrorState title="Couldn't load missing data" status={0} message={(error as Error)?.message} onRetry={() => void refetch()} />;
  const done = () => { void qc.invalidateQueries({ queryKey: ["perfume", "fill-missing"] }); };
  const fields: FillFieldId[] = ["size_ml", "conc", "gender", "upc"];
  const fieldMap = new Map((data?.fields ?? []).map((f) => [f.field, f]));
  const current = fieldMap.get(activeField);
  return (
    <div className="space-y-3" data-testid="perfume-missing-data">
      <p className="text-xs text-[#475569]">
        Propose missing size, concentration, gender or UPC from matched vendor lines. When all matched lines agree, the value is proposed — select rows and Apply. When lines disagree, the item is listed as a conflict to resolve manually in its item profile.
      </p>
      {/* sub-tabs */}
      <div className="flex gap-1" role="tablist" aria-label="Missing data field">
        {fields.map((f) => {
          const fp = fieldMap.get(f);
          const count = fp ? fp.proposed.length + fp.conflicts.length : 0;
          return (
            <button
              key={f}
              type="button"
              role="tab"
              aria-selected={activeField === f}
              aria-label={`${FIELD_LABEL[f]} — ${count} items`}
              data-testid={`fill-tab-btn-${f}`}
              className={`flex h-[30px] items-center gap-1 rounded-sm border px-3 text-section-header uppercase tracking-wide transition-colors
                ${activeField === f ? "border-[#1B2333] bg-[#1B2333] text-white" : "border-[#E5E7EB] bg-[var(--surface-unselected)] text-[#4B5563] hover:bg-[var(--surface-hover)]"}`}
              onClick={() => setActiveField(f)}
            >
              {FIELD_LABEL[f]}
              {count > 0 && (
                <span className={`rounded-full px-1.5 py-0.5 text-section-header leading-none ${activeField === f ? "bg-white/20 text-white" : "bg-[#E5E7EB] text-[#4B5563]"}`}>
                  {count.toLocaleString("en-US")}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {isLoading ? (
        <div className="text-xs text-[#64748B]">Loading…</div>
      ) : current ? (
        <FieldTab key={activeField} field={current} refetch={done} />
      ) : (
        <div className="text-xs text-[#64748B]">No items with missing {FIELD_LABEL[activeField].toLowerCase()} on matched vendor lines.</div>
      )}
    </div>
  );
}
