#!/usr/bin/env python3
"""CONTACT MATCH ENGINE — paid name research in batches for the lead (ROUND 154.2). Dry run: nothing is sent to the app.

Runs the engine (run_engine.run: own site, name search, registry) on one batch of the lead's list with several workers side by
side, then writes the batch in the judge's round-file format and runs the judge on it.

- The paid search goes through the owner's tool (~/Downloads/_claude-work/tools/exasearch.py). The key stays inside that tool:
  this script never reads, prints or holds it.
- ONE paid search per company: the name search. The exact-email search is refused in this round (it is one search per email).
- A batch row carries only values the engine scored "apply" from the company's OWN site, OWN social page or an official
  registry, for the fields the list says are missing. Everything else the engine found stays in the state folder.

  python3 scripts/perfume-research/name_research_lane.py --box <box.json> --batch 1 [--size 60] [--workers 4] [--step 1 --offset 0]
"""
from __future__ import annotations

import argparse
import collections
import datetime
import json
import multiprocessing
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import lane_gate  # noqa: E402
import run_engine  # noqa: E402
from runners.base import Context, Lead, NoProvider, PagetextFetcher, RateLimited, Rules  # noqa: E402

HOME = os.path.expanduser("~/Downloads/_claude-work/applists")
TOOL = os.path.expanduser("~/Downloads/_claude-work/tools/exasearch.py")
ALLOWED_SOURCES = ("own_site", "own_social", "registry")   # the round's evidence rule; a tenant page is not in it
EXACT_EMAIL = re.compile(r'^"[^"\s]+@[^"\s]+"$')


class ToolSearch:
    """The owner's search tool as the engine's search provider. One call = one line in the tool's own cost log."""

    def __init__(self, coder: str = "cc2", runner=subprocess.run):
        self.coder, self.runner, self.calls = coder, runner, 0

    def search(self, query: str, n: int = 6) -> list[Lead]:
        if EXACT_EMAIL.match(query.strip()):
            raise NoProvider("this round allows one paid search per company: the name search")
        out = self.runner([sys.executable, TOOL, query, str(n)], capture_output=True, text=True, timeout=90, env={**os.environ, "CODER": self.coder})
        text = out.stdout or ""
        if out.returncode != 0 or text.startswith("ERROR"):
            raise RateLimited(f"search tool refused the call: {text.strip()[:120] or 'no output'}")
        self.calls += 1
        return parse(text)


def parse(text: str) -> list[Lead]:
    """The tool prints URL: / TITLE: / TEXT: / --- per result."""
    leads = []
    for block in text.split("\n---"):
        url = re.search(r"^URL: (\S+)", block, re.M)
        if url:
            title, body = re.search(r"^TITLE: (.*)$", block, re.M), re.search(r"^TEXT: (.*)$", block, re.M)
            leads.append(Lead(url=url.group(1), title=title.group(1) if title else "", text=body.group(1) if body else ""))
    return leads


def engine_company(c: dict, rec: dict) -> dict:
    """A list row plus what is on file, in the engine's input format."""
    val = lambda k: (rec.get(k) or c.get(k) or None) if str(rec.get(k) or c.get(k) or "").strip().lower() != "not verified" else None
    missing = c.get("missing")
    if missing is None:
        missing = [k for k in ("phone", "address", "website") if not val(k)]
    return {"company_id": c["id"], "name": c.get("name"), "phone": val("phone"), "address": val("address"), "city": val("city"), "state": val("state"),
            "country": val("country"), "website": val("website"), "phones": [p for p in [val("phone"), *(rec.get("other_phones") or [])] if p],
            "people": [{"email": e} for e in (c.get("emails") or rec.get("emails") or [])], "missing": [m for m in missing if m in ("phone", "address", "website")]}


def work(args) -> dict:
    companies, state_dir, worker, paid = args
    search = ToolSearch() if paid else None   # ROUND 157.2: --no-search reads the company's own site only, $0
    ctx = Context(fetcher=PagetextFetcher(profile_dir=os.path.join(state_dir, "chrome-profile")), search=search, rules=Rules(), max_usd=0.007 * len(companies) + 0.001 if paid else 0.0)
    state = run_engine.State(state_dir)
    summary = run_engine.run(companies, ctx, state, log=lambda *_: None)
    return {"worker": worker, "calls": search.calls if search else 0, **summary}


