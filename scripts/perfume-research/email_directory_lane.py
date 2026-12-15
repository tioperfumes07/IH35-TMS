#!/usr/bin/env python3
"""CONTACT MATCH ENGINE — outside lane for free-mail companies with no company signal (ROUND 174.3). Dry run: nothing is sent.

Who: live companies whose name IS a free-mail address (gmail / hotmail / yahoo / aol / outlook …) and that have no website, domain or
social page — nothing internal to work from, and the owner never wrote to them (no display name in his mail).

For each address (first run capped at 100):
  1. search the exact quoted address, and the address without its domain (the part before @), through the owner's search tool
     (~/Downloads/_claude-work/tools/exasearch.py — the key stays in that tool);
  2. read every result page in full (plain fetch, then headless Chrome when the page is script-only); people-search, caller-ID and
     email-finder hosts are refused (pagetext.REFUSE);
  3. SAVE the page only when its text contains that exact address, verbatim; record the URL and the exact matched text;
  4. accept a company name or a person name ONLY from the text around the address on that page — never a name read off the address
     itself ('Contabilidad Perfumeria', 'Administracion' are refused: every word of the name appears in the address).
Yield gate: after --check-at addresses, stop when verified hits (a name accepted from a page holding the address) are under
--min-yield of the addresses tried — the owner has told us twice to stop low-yield lanes.

  python3 -I scripts/perfume-research/email_directory_lane.py --export EXPORT.json [--limit 100] [--out FILE]
"""
from __future__ import annotations

import argparse
import concurrent.futures
import datetime
import json
import os
import re
import subprocess
import sys
import unicodedata
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import lane_gate  # noqa: E402
import pagetext  # noqa: E402

TOOL = os.path.expanduser("~/Downloads/_claude-work/tools/exasearch.py")
HOME = os.path.expanduser("~/Downloads/_claude-work/applists")
FREE = {"gmail.com", "googlemail.com", "hotmail.com", "hotmail.es", "hotmail.fr", "hotmail.co.uk", "yahoo.com", "yahoo.es", "yahoo.fr",
        "yahoo.com.mx", "yahoo.co.uk", "ymail.com", "rocketmail.com", "aol.com", "outlook.com", "outlook.es", "live.com", "live.com.mx",
        "msn.com", "icloud.com", "me.com", "mac.com", "protonmail.com", "proton.me", "gmx.com", "gmx.de", "mail.ru", "yandex.ru",
        "prodigy.net.mx", "comcast.net", "verizon.net", "att.net", "sbcglobal.net", "bellsouth.net", "earthlink.net", "volny.cz"}
# AI summaries and generated "email lookup" pages are not evidence: refused with the people-search hosts.
REFUSE_MORE = re.compile(r"(signalhire|contactout|hunter\.io|snov\.io|voilanorbert|emailfinder|emailhippo|verifyemail|email-checker|"
                         r"anymailfinder|findthatlead|uplead|seamless\.ai|kaspr|adapt\.io|leadiq|chatgpt|perplexity|bard\.google)", re.I)
BIZ = re.compile(r"\b(LLC|L\.L\.C\.?|Inc\.?|Corp\.?|Corporation|Co\.|Company|Ltd\.?|Limited|S\.?A\.?(?: de C\.?V\.?)?|S\.? de R\.?L\.?|SRL|"
                 r"S\.?L\.?|GmbH|SAS|B\.?V\.?|Trading|Traders?|Perfum\w*|Parfum\w*|Fragranc\w*|Fraganc\w*|Cosm[eé]tic\w*|Beauty|"
                 r"Distribu\w*|Import\w*|Export\w*|Wholesale|Mayoreo|Store|Shop|Boutique|Tienda|Group|Grupo|Enterprises?|Duty Free)\b", re.I)
PERSON = re.compile(r"(?:Contact(?:o)?(?: Person| Name)?|Contacto|Owner|Propietario|Name|Nombre|Attn\.?|Manager|Gerente)\s*[:\-]\s*"
                    r"([A-ZÁÉÍÓÚÑ][a-záéíóúñ'\-]+(?:\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ'\-]+){1,3})")


