#!/usr/bin/env python3
"""CONTACT MATCH ENGINE — run over SAVED evidence only, on the engine's own login (ROUND 152.3, first real run). $0.

No page is fetched and no search is made. For each company in --companies it reads what is already on disk in its evidence
folder and nothing else:
  1. saved web pages          -> recover_saved.read_folder(): the engine's extractor + scoreCandidate()
  2. saved signature lines    -> files named NN-owner-mail-<date>.txt, written by mail_signatures.py (ROUND 150.2): phone and
                                 address with the same extractor, source owner_mail; the sender's address in the file's second
                                 line is the identity link to the record
  3. named people             -> the judge-checked rows of mail_signatures.py (--signature-rows): a name (and title) that is
                                 literally in a saved signature file
Every candidate is kept only if its value is in its evidence file (finish()). Score 80 or more = apply, 50-79 = queued, under 50 =
rejected (the rules module decides).

Without --post it is a dry run: counts only. With --post the rows go to the ledger as the engine (found_by "engine"); with
--post --apply a value scored 80 or more is offered to the engine's routes, which fill a BLANK field or add a MISSING person and
refuse anything else. The app, not this file, decides what is blank: the records export may be hours old.

  python3 scripts/perfume-research/engine_saved_run.py --companies <real-incomplete.json> --out <numbers.json> [--post --apply]
"""
from __future__ import annotations

import argparse
import collections
import glob
import json
import os
import re
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import recover_saved  # noqa: E402
import run_engine  # noqa: E402
from runners.base import Rules, candidate, finish, now, read_page  # noqa: E402
from runners.extract import facts  # noqa: E402

HOME = os.path.expanduser("~/Downloads/_claude-work/applists")
MAIL_FILE = re.compile(r"^\d+-owner-mail-.*\.txt$")
SENDER = re.compile(r"\bSENDER:\s*(\S+@\S+)")
WRITE_PAUSE = 1.1  # seconds between write calls: the engine's routes allow 60 a minute


def record_of(row: dict, records: dict) -> dict:
    r = records.get(row["id"]) or {}
    emails = list(dict.fromkeys([e.lower() for e in (row.get("emails") or [])] + [p["email"].lower() for p in r.get("people") or [] if p.get("email")]))
    rec = {"company_id": row["id"], "name": r.get("name") or row.get("name"), "people": [{"email": e} for e in emails], "_on_file_known": bool(r)}
    for k in ("phone", "address", "city", "state", "country", "website", "facebook", "instagram"):
        rec[k] = r.get(k) or None
    if rec["name"] and "@" in rec["name"]:
        rec["name"] = None
    return rec


def mail_page(path: str):
    """A saved signature file as a page. Its source url names the file, so two people's signatures are never taken for one page."""
    page = read_page(path)
    page.url = "owner-mail:" + os.path.basename(path)
    with open(path, errors="ignore") as fh:
        head = fh.read(600)
    m = SENDER.search(head)
    return page, (m.group(1).lower().rstrip(".,;") if m else None)


def with_sender(c: dict, sender: str | None) -> dict:
    if sender and sender not in (c.get("page_emails") or []):
        c["page_emails"] = [sender, *(c.get("page_emails") or [])]  # the message was sent from this address: line 2 of the file
    return c


def mail_candidates(record: dict, folder: str, rules: Rules) -> list[dict]:
    company = run_engine.prepare(record, rules)
    found: list[dict] = []
    for name in sorted(os.listdir(folder)):
        if not MAIL_FILE.match(name):
            continue
        page, sender = mail_page(os.path.join(folder, name))
        found += [with_sender(c, sender) for c in facts(company, page, "owner_mail", ["phone", "address"])]
    kept = finish(found, rules) if found else []
    return run_engine.decide(company, kept, rules, now()) if kept else []


def people_candidates(record: dict, rows: list[dict], root: str, rules: Rules) -> list[dict]:
    """person_name / person_title from the checked signature rows; scored by the rules; no profile field, so decide() is not used."""
    company = run_engine.prepare(record, rules)
    found: list[dict] = []
    for row in rows:
        for p in row.get("people") or []:
            path = os.path.join(root, p.get("evidence_file") or "")
            if not p.get("name") or not os.path.isfile(path):
                continue
            page, sender = mail_page(path)
            found.append(with_sender(candidate(company["company_id"], "person_name", p["name"], "owner_mail", page), sender or (p.get("email") or "").lower() or None))
            if p.get("title"):
                found.append(with_sender(candidate(company["company_id"], "person_title", p["title"], "owner_mail", page), sender or (p.get("email") or "").lower() or None))
    kept = finish(found, rules) if found else []
    if not kept:
        return []
    rec = run_engine.rule_record(company)
    scores = rules.many([{"fn": "scoreCandidate", "args": [rec, run_engine.rule_candidate(c, company)]} for c in kept])
    at = now()
    for c, sc in zip(kept, scores):
        c["score"], c["decision"], c["reason"] = sc["score"], run_engine.DECISION[sc["decision"]], f"signature of the sender's own message ({sc['reason']})"
        c["found_by"], c["decided_by"], c["decided_at"] = run_engine.ACTOR, run_engine.ACTOR, at
        if c["kind"] == "person_title" and c["decision"] == "applied":
            c["decision"] = "queued"  # a title is written only together with its person (add-person), never on its own
            c["reason"] = "title of a person found in the same signature; written when that person is added"
    return kept


