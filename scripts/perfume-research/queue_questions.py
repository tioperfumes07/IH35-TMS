#!/usr/bin/env python3
"""CONTACT MATCH ENGINE — the owner's "Needs your eye" queue holds only questions (ROUND 145.2). Saved pages only, $0.

Every queued ledger row is decided by rule; the rules are the ones in contact-match.rules.ts (nameQuestion, personQuestion,
titleQuestion, sameFieldValue), called through the bridge. Nothing is judged here.

  R1 company_name      nameQuestion(found, name on file)
  R2 phone / address / city / state / country / website / facebook / instagram
       same after all (A)        -> applied  "confirms the value on file"                      (ledger only)
       additional (B)            -> applied  "additional value; stored in other_phones"        when it IS in other_phones on file,
                                    else queued "second number, not yet stored" / "second <field>, not yet stored"
       other business/branch (D) -> rejected with the 139.2 reason
       real question (C)         -> stays queued, unchanged
       blank on file             -> stays queued, unchanged
  R3 person_name       personQuestion: own site / own social / registry AND printed with a role -> "add this person?"
  R4 person_title      titleQuestion: blank title on file / different title / person not on file (-> R3)

  python3 scripts/perfume-research/queue_questions.py --queue <queue-export.json> --companies <companies-export.json> --out-dir <applists>

Writes 145-2-decide.json (only the rows whose decision or reason changes; the body is what POST /research/candidates/:id/decide
accepts) and 145-2-numbers.json. It changes no record and sends nothing; the lead posts the file from the Owner tab.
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
import classify_different as cd  # noqa: E402
import run_engine  # noqa: E402
from recover_people_splits import read_pages  # noqa: E402
from recover_saved import load_records  # noqa: E402
from runners.base import Rules, host_of  # noqa: E402
from runners.extract import classify_page  # noqa: E402

FIELD_KINDS = ("phone", "address", "city", "state", "country", "website", "facebook", "instagram")
PLACEHOLDER = ("", "not verified")
TITLE_DIFF = re.compile(r"^found title (?P<title>.*) for (?P<name>.*); on file (?P<cur>.*)$", re.S)
TITLE_BLANK = re.compile(r"^title found for (?P<name>.*), blank on file$", re.S)


def blank(v) -> bool:
    return str(v or "").strip().lower() in PLACEHOLDER


def split_title(value: str) -> tuple[str, str]:
    cut = value.find(" — ")
    return (value.strip(), "") if cut < 0 else (value[:cut].strip(), value[cut + 3:].strip())


def verdict(decision: str, reason: str, rule: str) -> dict:
    return {"decision": decision, "reason": reason, "rule": rule}


def person_ops(rows: list[dict]) -> tuple[list[dict], list]:
    """The bridge calls for the name, person and title rows, and for each row how to read its answer."""
    roles: dict = {}
    for r in rows:  # a person's role = the title printed for the same name on the same company's own pages
        if r["kind"] == "person_title":
            name, title = split_title(r["value"])
            if title:
                roles.setdefault((r["company_id"], name.lower(), r["source_type"]), title)
    ops, index = [], []
    for r in rows:
        if r["kind"] == "company_name":
            ops.append({"fn": "nameQuestion", "args": [r["value"], r.get("company")]})
        elif r["kind"] == "person_name":
            ops.append({"fn": "personQuestion", "args": [{"name": r["value"], "role": roles.get((r["company_id"], r["value"].strip().lower(), r["source_type"]), ""),
                                                          "sourceType": r["source_type"]}]})
        elif r["kind"] == "person_title":
            name, title = split_title(r["value"])
            reason = r.get("reason") or ""
            diff, empty = TITLE_DIFF.match(reason), TITLE_BLANK.match(reason)
            ops.append({"fn": "titleQuestion", "args": [{"name": name, "title": title, "onFile": bool(diff or empty), "titleOnFile": diff.group("cur") if diff else "",
                                                         "sourceType": r["source_type"]}]})
        else:
            continue
        index.append(r["id"])
    return ops, index


def find_page(pages: list, kind: str, value: str, source_url: str):
    """The saved page that prints the value; the page of the row's own source first."""
    host = host_of(source_url or "")
    hits = [p for p in pages if cd.printed_line(p.text, kind, value)[0] >= 0]
    return next((p for p in hits if host and host_of(p.url) == host), hits[0] if hits else None)