def fold(s: str) -> str:
    return unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()


def words(s: str) -> list[str]:
    return [w for w in re.split(r"[^a-z0-9]+", fold(s)) if len(w) > 1]


def from_the_address(name: str, address: str) -> bool:
    """True when every word of the name is already inside the address — a name read off the address, never written."""
    local = fold(address.split("@")[0])
    ws = words(name)
    return not ws or all(w in local for w in ws)


def targets(export: dict, limit: int) -> list[dict]:
    out = []
    for c in sorted(export.get("companies", []), key=lambda c: c["id"]):
        name = (c.get("name") or "").strip()
        m = re.fullmatch(r"([\w.+\-]+)@([\w\-]+(?:\.[\w\-]+)+)", name)
        if not m or m.group(2).lower() not in FREE:
            continue
        if any(c.get(k) for k in ("website", "domain", "facebook", "instagram", "linkedin")):
            continue
        out.append({"company_id": c["id"], "address": name.lower()})
    return out[:limit] if limit else out


def search(query: str, n: int, runner=subprocess.run) -> list[str]:
    r = runner([sys.executable, TOOL, query, str(n)], capture_output=True, text=True, timeout=90, env={**os.environ, "CODER": "cc3"})
    if r.returncode != 0 or (r.stdout or "").startswith("ERROR"):
        raise RuntimeError(f"search refused: {(r.stdout or r.stderr or '').strip()[:120]}")
    return [l[5:].strip() for l in (r.stdout or "").splitlines() if l.startswith("URL: ")]


def refused(url: str) -> bool:
    return bool(pagetext.REFUSE.search(url) or REFUSE_MORE.search(url))


def read(url: str, address: str) -> str:
    """Full visible text of the page; plain fetch first, Chrome when the address is not in the plain text."""
    txt = ""
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Macintosh) contact-research"})
        with urllib.request.urlopen(req, timeout=20) as r:
            if "html" in (r.headers.get("Content-Type") or "html") or "text" in (r.headers.get("Content-Type") or ""):
                txt = pagetext.text_of(r.read(3_000_000).decode("utf-8", "ignore"))
    except Exception:  # noqa: BLE001 — a page that will not open is simply not evidence
        txt = ""
    if address not in txt.lower():
        try:
            txt = pagetext.text_of(pagetext.dump(url))
        except Exception:  # noqa: BLE001
            return ""
    return txt


def judge(text: str, address: str, title: str = "") -> dict:
    """What the page says around the exact address. Names only from that text, never from the address."""
    lines = text.splitlines()
    at = [i for i, l in enumerate(lines) if address in l.lower()]
    if not at:
        return {"has_address": False}
    i = at[0]
    window = lines[max(0, i - 6): i + 5]
    matched = lines[i].strip()[:300]
    company = None
    for l in sorted(window, key=lambda l: abs(window.index(l) - min(6, i))):
        cand = re.sub(r"\s+", " ", l).strip(" :|-·•\t")
        if address in cand.lower() or not (3 <= len(cand) <= 80) or not BIZ.search(cand) or "@" in cand or "http" in cand.lower():
            continue
        if from_the_address(cand, address):
            continue
        company = cand
        break
    person = None
    for l in window:
        m = PERSON.search(l)
        if m and not from_the_address(m.group(1), address):
            person = m.group(1)
            break
    return {"has_address": True, "matched_text": matched, "window": "\n".join(window)[:1500], "company_name": company, "person_name": person}


