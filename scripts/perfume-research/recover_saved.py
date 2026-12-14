#!/usr/bin/env python3
"""CONTACT MATCH ENGINE — recovery run (ROUND 137.2): re-read every SAVED evidence page with the engine. $0.

No page is fetched, no search is made, nothing is sent anywhere. For every company folder under the evidence root it
builds the company record from the status files, runs the extractor and scoreCandidate() over every saved page in the
folder, and keeps each candidate with its decision and reason.

  python3 scripts/perfume-research/recover_saved.py --out-dir ~/Downloads/_claude-work/applists

Writes (in --out-dir):
  137-2.json             one row per company with at least one decision=apply value for a field that is BLANK on file
                         (same row format as the coder research files, so check_evidence.py and the applier read it)
  137-2-queue.json       decision=queue candidates, for the owner's "Needs your eye" tab
  137-2-candidates.json  every candidate with its decision and reason
  137-2-numbers.json     the counts

One value per field goes to 137-2.json: the best-scored one. Any other value the engine would also have applied for the
same field goes to the queue ("more than one value found — the owner picks"), never to the apply file.
"""
from __future__ import annotations

import argparse
import collections
import concurrent.futures
import glob
import json
import os
import re
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import run_engine  # noqa: E402
from runners.base import EVIDENCE_SOURCES, Rules, finish, host_of, now, read_page  # noqa: E402
from runners.extract import classify_page, facts, name_printed  # noqa: E402
from runners.own_site import is_contact_page  # noqa: E402

FIELDS = ("phone", "address", "website", "facebook", "instagram")
UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
# The judge (tools/check_evidence.py) passes a street only in these forms; any other form goes to the owner's queue.
JUDGE_STREET = re.compile(r"^\d|^(calle|av|avenida|carrera|cra|rua)\b", re.I)
SEAT_OF_FILE = re.compile(r"^13\d-(\d)b?\.json$")


def load_records(status_final: str | None, status_old: str | None, audit_view: str | None) -> tuple[dict, dict]:
    """company id -> record, and company id -> which file it came from. The newest file that holds the company wins."""
    records: dict = {}
    source: dict = {}
    if audit_view and os.path.isfile(audit_view):
        by: dict = collections.defaultdict(list)
        for x in json.load(open(audit_view)):
            if x.get("company_id"):
                by[x["company_id"]].append(x)
        for cid, rows in by.items():
            emails = list(dict.fromkeys(r["email"].lower() for r in rows if r.get("email")))
            # audit-view.json lists people, not the company's own fields: what is on file is NOT known from it.
            records[cid] = {"company_id": cid, "name": next((r.get("company") for r in rows if r.get("company")), None), "people": [{"email": e} for e in emails], "_on_file_known": False}
            source[cid] = "audit-view.json"
    if status_old and os.path.isfile(status_old):
        for r in json.load(open(status_old)):
            records[r["company_id"]] = {**{k: r.get(k) for k in ("company_id", "name", "phone", "address", "city", "state", "country", "website")},
                                        "people": [{"email": p["email"]} for p in r.get("people") or [] if p.get("email")], "_on_file_known": True,
                                        "_has_person": "person" not in (r.get("missing") or [])}
            source[r["company_id"]] = os.path.basename(status_old)
    if status_final and os.path.isfile(status_final):
        for r in json.load(open(status_final)):
            records[r["id"]] = {"company_id": r["id"], **{k: r.get(k) for k in ("name", "phone", "address", "city", "state", "country", "website")}, "_has_person": r.get("person"),
                                "people": [{"email": e} for e in r.get("emails") or []], "_on_file_known": True}
            source[r["id"]] = os.path.basename(status_final)
    for cid, rec in records.items():
        rec["_status_file"] = source[cid]
        if rec.get("name") and "@" in rec["name"]:
            rec["name"] = None  # a record named after its email has no business name yet
    return records, source


def read_folder(record: dict, folder: str, rules: Rules, words: list[str]) -> tuple[list[dict], int]:
    """Every candidate the saved pages of one company give, scored and decided. Returns (candidates, pages read)."""
    company = run_engine.prepare(record, rules)
    pages = [read_page(os.path.join(folder, n)) for n in sorted(os.listdir(folder)) if n.endswith(".txt") and not n.startswith(("mail-", "card-"))]
    pages = [p for p in pages if p.url.lower().startswith(("http://", "https://")) and not p.dead]  # a saved mail or note is not a page
    found: list[dict] = []
    for page in pages:
        source = classify_page(page, company, company["_own_hosts"])
        if source not in EVIDENCE_SOURCES:
            continue  # a directory, a people-search site, a press page: never evidence
        for c in facts(company, page, source, list(FIELDS), page_name=name_printed(page.text, company.get("name") or "")):
            c["contact_page"] = is_contact_page(page.url, words)
            found.append(c)
    kept = finish(found, rules) if found else []
    return (run_engine.decide(company, kept, rules, now()) if kept else []), len(pages)


