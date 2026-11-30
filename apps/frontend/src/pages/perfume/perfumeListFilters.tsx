/**
 * Shared perfume list filters (owner 2026-11-29 22:52 CT "combo box filters"): the party a document is for (customer / vendor —
 * an ENTITY filter, so the shared multi-select) and its date range. One hook + one bar so Sales orders, Quotes and Purchase orders
 * filter the same way. A document with no linked company groups under "Not linked to a contact".
 */
import { useMemo, useState } from "react";
import { DatePicker } from "../../components/forms/DatePicker";
import { MultiSelectDropdown } from "../../components/forms/MultiSelectDropdown";
import { tr } from "./perfumeI18n";

const NONE = "__none__";

export function usePartyDateFilter<T>(rows: T[], get: { id: (r: T) => string | null; name: (r: T) => string; date: (r: T) => string | null }) {
  const [parties, setParties] = useState<string[]>([]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const options = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rows) {
      const id = get.id(r);
      // A document without a linked contact is grouped by its typed name, so it can still be picked.
      m.set(id ?? `${NONE}:${get.name(r)}`, id ? get.name(r) : `${get.name(r)} ${tr("perfume.filter.not_linked", "(not linked)")}`);
    }
    return [...m].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);
  const keep = (r: T) => {
    const id = get.id(r) ?? `${NONE}:${get.name(r)}`;
    const d = (get.date(r) ?? "").slice(0, 10);
    return (!parties.length || parties.includes(id)) && (!from || (d !== "" && d >= from)) && (!to || (d !== "" && d <= to));
  };
  return { parties, setParties, from, setFrom, to, setTo, options, keep, active: parties.length > 0 || Boolean(from || to) };
}

export function PartyDateFilterBar({ f, label, allLabel, testId }: {
  f: ReturnType<typeof usePartyDateFilter<never>> | ReturnType<typeof usePartyDateFilter<unknown>>; label: string; allLabel: string; testId: string;
}) {
  return (
    <>
      <MultiSelectDropdown label={label} allLabel={allLabel} searchable data-testid={`${testId}-party`} options={f.options} selected={f.parties} onChange={f.setParties} />
      <label className="text-left text-xs">{tr("perfume.filter.from", "From")} <DatePicker aria-label={`${label} ${tr("perfume.filter.from", "From")}`} value={f.from} onChange={(v) => f.setFrom(v || "")} /></label>
      <label className="text-left text-xs">{tr("perfume.filter.to", "To")} <DatePicker aria-label={`${label} ${tr("perfume.filter.to", "To")}`} value={f.to} onChange={(v) => f.setTo(v || "")} /></label>
    </>
  );
}