def field_verdict(row: dict, company_file: dict | None, loaded, rules: Rules, root: str) -> dict | None:
    """R2 for one row. None = the row stays exactly as it is."""
    kind, value, on_file = row["kind"], str(row["value"]), row.get("on_file")
    if blank(on_file):
        return None
    if rules.one("sameFieldValue", kind, value, on_file):
        return verdict("applied", "confirms the value on file", "field:A")
    if kind == "phone" and company_file and any(rules.one("sameFieldValue", "phone", value, p) for p in company_file.get("other_phones") or []):
        return verdict("applied", "additional value; stored in other_phones", "field:B-stored")
    if loaded is None:
        return None
    company, pages, own_pages = loaded
    page = find_page(pages, kind, value, row.get("source_url") or "")
    if page is None:
        return None
    shaped = {"company_id": row["company_id"], "name": row.get("company"), "field": kind, "value": value, "value_on_file": str(on_file), "source_url": row.get("source_url") or "",
              "source_type": row["source_type"], "evidence_file": os.path.relpath(page.evidence_file, root), "score": row.get("score") or 0, "reason": ""}
    got = cd.classify(shaped, company, pages, own_pages, rules, root)
    cls = got["class"]
    if cls == "A":
        return verdict("applied", "confirms the value on file", "field:A")
    if cls == "D":
        return verdict("rejected", got["why"][:1500], "field:D")
    if cls == "B":
        if kind == "phone" and got.get("label") == "fax":
            return verdict("rejected", "a fax number, printed beside the phone on file: never a phone", "field:B-fax")
        what = "second number" if kind == "phone" else f"second {kind}"
        return verdict("queued", f"{what}, not yet stored: found {value}; on file {on_file}"[:1500], "field:B-not-stored")
    return None


def decide(rows: list[dict], companies: dict, records: dict, evidence: str, rules: Rules) -> list[dict]:
    """Every row with its verdict (or None when it stays as it is)."""
    out: dict = {}
    ops, index = person_ops(rows)
    for rid, got in zip(index, rules.many(ops)):
        out[rid] = got
    cache: dict = {}
    for r in rows:
        if r["kind"] not in FIELD_KINDS:
            continue
        cid = r["company_id"]
        if cid not in cache:
            folder = os.path.join(evidence, cid or "-")
            cache[cid] = None
            if cid in records and os.path.isdir(folder):
                company = run_engine.prepare(records[cid], rules)
                pages = read_pages(folder)
                cache[cid] = (company, pages, [p for p in pages if classify_page(p, company, company["_own_hosts"]) in ("own_site", "own_social")])
        out[r["id"]] = field_verdict(r, companies.get(cid), cache[cid], rules, evidence)
    decided = [{**r, "verdict": out.get(r["id"])} for r in rows]
    return asked_once(decided, companies, rules)


def still_queued(r: dict) -> bool:
    return not r["verdict"] or r["verdict"]["decision"] == "queued"