def rel(path: str, root: str) -> str:
    return os.path.relpath(path, root)


def line_of(path: str, value: str) -> str:
    for line in read_page(path).text.split("\n"):
        if value and value in line:
            return line.strip()[:300]
    return value


def build_row(record: dict, cands: list[dict], root: str) -> tuple[dict | None, list[dict]]:
    """The apply row for one company (fields blank on file only) and the candidates that go to the owner's queue."""
    queue = [c for c in cands if c["decision"] == "queued"]
    applied = [c for c in cands if c["decision"] == "applied" and not c.get("confirms")]  # a confirmation fills nothing
    row: dict = {"company_id": record["company_id"], "name": record.get("name"), "status": "data", "found_by": "engine", "engine": {}}
    key = lambda c: (-c["score"], not c.get("contact_page"), c["evidence_file"])
    for field in FIELDS:
        mine = sorted([c for c in applied if c["kind"] == field], key=key)
        if not mine:
            continue
        best = mine[0]
        same = (lambda a, b: re.sub(r"\D", "", a)[-10:] == re.sub(r"\D", "", b)[-10:]) if field == "phone" else (lambda a, b: a.lower() == b.lower())
        seen = [best["value"]]
        for other in mine[1:]:
            if not any(same(other["value"], v) for v in seen):
                seen.append(other["value"])
                queue.append({**other, "decision": "queued", "reason": f"more than one {field} found — the owner picks (the engine chose {best['value']!r}); was: {other['reason']}"})
        if not record.get("_on_file_known"):
            queue.append({**best, "decision": "queued", "reason": f"what is on file is not known for this company (not in the status file); was: {best['reason']}"})
            continue
        if field == "address" and not JUDGE_STREET.search(best["value"]):
            queue.append({**best, "decision": "queued", "reason": f"street form the judge does not accept (does not start with a number); was: {best['reason']}"})
            continue
        ev = rel(best["evidence_file"], root)
        row["engine"][field] = {"score": best["score"], "reason": best["reason"], "source_type": best["source_type"], "source_url": best["source_url"]}
        if field == "phone":
            row["phone"] = [{"value": best["value"], "evidence_file": ev}]
        elif field == "address":
            place = best.get("place") or {}
            row["address"] = {"street": best["value"], "evidence_file": ev, "full_line_as_printed": line_of(best["evidence_file"], best["value"]),
                              **{k: place[k] for k in ("city", "state", "zip", "country") if place.get(k)}}
            for k in ("city", "state", "zip", "country"):
                row[k] = place.get(k)
        elif field == "website":
            row["website"] = "https://" + best["value"]
        else:
            row[field] = best["value"]
            row[f"{field}_evidence"] = ev
    if not row["engine"]:
        return None, queue
    used = sorted({c["source_url"] for c in applied})
    row["queries"] = [f"saved page: {u}" for u in used]
    row["urls_opened"] = used
    row["notes"] = "ROUND 137.2 recovery run: read from pages already saved; no new page opened, no search made."
    return row, queue


def queue_row(c: dict, record: dict, root: str) -> dict:
    field = run_engine.FIELD_OF_KIND.get(c["kind"])
    return {"company_id": c["company_id"], "name": record.get("name"), "field": c["kind"], "value": c["value"], "value_on_file": record.get(field) if field else None,
            "source_url": c["source_url"], "source_type": c["source_type"], "evidence_file": rel(c["evidence_file"], root), "score": c["score"], "reason": c["reason"], "found_by": "engine"}


def seat_none_rows(applists: str) -> dict:
    """company id -> seats whose research row said "none" for it (from the 13x-<seat>.json files)."""
    out: dict = collections.defaultdict(set)
    for path in sorted(glob.glob(os.path.join(applists, "13*.json"))):
        m = SEAT_OF_FILE.match(os.path.basename(path))
        if not m:
            continue
        seat = {"1": "cc1", "2": "cc2", "3": "cc3"}.get(m.group(1), "lead")
        for r in json.load(open(path)):
            if isinstance(r, dict) and r.get("company_id") and (r.get("none") or r.get("status") == "none"):
                out[r["company_id"]].add(seat)
    return out


