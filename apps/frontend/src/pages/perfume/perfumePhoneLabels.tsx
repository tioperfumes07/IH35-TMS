/**
 * ROUND 171.3 — every phone carries its source and a visible label (owner 12-14-2026). CELL (his phone contacts) and DIRECT (an email
 * signature) are the person's, cell first; a COMPANY MAIN number found on a person is the company's: shown apart, never as theirs.
 * Nothing is removed from the stored list — this only decides what the screen calls the person's own number.
 */
export type PhoneLabel = { label: string; source?: string };
export type PhoneLabels = Record<string, PhoneLabel> | null | undefined;
const key10 = (p: string) => p.replace(/\D/g, "").slice(-10);
const RANK: Record<string, number> = { cell: 1, direct: 2, office: 4, "company main": 9 };
const SOURCE_TEXT: Record<string, string> = { phone_contacts: "his phone contacts", signature: "email signature", company: "the company's number",
  website: "website", own_site: "website", own_social: "own social page", registry: "registry", google_place: "Google listing", search: "search engine" };

export type LabelledPhone = { number: string; label: string; source: string | null };
/** The person's numbers in screen order: own (cell, direct, unlabelled) first; company numbers last, flagged. */
export function labelledPhones(phones: string[], labels: PhoneLabels): { own: LabelledPhone[]; company: LabelledPhone[] } {
  const rows = phones.map((n, i) => { const l = labels?.[key10(n)]; return { number: n, label: l?.label ?? "", source: l?.source ?? null, i }; });
  rows.sort((a, b) => (RANK[a.label] ?? 3) - (RANK[b.label] ?? 3) || a.i - b.i);
  const strip = ({ i: _i, ...r }: LabelledPhone & { i: number }) => r;
  return { own: rows.filter((r) => r.label !== "company main").map(strip), company: rows.filter((r) => r.label === "company main").map(strip) };
}
export const sourceText = (s: string | null | undefined) => (s ? SOURCE_TEXT[s] ?? s.replace(/_/g, " ") : null);

export function PersonPhones({ phones, labels }: { phones: string[]; labels: PhoneLabels }) {
  const { own, company } = labelledPhones(phones, labels);
  if (!own.length && !company.length) return <>—</>;
  return (
    <span className="inline-flex flex-col gap-0.5" data-testid="perfume-person-phones-labelled">
      {own.map((p) => (
        <span key={p.number}>{p.number}{p.label ? <span className="ml-1 rounded-[4px] border border-[#E5E7EB] px-1 text-section-header" title={sourceText(p.source) ?? undefined}>{p.label}</span> : null}</span>
      ))}
      {company.length ? <span className="text-[#64748B]" title="The company's number, found on this person — kept, never shown as theirs">{`company main: ${company.map((p) => p.number).join(" · ")}`}</span> : null}
    </span>
  );
}