def asked_once(decided: list[dict], companies: dict, rules: Rules) -> list[dict]:
    """One question, one row. Three cases are not a second question:
      - the title row of a person whose "add this person?" row is already in the queue (the role is in that row's reason);
      - the same value for the same field of the same company, found a second time;
      - a value for a company that is archived: nothing can be written to it until it is put back."""
    people = {(r["company_id"], r["value"].strip().lower()) for r in decided
              if r["kind"] == "person_name" and r["verdict"] and r["verdict"]["rule"] == "person:with-role"}
    seen: dict = collections.defaultdict(list)
    for r in sorted(decided, key=lambda x: (x.get("found_at") or "", x["id"])):
        if not still_queued(r):
            continue
        if r["kind"] == "person_title" and r["verdict"] and r["verdict"]["rule"] == "person:with-role" and (r["company_id"], split_title(r["value"])[0].lower()) in people:
            r["verdict"] = verdict("rejected", "asked once: the question 'add this person?' for this name is in the person row, with this role", "once:title-of-person-row")
            continue
        if companies and r["company_id"] not in companies and "archived" in (r.get("reason") or ""):
            r["verdict"] = verdict("rejected", "the company is archived: nothing can be written until it is put back", "once:archived-company")
            continue
        key = (r["company_id"], r["kind"])
        kind = r["kind"] if r["kind"] in FIELD_KINDS else "company_name"
        if any(rules.one("sameFieldValue", kind, r["value"], v) for v in seen[key]):
            r["verdict"] = verdict("rejected", "asked once: the same value is already in the queue for this company", "once:same-value")
            continue
        seen[key].append(r["value"])
    return decided


def group_of(kind: str) -> str:
    return {"company_name": "company_name", "person_name": "person", "person_title": "title", "phone": "phone", "address": "address"}.get(kind, "other")


def decide_file(decided: list[dict]) -> list[dict]:
    """Only the rows whose decision or reason changes. A decision that is not a rejection is ledger only: it writes no profile field."""
    body = []
    for r in decided:
        v = r["verdict"]
        if not v or (v["decision"] == "queued" and v["reason"] == (r.get("reason") or "")):
            continue
        row = {"id": r["id"], "decision": v["decision"], "reason": v["reason"]}
        if v["decision"] != "rejected":
            row["ledger_only"] = True
        body.append(row)
    return body


def numbers(decided: list[dict], body: list[dict]) -> dict:
    after = {b["id"]: b["decision"] for b in body}
    before = collections.Counter(group_of(r["kind"]) for r in decided)
    still = collections.Counter(group_of(r["kind"]) for r in decided if after.get(r["id"], "queued") == "queued")
    return {"before": len(decided), "before_by_kind": dict(before), "queued_after": sum(still.values()), "queued_after_by_kind": dict(still),
            "rejected": sum(d == "rejected" for d in after.values()), "confirmed": sum(d == "applied" for d in after.values()),
            "reason_reworded": sum(d == "queued" for d in after.values()), "decide_file_rows": len(body),
            "by_rule": dict(collections.Counter(r["verdict"]["rule"] if r["verdict"] else "unchanged" for r in decided).most_common())}


def main(argv=None) -> int:
    home = os.path.expanduser("~/Downloads/_claude-work/applists")
    ap = argparse.ArgumentParser(description="Decide the queued ledger rows by rule. Saved pages only; nothing sent, nothing changed.")
    ap.add_argument("--queue", default=os.path.join(home, "queue-export.json"))
    ap.add_argument("--companies", default=os.path.join(home, "companies-export.json"))
    ap.add_argument("--evidence", default=os.path.join(home, "evidence"))
    ap.add_argument("--status-final", default=os.path.join(home, "leaked-status-final.json"))
    ap.add_argument("--status-old", default=os.path.join(home, "leaked-status-12-13.json"))
    ap.add_argument("--audit-view", default=os.path.join(home, "audit-view.json"))
    ap.add_argument("--out-dir", required=True)
    a = ap.parse_args(argv)
    load = lambda p: (lambda d: d["rows"] if isinstance(d, dict) else d)(json.load(open(p, encoding="utf-8")))
    rows = load(a.queue)
    companies = {c["id"]: c for c in load(a.companies)} if os.path.isfile(a.companies) else {}
    records, _ = load_records(a.status_final, a.status_old, a.audit_view)
    decided = decide(rows, companies, records, a.evidence, Rules())
    body = decide_file(decided)
    n = numbers(decided, body)
    os.makedirs(a.out_dir, exist_ok=True)
    for name, data in (("145-2-decide.json", body), ("145-2-numbers.json", n), ("145-2-all-rows.json", decided)):
        json.dump(data, open(os.path.join(a.out_dir, name), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(json.dumps(n, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
