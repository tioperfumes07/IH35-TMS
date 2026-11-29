/**
 * PERFUME — Tasks tab on the company profile (CC3 L.58.5, applied by P1 2026-11-29).
 * QuickBooks / NetSuite "Activities": follow-ups per company — add, mark done, reopen, void (with a reason).
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { completePerfumeTask, createPerfumeTask, getPerfumeCompanyTasks, reopenPerfumeTask, voidPerfumeTask, type PerfumeCompanyTask } from "../../api/perfume";
import { Button } from "../../components/Button";
import { VoidReasonModal } from "../../components/accounting/VoidReasonModal";
import { getScentsxCompany } from "../../api/scentsx";
import { ParityTable } from "../../components/parity/ParityTable";
import { ListErrorState } from "../../components/ListErrorState";
import { useToast } from "../../components/Toast";
import { DatePicker } from "../../components/forms/DatePicker";
import { userFacingApiError } from "../../lib/api-error-message";
import { tr } from "./perfumeI18n";
import { DASH, usDate } from "./perfumeDocParts";

const INPUT = "h-[30px] rounded-[3px] border border-[#C6D1DC] px-2 text-xs";

export function PerfumeCompanyTasksTab({ companyId }: { companyId: string }) {
  const qc = useQueryClient();
  const { pushToast } = useToast();
  const co = useQuery({ queryKey: ["scentsx", "company"], queryFn: getScentsxCompany });
  const tasks = useQuery({ queryKey: ["perfume-tasks", companyId], queryFn: () => getPerfumeCompanyTasks(companyId) });
  const [title, setTitle] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [note, setNote] = useState("");
  const [voiding, setVoiding] = useState<PerfumeCompanyTask | null>(null);

  const refetch = () => { void qc.invalidateQueries({ queryKey: ["perfume-tasks", companyId] }); void qc.invalidateQueries({ queryKey: ["perfume-my-tasks"] }); };
  const onError = (e: unknown) => pushToast(userFacingApiError(e, "Could not save — try again"), "error");
  const create = useMutation({
    mutationFn: () => createPerfumeTask(companyId, { title: title.trim(), due_on: dueOn || null, note: note.trim() || null }),
    onSuccess: () => { refetch(); setTitle(""); setDueOn(""); setNote(""); pushToast("Task added", "success"); }, onError,
  });
  const done = useMutation({ mutationFn: (id: string) => completePerfumeTask(id), onSuccess: () => { refetch(); pushToast("Task done", "success"); }, onError });
  const reopen = useMutation({ mutationFn: (id: string) => reopenPerfumeTask(id), onSuccess: () => { refetch(); pushToast("Task reopened", "success"); }, onError });

  const rows = tasks.data ?? [];
  return (
    <div className="space-y-3 py-3" data-testid="perfume-company-tasks">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-0.5 text-xs text-[#4B5563]">{tr("perfume.tasks.title", "Task")}
          <input className={`${INPUT} w-[280px]`} value={title} maxLength={500} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="flex flex-col gap-0.5 text-xs text-[#4B5563]">{tr("perfume.tasks.due", "Due")}
          <DatePicker value={dueOn} onChange={setDueOn} />
        </label>
        <label className="flex flex-col gap-0.5 text-xs text-[#4B5563]">{tr("perfume.tasks.note", "Note")}
          <input className={`${INPUT} w-[240px]`} value={note} maxLength={5000} onChange={(e) => setNote(e.target.value)} />
        </label>
        <Button type="button" className="h-[30px] px-3 text-xs" disabled={!title.trim() || create.isPending} onClick={() => create.mutate()} data-testid="perfume-task-add">
          {tr("perfume.tasks.add", "Add task")}
        </Button>
      </div>
      {voiding ? (
        <VoidReasonModal open companyId={co.data?.company.id} postsReversingEntry={false} title={tr("perfume.tasks.void_title", "Void task")} entityRef={voiding.title}
          onClose={() => setVoiding(null)} onSubmit={async (reason) => { await voidPerfumeTask(voiding.id, reason); refetch(); setVoiding(null); pushToast("Task voided", "success"); }} />
      ) : null}
      {tasks.isError ? <ListErrorState title={tr("perfume.tasks.error", "Couldn't load the tasks")} status={0} message={(tasks.error as Error)?.message} onRetry={() => void tasks.refetch()} /> : (
        <ParityTable<PerfumeCompanyTask> selectable
          rows={rows} rowKey={(t) => t.id} loading={tasks.isLoading} storageKey="perfume-company-tasks-v1" exportFilename="Company tasks" exportExcel
          emptyText="No tasks yet. Add a follow-up above."
          columns={[
            { className: "text-left", cellClass: "text-left font-semibold", key: "title", label: "Task", sortable: true, render: (t) => t.title, exportValue: (t) => t.title },
            { className: "text-left", cellClass: "text-left", key: "note", label: "Note", render: (t) => t.note ?? DASH, exportValue: (t) => t.note ?? "" },
            { key: "due_on", label: "Due", sortable: true, cellClass: "text-right tabular-nums", render: (t) => (t.due_on ? usDate(t.due_on) : DASH), exportValue: (t) => t.due_on ?? "" },
            { className: "text-left", cellClass: "text-left", key: "done_at", label: "Status", sortable: true, render: (t) => (t.done_at ? `Done ${usDate(t.done_at.slice(0, 10))}` : "Open"), exportValue: (t) => (t.done_at ? "Done" : "Open") },
            { key: "actions", label: "", render: (t) => (
              <span className="flex justify-end gap-1">
                {t.done_at
                  ? <Button type="button" variant="secondary" className="h-[28px] px-2 text-xs" onClick={(e) => { e.stopPropagation(); reopen.mutate(t.id); }}>Reopen</Button>
                  : <Button type="button" variant="secondary" className="h-[28px] px-2 text-xs" onClick={(e) => { e.stopPropagation(); done.mutate(t.id); }} data-testid={`perfume-task-done-${t.id}`}>Done</Button>}
                <Button type="button" variant="secondary" className="h-[28px] px-2 text-xs" onClick={(e) => { e.stopPropagation(); setVoiding(t); }}>Void</Button>
              </span>
            ) },
          ]}
        />
      )}
    </div>
  );
}
