#!/usr/bin/env python3
"""L10 — sister companies are LINKED, never merged (ROUND 174.3). Sends pairs as the research engine's PROPOSALS
(POST /api/v1/perfume/research/engine/relation-proposal): the engine only proposes; the owner links (Similar names › Sister
companies to link, or the company card). Nothing is merged, moved or copied.

Input: a CSV with leaked_company_id, my_company_id, why_they_match, action. Only action = MERGE rows (the strong pairs after the
ISP/ESP exclusion) are proposed — the word MERGE in the file is the matcher's verdict; L10 turns it into a link. `review` rows wait.
One login (engine_session), serial calls; prints one JSON summary and writes a per-pair result file.

  python3 -I scripts/perfume-research/propose_sister_pairs.py --csv FILE [--out FILE] [--dry-run]
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)


def pairs_of(path: str) -> list[dict]:
    with open(path, encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))
    out, seen = [], set()
    for r in rows:
        if (r.get("action") or "").strip().upper() != "MERGE":
            continue
        a, b = r["leaked_company_id"].strip(), r["my_company_id"].strip()
        key = tuple(sorted((a, b)))
        if a == b or key in seen:
            continue
        seen.add(key)
        out.append({"company_id": a, "related_company_id": b, "kind": "sister",
                    "evidence": f"shared signal: {r['why_they_match'].strip()} — {r.get('leaked_name', '').strip()} / {r.get('my_company_name', '').strip()}"[:4000]})
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", required=True)
    ap.add_argument("--out", default=os.path.expanduser("~/Downloads/_claude-work/applists/174-3-sister-proposals.json"))
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args(argv)
    pairs = pairs_of(a.csv)
    res = []
    if not a.dry_run:
        from engine_session import EngineSession, password_from_host
        api = EngineSession(os.environ["PERFUME_API_BASE"], password_from_host(), os.environ.get("PERFUME_APP_ORIGIN", ""))
        api.login()
        for p in pairs:
            try:
                r = api.call("POST", "/api/v1/perfume/research/engine/relation-proposal", p)
                res.append({**p, "result": "proposed" if r.get("proposed") else "already on file", "id": r.get("id")})
            except Exception as e:  # noqa: BLE001 — a company merged or archived since the file was made: recorded, never retried
                res.append({**p, "result": "refused", "why": str(e)[:200]})
    summary = {"pairs": len(pairs), "proposed": sum(r["result"] == "proposed" for r in res),
               "already_on_file": sum(r["result"] == "already on file" for r in res), "refused": sum(r["result"] == "refused" for r in res),
               "dry_run": a.dry_run}
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump({"summary": summary, "rows": res or pairs}, f, indent=1, ensure_ascii=False)
    print(json.dumps(summary))
    return 0


if __name__ == "__main__":
    sys.exit(main())
