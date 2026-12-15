"""ROUND 162.3 — Google business listings over the gaps, on the engine's own login.

For each live BUSINESS (158-1 classes business_own_domain / business_name_free_mail / business_from_research_no_email) that is
missing its phone OR its address in the engine's fresh export — the trade companies first, then the leaked-with-mail ones, then
the rest — ONE call to POST /api/v1/perfume/research/engine/google-place. The server asks Google (the app's existing Places
search; no key here), judges the listing with googlePlaceVerdict() and stores the ledger rows (source_type google_place).
When it accepted the listing, this script sends each offered value to fill-blank (blank-only, in code and in the trigger).
The listing JSON is kept as evidence: <evidence>/<company_id>/NN-google-place.json.

Individuals, the undetermined 400 and own staff are never looked up. Cap: --cap lookups (default 1,000). A key that is missing
or a Google error stops the run at once with one line. Resumable: companies already looked up are in --state.

  PERFUME_API_BASE=https://api.ih35dispatch.com PERFUME_APP_ORIGIN=https://app.ih35dispatch.com \
    python3 -I scripts/perfume-research/google_place_lane.py --out ~/Downloads/_claude-work/applists/162-3-numbers.json
"""
from __future__ import annotations

import argparse
import collections
import json
import os
import sys
import time
import urllib.error

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import engine_session  # noqa: E402
import lane_gate  # noqa: E402
from engine_saved_run import fresh_export  # noqa: E402

HOME = os.path.expanduser("~/Downloads/_claude-work/applists")
BUSINESS = {"business_own_domain", "business_name_free_mail", "business_from_research_no_email"}
ROUTE = "/api/v1/perfume/research/engine/google-place"
PAUSE = 1.1  # the engine's routes allow 60 a minute
WRITE_KINDS = ("phone", "address", "city", "state", "zip", "country", "website", "google_place_id", "maps_uri")


def blank(v) -> bool:
    return v is None or str(v).strip() == "" or str(v).strip().lower() == "not verified"


def ids_of(path: str) -> list[str]:
    if not os.path.exists(path):
        return []
    d = json.load(open(path, encoding="utf-8"))
    rows = d if isinstance(d, list) else d.get("rows") or d.get("companies") or []
    return [r.get("id") or r.get("company_id") for r in rows if isinstance(r, dict) and (r.get("id") or r.get("company_id"))]


def targets(export: dict, classes: dict, first: list[list[str]]) -> list[dict]:
    """Businesses missing phone or address, in the round's order."""
    want = [c for c in export["companies"] if classes.get(c["id"]) in BUSINESS and (blank(c.get("phone")) or blank(c.get("address")))]
    rank: dict = {}
    for n, ids in enumerate(first):
        for cid in ids:
            rank.setdefault(cid, n)
    return sorted(want, key=lambda c: (rank.get(c["id"], len(first)), c["name"] or ""))


def complete(c: dict) -> bool:
    return not blank(c.get("phone")) and not blank(c.get("address"))


def next_evidence(root: str, cid: str) -> str:
    d = os.path.join(root, cid)
    os.makedirs(d, exist_ok=True)
    n = 1 + max([int(f[:2]) for f in os.listdir(d) if f[:2].isdigit()] or [0])
    return os.path.join(d, f"{n:02d}-google-place.json")


