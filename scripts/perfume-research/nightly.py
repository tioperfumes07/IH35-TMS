#!/usr/bin/env python3
"""nightly.py — the ONE nightly entry of the Contact Match Engine.

Runs run_engine.py for the companies whose researchStatus() is "not_finished", with a hard limit of $2 per night,
and writes a one-line summary (searched, applied, queued, rejected, blocked, cost) to stdout and to nightly.log.

  npm run perfume:research:nightly -- --companies <companies export> --ledger-export <status export> --queue-export <queue export> --emit <new folder>
  (without --emit the night is a dry run: one summary line, no files)

Two ways to save what the night found:
  --emit <new folder>  writes request files and a manifest with a sha256 per file; a sender posts them later under the rules in
                       sender.md (checksum, stale-decide refusal, stop on the first non-200, resume). No login is used.
  --post [--apply]     ROUND 152.3 (owner decision 12-14-2026): the engine logs in as ITSELF (engine_session.py, role
                       ResearchEngine) and sends its rows; with --apply a value scored 80 or more fills a BLANK field or adds a
                       missing person through the engine's own routes. The database holds it to blank-only; the owner's switch
                       turns it off. This file itself opens no connection and holds no secret.

It runs on the owner's Mac (the page reader is real Chrome there). Scheduling it is the owner's / lead's step.
"""
from __future__ import annotations

import argparse
import datetime
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import run_engine  # noqa: E402
import sender  # noqa: E402
from runners.base import Context, PagetextFetcher, Rules  # noqa: E402

NIGHTLY_MAX_USD = 2.0
BATCH = 500


def not_finished(companies: list[dict], state: run_engine.State, rules: Rules) -> list[dict]:
    """Companies still owed at least one method and with nothing applied yet."""
    applied: dict[str, int] = {}
    for c in run_engine.State._read(state.candidates_path):
        applied[c["company_id"]] = applied.get(c["company_id"], 0) + (c.get("decision") == "applied")
    verdicts = rules.many([{"fn": "researchStatus", "args": [state.attempts.get(c["company_id"], []), applied.get(c["company_id"], 0)]} for c in companies])
    return [c for c, v in zip(companies, verdicts) if v["status"] == "not_finished"]


def company_of(r: dict) -> dict | None:
    """One row of the lead's companies export as the engine's company record. Archived and merged companies are left out."""
    if r.get("company_id"):
        return r
    if not r.get("id") or r.get("archived_at") or r.get("merged_into_id") or r.get("name_is_email"):
        return None
    blank = lambda k: not str(r.get(k) or "").strip()
    return {"company_id": r["id"], "name": r.get("name"), "phone": r.get("phone"), "address": r.get("address"), "city": r.get("city"), "state": r.get("state"),
            "country": r.get("country"), "website": r.get("website"), "website_status": r.get("website_status"), "facebook": r.get("facebook"), "instagram": r.get("instagram"),
            "people": [{"email": e} for e in r.get("emails") or []], "missing": [k for k in ("phone", "address") if blank(k)] + ["person"]}


def read_export(path: str) -> tuple[list[dict], dict]:
    """(rows, {file, saved_at, read_at}) — the time the export was saved (what it knows) and the time this run read it."""
    p = os.path.expanduser(path)
    with open(p) as fh:
        d = json.load(fh)
    rows = d if isinstance(d, list) else d.get("rows") or d.get("items") or []
    if isinstance(d, dict) and not rows and "companies" in d:
        # ROUND 165.3: the engine's own export (GET /research/engine/export, written by engine_saved_run.py --export-only):
        # companies and people apart; a company's mailboxes are its live people's emails.
        mail: dict = {}
        for person in d.get("people") or []:
            mail.setdefault(person.get("company_id"), []).extend([e for e in [person.get("email"), *(person.get("other_emails") or [])] if e])
        rows = [{**c, "emails": mail.get(c.get("id"), [])} for c in d["companies"]]
    iso = lambda t: datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    saved = (d.get("exported_at") if isinstance(d, dict) else None) or iso(os.path.getmtime(p))
    return rows, {"file": os.path.basename(p), "saved_at": saved, "read_at": iso(datetime.datetime.now().timestamp())}


