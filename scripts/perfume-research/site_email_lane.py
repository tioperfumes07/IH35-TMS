#!/usr/bin/env python3
"""ROUND 172.2a — the company's OWN website, read for an email address (owner rule: its own site is evidence).

For each company (a list of {company_id, name, website}): the home page, then up to 2 pages of the SAME site whose link says
contact / contacto / about / nosotros / kontakt / impressum / support, each opened in headless Chrome by pagetext's code and
SAVED as evidence/<company_id>/NN-<host>.txt (URL line, FETCHED line, the page's visible text, and its mailto: links).
Emails are taken later by harvest_emails.py from the SAVED copies only. $0: no search engine, no directory.
Platform pages (facebook, instagram ...) are never fetched; they are listed apart with the reason.

  python3 scripts/perfume-research/site_email_lane.py --list applists/172-2a-site-list.json [--workers 6]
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
import tempfile
import threading
import urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import page_guard as pg  # noqa: E402
import pagetext as pt  # noqa: E402
import lane_gate  # noqa: E402

CONTACT = re.compile(r"contact|contacto|contactanos|about|nosotros|kontakt|impressum|support|ayuda|quienes|acerca|location|tiendas|stores", re.I)
_lock = threading.Lock()


def home_url(site: str) -> str:
    s = site.strip()
    return s if re.match(r"^https?://", s, re.I) else "https://" + s.lstrip("/")


def same_site(url: str, host: str) -> bool:
    h = urllib.parse.urlparse(url).netloc.lower().split(":")[0]
    h, host = re.sub(r"^www\.", "", h), re.sub(r"^www\.", "", host)
    return h == host or h.endswith("." + host)


def dump(url: str, profile: str) -> str:
    try:
        out = subprocess.run([pt.CHROME, "--headless=new", "--disable-gpu", f"--user-data-dir={profile}", *pt.plain_http_flags(url),
                              "--virtual-time-budget=10000", "--timeout=25000", "--dump-dom", url], capture_output=True, text=True, timeout=60)
        return out.stdout or ""
    except subprocess.TimeoutExpired:
        return ""


UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"


def plain_get(url: str) -> str:
    """The page by a plain GET (curl: this Python carries no CA bundle). Still the company's own site; the copy says how."""
    try:
        out = subprocess.run(["curl", "-sL", "--max-redirs", "6", "-m", "25", "-A", UA, "-H", "Accept-Language: en-US,en;q=0.8,es;q=0.6", url],
                             capture_output=True, timeout=35)
        return out.stdout[:3_000_000].decode("utf-8", "ignore") if out.returncode == 0 else ""
    except subprocess.TimeoutExpired:
        return ""


def fetch(url: str, profile: str) -> tuple[str, str]:
    """curl first (fast, no browser contention); headless Chrome when curl's copy is too thin to read (a JavaScript site)."""
    dom = plain_get(url)
    if len(re.sub(r"<[^>]+>", " ", dom).split()) >= 60:
        return dom, "plain HTTP GET"
    cdom = dump(url, profile)
    if len(cdom) >= 200:
        return cdom, "headless Chrome"
    return (dom, "plain HTTP GET") if len(dom) >= 200 else ("", "")


def save(cid: str, url: str, dom: str, root: str, how: str = "headless Chrome") -> str:
    d = os.path.join(root, cid)
    with _lock:
        os.makedirs(d, exist_ok=True)
        n = len([f for f in os.listdir(d) if f.endswith(".txt")]) + 1
        host = urllib.parse.urlparse(url).netloc.replace(":", "_")
        path = os.path.join(d, f"{n:02d}-{host}.txt")
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(f"URL: {url}\nFETCHED: {datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S')}Z ({how})\n\n{pt.page_copy(dom)}\n")
    return path


def guarded(row: dict, url: str, dom: str, root: str) -> str:
    """ROUND 174.2: '' when the page may be saved as this company's evidence, else the logged reason it may not."""
    why = pg.host_belongs(url, row.get("own_domains") or [], row.get("name") or "") or pg.page_verdict(pt.text_of(dom), pt.http_code(url))
    if why:
        pg.refuse(root, row["company_id"], url, why)
    return why


