#!/usr/bin/env python3
"""CONTACT MATCH ENGINE — make the "different from the value on file" rows decidable (ROUND 139.2). Saved pages only, $0.

Every queue row whose found value differs from the value on file gets exactly one class:
  A  same after all        — the comparison missed a format; sameFieldValue() now says equal. A confirmation.
  B  additional            — both values are printed on the company's own page(s): a second phone, a second address.
                             A phone is proposed for other_phones with its printed label; a fax is labelled fax and not proposed.
  C  real question         — the value on file is on no saved own page. Stays queued, strongest identity key first.
  D  another business or branch — a multi-branch page, a mall / tenant page, a web-agency footer, or a broken read. Rejected.

  python3 scripts/perfume-research/classify_different.py --queue <138-2-queue.json> --out-dir <applists>

Writes 139-2-different.json (every row with its class and printed line) and 139-2.json (class-B phones as other_phones,
in the coder row format). It changes no record and sends nothing.
"""
from __future__ import annotations

import argparse
import collections
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import run_engine  # noqa: E402
from recover_people_splits import read_pages  # noqa: E402
from recover_saved import load_records  # noqa: E402
from runners.base import Rules, host_of, read_page  # noqa: E402
from runners.extract import STREET, STREET_FIRST, classify_page, phones_in  # noqa: E402

AGENCY = re.compile(r"powered by|designed by|developed by|web ?design|website by|site by|created by|dise[nñ]ado por|desarrollado por|creado (?:con|por)|hecho por|realizzato da|con[cç]u par", re.I)
FORM_TEXT = re.compile(r"\(optional\)|line [12]\b|your (?:address|phone|name)|enter (?:your|a)\b|example|ejemplo|placeholder", re.I)
LABELS = (("fax", r"\bfax\b|telefax|facs[ií]mil|(?<!\w)f\W{0,3}$"), ("whatsapp", r"whats ?app|\bwa\b"), ("mobile", r"mobile|m[oó]vil|\bcel(?:ular)?\b|\bcell\b|handy|portable|\bmob\b"),
          ("customer service", r"customer (?:service|care)|atenci[oó]n al cliente|servicio al cliente|support|soporte"), ("sales", r"\bsales\b|ventas|vendite|vente"),
          ("office", r"office|oficina|ufficio|bureau|headquarters|\bhq\b|corporativo"), ("warehouse", r"warehouse|bodega|almac[eé]n|magazzino|entrep[oô]t"),
          ("store", r"\bstore\b|tienda|sucursal|shop|boutique|showroom"), ("toll free", r"toll[ -]?free|gratuito|\b800\b"),
          ("phone", r"tel[eé]?fono|t[eé]l[eé]phone|telefon|\btel\b|\bt[eé]l\b|phone|\bcall\b|ll[aá]manos|тел"))
digits = lambda s: re.sub(r"\D", "", s or "")
fold = lambda s: re.sub(r"\s+", " ", re.sub(r"[^\w\s]", " ", (s or "").lower())).strip()


def printed_line(text: str, kind: str, value: str) -> tuple[int, str]:
    """(line number, the line as printed) where the page prints the value; (-1, "") when it does not."""
    key = digits(value)[-7:] if kind == "phone" else fold(value)
    for i, line in enumerate(text.split("\n")):
        hay = digits(line) if kind == "phone" else fold(line)
        if key and key in hay:
            return i, line.strip()[:240]
    return -1, ""


def label_of(text: str, i: int, value: str) -> tuple[str, str]:
    """(normalised label, the words as printed) for a phone: the words before it on its line, or the short line above it."""
    lines = text.split("\n")
    line = lines[i] if 0 <= i < len(lines) else ""
    cut = line.find(value[:6]) if value[:6] in line else len(line)
    before = line[:cut].strip()[-60:]
    above = lines[i - 1].strip() if i > 0 and len(lines[i - 1].strip()) <= 40 else ""
    for chunk in (before, above):
        for name, pat in LABELS:
            if chunk and re.search(pat, chunk, re.I):
                return name, chunk.strip(" :\t-–·|")[-40:]
    return "unlabelled", ""