def one(t: dict, n: int, runner=subprocess.run, reader=read, evidence_root: str = "") -> dict:
    addr = t["address"]
    queries = [f'"{addr}"', f'"{addr.split("@")[0]}"']
    rec = {**t, "queries": queries, "searches": 0, "pages_read": 0, "pages_with_address": [], "company_name": None, "person_name": None}
    urls: list[str] = []
    for q in queries:
        try:
            got = search(q, n, runner)
            rec["searches"] += 1
        except Exception as e:  # noqa: BLE001
            rec["error"] = str(e)[:160]
            continue
        urls += [u for u in got if u not in urls]
    for u in urls:
        if refused(u):
            continue
        text = reader(u, addr)
        rec["pages_read"] += 1
        v = judge(text, addr)
        if not v["has_address"]:
            continue
        path = ""
        if evidence_root:
            d = os.path.join(evidence_root, t["company_id"]); os.makedirs(d, exist_ok=True)
            path = os.path.join(d, f"{len(rec['pages_with_address']) + 1:02d}-{urllib.parse.urlparse(u).netloc.replace(':', '_')}.txt")
            with open(path, "w", encoding="utf-8") as f:
                f.write(f"URL: {u}\nFETCHED: {datetime.datetime.now(datetime.timezone.utc).isoformat()}\nADDRESS: {addr}\n\n{text}")
        rec["pages_with_address"].append({"url": u, "evidence": path, "matched_text": v["matched_text"], "company_name": v["company_name"],
                                          "person_name": v["person_name"]})
        rec["company_name"] = rec["company_name"] or v["company_name"]
        rec["person_name"] = rec["person_name"] or v["person_name"]
    rec["verified_hit"] = bool(rec["company_name"] or rec["person_name"])
    return rec


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--export", required=True)
    ap.add_argument("--limit", type=int, default=100)
    ap.add_argument("--results", type=int, default=5)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--check-at", type=int, default=30)
    ap.add_argument("--min-yield", type=float, default=0.10)
    ap.add_argument("--out", default=os.path.join(HOME, "174-3-email-directory-lane.json"))
    ap.add_argument("--evidence", default=os.path.join(HOME, "evidence", "174-3"))
    a = ap.parse_args(argv)
    with open(a.export, encoding="utf-8") as f:
        export = json.load(f)
    every = targets(export, 0)
    todo = every[: a.limit]
    print(f"targets {len(every)} · this run {len(todo)}", flush=True)
    done: list[dict] = []
    stopped = None

    gate = lane_gate.YieldGate("email_directory_lane", a.check_at, a.min_yield)

    def stop_now() -> str | None:
        # an address whose searches all failed (network, tool error) was never tried: it never counts toward the yield
        if len(done) >= 5 and all(r["searches"] == 0 for r in done[-5:]):
            return "search tool failing 5 addresses in a row (network?) — stopped, nothing counted"
        return gate.stop()

    with concurrent.futures.ThreadPoolExecutor(a.workers) as pool:
        it = iter(todo)
        running = {pool.submit(one, t, a.results, subprocess.run, read, a.evidence) for t in [next(it, None) for _ in range(a.workers)] if t}
        while running:
            fin, running = concurrent.futures.wait(running, return_when=concurrent.futures.FIRST_COMPLETED)
            for fu in fin:
                done.append(fu.result())
                gate.record(done[-1]["searches"] > 0, done[-1]["verified_hit"])
                if len(done) % 10 == 0:
                    print(f"{len(done)} read · verified {sum(r['verified_hit'] for r in done)} · address found {sum(bool(r['pages_with_address']) for r in done)}", flush=True)
            if stopped is None:
                stopped = stop_now()
            if stopped is None:
                for _ in fin:
                    t = next(it, None)
                    if t:
                        running.add(pool.submit(one, t, a.results, subprocess.run, read, a.evidence))
    tried = [r for r in done if r["searches"] > 0]
    hits = sum(r["verified_hit"] for r in tried)
    summary = {"targets": len(every), "tried": len(tried), "search_failed": len(done) - len(tried), "searches": sum(r["searches"] for r in done),
               "address_found_on_a_page": sum(bool(r["pages_with_address"]) for r in done), "verified_hits": hits,
               "company_names": sum(bool(r["company_name"]) for r in done), "person_names": sum(bool(r["person_name"]) for r in done),
               "hits_per_100": round(100 * hits / len(tried), 1) if tried else 0, "stopped": stopped}
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump({"summary": summary, "rows": done}, f, indent=1, ensure_ascii=False)
    print(json.dumps(summary), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
