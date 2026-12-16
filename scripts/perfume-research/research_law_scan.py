#!/usr/bin/env python3
"""Data mode of the TIO research-law guards (ROUND 174.2): scans the LOCAL research files and prints one JSON report.
CI has no applists folder; there the guards run their static checks and case tables only, and this prints {"skipped": ...}.

  python3 scripts/perfume-research/research_law_scan.py --law L2|L3|L4|L9 [--applists <dir>] [--export <engine export>]
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import page_guard as pg  # noqa: E402
from research_law import address_scope, name_from_address  # noqa: E402

L3_SIGNATURES = ["attention required", "just a moment", "access denied", "404 not found", "coming soon", "parked", "captcha",
                 "cloudflare", "error 500", "error 502", "error 503", "error 504", "error 520", "error 521", "error 522", "error 523", "error 524"]


def web_pages(ev_root: str):
    for path in glob.glob(os.path.join(ev_root, "*", "*.txt")):
        with open(path, encoding="utf-8", errors="ignore") as fh:
            text = fh.read()
        lines = text.split("\n")
        url = lines[0][5:].strip() if lines and lines[0].startswith("URL:") else ""
        if url.lower().startswith("http"):
            yield path, url, "\n".join(lines[3:])


def judged_rows(applists: str):
    for f in glob.glob(os.path.join(applists, "*.checked.json")):
        try:
            rows = json.load(open(f, encoding="utf-8"))
        except Exception:
            continue
        for r in rows if isinstance(rows, list) else []:
            yield os.path.basename(f), r


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--law", required=True, choices=["L2", "L3", "L4", "L9"])
    ap.add_argument("--applists", default=os.environ.get("TIO_APPLISTS") or os.path.expanduser("~/Downloads/_claude-work/applists"))
    ap.add_argument("--export", default=os.environ.get("TIO_EXPORT", ""))
    ap.add_argument("--move", action="store_true", help="L3/L4: MOVE each violating page to evidence-quarantine-174-2/ (never delete)")
    a = ap.parse_args()
    ev = os.path.join(a.applists, "evidence")
    if not os.path.isdir(a.applists):
        print(json.dumps({"law": a.law, "skipped": f"no research folder at {a.applists} (CI): static checks and case tables only"}))
        return 0
    bad, n = [], 0
    if a.law == "L3":
        for path, url, body in web_pages(ev):
            n += 1
            head = body.lstrip()[:600].lower()
            hit = next((s for s in L3_SIGNATURES if s in head), "")
            if hit:
                bad.append({"file": os.path.relpath(path, ev), "url": url, "why": f"block signature '{hit}' in the first 600 bytes"})
    elif a.law == "L4":
        path = a.export or max(glob.glob(os.path.join(a.applists, "*export*.json")), key=os.path.getmtime, default="")
        export = json.load(open(path, encoding="utf-8"))
        ids = {}
        for p, url, _ in web_pages(ev):
            n += 1
            cid = os.path.basename(os.path.dirname(p))
            if cid not in ids:
                ids[cid] = pg.company_identity(export, cid)
            doms, name = ids[cid]
            if not name:
                continue   # a company no longer live (merged/archived): its folder is history, not a write
            why = pg.host_belongs(url, doms, name)
            if why:
                bad.append({"file": os.path.relpath(p, ev), "url": url, "why": why})
    elif a.law == "L2":
        for f, r in judged_rows(a.applists):
            emails = [e.get("value") for e in r.get("email") or [] if isinstance(e, dict)] + [p.get("email") for p in r.get("people") or [] if isinstance(p, dict)]
            emails += [x.strip() for x in str(r.get("name") or "").split(";") if "@" in x]
            for nm in [r.get("company_name_found")] + [p.get("name") for p in r.get("people") or [] if isinstance(p, dict)]:
                if nm:
                    n += 1
                    evf = r.get("company_name_evidence") if nm == r.get("company_name_found") else next((p.get("evidence_file") for p in r.get("people") or [] if isinstance(p, dict) and p.get("name") == nm), "")
                    evp = os.path.join(a.applists, "evidence", evf or "")
                    evt = open(evp, encoding="utf-8", errors="ignore").read() if evf and os.path.isfile(evp) else ""
                    why = name_from_address(nm, [e for e in emails if e], evt)
                    if why:
                        bad.append({"file": f, "company_id": r.get("company_id"), "name": nm, "why": why})
    elif a.law == "L9":
        for f, r in judged_rows(a.applists):
            for e in r.get("email") or []:
                if isinstance(e, dict) and e.get("value"):
                    n += 1
                    s = address_scope(e["value"])
                    if s in ("junk", "out"):
                        bad.append({"file": f, "company_id": r.get("company_id"), "email": e["value"], "why": f"{s} address kept"})
    if a.move and a.law in ("L3", "L4"):
        import datetime, shutil
        q = os.path.join(a.applists, "evidence-quarantine-174-2")
        for b in bad:
            src = os.path.join(ev, b["file"]); dst = os.path.join(q, b["file"])
            if os.path.isfile(src):
                os.makedirs(os.path.dirname(dst), exist_ok=True); shutil.move(src, dst)
                with open(os.path.join(q, "_moved.jsonl"), "a", encoding="utf-8") as fh:
                    fh.write(json.dumps({**b, "law": a.law, "at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}, ensure_ascii=False) + "\n")
        print(json.dumps({"law": a.law, "moved_to_quarantine": len(bad)}))
        return 0
    print(json.dumps({"law": a.law, "checked": n, "violations": len(bad), "first": bad[:15]}, ensure_ascii=False))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