def streets_on(text: str) -> int:
    seen = set()
    for line in text.split("\n"):
        m = STREET.search(line)
        if m:
            seen.add(fold(m.group(1))[:24])
        elif STREET_FIRST.match(line.strip()) and len(line) < 160:
            seen.add(fold(line.split(",")[0])[:24])
    return len(seen)


def on_own_pages(kind: str, value: str, own_pages: list) -> str | None:
    """Evidence file of a saved own page that prints the value on file (None when no own page does)."""
    v = str(value or "")
    for p in own_pages:
        text = p.text
        if kind == "phone":
            d = digits(v).lstrip("0")
            ok = len(d) >= 7 and d[-10:] in digits(text)
        elif kind == "website":
            h = host_of(v) if "." in v and " " not in v.strip() else ""
            ok = bool(h) and (h in text.lower() or host_of(p.url) == h)
        elif kind == "address":
            head = " ".join(fold(v).split()[:3])
            ok = len(head.split()) >= 2 and bool(re.search(r"\d", head)) and head in fold(text)
        else:
            ok = len(fold(v)) >= 3 and bool(re.search(r"(?<!\w)" + re.escape(fold(v)) + r"(?!\w)", fold(text)))
        if ok:
            return p.evidence_file
    return None


def classify(row: dict, company: dict, pages: list, own_pages: list, rules: Rules, root: str) -> dict:
    kind, found, on_file = row["field"], str(row["value"]), str(row["value_on_file"])
    page = next((p for p in pages if os.path.relpath(p.evidence_file, root) == row["evidence_file"]), None) or read_page(os.path.join(root, row["evidence_file"]))
    i, line = printed_line(page.text, kind, found)
    lines = page.text.split("\n")
    near = " ".join(lines[max(0, i - 1):i + 2]) if i >= 0 else ""
    key = re.search(r"\(([^()]*)\)\s*$", row["reason"])
    out = {**{k: row[k] for k in ("company_id", "name", "field", "source_url", "source_type", "evidence_file", "score")}, "value_on_file": on_file, "found_value": found,
           "printed_line": line, "identity_key": key.group(1) if key else ""}

    def done(cls: str, why: str, **more) -> dict:
        return {**out, "class": cls, "why": why, **more}

    if rules.one("sameFieldValue", kind, found, on_file):
        return done("A", "the same value in another format: now a confirmation")
    if kind in ("address", "city", "state", "country") and (FORM_TEXT.search(found) or (kind == "city" and re.search(r"\b(NW|NE|SW|SE|ST|AVE|RD)\b", found))):
        return done("D", "broken read: the found value is form text or part of a street line, not a " + kind)
    if kind == "phone" and i >= 0 and not any(digits(p)[-10:] == digits(found)[-10:] for p in phones_in(lines[i])):
        return done("D", "broken read: the number is printed after a registration / tax / fax label, it is not a phone")
    if i >= 0 and AGENCY.search(lines[i]):
        return done("D", "the value is on a web-agency / 'powered by' line, not the company's own contact block")
    if row["source_type"] == "tenant_page":
        return done("D", "mall / tenant page: the value may be the mall office's or another tenant's")
    n_streets = streets_on(page.text)
    if n_streets >= 3:
        return done("D", f"multi-branch page: it prints {n_streets} different street addresses, so the value is one branch of several")
    placeholder = on_file.strip().lower() in ("not verified", "unknown", "n/a", "na", "none", "-", "?", "tbd")
    file_page = None if placeholder else on_own_pages(kind, on_file, own_pages)
    if file_page:
        more = {"on_file_printed_in": os.path.relpath(file_page, root)}
        if kind == "phone":
            label, words = label_of(page.text, i, found)
            more.update(label=label, label_as_printed=words, propose="none: a fax number is never a phone" if label == "fax" else "other_phones")
            return done("B", "both phones are printed on the company's own pages", **more)
        return done("B", f"both values are printed on the company's own pages; the {kind} stays queued with both", **more)
    strong = out["identity_key"].startswith(("email on page", "company domain"))
    note = "the value on file is a placeholder, not a value" if placeholder else "the value on file is on no saved own page"
    return done("C", f"{note}; the found value has the key '{out['identity_key']}'", strong_key=strong)


