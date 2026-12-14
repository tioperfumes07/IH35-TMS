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
  4. judged batch files       -> --batch-files: rows in the round-file format that passed the judge (check_evidence.py) — phone,
                                 address, website, people, each naming its evidence file. Read again here, never trusted: the
                                 value must be in its file and the rules score it like any other candidate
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


def digits(v) -> str:
    """The last 10 digits of a number: the same number written two ways is one number."""
    return re.sub(r"\D", "", str(v or ""))[-10:]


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
    return score_people(company, found, rules)


def score_people(company: dict, found: list[dict], rules: Rules) -> list[dict]:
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


def page_of(root: str, rel: str, company: dict):
    """(page, source type, sender) of one evidence file named by a judged row; None when the file is not on disk or is not evidence."""
    path = os.path.join(root, rel or "")
    if not rel or not os.path.isfile(path):
        return None
    if MAIL_FILE.match(os.path.basename(path)):
        page, sender = mail_page(path)
        return page, "owner_mail", sender
    page = read_page(path)
    source = recover_saved.classify_page(page, company, company["_own_hosts"])
    return (page, source, None) if source in recover_saved.EVIDENCE_SOURCES else None


def batch_candidates(record: dict, rows: list[dict], root: str, rules: Rules) -> tuple[list[dict], int]:
    """Candidates of the judged rows of one company. Returns (candidates, values with no usable evidence file)."""
    company = run_engine.prepare(record, rules)
    cid = company["company_id"]
    fields: list[dict] = []
    people: list[dict] = []
    no_file = 0

    def add(into: list[dict], kind: str, value, rel: str, place: dict | None = None, extra: dict | None = None):
        nonlocal no_file
        if not str(value or "").strip():
            return
        got = page_of(root, rel, company)
        if not got:
            no_file += 1
            return
        page, source, sender = got
        c = with_sender(candidate(cid, kind, str(value), source, page, place=place), sender)
        into.append({**c, **(extra or {})})

    for row in rows:
        files = [x.get("evidence_file") for x in (row.get("phone") or []) if isinstance(x, dict)] + [(row.get("address") or {}).get("evidence_file")]
        for ph in row.get("phone") or []:
            add(fields, "phone", ph.get("value"), ph.get("evidence_file"), extra={"_label": ph.get("label"), "_quoted": bool(ph.get("quoted"))})
        addr = row.get("address") or {}
        if addr.get("street"):
            place = {k: addr.get(k) for k in ("city", "state", "country") if addr.get(k)}
            add(fields, "address", addr["street"], addr.get("evidence_file"), place)
            for k in ("city", "state", "country"):
                add(fields, k, addr.get(k), addr.get("evidence_file"), place)
        if row.get("website"):
            host = re.sub(r"^https?://(www\.)?", "", str(row["website"]).strip().lower()).split("/")[0]
            rel = next((f for f in files if f and host and host in os.path.basename(f).lower()), None)
            rel = rel or next((os.path.join(cid, n) for n in sorted(os.listdir(os.path.join(root, cid))) if host and host in n.lower()), None) if os.path.isdir(os.path.join(root, cid)) else rel
            add(fields, "website", host, rel)
        for p in row.get("people") or []:
            add(people, "person_name", p.get("name"), p.get("evidence_file"))
            add(people, "person_title", p.get("title"), p.get("evidence_file"))
    kept = finish(fields, rules) if fields else []
    decided = run_engine.decide(company, kept, rules, now()) if kept else []
    return decided + score_people(company, people, rules), no_file


def one_phone(cands: list[dict], record: dict, root: str) -> list[dict]:
    """The phone field holds ONE number: the best number scored 80 or more is offered to fill-blank. The others are listed and stay
    queued for the owner — the engine has no route that writes other_phones. Returns the listed extras."""
    extras: list[dict] = []
    first = None
    rank = lambda c: (bool(c.get("_quoted")), c.get("_label") not in ("office", None), -c["score"])  # noqa: E731
    for c in sorted((c for c in cands if c["kind"] == "phone" and c["decision"] == "applied" and not c.get("confirms")), key=rank):
        if first is None:
            first = c
        elif digits(c["value"]) == digits(first["value"]):
            c["decision"], c["reason"] = "rejected", "the same number as the one offered for the phone field"
        else:
            c["decision"], c["reason"] = "queued", f"extra number (score {c['score']}): the phone field takes one; the engine has no route that writes other_phones"
            extras.append({"company_id": record["company_id"], "name": record.get("name"), "value": c["value"], "label": c.get("_label"), "score": c["score"],
                           "evidence_file": os.path.relpath(c["evidence_file"], root)})
    return extras