SOCIAL = re.compile(r"(?:https?://)?(?:www\.)?((?:facebook|instagram)\.com/[A-Za-z0-9_.\-]{3,60})(?![\w/])|(?:https?://)?(?:www\.)?(linkedin\.com/company/[A-Za-z0-9_.\-]{2,80})", re.I)
NOT_A_PAGE = re.compile(r"/(?:sharer|share|login|plugins|tr|policies|legal|help|about|privacy|explore|accounts|p|reel|watch|hashtag|dialog)$", re.I)


def social_links(evidence_root: str, company_id: str, own_hosts: set[str]) -> list[dict]:
    """Social pages PRINTED in the saved text of the company's own site (a link that is only behind an icon is not in the text)."""
    out, seen = [], set()
    d = os.path.join(evidence_root, company_id)
    for name in sorted(os.listdir(d)) if os.path.isdir(d) else []:
        if not name.endswith(".txt") or "-owner-mail-" in name:
            continue
        text = open(os.path.join(d, name), encoding="utf-8", errors="ignore").read()
        host = re.sub(r"^www\.", "", re.sub(r"^URL: https?://([^/\s]+).*", r"\1", text.split("\n", 1)[0]).lower())
        if host not in own_hosts:
            continue
        for m in SOCIAL.finditer(text.split("\n", 2)[-1]):
            link = (m.group(1) or m.group(2)).rstrip(".").lower()
            if link not in seen and not NOT_A_PAGE.search("/" + link.split("/", 1)[1]):
                seen.add(link)
                out.append({"value": "https://" + link, "evidence_file": f"{company_id}/{name}"})
    return out[:4]


def batch_rows(companies: list[dict], state_dirs: list[str], evidence_root: str) -> list[dict]:
    """The judge's round-file rows for one batch, from the engine's candidates and attempts."""
    cands, atts = collections.defaultdict(list), collections.defaultdict(list)
    for d in state_dirs:
        for name, into in (("candidates.jsonl", cands), ("attempts.jsonl", atts)):
            path = os.path.join(d, name)
            for line in (open(path, encoding="utf-8") if os.path.isfile(path) else []):
                row = json.loads(line)
                into[row["company_id"]].append(row)
    rel = lambda f: os.path.relpath(f, evidence_root) if os.path.isabs(f or "") else f
    rows = []
    for c in companies:
        cid = c["company_id"]
        row = {"company_id": cid, "name": c.get("name"), "source_type": "engine", "queries": [], "urls_opened": [], "notes": []}
        for a in atts[cid]:
            if a["method"] in ("name_place_search", "exact_email_search") and a["outcome"] == "done" and a.get("query") and '"' in a["query"]:
                row["queries"].append(f"exasearch: {a['query']}")
        pages = sorted({k["source_url"] for k in cands[cid] if k.get("source_url")})
        row["queries"] += [f"pagetext: {u}" for u in pages]
        row["urls_opened"] = pages
        good = [k for k in cands[cid] if k["decision"] == "applied" and not k.get("confirms") and k["source_type"] in ALLOWED_SOURCES]
        take = lambda kind: next((k for k in good if k["kind"] == kind), None)
        if "phone" in c["missing"]:
            seen = set()
            for k in good:
                key = re.sub(r"\D", "", k["value"])[-10:]
                if k["kind"] == "phone" and len(re.sub(r"\D", "", k["value"])) >= 10 and key not in seen and len(seen) < 2:
                    seen.add(key)
                    row.setdefault("phone", []).append({"value": k["value"], "evidence_file": rel(k["evidence_file"]), "score": k["score"], "source_type": k["source_type"]})
        addr = take("address") if "address" in c["missing"] else None
        if addr and re.match(r"^\d|^(calle|av|avenida|carrera|cra|rua)\b", addr["value"].lower()):   # the street forms the judge accepts
            place = addr.get("place") or {}
            row["address"] = {"street": addr["value"], **{k: place[k] for k in ("city", "state", "zip", "country") if place.get(k)}, "evidence_file": rel(addr["evidence_file"]),
                              "score": addr["score"], "source_type": addr["source_type"]}
            derived = take("country")
            if derived and derived.get("derived") and "country" not in row["address"]:
                row["address"].update(country=derived["value"], country_derived=run_engine.DERIVED_COUNTRY)
        site = take("website") if "website" in c["missing"] else None
        # ROUND 157.2, seen live: a "website" whose value was the first line of a saved mail file. A website is a host name.
        if site and not re.fullmatch(r"(?:https?://)?(?:[a-z0-9-]+\.)+[a-z]{2,}/?", site["value"].strip().lower()):
            row["notes"].append({"field": "website", "value": site["value"][:60], "evidence_file": "", "why": "not a host name: refused"})
            site = None
        if site:
            row["website"] = site["value"] if site["value"].startswith("http") else "https://" + site["value"]
        held = collections.Counter(f"{k['kind']} ({k['source_type']}, {k['decision']} {k['score']})" for k in cands[cid] if k not in good and k["decision"] in ("applied", "queued") and not k.get("confirms"))
        if held:
            row["notes"].append({"field": "other", "value": "held", "evidence_file": "", "why": "found but not in this batch (queued, or a source outside own site / own social / registry): " + "; ".join(sorted(held))})
        own_hosts = {re.sub(r"^www\.", "", e["email"].split("@")[1].lower()) for e in c.get("people") or [] if "@" in (e.get("email") or "")}
        social = social_links(evidence_root, cid, own_hosts)
        if social:
            row["social_in_page_text"] = social   # not judged: for the lead
        if any(k in row for k in ("phone", "address", "website")):
            row["status"] = "data"
        else:
            row["status"] = "none"
            blocked = sorted({f"{a['method']}: {a.get('note') or a['outcome']}" for a in atts[cid] if a["outcome"] != "done"})
            row["notes"].append({"field": "other", "value": "none", "evidence_file": "",
                                 "why": "no own-site, own-social or registry page gave a value with an identity key" + (" · not run: " + " | ".join(blocked)[:300] if blocked else "")})
        rows.append(row)
    return not_theirs(rows)


