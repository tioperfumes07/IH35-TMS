#!/usr/bin/env python3
"""ROUND 172.2a(1) — every website target put in ONE bucket before (and instead of) counting a site as "no email":

  invalid input        the field is not a URL (e.g. "36 42 34 39 (old)")
  blocked              the server answered but refused us (401/403/429/503, a challenge page) — NOT evidence of no email
  timeout              no answer / DNS / TLS failure — transient, the only bucket that is retried
  parked               the page is a parking / for-sale / suspended / builder placeholder
  redirected           the site sends us to ANOTHER domain (a brand page, a mall, a parent) — not this company's own site
  reachable, no email  the company's own page answered, was saved, and prints no usable address
  reachable, email     the same, with an address on the saved copy (from the site lane's saved files)

A plain GET with a browser User-Agent (no search engine, no directory). Reads 172-2a-site-fetch*.json for what was saved.
  python3 scripts/perfume-research/site_buckets.py --list applists/172-2a-site-list.json [--extra applists/172-2a-site-list-hosted.json]
"""
from __future__ import annotations

import argparse
import collections
import concurrent.futures
import json
import os
import re
import ssl
import sys
import urllib.error
import urllib.parse
import urllib.request

UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"
PARKED = re.compile(r"domain (is )?for sale|buy this domain|this domain may be for sale|parked (free|domain)|godaddy|sedo|dan\.com|hugedomains|"
                    r"account (has been )?suspended|website (is )?(coming soon|under construction)|future home of|"
                    r"default web page|it works!|index of /|web hosting|domain has expired|renew (your|this) domain", re.I)
CHALLENGE = re.compile(r"just a moment|attention required|cf-chl|captcha|access denied|request blocked|incapsula|perimeterx", re.I)
URLISH = re.compile(r"^(https?://)?([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?(/\S*)?$", re.I)


def base(host: str) -> str:
    h = host.lower().split(":")[0]
    h = re.sub(r"^www\d?\.", "", h)
    parts = h.split(".")
    return ".".join(parts[-3:]) if len(parts) > 2 and parts[-2] in ("com", "co", "net", "org") else ".".join(parts[-2:])


def probe(site: str) -> tuple[str, str]:
    s = (site or "").strip()
    if not URLISH.match(s):
        return "invalid input", f"not a URL: {s[:60]!r}"
    url = s if re.match(r"^https?://", s, re.I) else "https://" + s
    # curl, not urllib: this Python carries no CA bundle, so urllib failed TLS on 273 of 300 live sites (a false "timeout")
    import subprocess, tempfile
    with tempfile.NamedTemporaryFile(suffix=".html") as tmp:
        try:
            out = subprocess.run(["curl", "-sL", "--max-redirs", "6", "-m", "20", "-A", UA, "-H", "Accept-Language: en-US,en;q=0.8,es;q=0.6",
                                  "-o", tmp.name, "-w", "%{http_code} %{url_effective}", url], capture_output=True, text=True, timeout=30)
        except subprocess.TimeoutExpired:
            return "timeout", "no answer in 30 s"
        code, _, final = (out.stdout or "000 ").partition(" ")
        body = open(tmp.name, encoding="utf-8", errors="ignore").read(400_000)
    if code == "000":
        return "timeout", f"curl exit {out.returncode} (DNS / TLS / no answer)"
    c = int(code)
    if c in (401, 403, 406, 429, 451, 503):
        return "blocked", f"HTTP {c}"
    if c in (502, 504, 520, 521, 522, 523, 524):
        return "timeout", f"HTTP {c}"
    if c >= 400:
        return "parked", f"HTTP {c} (page gone)"
    if base(urllib.parse.urlparse(final).netloc) != base(urllib.parse.urlparse(url).netloc):
        return "redirected", f"to {urllib.parse.urlparse(final).netloc}"
    if CHALLENGE.search(body[:20000]) and len(re.sub(r"<[^>]+>", " ", body)) < 6000:
        return "blocked", "challenge page"
    if PARKED.search(body[:30000]) and len(re.sub(r"<[^>]+>", " ", body)) < 15000:
        return "parked", "parking / placeholder text"
    return "reachable", "answered"


def main(argv=None) -> int:
    home = os.path.expanduser("~/Downloads/_claude-work/applists")
    ap = argparse.ArgumentParser()
    ap.add_argument("--list", required=True)
    ap.add_argument("--extra", default="")
    ap.add_argument("--out", default=os.path.join(home, "172-2a-site-buckets.json"))
    a = ap.parse_args(argv)
    rows = json.load(open(a.list, encoding="utf-8")) + (json.load(open(a.extra, encoding="utf-8")) if a.extra else [])
    emails = {}
    for f in ("172-2a-site-fetch.json", "172-2a-site-fetch-hosted.json", "172-2a-site-fetch-retry.json"):
        p = os.path.join(home, f)
        if os.path.isfile(p):
            for r in json.load(open(p, encoding="utf-8")):
                if r.get("emails"):
                    emails[r["company_id"]] = r["emails"]
    with concurrent.futures.ThreadPoolExecutor(16) as pool:
        res = list(pool.map(lambda r: (r, probe(r["website"])), rows))
    # retry only the transient bucket, once
    again = [i for i, (_, (b, _)) in enumerate(res) if b == "timeout"]
    with concurrent.futures.ThreadPoolExecutor(16) as pool:
        for i, out in zip(again, pool.map(lambda i: probe(res[i][0]["website"]), again)):
            res[i] = (res[i][0], out)
    out = []
    for r, (b, why) in res:
        if b == "reachable":
            b = "reachable, email on saved page" if r["company_id"] in emails else "reachable, no email"
        out.append({**r, "bucket": b, "why": why, "emails_on_saved_page": emails.get(r["company_id"], [])})
    json.dump(out, open(a.out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(json.dumps(collections.Counter(x["bucket"] for x in out), ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