def owed(companies: list[dict], ledger_rows: list[dict] | None, state: run_engine.State, rules: Rules) -> list[dict]:
    """Companies to run tonight. With the ledger export (rows of GET /research/status): the ones it calls not_finished.
    Without it: the local run state decides, as before."""
    if ledger_rows is None:
        return not_finished(companies, state, rules)
    open_ids = {r.get("company_id") for r in ledger_rows if r.get("status") == "not_finished"}
    return [c for c in companies if c["company_id"] in open_ids]


def decisions_changed(queue_rows: list[dict], new_candidates: list[dict]) -> list[dict]:
    """A queued value of the queue export that tonight's run decided differently (same company, kind and value)."""
    tonight = {(c["company_id"], c["kind"], str(c["value"]).strip().lower()): c for c in new_candidates if c.get("decision") in ("applied", "rejected")}
    out = []
    for q in queue_rows:
        c = tonight.get((q.get("company_id"), q.get("kind"), str(q.get("value") or "").strip().lower()))
        if c and q.get("id") and not q.get("decided_at"):
            out.append({"id": q["id"], "decision": c["decision"], "reason": f"engine, night run: {c.get('reason') or ''}".strip()[:1500]})
    return out


def emit(out_dir: str, new_candidates: list[dict], new_attempts: list[dict], decisions: list[dict], queue_read_at: str | None, inputs: list[dict]) -> dict:
    """Writes the flat folder of request files and manifest.json. Sends nothing."""
    os.makedirs(out_dir, exist_ok=True)
    if os.path.exists(os.path.join(out_dir, sender.MANIFEST)):
        raise SystemExit(f"{out_dir} already holds a manifest: emit into a new, empty folder (a night's files are never mixed)")
    files = []

    def write(kind: str, n: int, body: dict, rows: int, path: str, extra: dict | None = None) -> None:
        name = f"{kind}-{n:03d}.json"
        with open(os.path.join(out_dir, name), "w") as fh:
            json.dump(body, fh, ensure_ascii=False)
        files.append({"file": name, "kind": kind, "method": "POST", "path": path, "rows": rows, "sha256": sender.sha256_of(os.path.join(out_dir, name)), **(extra or {})})

    cands = [run_engine.ledger_candidate(c) for c in new_candidates]
    atts = [run_engine.ledger_attempt(a) for a in new_attempts if a.get("outcome") == "done"]  # a blocked attempt is not an attempt row
    for n, i in enumerate(range(0, len(cands), BATCH), 1):
        write("candidates", n, {"candidates": cands[i:i + BATCH]}, len(cands[i:i + BATCH]), "/api/v1/perfume/research/candidates")
    for n, i in enumerate(range(0, len(atts), BATCH), 1):
        write("attempts", n, {"attempts": atts[i:i + BATCH]}, len(atts[i:i + BATCH]), "/api/v1/perfume/research/attempts")
    if decisions and not queue_read_at:
        raise SystemExit("a decide file needs the time the queue export was saved")
    for n, i in enumerate(range(0, len(decisions), BATCH), 1):
        part = decisions[i:i + BATCH]
        write("decide", n, {"queue_read_at": queue_read_at, "decisions": part}, len(part), "/api/v1/perfume/research/candidates/{id}/decide", {"per_row": True, "queue_read_at": queue_read_at})
    count = lambda rows, k: {v: sum(1 for r in rows if r.get(k) == v) for v in sorted({str(r.get(k)) for r in rows})}
    manifest = {"send_in_this_order": files, "inputs": inputs,
                "expected_summary_delta": {"candidates": len(cands), "by_decision": count(cands, "decision"), "attempts": len(atts), "by_method": count(atts, "method"), "decisions_changed": len(decisions)},
                "note": "nothing in this folder has been sent; see scripts/perfume-research/sender.md"}
    with open(os.path.join(out_dir, sender.MANIFEST), "w") as fh:
        json.dump(manifest, fh, indent=1, ensure_ascii=False)
    return manifest