def run(api, todo: list[dict], state: dict, a, log=print, sleep=time.sleep) -> dict:
    num = {"lookups": 0, "accepted": collections.Counter(), "queued": 0, "no_listing": 0, "closed": 0, "written": collections.Counter(),
           "fill_queued": 0, "errors": 0, "stopped": ""}
    for c in todo:
        if c["id"] in state["done"]:
            continue
        if num["lookups"] >= a.cap:
            num["stopped"] = f"cap {a.cap} reached"
            break
        ev = next_evidence(a.evidence, c["id"])
        rel = os.path.relpath(ev, HOME)
        try:
            r = api.call("POST", ROUTE, {"company_id": c["id"], "evidence_file": rel})
        except urllib.error.HTTPError as e:
            body = e.read().decode(errors="replace")[:300]
            if e.code in (502, 503) or "cap_reached" in body:
                num["stopped"] = f"HTTP {e.code}: {body}"
                break
            num["errors"] += 1
            log(f"  ! {c['name']}: HTTP {e.code} {body}")
            state["done"][c["id"]] = f"error {e.code}"
            continue
        num["lookups"] += 1
        sleep(PAUSE)
        v, listing = r.get("verdict"), r.get("listing")
        with open(ev, "w", encoding="utf-8") as f:
            json.dump({"company": {k: c.get(k) for k in ("id", "name", "city", "state", "country", "phone", "address", "website", "domain")},
                       "query": r.get("query"), "listings": r.get("listings"), "verdict": v, "listing": listing,
                       "taken_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}, f, ensure_ascii=False, indent=1)
        if not listing:
            num["no_listing"] += 1
            outcome = "no listing"
        elif v.get("closed") and v.get("by"):
            num["closed"] += 1
            outcome = "closed (note)"
        elif not v.get("accept"):
            num["queued"] += 1
            outcome = "queued for the owner"
        else:
            num["accepted"][v["by"]] += 1
            outcome = f"accepted by {v['by']}"
            if a.apply:
                q = api.call("GET", f"/api/v1/perfume/research/engine/queued?company_id={c['id']}")
                mine = [x for x in q.get("rows", []) if x.get("source_url") == listing.get("maps_uri") and (x.get("score") or 0) >= 80 and x["kind"] in WRITE_KINDS]
                for x in mine:
                    sleep(PAUSE)
                    try:
                        w = api.call("POST", "/api/v1/perfume/research/engine/fill-blank", {"candidate_id": x["id"]})
                    except urllib.error.HTTPError as e:
                        log(f"  ! fill-blank {x['kind']} for {c['name']}: HTTP {e.code} {e.read().decode(errors='replace')[:200]}")
                        continue
                    if w.get("wrote"):
                        num["written"][w.get("field") or x["kind"]] += 1
                    elif w.get("decision") == "queued":
                        num["fill_queued"] += 1
        state["done"][c["id"]] = outcome
        if num["lookups"] % 25 == 0:
            json.dump(state, open(a.state, "w"), indent=0)
            log(f"{time.strftime('%H:%M:%S', time.gmtime())}Z {num['lookups']} lookups · accepted {dict(num['accepted'])} · queued {num['queued']} · "
                f"no listing {num['no_listing']} · closed {num['closed']} · written {dict(num['written'])}")
    json.dump(state, open(a.state, "w"), indent=0)
    return {**num, "accepted": dict(num["accepted"]), "written": dict(num["written"])}


def main(argv=None) -> int:
    lane_gate.require_owner_order("google_place_lane")  # L11: stopped by the owner — he does not need addresses
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--classes", default=os.path.join(HOME, "158-1-completeness-by-type.json"))
    ap.add_argument("--first", nargs="*", default=[os.path.join(HOME, "trade-incomplete.json"), os.path.join(HOME, "153-1-leaked-mail.json")])
    ap.add_argument("--evidence", default=os.path.join(HOME, "evidence"))
    ap.add_argument("--state", default=os.path.join(HOME, "162-3-state.json"))
    ap.add_argument("--out", required=True)
    ap.add_argument("--cap", type=int, default=1000)
    ap.add_argument("--apply", action="store_true", help="send accepted values to fill-blank")
    ap.add_argument("--dry-run", action="store_true", help="log in, read the export, print the target counts; no lookup")
    ap.add_argument("--api-base", default=os.environ.get("PERFUME_API_BASE", ""))
    a = ap.parse_args(argv)
    classes = {r["company_id"]: r["type"] for r in json.load(open(a.classes, encoding="utf-8"))["rows"]}
    api = engine_session.from_host(a.api_base)
    who = api.whoami()
    if not who.get("enabled"):
        print("the engine is switched off by the owner: nothing done")
        return 2
    before = fresh_export(api)
    todo = targets(before, classes, [ids_of(p) for p in a.first])
    print(json.dumps({"export_companies": len(before["companies"]), "targets": len(todo), "cap": a.cap,
                      "complete_before": sum(complete(c) for c in before["companies"] if classes.get(c["id"]) in BUSINESS)}))
    if a.dry_run:
        return 0
    state = json.load(open(a.state)) if os.path.exists(a.state) else {"done": {}}
    num = run(api, todo, state, a)
    after = fresh_export(api)
    biz = lambda e: [c for c in e["companies"] if classes.get(c["id"]) in BUSINESS]  # noqa: E731
    num.update({"targets": len(todo), "complete_before": sum(map(complete, biz(before))), "complete_after": sum(map(complete, biz(after))),
                "businesses": len(biz(after)), "finished_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())})
    json.dump(num, open(a.out, "w"), indent=1)
    print("DONE " + json.dumps(num, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
