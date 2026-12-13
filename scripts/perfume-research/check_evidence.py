#!/usr/bin/env python3
"""check_evidence.py — the machine judge for coder research files (plan §9). Nothing reaches the app unless it passes here.

Usage:  python3 check_evidence.py ~/Downloads/_claude-work/applists/128-1.json
Writes: <file>.checked.json (only rows/fields that PASS) and <file>.report.txt (every FAIL with the reason).
Exit 1 if any invented value is found (a value whose evidence file does not contain it) — the whole file is then redone.

A value PASSES only when:
  phone   — its digits appear in the digits of its evidence file (the file pagetext.py saved);
  address — the street line (number + first word) appears in its evidence file, case-insensitive;
  person  — every word of the name appears in its evidence file, OR (LinkedIn via WebSearch) its search_result_title
            contains the full name AND the company name, and its url is a linkedin.com/in/ profile;
  website — its host is the URL line of one of the company's evidence files;
  none    — at least 6 queries and the evidence folder or urls_opened show the ladder was run.
"""
import json, os, re, sys

ROOT = os.path.expanduser("~/Downloads/_claude-work/applists/evidence")
digits = lambda s: re.sub(r"\D", "", s or "")
norm = lambda s: re.sub(r"\s+", " ", (s or "").lower()).strip()


def read(path: str) -> str:
    p = os.path.expanduser(path)
    if not os.path.isabs(p):
        p = os.path.join(ROOT, p)
    if not os.path.isfile(p):
        return ""
    # Only the page text counts: drop the "URL:" and "FETCHED:" header lines pagetext.py writes (a date is never a phone).
    lines = open(p, errors="ignore").read().split("\n")
    return "\n".join(lines[2:]) if lines and lines[0].startswith("URL:") else "\n".join(lines)


def check(row: dict) -> tuple[dict, list[str]]:
    cid = row.get("company_id", "?"); fails: list[str] = []; keep = {k: row[k] for k in ("company_id", "type", "queries", "urls_opened") if k in row}
    if row.get("none"):
        q = row.get("queries") or []
        ev = os.path.isdir(os.path.join(ROOT, cid)) and len(os.listdir(os.path.join(ROOT, cid))) > 0
        if len(q) < 6: fails.append(f"none with only {len(q)} queries (need 6)")
        if not ev and not row.get("urls_opened"): fails.append("none with no pages opened")
        keep["none"] = True
        return keep, fails
    if row.get("company_name_found"):
        ev = read(row.get("company_name_evidence", ""))
        if ev and norm(row["company_name_found"])[:25] in norm(ev): keep["company_name_found"] = row["company_name_found"]
        else: fails.append(f"company name '{row['company_name_found']}' not in its evidence file")
    phones = []
    for p in row.get("phone") or []:
        ev = read(p.get("evidence_file", ""))
        v = str(p.get("value") or "")
        looks_like_date = bool(re.fullmatch(r"\s*\d{4}-\d{2}-\d{2}(T.*)?\s*", v)) or bool(re.fullmatch(r"\s*\d{1,2}/\d{1,2}/\d{2,4}\s*", v))
        if looks_like_date: fails.append(f"phone value '{v}' is a date, not a phone — not in evidence"); continue
        if ev and len(digits(v)) >= 10 and digits(v)[-10:] in digits(ev) and v.strip() and re.sub(r"\s+", "", v)[-6:] in re.sub(r"\s+", "", ev): phones.append(p)
        else: fails.append(f"phone {p.get('value')} not found in {p.get('evidence_file') or 'NO EVIDENCE FILE'}")
    if phones: keep["phone"] = phones
    a = row.get("address") or None
    if a:
        ev = read(a.get("evidence_file", "")); street = norm(a.get("street"))
        head = " ".join(street.split()[:2])
        if ev and head and head in norm(ev) and re.match(r"^\d|^(calle|av|avenida|carrera|cra|rua)\b", street): keep["address"] = a
        else: fails.append(f"address '{a.get('street')}' not in {a.get('evidence_file') or 'NO EVIDENCE FILE'}")
    if row.get("website"):
        host = re.sub(r"^https?://(www\.)?", "", row["website"]).split("/")[0].lower()
        d = os.path.join(ROOT, cid)
        urls = [open(os.path.join(d, f)).readline().lower() for f in os.listdir(d)] if os.path.isdir(d) else []
        if any(host in u for u in urls): keep["website"] = row["website"]
        else: fails.append(f"website {row['website']} was never opened with pagetext.py")
    people = []
    for pp in row.get("people") or []:
        name = norm(pp.get("name")); words = [w for w in re.split(r"[\s\-]+", name) if len(w) > 1]
        if len(words) < 2: fails.append(f"person '{pp.get('name')}' is not a full name"); continue
        ev = read(pp.get("evidence_file", ""))
        t = norm(pp.get("search_result_title"))
        co = norm(row.get("company_name_found") or pp.get("company") or "")
        if ev and all(w in norm(ev) for w in words): people.append(pp)
        elif t and name in t and co and co.split()[0] in t and "linkedin.com/in/" in (pp.get("url") or ""): people.append(pp)
        else: fails.append(f"person '{pp.get('name')}' has no evidence tying them to this company")
    if people: keep["people"] = people
    return keep, fails


def main() -> int:
    path = os.path.expanduser(sys.argv[1]); rows = json.load(open(path))
    good, report, invented = [], [], 0
    for r in rows:
        k, f = check(r)
        if f:
            report.append(f"{r.get('company_id')}: " + " | ".join(f))
            invented += sum(1 for x in f if "not found in" in x or "not in" in x or "no evidence" in x or "never opened" in x)
        if any(f in k for f in ("phone", "address", "people", "website", "company_name_found", "none")): good.append(k)
    json.dump(good, open(path.replace(".json", ".checked.json"), "w"), indent=1)
    open(path.replace(".json", ".report.txt"), "w").write("\n".join(report) + "\n")
    print(f"rows={len(rows)} passed_rows={len(good)} rows_with_fails={len(report)} values_not_in_evidence={invented}")
    return 1 if invented else 0


if __name__ == "__main__":
    sys.exit(main())
