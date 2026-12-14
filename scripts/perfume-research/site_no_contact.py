#!/usr/bin/env python3
"""CONTACT MATCH ENGINE — companies with a website on file and no phone and no address: read their own sites (ROUND 140.2).

For each company the engine's own_site runner reads the home page, the contact / legal pages the home page links to, and the
Facebook / Instagram page the site links to (at most 8 pages, one page a second per host, free: tools/pagetext.py). Every
value is scored by scoreCandidate(). No search, no paid call, nothing sent to the app, no record changed.

  python3 scripts/perfume-research/site_no_contact.py --out-dir <applists> [--limit N]

Writes box-140-site-no-contact.json (the list), 140-2.json (apply rows, coder row format), 140-2-queue.json,
140-2-attempts.json (one row per company: what the site did), 140-2-site-has-no-contact.json and 140-2-numbers.json.
"""
from __future__ import annotations

import argparse
import collections
import concurrent.futures
import json
import os
import re
import sys
import tempfile
import threading

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import run_engine  # noqa: E402
from classify_different import label_of, printed_line  # noqa: E402
from recover_people_splits import MAIL_SERVICE, people_in, read_pages  # noqa: E402
from recover_saved import build_row, load_records, queue_row  # noqa: E402
from runners import own_site  # noqa: E402
from runners.base import Context, PagetextFetcher, Rules, finish, host_of, now, read_page  # noqa: E402
from runners.extract import address_in, classify_page, phones_in  # noqa: E402

BLANK = ("", "not verified", "unknown", "n/a", "none", "-")
blank = lambda v: str(v or "").strip().lower() in BLANK
digits = lambda s: re.sub(r"\D", "", s or "")


def build_list(status_final: str) -> list[dict]:
    """Live companies (not merged, not archived) with a website on file and neither a phone nor an address."""
    rows = json.load(open(status_final))
    return [{"company_id": r["id"], "name": r.get("name"), "website": r["website"], "emails": r.get("emails") or []}
            for r in rows if not r.get("merged") and not r.get("archived") and blank(r.get("phone")) and blank(r.get("address")) and not blank(r.get("website"))]


def other_phones(queue: list[dict], main_phone: str | None, pages: dict, root: str) -> list[dict]:
    """More phones the own pages print, beside the one chosen as the phone: each with its printed label. A fax is left out."""
    out, seen = [], {digits(main_phone)[-10:]} if main_phone else set()
    for c in queue:
        if c["kind"] != "phone" or "more than one phone" not in c["reason"] or digits(c["value"])[-10:] in seen:
            continue
        page = pages.get(c["evidence_file"])
        if not page:
            continue
        i, line = printed_line(page.text, "phone", c["value"])
        label, words = label_of(page.text, i, c["value"])
        if label == "fax":
            continue
        seen.add(digits(c["value"])[-10:])
        out.append({"value": c["value"], "label": label, "label_as_printed": words, "evidence_file": os.path.relpath(c["evidence_file"], root), "line_as_printed": line})
    return out


class SavedOnly:
    """A reader that opens nothing: the run is re-derived from the pages a live run already saved."""

    def __init__(self, root: str):
        self.root = root

    def fetch(self, company_id: str, url: str):
        return None


