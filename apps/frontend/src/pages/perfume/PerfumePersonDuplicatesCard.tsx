/**
 * TIO Perfumes · Contacts · Person duplicates — L.103.1 (2026-12-11):
 * (a) phone card collision: the same number on 2+ cards with different names.
 * (b) same-company same-phone people: a card was assigned twice, creating a duplicate person.
 * Owner picks Merge (keeps every phone, email, origin, history row; archives the other) or Keep apart
 * (remembered in localStorage — nothing merges without the owner's click).
 *
 * L.105.2 (2026-12-12): added reason label per group, strict-assign and auto-merge action buttons.
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { useToast } from "../../components/Toast";
import { ListErrorState } from "../../components/ListErrorState";
import { userFacingApiError } from "../../lib/api-error-message";
import {
  getPersonDuplicates, mergePersonDuplicateCards, mergePersonDuplicatePeople,
  strictAssignPhoneCards, autoMergePhoneCards,
  type PersonDupGroup, type PersonDupPhoneCardMember, type PersonDupPersonMember,
} from "../../api/perfume";

const STORAGE_KEY = "perfume-person-dup-apart-v1";
function getKeptApart(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as string[]); } catch { return new Set(); }
}
function addKeptApart(key: string) {
  const s = getKeptApart(); s.add(key); localStorage.setItem(STORAGE_KEY, JSON.stringify([...s]));
}

function formatPhone(p: string) {
  if (p.startsWith("+1") && p.length === 12) {
    const d = p.slice(2);
    return `+1 (${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
  }
  if (p.startsWith("+52") && p.length === 13) {
    const d = p.slice(3);
    return `+52 ${d.slice(0, 2)} ${d.slice(2, 6)} ${d.slice(6)}`;
  }
  return p;
}

function CardMemberRow({ m }: { m: PersonDupPhoneCardMember }) {
  return (
    <div className="rounded border border-[#E5E7EB] bg-[#F9FAFB] p-2 text-xs">
      <div className="font-medium text-[#111827]">{m.name ?? "(no name)"}</div>
      {m.assigned_company_name && <div className="text-[#6B7280]">At: {m.assigned_company_name}</div>}
      {m.phones.length > 0 && <div className="text-[#374151]">{m.phones.map(formatPhone).join(" · ")}</div>}
      {m.emails.length > 0 && <div className="text-[#6B7280]">{m.emails.join(", ")}</div>}
    </div>
  );
}

function PersonMemberRow({ m }: { m: PersonDupPersonMember }) {
  return (
    <div className="rounded border border-[#E5E7EB] bg-[#F9FAFB] p-2 text-xs">
      <div className="font-medium text-[#111827]">{m.name ?? "(no name)"}</div>
      <div className="text-[#6B7280]">{m.company_name}</div>
      {m.email && <div className="text-[#374151]">{m.email}</div>}
      {m.phones.length > 0 && <div className="text-[#374151]">{m.phones.map(formatPhone).join(" · ")}</div>}
    </div>
  );
}

function GroupCard({ group, onMerge, onKeepApart }: {
  group: PersonDupGroup;
  onMerge: (group: PersonDupGroup, keepIdx: number) => void;
  onKeepApart: (key: string) => void;
}) {
  const [keepIdx, setKeepIdx] = useState(0);
  const isCards = group.kind === "phone_card_collision";
  const isSameName = group.kind === "same_company_same_name";
  return (
    <div className="rounded border border-[#E5E7EB] bg-white p-3 space-y-2">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-xs font-medium text-[#4B5563] uppercase">{isCards ? "Phone card" : isSameName ? "Same name" : "Same company"}</span>
        <span className="text-xs text-[#6B7280]">{isSameName ? `name: ${group.shared_number}` : `shared: ${formatPhone(group.shared_number)}`}</span>
        <span className="ml-auto text-xs text-[#9CA3AF]">{group.members.length} entries</span>
      </div>
      {group.reason && (
        <div className="text-xs text-[#6B7280] italic">{group.reason}</div>
      )}
      <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${group.members.length}, minmax(0, 1fr))` }}>
        {isCards
          ? (group.members as PersonDupPhoneCardMember[]).map((m, i) => (
              <button key={m.id} type="button" onClick={() => setKeepIdx(i)}
                className={`text-left rounded border p-0.5 transition-colors ${i === keepIdx ? "border-[#1D4ED8] bg-[#EFF6FF]" : "border-transparent"}`}>
                <CardMemberRow m={m} />
              </button>
            ))
          : (group.members as PersonDupPersonMember[]).map((m, i) => (
              <button key={m.id} type="button" onClick={() => setKeepIdx(i)}
                className={`text-left rounded border p-0.5 transition-colors ${i === keepIdx ? "border-[#1D4ED8] bg-[#EFF6FF]" : "border-transparent"}`}>
                <PersonMemberRow m={m} />
              </button>
            ))
        }
      </div>
      {group.members.length > 1 && (
        <div className="text-xs text-[#6B7280]">Blue = keep · others = archive</div>
      )}
      <div className="flex gap-2 pt-1">
        <Button type="button" className="h-7 px-3 text-xs" onClick={() => onMerge(group, keepIdx)}>Merge</Button>
        <Button type="button" variant="secondary" className="h-7 px-3 text-xs" onClick={() => onKeepApart(group.key)}>Keep apart</Button>
      </div>
    </div>
  );
}

export function PerfumePersonDuplicatesCard({ onDone }: { onDone: () => void }) {
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [apart, setApart] = useState<Set<string>>(getKeptApart);
  const q = useQuery({ queryKey: ["perfume", "person-duplicates"], queryFn: getPersonDuplicates, enabled: open });
  const visible = (q.data ?? []).filter((g) => !apart.has(g.key));

  const mergeMut = useMutation({
    mutationFn: async ({ group, keepIdx }: { group: PersonDupGroup; keepIdx: number }) => {
      if (group.kind === "phone_card_collision") {
        const keepId = (group.members as PersonDupPhoneCardMember[])[keepIdx]!.id;
        const archiveIds = (group.members as PersonDupPhoneCardMember[]).filter((_, i) => i !== keepIdx).map((m) => m.id);
        return mergePersonDuplicateCards(keepId, archiveIds);
      } else {
        const keepId = (group.members as PersonDupPersonMember[])[keepIdx]!.id;
        const archiveId = (group.members as PersonDupPersonMember[]).find((_, i) => i !== keepIdx)!.id;
        return mergePersonDuplicatePeople(keepId, archiveId);
      }
    },
    onSuccess: (_, { group }) => {
      pushToast("Merged — duplicates resolved", "success");
      void qc.invalidateQueries({ queryKey: ["perfume", "person-duplicates"] });
      onDone();
      setApart((prev) => { const s = new Set(prev); s.delete(group.key); return s; });
    },
    onError: (e) => pushToast(userFacingApiError(e, "Merge failed"), "error"),
  });

  const strictMut = useMutation({
    mutationFn: strictAssignPhoneCards,
    onSuccess: (r) => {
      pushToast(`Strict assign: ${r.assigned + r.merged} assigned (${r.assigned} new, ${r.merged} joined), ${r.skipped} skipped`, "success");
      void qc.invalidateQueries({ queryKey: ["perfume", "person-duplicates"] });
      onDone();
    },
    onError: (e) => pushToast(userFacingApiError(e, "Strict assign failed"), "error"),
  });

  const autoMergeMut = useMutation({
    mutationFn: autoMergePhoneCards,
    onSuccess: (r) => {
      pushToast(`Auto-merge: ${r.groups} group${r.groups !== 1 ? "s" : ""} merged, ${r.removed} card${r.removed !== 1 ? "s" : ""} removed`, "success");
      void qc.invalidateQueries({ queryKey: ["perfume", "person-duplicates"] });
      onDone();
    },
    onError: (e) => pushToast(userFacingApiError(e, "Auto-merge failed"), "error"),
  });

  const handleKeepApart = (key: string) => {
    addKeptApart(key);
    setApart((prev) => new Set([...prev, key]));
  };

  const total = visible.length;

  return (
    <section className="space-y-2 rounded-[3px] border border-[#D8E0E8] bg-white p-3" aria-label="Person duplicates">
      <div className="flex items-center gap-2 flex-wrap">
        <div className="text-card-title">Person duplicates</div>
        {total > 0 && <span className="rounded bg-[#FEF3C7] px-1.5 py-0.5 text-xs text-[#92400E]">{total}</span>}
        <div className="ml-auto flex gap-1.5">
          <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs"
            disabled={strictMut.isPending} onClick={() => strictMut.mutate()}>
            {strictMut.isPending ? "Assigning…" : "Strict assign"}
          </Button>
          <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs"
            disabled={autoMergeMut.isPending} onClick={() => autoMergeMut.mutate()}>
            {autoMergeMut.isPending ? "Merging…" : "Auto-merge"}
          </Button>
          <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" onClick={() => setOpen(!open)}>
            {open ? "Hide" : "Review"}
          </Button>
        </div>
      </div>
      {open && (
        q.isError ? (
          <ListErrorState title="Couldn't load" status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />
        ) : q.isLoading ? (
          <div className="text-xs text-[#6B7280] py-2">Loading…</div>
        ) : visible.length === 0 ? (
          <div className="text-xs text-[#6B7280] py-2">No duplicates — every phone number is on exactly one person.</div>
        ) : (
          <div className="space-y-3">
            {visible.map((g) => (
              <GroupCard key={g.key} group={g}
                onMerge={(group, keepIdx) => mergeMut.mutate({ group, keepIdx })}
                onKeepApart={handleKeepApart}
              />
            ))}
          </div>
        )
      )}
    </section>
  );
}