def recover(root: str, records: dict, rules: Rules, workers: int = 8, log=print) -> dict:
    words = rules.contact_page_words()
    folders = sorted(d for d in os.listdir(root) if UUID.match(d) and os.path.isdir(os.path.join(root, d)))
    known = [d for d in folders if d in records]
    result: dict = {"folders": len(folders), "folders_without_a_record": len(folders) - len(known), "pages": 0, "candidates": [], "rows": [], "queue": [], "errors": []}

    def one(cid: str):
        return cid, read_folder(records[cid], os.path.join(root, cid), rules, words)

    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        futures = [pool.submit(one, cid) for cid in known]
        for n, fut in enumerate(concurrent.futures.as_completed(futures), 1):
            try:
                cid, (cands, pages) = fut.result()
            except Exception as e:  # one unreadable folder must not stop the run; it is counted and named
                result["errors"].append(str(e)[:200])
                continue
            result["pages"] += pages
            row, queue = build_row(records[cid], cands, root)
            result["candidates"] += [{**queue_row(c, records[cid], root), "decision": c["decision"], "confirms": bool(c.get("confirms"))} for c in cands]
            result["queue"] += [queue_row(c, records[cid], root) for c in queue]
            if row:
                result["rows"].append(row)
            if n % 100 == 0:
                log(f"{n} of {len(known)} folders read")
    for k in ("rows", "queue", "candidates"):
        result[k].sort(key=lambda r: (r["company_id"], r.get("field", ""), r.get("value", "")))
    return result


def main(argv=None) -> int:
    home = os.path.expanduser("~/Downloads/_claude-work/applists")
    ap = argparse.ArgumentParser(description="Re-read every saved evidence page with the engine. No fetch, no search, nothing sent.")
    ap.add_argument("--evidence", default=os.path.join(home, "evidence"))
    ap.add_argument("--status-final", default=os.path.join(home, "leaked-status-final.json"))
    ap.add_argument("--status-old", default=os.path.join(home, "leaked-status-12-13.json"))
    ap.add_argument("--audit-view", default=os.path.join(home, "audit-view.json"))
    ap.add_argument("--seat-files", default=home, help="folder holding the 13x-<seat>.json research files")
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--prefix", default="137-2", help="file name prefix of the outputs")
    a = ap.parse_args(argv)
    t0 = time.time()
    records, source = load_records(a.status_final, a.status_old, a.audit_view)
    res = recover(a.evidence, records, Rules(), a.workers)
    none_by = seat_none_rows(a.seat_files)
    lost = [r["company_id"] for r in res["rows"] if r["company_id"] in none_by]
    by_field = collections.Counter(f for r in res["rows"] for f in r["engine"])
    numbers = {
        "company_folders_read": res["folders"] - res["folders_without_a_record"], "company_folders_without_a_record": res["folders_without_a_record"], "pages_read": res["pages"],
        "companies_with_a_new_apply_value": len(res["rows"]), "apply_values_by_field": dict(by_field), "apply_values_total": sum(by_field.values()),
        "queue_values_total": len(res["queue"]), "lost_by_none_companies": len(lost),
        "confirmed_total": sum(1 for c in res["candidates"] if c["confirms"]), "confirmed_by_field": dict(collections.Counter(c["field"] for c in res["candidates"] if c["confirms"])),
        "different_total": sum(1 for q in res["queue"] if q["reason"].startswith("different from the value on file")),
        "different_by_field": dict(collections.Counter(q["field"] for q in res["queue"] if q["reason"].startswith("different from the value on file"))),
        "queue_by_reason": dict(collections.Counter(re.split(r"[:(—]", q["reason"])[0].strip() for q in res["queue"])),
        "lost_by_none_by_seat": {s: sum(1 for c in lost if s in none_by[c]) for s in ("cc1", "cc2", "cc3", "lead")},
        "records_from": dict(collections.Counter(source[r["company_id"]] for r in res["rows"])), "errors": res["errors"],
        "run_seconds": round(time.time() - t0), "spent_usd": 0.0,
    }
    os.makedirs(a.out_dir, exist_ok=True)
    for name, data in ((f"{a.prefix}.json", res["rows"]), (f"{a.prefix}-queue.json", res["queue"]), (f"{a.prefix}-candidates.json", res["candidates"]), (f"{a.prefix}-numbers.json", numbers)):
        with open(os.path.join(a.out_dir, name), "w") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=1)
    print(json.dumps(numbers, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