def collect(companies: list[dict], records: dict, sig_rows: dict, root: str, rules: Rules, log=print) -> tuple[dict, dict]:
    words = rules.contact_page_words()
    by_company: dict = {}
    n = collections.Counter()
    for i, row in enumerate(companies, 1):
        cid = row["id"]
        folder = os.path.join(root, cid)
        rec = record_of(row, records)
        cands: list[dict] = []
        if os.path.isdir(folder):
            n["with_folder"] += 1
            try:
                web, pages = recover_saved.read_folder(rec, folder, rules, words)
                cands += web
                n["web_pages"] += pages
                mail = mail_candidates(rec, folder, rules)
                cands += mail
                n["signature_files"] += sum(1 for f in os.listdir(folder) if MAIL_FILE.match(f))
            except Exception as e:  # one unreadable folder must not stop the run; it is counted and named
                n["folders_failed"] += 1
                log(f"{cid}: folder not read: {str(e)[:160]}")
        if sig_rows.get(cid):
            cands += people_candidates(rec, sig_rows[cid], root, rules)
        for c in cands:
            c["found_by"] = run_engine.ACTOR
        if cands:
            by_company[cid] = cands
        if i % 100 == 0:
            log(f"{i} of {len(companies)} companies read")
    return by_company, dict(n)


def tally(by_company: dict) -> dict:
    t: dict = {"candidates": 0, "by_decision": collections.Counter(), "apply_by_kind": collections.Counter(), "by_source": collections.Counter(), "companies_with_a_candidate": len(by_company)}
    for cands in by_company.values():
        for c in cands:
            t["candidates"] += 1
            t["by_decision"]["confirms" if c.get("confirms") else c["decision"]] += 1
            t["by_source"][c["source_type"]] += 1
            if c["decision"] == "applied" and not c.get("confirms"):
                t["apply_by_kind"][c["kind"]] += 1
    return {k: (dict(v) if isinstance(v, collections.Counter) else v) for k, v in t.items()}


def send(by_company: dict, api, state, apply: bool, sleep=time.sleep, log=print) -> dict:
    out = {"posted": 0, "filled": collections.Counter(), "people": 0, "confirmed": 0, "left_queued": 0, "companies_written": 0}
    fresh_of = {cid: state.add_candidates(cands) for cid, cands in by_company.items()}
    flat = [c for rows in fresh_of.values() for c in rows]
    for i in range(0, len(flat), 500):
        api.post_candidates(flat[i:i + 500])
        out["posted"] += len(flat[i:i + 500])
        sleep(WRITE_PAUSE)
    if not apply:
        return {**out, "filled": dict(out["filled"])}

    class Paced(type(api)):
        def write(self, route, candidate_id):
            sleep(WRITE_PAUSE)
            return super().write(route, candidate_id)
    api.__class__ = Paced
    for n, (cid, fresh) in enumerate(fresh_of.items(), 1):
        if not any(c["decision"] == "applied" for c in fresh):
            continue
        done = run_engine.apply_fresh(api, cid, fresh)
        for f, k in done["filled"].items():
            out["filled"][f] += k
        out["people"] += done["people"]
        out["confirmed"] += done["confirmed"]
        out["left_queued"] += done["left_queued"]
        out["companies_written"] += bool(done["filled"] or done["people"])
        sleep(0.6)
        if n % 50 == 0:
            log(f"{n} of {len(fresh_of)} companies sent · filled {dict(out['filled'])} · people {out['people']}")
    return {**out, "filled": dict(out["filled"])}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--companies", default=os.path.join(HOME, "real-incomplete.json"))
    ap.add_argument("--records", default=os.path.join(HOME, "146-2-companies-records.json"))
    ap.add_argument("--signature-rows", nargs="*", default=[os.path.join(HOME, "150-2.checked.json"), os.path.join(HOME, "153-2.checked.json")])
    ap.add_argument("--evidence", default=os.path.join(HOME, "evidence"))
    ap.add_argument("--state-dir", default=os.path.expanduser("~/Downloads/_claude-work/research-engine-saved"))
    ap.add_argument("--out", required=True, help="where the numbers of this run are written (json)")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--post", action="store_true", help="send the rows to the ledger on the engine's own login")
    ap.add_argument("--apply", action="store_true", help="with --post: offer values scored 80 or more to fill-blank / add-person")
    ap.add_argument("--api-base", default=os.environ.get("PERFUME_API_BASE", ""))
    a = ap.parse_args(argv)
    if a.apply and not a.post:
        ap.error("--apply needs --post")
    companies = json.load(open(os.path.expanduser(a.companies)))
    companies = companies[:a.limit] if a.limit else companies
    records = {r["id"]: r for r in json.load(open(os.path.expanduser(a.records)))}
    sig_rows: dict = collections.defaultdict(list)
    for path in a.signature_rows:
        if os.path.isfile(os.path.expanduser(path)):
            for r in json.load(open(os.path.expanduser(path))):
                sig_rows[r["company_id"]].append(r)
    rules = Rules()
    by_company, read = collect(companies, records, sig_rows, os.path.expanduser(a.evidence), rules)
    numbers = {"companies": len(companies), **read, **tally(by_company), "mode": "post+apply" if a.apply else "post" if a.post else "dry run"}
    if a.post:
        api = run_engine.engine_api(a.api_base, ap.error)
        numbers["sent"] = send(by_company, api, run_engine.State(os.path.expanduser(a.state_dir)), a.apply)
    with open(os.path.expanduser(a.out), "w") as fh:
        json.dump(numbers, fh, indent=1, ensure_ascii=False)
    print(json.dumps(numbers, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