YEAR_SENTENCE = re.compile(r"^(?:19|20)\d\d [a-zà-ÿ]")   # "2025 autorisant la mise en place": a sentence starting with a year, not a street
SHARED_SEEN = "157-2-shared-values.json"


def not_theirs(rows: list[dict], seen: dict | None = None) -> list[dict]:
    """ROUND 157.2, seen live: a shop-platform's own address was read from the legal page of two different shops, and a
    sentence starting with a year was read as a street. An address or phone that two different companies of the run
    print is nobody's own (a platform, a host, a mall): refused for both. `seen` carries the values of earlier batches."""
    seen = seen if seen is not None else {}
    key = lambda kind, v: kind + ":" + re.sub(r"[^a-z0-9]", "", str(v).lower())[-40:] if kind == "address" else kind + ":" + re.sub(r"\D", "", str(v))[-10:]
    owners: dict[str, set] = {k: set(v) for k, v in seen.items()}
    for r in rows:
        if r.get("address"):
            owners.setdefault(key("address", r["address"]["street"]), set()).add(r["company_id"])
        for p in r.get("phone", []):
            owners.setdefault(key("phone", p["value"]), set()).add(r["company_id"])
    for r in rows:
        a = r.get("address")
        if a and (len(owners[key("address", a["street"])]) > 1 or YEAR_SENTENCE.match(a["street"])):
            why = "not a street: a sentence starting with a year" if YEAR_SENTENCE.match(a["street"]) else "printed for two different companies: a platform's or host's address, not their own"
            r["notes"].append({"field": "address", "value": a["street"][:60], "evidence_file": a.get("evidence_file", ""), "why": why + ": refused"})
            del r["address"]
        keep = [p for p in r.get("phone", []) if len(owners[key("phone", p["value"])]) <= 1]
        for p in r.get("phone", []):
            if p not in keep:
                r["notes"].append({"field": "phone", "value": p["value"], "evidence_file": p.get("evidence_file", ""), "why": "printed for two different companies: not their own: refused"})
        if "phone" in r:
            r["phone"] = keep
            if not keep:
                del r["phone"]
        if r.get("status") == "data" and not any(k in r for k in ("phone", "address", "website")):
            r["status"] = "none"
    seen.clear()
    seen.update({k: sorted(v) for k, v in owners.items()})
    return rows


