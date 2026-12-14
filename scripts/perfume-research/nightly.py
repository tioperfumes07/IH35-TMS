#!/usr/bin/env python3
"""nightly.py — the ONE nightly entry of the Contact Match Engine.

Runs run_engine.py for the companies whose researchStatus() is "not_finished", with a hard limit of $2 per night,
and writes a one-line summary (searched, applied, queued, rejected, blocked, cost) to stdout and to nightly.log.

  npm run perfume:research:nightly -- --companies ~/Downloads/_claude-work/applists/leaked-status-12-13.json
  (add --post [--apply] to write; without it the night is a dry run)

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
from runners.base import Context, PagetextFetcher, Rules  # noqa: E402

NIGHTLY_MAX_USD = 2.0


def not_finished(companies: list[dict], state: run_engine.State, rules: Rules) -> list[dict]:
    """Companies still owed at least one method and with nothing applied yet."""
    applied: dict[str, int] = {}
    for c in run_engine.State._read(state.candidates_path):
        applied[c["company_id"]] = applied.get(c["company_id"], 0) + (c.get("decision") == "applied")
    verdicts = rules.many([{"fn": "researchStatus", "args": [state.attempts.get(c["company_id"], []), applied.get(c["company_id"], 0)]} for c in companies])
    return [c for c, v in zip(companies, verdicts) if v["status"] == "not_finished"]


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--companies", required=True)
    ap.add_argument("--state-dir", default=os.path.expanduser("~/Downloads/_claude-work/research-engine"))
    ap.add_argument("--max-usd", type=float, default=NIGHTLY_MAX_USD)
    ap.add_argument("--post", action="store_true")
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--api-base", default=os.environ.get("PERFUME_API_BASE", ""))
    a = ap.parse_args(argv)
    if a.max_usd > NIGHTLY_MAX_USD:
        ap.error(f"the nightly limit is ${NIGHTLY_MAX_USD:.0f}; run run_engine.py by hand for a larger pass")
    if a.apply and not a.post:
        ap.error("--apply needs --post")
    rules, state = Rules(), run_engine.State(a.state_dir)
    with open(os.path.expanduser(a.companies)) as fh:
        todo = not_finished(json.load(fh), state, rules)
    key = os.environ.get("EXA_API_KEY")
    ctx = Context(fetcher=PagetextFetcher(), search=run_engine.ExaSearch(key) if key else None, rules=rules, max_usd=a.max_usd)
    api = None
    if a.post:
        token = os.environ.get("SERVICE_TOKEN_SECRET")
        if not a.api_base or not token:
            ap.error("--post needs --api-base (or PERFUME_API_BASE) and the service token (SERVICE_TOKEN_SECRET) in the environment")
        api = run_engine.Api(a.api_base, token)
    s = run_engine.run(todo, ctx, state, api=api, apply=a.apply, log=lambda *_: None)
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
    line = f"{stamp} nightly{'' if a.post else ' DRY RUN'} companies={s['companies']} of {len(todo)} not finished · {run_engine.summary_line(s)}"
    with open(os.path.join(a.state_dir, "nightly.log"), "a") as fh:
        fh.write(line + "\n")
    print(line)
    return 0


if __name__ == "__main__":
    sys.exit(main())