def other_phone_rows(rows: list[dict]) -> list[dict]:
    by: dict = collections.defaultdict(dict)
    names: dict = {}
    for r in rows:
        if r["class"] == "B" and r["field"] == "phone" and r.get("propose") == "other_phones":
            by[r["company_id"]].setdefault(digits(r["found_value"])[-10:], {"value": r["found_value"], "label": r["label"], "label_as_printed": r["label_as_printed"],
                                                                         "evidence_file": r["evidence_file"], "line_as_printed": r["printed_line"]})
            names[r["company_id"]] = r["name"]
    return [{"company_id": cid, "name": names[cid], "status": "data", "found_by": "engine", "other_phones": list(v.values()),
             "queries": sorted({f"saved page file: {p['evidence_file']}" for p in v.values()}), "urls_opened": [],
             "notes": "ROUND 139.2: a second phone printed on the company's own page beside the phone on file. Not the main phone."} for cid, v in sorted(by.items())]


def main(argv=None) -> int:
    home = os.path.expanduser("~/Downloads/_claude-work/applists")
    ap = argparse.ArgumentParser(description="Classify the 'different from the value on file' queue rows. Saved pages only; nothing sent, nothing changed.")
    ap.add_argument("--queue", default=os.path.join(home, "138-2-queue.json"))
    ap.add_argument("--evidence", default=os.path.join(home, "evidence"))
    ap.add_argument("--status-final", default=os.path.join(home, "leaked-status-final.json"))
    ap.add_argument("--status-old", default=os.path.join(home, "leaked-status-12-13.json"))
    ap.add_argument("--audit-view", default=os.path.join(home, "audit-view.json"))
    ap.add_argument("--out-dir", required=True)
    a = ap.parse_args(argv)
    rules = Rules()
    records, _ = load_records(a.status_final, a.status_old, a.audit_view)
    queue = [r for r in json.load(open(a.queue)) if r["reason"].startswith("different from the value on file")]
    out, cache = [], {}
    for row in queue:
        cid = row["company_id"]
        if cid not in cache:
            company = run_engine.prepare(records[cid], rules)
            pages = read_pages(os.path.join(a.evidence, cid))
            cache[cid] = (company, pages, [p for p in pages if classify_page(p, company, company["_own_hosts"]) in ("own_site", "own_social")])
        out.append(classify(row, *cache[cid], rules, a.evidence))
    order = {"C": 0, "B": 1, "A": 2, "D": 3}
    out.sort(key=lambda r: (order[r["class"]], not r.get("strong_key", True), -r["score"], r["company_id"], r["field"]))
    phones = other_phone_rows(out)
    os.makedirs(a.out_dir, exist_ok=True)
    # The judge (check_evidence.py) reads only the "phone" key. This view holds the SAME values under that key so it can
    # check them; it is for the judge only and is never an apply file.
    view = [{**{k: v for k, v in r.items() if k != "other_phones"}, "phone": [{"value": p["value"], "evidence_file": p["evidence_file"]} for p in r["other_phones"]],
             "notes": "JUDGE VIEW ONLY - not an apply file. These are other_phones, see 139-2.json."} for r in phones]
    for name, data in (("139-2-different.json", out), ("139-2.json", phones), ("139-2-judge-view.json", view)):
        with open(os.path.join(a.out_dir, name), "w") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=1)
    by = collections.defaultdict(collections.Counter)
    for r in out:
        by[r["class"]][r["field"]] += 1
    print(json.dumps({"rows": len(out), "classes": {c: sum(by[c].values()) for c in "ABCD"}, "by_field": {c: dict(by[c]) for c in "ABCD"},
                      "fax_labelled": sum(1 for r in out if r.get("label") == "fax"), "other_phones_rows": len(phones), "other_phones_values": sum(len(p["other_phones"]) for p in phones),
                      "C_strong_key": sum(1 for r in out if r["class"] == "C" and r["strong_key"])}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