def one_company(record: dict, rules: Rules, root: str, fetcher=None, profiles: str | None = None, earlier: dict | None = None, known_people: frozenset = frozenset()) -> dict:
    cid = record["company_id"]
    if MAIL_SERVICE.search(host_of(record.get("website") or "")):
        # The "website" on file is the site of the record's mail service (tutanota.com, rogers.com): reading it would put the
        # mail company's phone on this record.
        att = {"company_id": cid, "method": own_site.METHOD, "query": record.get("website"), "result_count": 0, "at": now(), "outcome": "done",
               "note": "not read: the website on file is a mail service or internet provider, not the company's site", "found_by": "engine"}
        return {"company_id": cid, "name": record.get("name"), "website": record.get("website"), "state": "not read", "pages_read": [], "attempt": att, "row": None, "queue": [], "decided": [], "prints_contact": False}
    if earlier is not None:
        fetcher = SavedOnly(root)
    profile = os.path.join(profiles, f"reader-{threading.get_ident()}") if profiles else None  # one Chrome profile per reader
    ctx = Context(fetcher=fetcher or PagetextFetcher(evidence_root=root, profile_dir=profile), search=None, rules=rules)
    company = run_engine.prepare(record, rules)
    cands, att = own_site.run(company, ctx)
    kept = finish(cands, rules) if cands else []
    decided = run_engine.decide(company, kept, rules, att["at"]) if kept else []
    state = ctx.site_state.get(cid, {"state": "not read", "pages": []})
    folder = os.path.join(root, cid)
    pages = read_pages(folder) if os.path.isdir(folder) else []
    if earlier is not None:  # what the live run saw: its state, its pages, its attempt row
        was = earlier[cid]
        state, att = {"state": was["state"], "pages": was["pages_read"]}, {**att, **{k: was[k] for k in ("outcome", "note", "at")}}
        by_url = {p.url.rstrip("/"): p for p in pages}
        homes = [by_url[u.rstrip("/")] for u in state["pages"][:1] if u.rstrip("/") in by_url]
        if state["state"] == "ok" and homes and own_site.page_state(homes[0]) != "ok":
            state = {"state": own_site.page_state(homes[0]), "pages": []}  # a hosting default page or a notice, not the company's site
            att["note"] = f"{state['state']}: the home page is a hosting default page or a notice, not the company's site"
            decided = []
        elif state["state"] != "ok":
            decided = []  # nothing is taken for a site that did not answer in this run
    own = [p for p in pages if p.url in state["pages"] or classify_page(p, company, company["_own_hosts"]) in ("own_site", "own_social")]
    row, queue = build_row(record, decided, root)
    extra = other_phones(queue, (row or {}).get("phone", [{}])[0].get("value") if row and row.get("phone") else None, {p.evidence_file: p for p in own}, root)
    people: dict = {}
    if not record.get("_has_person"):
        for p in own:
            source = "own_social" if re.search(r"(facebook|instagram)\.", host_of(p.url)) else "own_site"
            for person in people_in(p, company, source, root):
                if (cid, person["name"].lower()) not in known_people:
                    people.setdefault(person["name"].lower(), person)
    if (extra or people) and not row:
        row = {"company_id": cid, "name": record.get("name"), "status": "data", "found_by": "engine", "engine": {}}
    if row:
        if extra:
            row["other_phones"] = extra
        if people:
            row["people"] = sorted(people.values(), key=lambda p: p["name"])
        row["queries"] = [f"pagetext: {u}" for u in state["pages"]] or row.get("queries", [])
        row["urls_opened"] = state["pages"] or row.get("urls_opened", [])
        row["notes"] = "ROUND 140.2: the company's own site read by the engine (home page, the pages it links to, its linked social page). No search."
    prints_contact = any(phones_in(p.text) or address_in(p.text) for p in own)
    return {"company_id": cid, "name": record.get("name"), "website": record.get("website"), "state": state["state"], "pages_read": state["pages"], "attempt": {**att, "found_by": "engine"},
            "row": row, "queue": [queue_row(c, record, root) for c in queue], "decided": decided, "prints_contact": prints_contact}