def merged(cands: list[dict]) -> list[dict]:
    """One candidate per (kind, value, source url): the saved-evidence read and a judged row often name the same fact."""
    seen: dict = {}
    for c in cands:
        seen.setdefault((c["kind"], c["value"].strip(), c.get("source_url") or ""), c)
    return list(seen.values())


def collect(companies: list[dict], records: dict, sig_rows: dict, root: str, rules: Rules, log=print, batch_rows: dict | None = None, extras: list | None = None) -> tuple[dict, dict]:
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
        if batch_rows and batch_rows.get(cid):
            got, no_file = batch_candidates(rec, batch_rows[cid], root, rules)
            n["judged_values_read"] += len(got)
            n["judged_values_without_a_usable_evidence_file"] += no_file
            cands = got + cands  # the judged row first: it carries the number's label
        cands = merged(cands)
        more = one_phone(cands, rec, root)
        if extras is not None:
            extras += more
        for c in cands:
            c["found_by"] = run_engine.ACTOR
        if cands:
            by_company[cid] = cands
        if i % 100 == 0:
            log(f"{i} of {len(companies)} companies read")
    return by_company, dict(n)


def tally(by_company: dict) -> dict:
    t: dict = {"candidates": 0, "by_decision": collections.Counter(), "apply_by_kind": collections.Counter(), "by_source": collections.Counter(), "by_field": {}, "companies_with_a_candidate": len(by_company)}
    for cands in by_company.values():
        for c in cands:
            t["candidates"] += 1
            t["by_decision"]["confirms" if c.get("confirms") else c["decision"]] += 1
            t["by_source"][c["source_type"]] += 1
            t["by_field"].setdefault(c["kind"], collections.Counter())["already on file" if c.get("confirms") else {"applied": "to write"}.get(c["decision"], c["decision"])] += 1
            if c["decision"] == "applied" and not c.get("confirms"):
                t["apply_by_kind"][c["kind"]] += 1
    t["by_field"] = {k: dict(v) for k, v in sorted(t["by_field"].items())}
    # A field is filled once: two values scored 80 or more for one blank field are one write, the second stays queued by the app.
    fields = collections.Counter(k for k, in {(cid, c["kind"]) for cid, cs in by_company.items() for c in cs if c["decision"] == "applied" and not c.get("confirms") and c["kind"] != "person_name"} and
                                 [(kind,) for (_cid, kind) in {(cid, c["kind"]) for cid, cs in by_company.items() for c in cs if c["decision"] == "applied" and not c.get("confirms") and c["kind"] != "person_name"}])
    t["fields_to_fill"] = dict(sorted(fields.items()))
    t["people_to_add"] = len({(cid, c["value"].strip().lower()) for cid, cs in by_company.items() for c in cs if c["decision"] == "applied" and c["kind"] == "person_name"})
    return {k: (dict(v) if isinstance(v, collections.Counter) else v) for k, v in t.items()}


def fresh_export(api, sleep=time.sleep) -> dict:
    """Everything on file now, through the engine's own read (GET .../research/engine/export, 500 companies a page)."""
    companies: list[dict] = []
    people: list[dict] = []
    after = None
    while True:
        page = api.call("GET", "/api/v1/perfume/research/engine/export?limit=500" + (f"&after={after}" if after else ""))
        companies += page.get("companies") or []
        people += page.get("people") or []
        after = page.get("next_after")
        if not after:
            return {"exported_at": now(), "companies": companies, "people": people}
        sleep(0.6)