def main(argv=None) -> int:
    lane_gate.require_owner_order("name_place_search")  # L11: the paid name search is stopped by the owner (2 websites in 445)
    ap = argparse.ArgumentParser()
    ap.add_argument("--box", default=os.path.join(HOME, "box-154-2.json"))
    ap.add_argument("--records", default=os.path.join(HOME, "146-2-companies-records.json"))
    ap.add_argument("--batch", type=int, required=True, help="1-based batch number")
    ap.add_argument("--size", type=int, default=60)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--step", type=int, default=1, help="take every step-th company of the box (2 = half a shared list)")
    ap.add_argument("--offset", type=int, default=0, help="first index when --step is used (1 = the odd indexes)")
    ap.add_argument("--out-batch", type=int, default=None, help="number used in the file name and the progress line (default: --batch); for a second list that continues the numbering")
    ap.add_argument("--no-search", action="store_true", help="no paid search: the company's own site only ($0)")
    ap.add_argument("--prefix", default="154-2")
    ap.add_argument("--state-root", default=os.path.join(HOME, "154-2-state"))
    ap.add_argument("--evidence-root", default=os.path.join(HOME, "evidence"))
    ap.add_argument("--out-dir", default=HOME)
    a = ap.parse_args(argv)
    load = lambda p: (lambda d: d if isinstance(d, list) else d.get("rows") or next(v for v in d.values() if isinstance(v, list)))(json.load(open(p, encoding="utf-8")))
    box = load(a.box)[a.offset::a.step]
    rec = {r["id"]: r for r in (load(a.records) if os.path.isfile(a.records) else [])}
    chunk = box[(a.batch - 1) * a.size: a.batch * a.size]
    if not chunk:
        print("no companies in this batch")
        return 3
    companies = [engine_company(c, rec.get(c["id"], {})) for c in chunk]
    label = a.out_batch or a.batch
    dirs = [os.path.join(a.state_root, f"{a.prefix}-b{label:02d}-w{w}") for w in range(a.workers)]
    with multiprocessing.Pool(a.workers) as pool:
        results = pool.map(work, [(companies[w::a.workers], dirs[w], w, not a.no_search) for w in range(a.workers)])
    rows = batch_rows(companies, dirs, a.evidence_root)
    out = os.path.join(a.out_dir, f"{a.prefix}-b{label:02d}.json")
    json.dump(rows, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    judge = subprocess.run([sys.executable, os.path.expanduser("~/Downloads/_claude-work/tools/check_evidence.py"), out], capture_output=True, text=True).stdout.strip()
    calls = sum(r["calls"] for r in results)
    total_path = os.path.join(a.state_root, f"{a.prefix}-calls.json")
    total = (json.load(open(total_path)) if os.path.isfile(total_path) else {})
    total[str(label)] = calls
    json.dump(total, open(total_path, "w"))
    n = lambda k: sum(len(r[k]) if isinstance(r.get(k), list) else 1 for r in rows if r.get(k))
    line = (f"batch {label} · companies {len(rows)} · phones {n('phone')} · addresses {n('address')} · websites {n('website')} · social {n('social_in_page_text')} · people 0 · "
            f"none {sum(r['status'] == 'none' for r in rows)} · Exa calls so far {sum(total.values())} · judge: {judge} · {datetime.datetime.now(datetime.timezone.utc).strftime('%H:%M UTC')}")
    with open(os.path.join(a.out_dir, f"{a.prefix}-progress.txt"), "a", encoding="utf-8") as fh:
        fh.write(line + "\n")
    print(line)
    stopped = [r["stopped"] for r in results if r.get("stopped")]
    if stopped:
        print("STOPPED:", stopped[0])
    return 0


if __name__ == "__main__":
    sys.exit(main())
