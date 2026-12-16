#!/usr/bin/env python3
"""L1 (ROUND 174.2) — a lane's result is how many MORE legitimate businesses the owner can mail, measured on two live engine
exports. Pages fetched and candidates queued are not progress. Writes docs/perfume/lane-results/<lane>.json with the four
numbers verify-lane-reports-mailable-delta.mjs requires, plus the two profile defects the owner tracks.

  mailable   a live company with at least one email on it or its people
  complete   READY: a real name (not an address), an email, and a named person (final_status.profile_state)

  python3 scripts/perfume-research/lane_result.py --lane 173-2 --before <export> --after <export> [--note "..."] [--projected-json '{...}']
"""
from __future__ import annotations

import argparse
import collections
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from harvest_emails import live_states  # noqa: E402


def measure(export: dict) -> dict:
    st = live_states(export)
    c = collections.Counter(v["state"] for v in st.values())
    return {"exported_at": export.get("exported_at"), "companies": len(st), "mailable": len(st) - c.get("NO EMAIL", 0),
            "complete": c.get("READY", 0), "named_after_an_email": c.get("EMAIL ONLY", 0), "email_no_named_person": c.get("EMAIL, NO NAMED PERSON", 0)}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--lane", required=True)
    ap.add_argument("--before", required=True)
    ap.add_argument("--after", required=True)
    ap.add_argument("--note", default="")
    ap.add_argument("--projected-json", default="")
    ap.add_argument("--out-dir", default=os.path.join(HERE, "..", "..", "docs", "perfume", "lane-results"))
    a = ap.parse_args(argv)
    b, f = measure(json.load(open(a.before, encoding="utf-8"))), measure(json.load(open(a.after, encoding="utf-8")))
    out = {"lane": a.lane, "mailable_before": b["mailable"], "mailable_after": f["mailable"], "complete_before": b["complete"],
           "complete_after": f["complete"], "before": b, "after": f, "note": a.note}
    if a.projected_json:
        out["projected_if_applied_not_progress"] = json.loads(a.projected_json)
    os.makedirs(a.out_dir, exist_ok=True)
    path = os.path.join(a.out_dir, f"{a.lane}.json")
    json.dump(out, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(json.dumps(out, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
