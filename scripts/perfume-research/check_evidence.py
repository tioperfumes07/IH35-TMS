#!/usr/bin/env python3
"""check_evidence.py — the machine judge for coder research files (plan §9). Nothing reaches the app unless it passes here.

Usage:  python3 check_evidence.py ~/Downloads/_claude-work/applists/128-1.json
Writes: <file>.checked.json (only rows/fields that PASS) and <file>.report.txt (every FAIL with the reason).
Exit 1 if any invented value is found (a value whose evidence file does not contain it) — the whole file is then redone.

A value PASSES only when:
  phone   — its digits appear in the digits of its evidence file (the file pagetext.py saved);
  address — the street line's first two words appear together in its evidence file, case-insensitive, and the line is
            a street with a number (number first, or a street name first with its house number printed in the file);
            a PO box, a city alone or a building name with no number is not a street;
  person  — every word of the name appears in its evidence file, OR (LinkedIn via WebSearch) its search_result_title
            contains the full name AND the company name, and its url is a linkedin.com/in/ profile;
  website — its host is the URL line of one of the company's evidence files;
  email   — the address itself appears in its evidence file (ROUND 170.2);
  none    — at least 6 queries and the evidence folder or urls_opened show the ladder was run.
"""
import json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from research_law import address_scope, name_from_address  # noqa: E402  L2: a name read off an address is never written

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


STREET_START = re.compile(r"^\d|^(calle|av|avenida|carrera|cra|rua)\b")
PO_BOX = re.compile(r"\b(p\.?\s?o\.?\s?box|apartado( postal)?|apdo|casilla|bo[iî]te postale|postfach)\b")


def street_ok(street: str, ev: str) -> bool:
    """A street line passes when its first two words stand together in the page text AND it is a street with a number.
    Where the number comes first, or after calle / av / rua, that was always enough. Most of the world prints the street
    name first ("Via Roma 12", "Weegschaalstraat 4", "Bulevar Clío #1207", "C/ Peña Redonda 18"): such a line passes
    when it carries a house number and that number is printed in the same page text. A PO box, a city alone or a
    building name with no number is not a street and stays a note."""
    street, ev = norm(street), norm(ev)
    head = " ".join(street.split()[:2])
    if not (ev and head and head in ev):
        return False
    if STREET_START.match(street):
        return True
    if PO_BOX.search(street):
        return False
    if re.search(r"\(\d{2,4}\)\s*\d{3}|\d{3}[ .\-]\d{3}[ .\-]\d{4}", street):   # a phone number is not a house number
        return False
    # The house number: a token that begins with a digit (a postal code such as "L6Y" or "LV-1039" does not), among the
    # first eight words of the line, and printed in the page text.
    number = next((t.strip("#.,;:") for t in street.split()[:8] if re.match(r"#?\d", t)), "")
    return bool(number) and re.search(r"(?<![\w])" + re.escape(number) + r"(?![\w])", ev) is not None


def _row_emails(row: dict) -> list[str]:
    out = [e.get("value") for e in row.get("email") or [] if isinstance(e, dict)]
    out += [p.get("email") for p in row.get("people") or [] if isinstance(p, dict)]
    out += [x.strip() for x in str(row.get("name") or "").split(";") if "@" in x] + list(row.get("emails_on_file") or [])
    return [e for e in out if e]


def check(row: dict) -> tuple[dict, list[str]]:
    cid = row.get("company_id", "?"); fails: list[str] = []; keep = {k: row[k] for k in ("company_id", "type", "queries", "urls_opened") if k in row}
    if row.get("none"):
        q = row.get("queries") or []
        ev = os.path.isdir(os.path.join(ROOT, cid)) and len(os.listdir(os.path.join(ROOT, cid))) > 0
        if len(q) < 6: fails.append(f"none with only {len(q)} queries (need 6)")
        if not ev and not row.get("urls_opened"): fails.append("none with no pages opened")
        keep["none"] = True
        return keep, fails
    if row.get("company_name_found") and (why := name_from_address(row["company_name_found"], _row_emails(row), read(row.get("company_name_evidence", "")))):
        fails.append(f"company name '{row['company_name_found']}' refused: {why}")
    elif row.get("company_name_found"):
        ev = read(row.get("company_name_evidence", ""))
        if ev and norm(row["company_name_found"])[:25] in norm(ev): keep["company_name_found"] = row["company_name_found"]; keep["company_name_evidence"] = row.get("company_name_evidence", "")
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
        if street_ok(street, ev): keep["address"] = a
        else: fails.append(f"address '{a.get('street')}' not in {a.get('evidence_file') or 'NO EVIDENCE FILE'}")
    if row.get("website"):
        host = re.sub(r"^https?://(www\.)?", "", row["website"]).split("/")[0].lower()
        d = os.path.join(ROOT, cid)
        urls = [open(os.path.join(d, f)).readline().lower() for f in os.listdir(d)] if os.path.isdir(d) else []
        if any(host in u for u in urls): keep["website"] = row["website"]
        else: fails.append(f"website {row['website']} was never opened with pagetext.py")
    people = []
    for pp in row.get("people") or []:
        if (why := name_from_address(pp.get("name") or "", _row_emails(row), read(pp.get("evidence_file", "")))):
            fails.append(f"person '{pp.get('name')}' refused: {why}"); continue
        name = norm(pp.get("name")); words = [w for w in re.split(r"[\s\-]+", name) if len(w) > 1]
        if len(words) < 2: fails.append(f"person '{pp.get('name')}' is not a full name"); continue
        ev = read(pp.get("evidence_file", ""))
        t = norm(pp.get("search_result_title"))
        co = norm(row.get("company_name_found") or pp.get("company") or "")
        if ev and all(w in norm(ev) for w in words): people.append(pp)
        elif t and name in t and co and co.split()[0] in t and "linkedin.com/in/" in (pp.get("url") or ""): people.append(pp)
        else: fails.append(f"person '{pp.get('name')}' has no evidence tying them to this company")
    if people: keep["people"] = people
    emails = []   # ROUND 170.2: an email PASSES only when the address itself is in its evidence file
    for e in row.get("email") or []:
        v = (e.get("value") or "").strip().lower(); ev = read(e.get("evidence_file", "")).lower()
        if address_scope(v) in ("junk", "out"):   # L9: judged per ADDRESS; the company keeps its other addresses
            fails.append(f"email {v} refused: {address_scope(v)} address")
        elif re.fullmatch(r"[^@\s]+@[^@\s]+\.[a-z]{2,}", v) and ev and v in ev: emails.append(e)
        else: fails.append(f"email {e.get('value')} not found in {e.get('evidence_file') or 'NO EVIDENCE FILE'}")
    if emails: keep["email"] = emails
    return keep, fails


def main() -> int:
    path = os.path.expanduser(sys.argv[1]); rows = json.load(open(path))
    good, report, invented = [], [], 0
    for r in rows:
        k, f = check(r)
        if f:
            report.append(f"{r.get('company_id')}: " + " | ".join(f))
            invented += sum(1 for x in f if "not found in" in x or "not in" in x or "no evidence" in x or "never opened" in x)
        if any(f in k for f in ("phone", "address", "people", "website", "company_name_found", "none", "email")): good.append(k)
    json.dump(good, open(path.replace(".json", ".checked.json"), "w"), indent=1)
    open(path.replace(".json", ".report.txt"), "w").write("\n".join(report) + "\n")
    print(f"rows={len(rows)} passed_rows={len(good)} rows_with_fails={len(report)} values_not_in_evidence={invented}")
    return 1 if invented else 0


if __name__ == "__main__":
    sys.exit(main())