def main(argv=None) -> int:
    home = os.path.expanduser("~/Downloads/_claude-work/applists")
    ap = argparse.ArgumentParser(description="Read the own sites of companies with a website and no phone / address. Free page reads only; nothing sent, nothing changed.")
    ap.add_argument("--status-final", default=os.path.join(home, "leaked-status-final.json"))
    ap.add_argument("--evidence", default=os.path.join(home, "evidence"))
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--only", help="JSON file with a list of company ids (or rows with company_id): read only these")
    ap.add_argument("--reuse-attempts", help="140-2-attempts.json of a live run: open nothing, re-derive the files from the pages that run saved")
    ap.add_argument("--known-people", nargs="*", default=[], help="earlier people files; a person already in one is not listed again")
    ap.add_argument("--profiles", help="folder for the readers' Chrome profiles (default: a new temp folder)")
    ap.add_argument("--workers", type=int, default=8, help="companies read at the same time (each company's own pages are read one after another)")
    a = ap.parse_args(argv)
    rules = Rules()
    box = build_list(a.status_final)
    os.makedirs(a.out_dir, exist_ok=True)
    with open(os.path.join(a.out_dir, "box-140-site-no-contact.json"), "w") as fh:
        json.dump(box, fh, ensure_ascii=False, indent=1)
    print(f"list={len(box)}", flush=True)
    records, _ = load_records(a.status_final, None, None)
    only = {x["company_id"] if isinstance(x, dict) else x for x in json.load(open(a.only))} if a.only else None
    todo = [records[b["company_id"]] for b in box if only is None or b["company_id"] in only][: a.limit or None]
    for r in todo:
        for k in ("phone", "address", "city", "state", "country"):
            if blank(r.get(k)):
                r[k] = None  # "Not verified" is a blank field, not a value
    earlier = {x["company_id"]: x for x in json.load(open(a.reuse_attempts))} if a.reuse_attempts else None
    known = frozenset((r["company_id"], p["name"].lower()) for f in a.known_people for r in json.load(open(f)) for p in r.get("people") or [])
    results, errors = [], []
    profiles = a.profiles or tempfile.mkdtemp(prefix="pagetext-profiles-")
    with concurrent.futures.ThreadPoolExecutor(max_workers=a.workers) as pool:
        futures = {pool.submit(one_company, r, rules, a.evidence, None, profiles, earlier, known): r for r in todo}
        for n, fut in enumerate(concurrent.futures.as_completed(futures), 1):
            try:
                results.append(fut.result())
            except Exception as e:  # one company must not stop the run; it is counted and named
                errors.append({"company_id": futures[fut]["company_id"], "error": str(e)[:200]})
            if n % 20 == 0:
                print(f"{n} of {len(todo)} companies read", flush=True)
    results.sort(key=lambda r: r["company_id"])
    rows = [r["row"] for r in results if r["row"]]
    by_field: collections.Counter = collections.Counter()
    for row in rows:
        for k in ("phone", "address", "city", "state", "zip", "country", "facebook", "instagram"):
            by_field[k] += bool(row.get(k))
        by_field["other_phones"] += len(row.get("other_phones") or [])
        by_field["people"] += len(row.get("people") or [])
    states = collections.Counter(r["state"] for r in results)
    silent = [{"company_id": r["company_id"], "name": r["name"], "website": r["website"], "pages_read": r["pages_read"]} for r in results if r["state"] == "ok" and not r["prints_contact"]]
    apply_rows = [row for row in rows if row.get("engine")]
    numbers = {"list": len(box), "companies_run": len(todo), "sites_read": states["ok"], "dead": states["dead"], "parked": states["parked"], "blocked": states["blocked"],
               "login_wall": states["login wall"], "not_read": states["not read"], "pages_read": sum(len(r["pages_read"]) for r in results),
               "companies_with_an_apply_value": len(apply_rows), "apply_values": sum(by_field[k] for k in ("phone", "address", "facebook", "instagram")),
               "values_by_field": dict(by_field), "queue_values": sum(len(r["queue"]) for r in results), "site_has_no_contact": len(silent), "errors": errors, "spent_usd": 0.0, "at": now()}
    files = {"140-2.json": rows, "140-2-queue.json": [q for r in results for q in r["queue"]], "140-2-site-has-no-contact.json": silent, "140-2-numbers.json": numbers,
             "140-2-attempts.json": [{"company_id": r["company_id"], "name": r["name"], "website": r["website"], "state": r["state"], "pages_read": r["pages_read"], **{k: r["attempt"][k] for k in ("method", "outcome", "note", "result_count", "at", "found_by")}} for r in results]}
    for name, data in files.items():
        with open(os.path.join(a.out_dir, name), "w") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=1)
    print(json.dumps(numbers, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
