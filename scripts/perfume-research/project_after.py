#!/usr/bin/env python3
"""ROUND 170.2 — before / after: the profile states of a live export, and the same export with every JUDGED (.checked.json)
170-2 value applied in memory (emails, people, business names). Nothing is written to the app.

  python3 scripts/perfume-research/project_after.py --export <live export> [--dir <applists>] [--certain-only]
"""
from __future__ import annotations

import argparse
import collections
import copy
import glob
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from harvest_emails import live_states  # noqa: E402


def apply(export: dict, rows: list[dict], certain_only: bool = False) -> dict:
    ex = copy.deepcopy(export)
    by_id = {c["id"]: c for c in ex["companies"]}
    ok = lambda x: not certain_only or not str(x.get("confidence", "certain")).startswith("possible")
    for r in rows:
        c = by_id.get(r.get("company_id"))
        if not c:
            continue
        if r.get("company_name_found") and ok(r):
            c["name"] = r["company_name_found"]
        for e in r.get("email") or []:
            if ok(e):
                ex["people"].append({"company_id": c["id"], "email": e["value"], "name": None})
        for p in r.get("people") or []:
            if not ok(p):
                continue
            hit = next((q for q in ex["people"] if q.get("company_id") == c["id"] and (q.get("email") or "").lower() == (p.get("email") or "").lower()), None)
            if hit:
                hit["name"] = p["name"]
            else:
                ex["people"].append({"company_id": c["id"], "email": p.get("email"), "name": p["name"]})
    return ex


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--export", required=True)
    ap.add_argument("--dir", default=os.path.expanduser("~/Downloads/_claude-work/applists"))
    ap.add_argument("--certain-only", action="store_true")
    ap.add_argument("--prefix", default="172-2")
    a = ap.parse_args(argv)
    export = json.load(open(a.export, encoding="utf-8"))
    rows = [r for f in sorted(glob.glob(os.path.join(a.dir, f"{a.prefix}*.checked.json"))) for r in json.load(open(f, encoding="utf-8"))]
    before = collections.Counter(r["state"] for r in live_states(export).values())
    after = collections.Counter(r["state"] for r in live_states(apply(export, rows, a.certain_only)).values())
    print(json.dumps({"exported_at": export.get("exported_at"), "judged_rows": len(rows), "before": dict(before), "after_if_applied": dict(after)}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