def main(argv: list[str] | None = None, runner=None, context=None, engine_api=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--companies", required=True, help="the companies export (the lead's records file, or the engine's own company list)")
    ap.add_argument("--ledger-export", help="rows of GET /research/status saved by the lead: only its not_finished companies are run")
    ap.add_argument("--queue-export", help="rows of GET /research/candidates?decision=queued saved by the lead: needed for a decide file")
    ap.add_argument("--emit", metavar="DIR", help="write the night's request files and manifest.json into this new folder")
    ap.add_argument("--post", action="store_true", help="send the night's rows on the engine's own login")
    ap.add_argument("--apply", action="store_true", help="with --post: fill blank fields / add missing people at score >= 80")
    ap.add_argument("--api-base", default=os.environ.get("PERFUME_API_BASE", ""))
    ap.add_argument("--state-dir", default=os.path.expanduser("~/Downloads/_claude-work/research-engine"))
    ap.add_argument("--max-usd", type=float, default=NIGHTLY_MAX_USD)
    ap.add_argument("--limit", type=int, default=0, help="at most N companies (0 = all)")
    a = ap.parse_args(argv)
    if a.max_usd > NIGHTLY_MAX_USD:
        ap.error(f"the nightly limit is ${NIGHTLY_MAX_USD:.0f}; run run_engine.py by hand for a larger pass")
    if a.apply and not a.post:
        ap.error("--apply needs --post")
    if a.post and a.emit:
        ap.error("--post sends the rows itself; --emit writes them for a sender. Choose one.")
    rules, state = Rules(), run_engine.State(a.state_dir)
    rows, meta = read_export(a.companies)
    inputs = [{"input": "companies", **meta}]
    companies = [c for c in (company_of(r) for r in rows) if c]
    ledger = queue = queue_read_at = None
    if a.ledger_export:
        ledger, meta = read_export(a.ledger_export); inputs.append({"input": "ledger", **meta})
    if a.queue_export:
        queue, meta = read_export(a.queue_export); inputs.append({"input": "queue", **meta}); queue_read_at = meta["saved_at"]
    todo = owed(companies, ledger, state, rules)
    todo = todo[:a.limit] if a.limit else todo
    key = os.environ.get("EXA_API_KEY")
    ctx = context or Context(fetcher=PagetextFetcher(), search=run_engine.ExaSearch(key) if key else None, rules=rules, max_usd=a.max_usd)
    before_c, before_a = len(run_engine.State._read(state.candidates_path)), len(run_engine.State._read(state.attempts_path))
    api = (engine_api or run_engine.engine_api)(a.api_base, ap.error) if a.post else None   # without --post nothing is sent: api is None
    s = (runner or run_engine.run)(todo, ctx, state, api=api, apply=bool(a.post and a.apply), log=lambda *_: None)
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
    line = f"{stamp} nightly {'EMIT' if a.emit else 'POST' + (' APPLY' if a.apply else '') if a.post else 'DRY RUN'} companies={s['companies']} of {len(todo)} not finished · {run_engine.summary_line(s)}"
    if a.emit:
        new_c, new_a = run_engine.State._read(state.candidates_path)[before_c:], run_engine.State._read(state.attempts_path)[before_a:]
        m = emit(os.path.expanduser(a.emit), new_c, new_a, decisions_changed(queue or [], new_c), queue_read_at, inputs)
        line += f" · files={len(m['send_in_this_order'])} candidates={m['expected_summary_delta']['candidates']} attempts={m['expected_summary_delta']['attempts']} decide={m['expected_summary_delta']['decisions_changed']}"
    with open(os.path.join(a.state_dir, "nightly.log"), "a") as fh:
        fh.write(line + "\n")
    print(line)
    return 0


if __name__ == "__main__":
    sys.exit(main())