def one(row: dict, root: str, profile: str) -> dict:
    url = home_url(row["website"])
    if pt.REFUSE.search(url):
        return {**row, "pages": 0, "emails": [], "note": "refused host"}
    why = pg.host_belongs(url, row.get("own_domains") or [], row.get("name") or "")
    if why:
        pg.refuse(root, row["company_id"], url, why)
        return {**row, "pages": 0, "emails": [], "note": why}
    dom, how = fetch(url, profile)
    if not dom:
        pg.refuse(root, row["company_id"], url, "timeout: no page by a plain GET or by Chrome")
        return {**row, "pages": 0, "emails": [], "note": "timeout: no page by a plain GET or by Chrome"}
    why = guarded(row, url, dom, root)
    if why:
        return {**row, "pages": 0, "emails": [], "note": why}
    saved = [save(row["company_id"], url, dom, root, how)]
    host = urllib.parse.urlparse(url).netloc.lower()
    links = []
    for href, label in re.findall(r'<a\b[^>]*href="([^"#]+)"[^>]*>(.*?)</a>', dom, re.I | re.S):
        full = urllib.parse.urljoin(url, href.strip())
        if full.startswith("http") and same_site(full, host) and (CONTACT.search(href) or CONTACT.search(re.sub(r"<[^>]+>", " ", label))) and full not in links and full.rstrip("/") != url.rstrip("/"):
            links.append(full)
    for link in links[:2]:
        sub, sub_how = fetch(link, profile)
        if sub and not guarded(row, link, sub, root):
            saved.append(save(row["company_id"], link, sub, root, sub_how))
    found = sorted({e.lower() for p in saved for e in pt.EMAIL.findall(open(p, encoding="utf-8").read().split("\n", 3)[-1])})
    return {**row, "pages": len(saved), "emails": found[:8], "files": [os.path.relpath(p, root) for p in saved]}


def main(argv=None) -> int:
    home = os.path.expanduser("~/Downloads/_claude-work/applists")
    ap = argparse.ArgumentParser()
    ap.add_argument("--list", required=True)
    ap.add_argument("--evidence-root", default=os.path.join(home, "evidence"))
    ap.add_argument("--out", default=os.path.join(home, "172-2a-site-fetch.json"))
    ap.add_argument("--workers", type=int, default=6)
    a = ap.parse_args(argv)
    rows = json.load(open(a.list, encoding="utf-8"))
    profiles = [tempfile.mkdtemp(prefix=f"cc2-chrome-{i}-") for i in range(a.workers)]
    results, done = [], 0
    gate = lane_gate.YieldGate("site_email_lane")  # L11: under 10% verified per 100 sites read, the lane stops
    with concurrent.futures.ThreadPoolExecutor(a.workers) as pool:
        futs = {pool.submit(one, r, a.evidence_root, profiles[i % a.workers]): r for i, r in enumerate(rows)}
        for f in concurrent.futures.as_completed(futs):
            try:
                results.append(f.result())
            except Exception as e:  # one broken site never stops the lane
                results.append({**futs[f], "pages": 0, "emails": [], "note": f"error: {type(e).__name__}"})
            done += 1
            gate.record(results[-1].get("pages", 0) > 0, bool(results[-1].get("emails")))
            if gate.stop():   # the sites not started yet are never read
                print(gate.stop(), flush=True)
                for other in futs:
                    other.cancel()
            if done % 25 == 0 or done == len(rows):
                print(f"site lane · {done}/{len(rows)} · pages {sum(r['pages'] for r in results)} · companies with an address on a saved page "
                      f"{sum(1 for r in results if r['emails'])} · {datetime.datetime.now(datetime.timezone.utc).strftime('%H:%M UTC')}", flush=True)
                json.dump(results, open(a.out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    json.dump(results, open(a.out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    return 0


if __name__ == "__main__":
    sys.exit(main())
