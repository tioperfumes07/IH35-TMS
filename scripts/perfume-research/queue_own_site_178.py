#!/usr/bin/env python3
"""ROUND 178.2 — queue the own-site crawler's candidates in the research ledger, through the engine login only.

Reads the candidates file own_site_crawler_178.py wrote, refuses to send anything unless
scripts/verify-own-site-evidence-url-required.mjs passes on that file, then POSTs /api/v1/perfume/research/candidates in
batches of up to 500: found_by "engine", decision "queued", source_type own_site, source_url = evidence_url, evidence_file,
and the saved line as the reason. The owner decides each one; applying is fill-blank only (the engine's decide path).
ONE login; a batch is sent once — a 429 or any HTTP error stops the run (never a loop).

  PERFUME_API_BASE=... PERFUME_APP_ORIGIN=... python3 scripts/perfume-research/queue_own_site_178.py --candidates <file> [--dry-run]
"""
from __future__ import annotations

import argparse
import collections
import json
import os
import subprocess
import sys
import urllib.error

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
ROOT = os.path.dirname(os.path.dirname(HERE))
BATCH = 500
KIND = {"phone": "phone", "address": "address", "city": "city", "state": "state", "zip": "zip", "country": "country",
        "company_name": "company_name", "person_name": "person_name"}


def ledger_row(c: dict) -> dict:
    return {"company_id": c["company_id"], "kind": KIND[c["kind"]], "value": c["value"][:2000], "source_type": "own_site",
            "source_url": c["evidence_url"], "evidence_file": c.get("evidence_file"), "found_by": "engine", "decision": "queued",
            "reason": f"own site page says: {c['evidence_text']}"[:2000]}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--candidates", required=True)
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args(argv)
    g = subprocess.run(["node", os.path.join(ROOT, "scripts", "verify-own-site-evidence-url-required.mjs"), a.candidates], capture_output=True, text=True)
    print((g.stdout or g.stderr).strip().splitlines()[0])
    if g.returncode != 0:
        print(g.stderr[:2000], file=sys.stderr)
        return 2
    rows = [ledger_row(c) for c in json.load(open(a.candidates, encoding="utf-8")) if c["kind"] in KIND]
    print(json.dumps({"rows": len(rows), "by_kind": dict(collections.Counter(r["kind"] for r in rows))}))
    if a.dry_run or not rows:
        return 0
    import engine_session as es
    s = es.from_host()
    try:
        s.login()                      # ONE try
    except es.EngineLoginError as e:
        print("LOGIN", e)
        return 3
    tot = collections.Counter()
    for i in range(0, len(rows), BATCH):
        req = s._request("POST", "/api/v1/perfume/research/candidates", {"candidates": rows[i:i + BATCH]}, True)
        try:
            with s._open(req, 120) as r:
                res = json.loads(r.read().decode() or "{}")
        except urllib.error.HTTPError as e:
            print(f"STOP HTTP {e.code} at batch {i // BATCH + 1}: {e.read()[:300]!r}")      # never loop on 429
            break
        for k in ("received", "inserted", "duplicates", "confirmed"):
            tot[k] += int(res.get(k) or 0)
        tot["unknown_company"] += len(res.get("unknown_company") or [])
    print(json.dumps(dict(tot)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