def records_from(export: dict) -> dict:
    by: dict = collections.defaultdict(list)
    for p in export["people"]:
        by[p["company_id"]].append(p)
    return {c["id"]: {**c, "people": by.get(c["id"], [])} for c in export["companies"]}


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
    ap.add_argument("--batch-files", nargs="*", default=[], help="judged rows in the round-file format (*.checked.json); globs allowed")
    ap.add_argument("--cards", default="", help="phone cards matched to a company by a signature (156-2-cards.json): the card's number as a phone row")
    ap.add_argument("--extras-out", default="", help="where the extra numbers (not written: no other_phones route) are listed")
    ap.add_argument("--evidence", default=os.path.join(HOME, "evidence"))
    ap.add_argument("--state-dir", default=os.path.expanduser("~/Downloads/_claude-work/research-engine-saved"))
    ap.add_argument("--out", required=True, help="where the numbers of this run are written (json)")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--post", action="store_true", help="send the rows to the ledger on the engine's own login")
    ap.add_argument("--apply", action="store_true", help="with --post: offer values scored 80 or more to fill-blank / add-person")
    ap.add_argument("--export-out", default="", help="with --post or --export-only: write what is on file now (the engine's read) here, and decide against it")
    ap.add_argument("--export-only", action="store_true", help="log in, write --export-out, send nothing")
    ap.add_argument("--api-base", default=os.environ.get("PERFUME_API_BASE", ""))
    a = ap.parse_args(argv)
    if a.apply and not a.post:
        ap.error("--apply needs --post")
    if a.export_only and not a.export_out:
        ap.error("--export-only needs --export-out")
    api = None
    export = None
    if a.post or a.export_only:
        api = run_engine.engine_api(a.api_base, ap.error)
        if a.export_out:
            export = fresh_export(api)
            with open(os.path.expanduser(a.export_out), "w") as fh:
                json.dump(export, fh, ensure_ascii=False)
            if a.export_only:
                print(json.dumps({"exported_at": export["exported_at"], "companies": len(export["companies"]), "people": len(export["people"])}))
                return 0
    companies = json.load(open(os.path.expanduser(a.companies)))
    companies = companies[:a.limit] if a.limit else companies
    records = records_from(export) if export else {r["id"]: r for r in json.load(open(os.path.expanduser(a.records)))}
    sig_rows: dict = collections.defaultdict(list)
    for path in a.signature_rows:
        if os.path.isfile(os.path.expanduser(path)):
            for r in json.load(open(os.path.expanduser(path))):
                sig_rows[r["company_id"]].append(r)
    batch_rows: dict = collections.defaultdict(list)
    files = sorted({f for pat in a.batch_files for f in glob.glob(os.path.expanduser(pat))})
    for path in files:
        with open(path) as fh:
            for r in json.load(fh):
                if r.get("company_id"):
                    batch_rows[r["company_id"]].append(r)
    if a.cards and os.path.isfile(os.path.expanduser(a.cards)):
        with open(os.path.expanduser(a.cards)) as fh:
            for r in json.load(fh):
                batch_rows[r["company_id"]].append({"company_id": r["company_id"], "phone": [{"value": r.get("card_phone"), "label": "phone card", "evidence_file": r.get("evidence_file")}]})
    listed = {c["id"] for c in companies}
    companies = companies + [{"id": cid, "name": (records.get(cid) or {}).get("name"), "emails": []} for cid in sorted(batch_rows) if cid not in listed and not a.limit]
    rules = Rules()
    extras: list[dict] = []
    by_company, read = collect(companies, records, sig_rows, os.path.expanduser(a.evidence), rules, batch_rows=batch_rows, extras=extras)
    read = {**read, "batch_files": len(files), "companies_in_batch_files": len(batch_rows), "companies_not_in_the_records_export": sum(1 for c in companies if c["id"] not in records),
            "extra_numbers_listed": len(extras)}
    if a.extras_out:
        with open(os.path.expanduser(a.extras_out), "w") as fh:
            json.dump(extras, fh, indent=1, ensure_ascii=False)
    numbers = {"companies": len(companies), **read, **tally(by_company), "mode": "post+apply" if a.apply else "post" if a.post else "dry run"}
    if a.post:
        numbers["on_file_from"] = "the engine's export, " + export["exported_at"] if export else os.path.basename(a.records)
        numbers["sent"] = send(by_company, api, run_engine.State(os.path.expanduser(a.state_dir)), a.apply)
    with open(os.path.expanduser(a.out), "w") as fh:
        json.dump(numbers, fh, indent=1, ensure_ascii=False)
    print(json.dumps(numbers, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
