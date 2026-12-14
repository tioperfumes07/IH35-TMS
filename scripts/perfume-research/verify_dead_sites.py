#!/usr/bin/env python3
"""CONTACT MATCH ENGINE — prove each "dead" site with a second method, and check which email domains can receive mail (ROUND 141.2).

Second method: plain `dig` (A, MX) and plain `curl` with its normal user agent — nothing that disguises the client. One request a
second per host. DNS and HTTP only; no search; nothing sent to the app; no record changed.

  python3 scripts/perfume-research/verify_dead_sites.py --attempts <140-2-attempts.json> --out-dir <applists>

Classes for a "dead" site (exactly one): nxdomain · no web server · parked · http error · alive (our reader failed).
Writes 141-2-dead-sites.json, 141-2-blocked.json, 141-2-website-wrong.json, 141-2-undeliverable.csv, 141-2-mx-domains.json
and 141-2-numbers.json. The alive class is then read with site_no_contact.py (a separate step).
"""
from __future__ import annotations

import argparse
import collections
import concurrent.futures
import csv
import json
import os
import re
import subprocess
import sys
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from runners.base import host_of, now  # noqa: E402
from runners.own_site import PARKED  # noqa: E402

FREE_MAIL = re.compile(r"^(gmail|googlemail|yahoo|ymail|rocketmail|hotmail|outlook|live|msn|aol|icloud|me|mac|protonmail|proton|gmx|mail|yandex|zoho|qq|163|126|"
                       r"naver|hanmail|daum|comcast|att|verizon|bellsouth|sbcglobal|cox|earthlink)\.(com|net|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2}|me|ru|de|fr|es|it)$", re.I)
PRODUCTS = (("cloudflare", r"cloudflare|cf-ray|cf-mitigated"), ("akamai", r"akamai|x-akamai"), ("sucuri", r"sucuri"), ("imperva / incapsula", r"incapsula|imperva|x-iinfo"),
            ("datadome", r"datadome"), ("aws waf / cloudfront", r"cloudfront|x-amz-cf|awselb|x-amzn-waf"), ("shopify", r"x-shopify|shopify"), ("fastly", r"fastly"),
            ("perimeterx / human", r"perimeterx|x-px"), ("ddos-guard", r"ddos-guard"), ("wordfence", r"wordfence"), ("litespeed", r"litespeed"), ("nginx", r"server: nginx"),
            ("apache", r"server: apache"))
_last: dict = {}
_lock = threading.Lock()


def polite(host: str, gap: float = 1.0) -> None:
    """At most one request a second to one host."""
    with _lock:
        wait = gap - (time.time() - _last.get(host, 0))
        _last[host] = time.time() + max(wait, 0)
    if wait > 0:
        time.sleep(wait)


def sh(cmd: list[str], timeout: int = 40) -> str:
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, errors="ignore").stdout
    except (subprocess.TimeoutExpired, OSError):
        return ""


def parse_dig(out: str) -> dict:
    """status and answer lines of one `dig` reply."""
    status = re.search(r"status: ([A-Z]+)", out)
    answers = [l.split()[-1] for l in out.split("\n") if l and not l.startswith(";") and re.search(r"\sIN\s+(A|AAAA|MX|CNAME)\s", l)]
    return {"status": status.group(1) if status else "NO REPLY", "answers": answers}


def dns(domain: str) -> dict:
    """What DNS says about a domain: exists or not, has an address, has an MX. Three plain dig questions."""
    a = parse_dig(sh(["dig", "+time=4", "+tries=2", "A", domain]))
    mx = parse_dig(sh(["dig", "+time=4", "+tries=2", "MX", domain]))
    mx_hosts = [h for h in mx["answers"] if h not in (".", "0")]  # "0 ." is a null MX: the domain says it takes no mail
    return {"status": a["status"], "has_a": bool(a["answers"]), "has_mx": bool(mx_hosts) and mx["status"] == "NOERROR", "mx_status": mx["status"]}


def parse_head(out: str) -> dict:
    """Last status code of a `curl -sIL` reply (after redirects), with the headers of that last answer."""
    blocks = [b for b in re.split(r"\r?\n\r?\n", out.strip()) if b.startswith("HTTP/")]
    if not blocks:
        return {"code": None, "headers": ""}
    code = re.match(r"HTTP/\S+\s+(\d{3})", blocks[-1])
    return {"code": int(code.group(1)) if code else None, "headers": blocks[-1].lower(), "hops": len(blocks)}


def product_of(headers: str, body: str = "") -> str | None:
    """The blocking / serving product, only when the response itself names it."""
    hay = headers + "\n" + body[:3000].lower()
    return next((name for name, pat in PRODUCTS if re.search(pat, hay)), None)


def http(host: str) -> dict:
    """Plain curl, normal user agent: HEAD following redirects on https then http; the body is read once when the answer is 200."""
    out = {"code": None, "url": None, "headers": "", "body": ""}
    for url in (f"https://{host}", f"https://www.{host}", f"http://{host}"):
        polite(host)
        head = parse_head(sh(["curl", "-sIL", "-m", "20", url]))
        if head["code"] is None:
            continue
        out.update(code=head["code"], url=url, headers=head["headers"])
        if head["code"] in (405, 501) or 200 <= head["code"] < 300:  # HEAD not allowed, or fine: read the page once
            polite(host)
            body = sh(["curl", "-sL", "-m", "20", "-w", "\n%{http_code}", url])
            m = re.search(r"\n(\d{3})$", body)
            out.update(body=body[: m.start()] if m else body, code=int(m.group(1)) if m and m.group(1) != "000" else head["code"])
        break
    return out


def text_of(html_text: str) -> str:
    x = re.sub(r"(?is)<(script|style|noscript)\b.*?</\1>", " ", html_text)
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", x)).strip()


def classify(d: dict, h: dict) -> tuple[str, str]:
    """(class, detail) for a site our reader called dead. Exactly one class."""
    if d["status"] == "NXDOMAIN":
        return "nxdomain", "the domain does not exist"
    if h["code"] is None:
        if not d["has_a"]:
            return "no web server", f"DNS answers ({d['status']}) but gives no address for the site"
        return "no web server", "DNS gives an address, but no web server answered (refused, timed out, or a broken certificate)"
    text = text_of(h["body"])
    parked = PARKED.search(text[:4000]) or PARKED.search(h["body"][:6000])
    if parked and len(text) < 4000:
        return "parked", f"parking text: {parked.group(0)!r}"
    if h["code"] >= 400:
        return "http error", f"HTTP {h['code']}"
    if len(text) < 200:
        return "alive", f"HTTP {h['code']}, but the page has {len(text)} characters of text without a browser (a script-built page)"
    return "alive", f"HTTP {h['code']}, {len(text)} characters of text"


def check_site(row: dict, emails_by_domain: dict) -> dict:
    host = host_of(row["website"])
    d = dns(host)
    h = http(host) if d["status"] != "NXDOMAIN" else {"code": None, "url": None, "headers": "", "body": ""}
    cls, detail = classify(d, h)
    return {"company_id": row["company_id"], "name": row["name"], "website": row["website"], "host": host, "class": cls, "detail": detail, "http_code": h["code"],
            "answered_at": h["url"], "dns_status": d["status"], "has_a": d["has_a"], "has_mx": d["has_mx"], "product": product_of(h["headers"], h["body"]),
            "emails_on_file_at_domain": sorted(emails_by_domain.get(host, []))}


def check_blocked(row: dict) -> dict:
    """One plain retry of a site that refused the reader: its code and the product the response names. Then it is left."""
    host = host_of(row["website"])
    h = http(host)
    return {"company_id": row["company_id"], "name": row["name"], "website": row["website"], "http_code": h["code"], "answered_at": h["url"], "product": product_of(h["headers"], h["body"]),
            "now": "answers a plain request" if h["code"] and h["code"] < 400 and len(text_of(h["body"])) >= 200 else "still refused or empty"}


def after_reread(site: dict, reread: dict | None, last_state: str | None) -> dict:
    """An "alive" site was read again with the real browser. Read with text: our reader had failed. Otherwise the class says
    what the browser saw: a default / parking page is parked; an empty page, a robot check or a sign-in page is alive with
    nothing to read (never guessed)."""
    if site["class"] != "alive" or reread is None:
        return site
    if reread["state"] == "ok":
        return {**site, "class": "alive (our reader failed)", "detail": site["detail"] + f"; read again: {len(reread['pages_read'])} pages"}
    seen = reread["state"] if reread["state"] != "dead" else (last_state or "dead")
    if seen == "parked":
        return {**site, "class": "parked", "detail": site["detail"] + "; in the browser: a hosting default or parking page"}
    what = {"blocked": "a robot check", "login wall": "a sign-in page", "dead": "an empty or title-only page"}.get(seen, seen)
    return {**site, "class": "alive, nothing to read", "detail": site["detail"] + f"; in the browser: {what}"}


def finalize(out_dir: str, reread_file: str, evidence: str) -> dict:
    """Second step, no network: fold the browser re-read of the alive sites into the files of the first step."""
    from runners.base import read_page
    from runners.own_site import page_state
    sites = json.load(open(os.path.join(out_dir, "141-2-dead-sites.json")))
    numbers = json.load(open(os.path.join(out_dir, "141-2-numbers.json")))
    wrong = [w for w in json.load(open(os.path.join(out_dir, "141-2-website-wrong.json"))) if not w.get("from_reread")]
    reread = {x["company_id"]: x for x in json.load(open(reread_file))}
    out = []
    for s in sites:
        last = None
        folder = os.path.join(evidence, s["company_id"])
        if s["class"] == "alive" and os.path.isdir(folder):
            mine = [f for f in sorted((os.path.join(folder, n) for n in os.listdir(folder) if n.endswith(".txt")), key=os.path.getmtime) if s["host"] in open(f, errors="ignore").readline()]
            last = page_state(read_page(mine[-1])) if mine else None
        out.append(after_reread(s, reread.get(s["company_id"]), last))
    have = {w["company_id"] for w in wrong}
    wrong += [{"company_id": s["company_id"], "name": s["name"], "website_on_file": s["website"], "class": s["class"], "detail": s["detail"], "proposed_action": "clear website, keep in notes",
               "from_reread": True} for s in out if s["class"] == "parked" and s["company_id"] not in have]
    numbers.update(dead_by_class=dict(collections.Counter(s["class"] for s in out)), website_wrong=len(wrong))
    for name, data in (("141-2-dead-sites.json", out), ("141-2-website-wrong.json", wrong), ("141-2-numbers.json", numbers)):
        with open(os.path.join(out_dir, name), "w") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=1)
    return numbers


def mx_reason(d: dict) -> str | None:
    """Why mail to this domain cannot be delivered (None: it can, or DNS did not answer and nothing is claimed)."""
    if d["status"] == "NXDOMAIN":
        return "domain does not exist (NXDOMAIN)"
    if d["status"] != "NOERROR" or d["mx_status"] != "NOERROR":
        return None  # DNS did not answer cleanly: unknown, never listed as undeliverable
    if d["has_mx"]:
        return None
    return "no MX record; the domain has an address, so some servers may still try it" if d["has_a"] else "no MX record and no address"


def main(argv=None) -> int:
    home = os.path.expanduser("~/Downloads/_claude-work/applists")
    ap = argparse.ArgumentParser(description="Prove the dead sites with dig + curl and check MX for every contact domain. Nothing sent to the app, nothing changed.")
    ap.add_argument("--attempts", default=os.path.join(home, "140-2-attempts.json"))
    ap.add_argument("--status-final", default=os.path.join(home, "leaked-status-final.json"))
    ap.add_argument("--audit-view", default=os.path.join(home, "audit-view.json"))
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--finalize", help="attempts file of the browser re-read of the alive sites: fold it into the files in --out-dir; no network")
    ap.add_argument("--evidence", default=os.path.join(home, "evidence"))
    a = ap.parse_args(argv)
    if a.finalize:
        print(json.dumps(finalize(a.out_dir, a.finalize, a.evidence), ensure_ascii=False))
        return 0
    attempts = json.load(open(a.attempts))
    final = [r for r in json.load(open(a.status_final)) if not r.get("merged") and not r.get("archived")]
    live = {r["id"]: r for r in final}
    contacts: dict = {}  # email -> {company_id, company, person}
    for r in final:
        for e in r.get("emails") or []:
            contacts.setdefault(e.lower(), {"company_id": r["id"], "company": r.get("name"), "person": None})
    for p in json.load(open(a.audit_view)):
        e = (p.get("email") or "").lower()
        if e and p.get("company_id") in live:
            c = contacts.setdefault(e, {"company_id": p["company_id"], "company": p.get("company"), "person": None})
            c["person"] = c["person"] or p.get("name")
    by_domain: dict = collections.defaultdict(list)
    for e in contacts:
        if "@" in e:
            by_domain[e.rsplit("@", 1)[1]].append(e)
    dead = [x for x in attempts if x["state"] == "dead"]
    blocked = [x for x in attempts if x["state"] == "blocked"]
    with concurrent.futures.ThreadPoolExecutor(8) as pool:
        sites = list(pool.map(lambda r: check_site(r, by_domain), dead))
        blocks = list(pool.map(check_blocked, blocked))
    domains = sorted(d for d in by_domain if not FREE_MAIL.match(d))
    with concurrent.futures.ThreadPoolExecutor(16) as pool:
        mx = dict(zip(domains, pool.map(dns, domains)))
    bad = {d: mx_reason(v) for d, v in mx.items() if mx_reason(v)}
    unknown = sorted(d for d, v in mx.items() if v["status"] not in ("NOERROR", "NXDOMAIN") or (v["status"] == "NOERROR" and v["mx_status"] != "NOERROR"))
    os.makedirs(a.out_dir, exist_ok=True)
    rows = sorted(((contacts[e]["company"], contacts[e]["person"] or "", e, bad[d]) for d in bad for e in by_domain[d]), key=lambda r: (str(r[0]), r[2]))
    with open(os.path.join(a.out_dir, "141-2-undeliverable.csv"), "w", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["company", "person", "email", "reason"])
        w.writerows(rows)
    wrong = [{"company_id": s["company_id"], "name": s["name"], "website_on_file": s["website"], "class": s["class"], "detail": s["detail"],
              "proposed_action": "clear website, keep in notes"} for s in sites if s["class"] in ("nxdomain", "no web server", "parked")]
    wrong += [{"company_id": x["company_id"], "name": x["name"], "website_on_file": x["website"], "class": "parked", "detail": x["note"], "proposed_action": "clear website, keep in notes"}
              for x in attempts if x["state"] == "parked"]
    mx_domains = sorted(({"domain": d, "reason": bad[d], "contacts": len(by_domain[d]), "emails": sorted(by_domain[d])} for d in bad), key=lambda r: (-r["contacts"], r["domain"]))
    by_class = collections.Counter(s["class"] for s in sites)
    strict = [r for r in rows if "may still try" not in r[3]]
    numbers = {"dead_checked": len(sites), "dead_by_class": dict(by_class), "dead_with_mx": sum(s["has_mx"] for s in sites), "blocked_checked": len(blocks),
               "blocked_by_code": dict(collections.Counter(str(b["http_code"]) for b in blocks)), "blocked_by_product": dict(collections.Counter(str(b["product"]) for b in blocks)),
               "blocked_now_answering": sum(b["now"].startswith("answers") for b in blocks), "live_companies": len(final), "contact_emails": len(contacts),
               "domains_checked": len(domains), "free_mail_domains_skipped": len(by_domain) - len(domains), "domains_undeliverable": len(bad),
               "domains_by_reason": dict(collections.Counter(bad.values())), "undeliverable_contacts": len(rows), "undeliverable_contacts_no_address_or_nxdomain": len(strict),
               "domains_dns_unknown": len(unknown), "website_wrong": len(wrong), "at": now(), "spent_usd": 0.0}
    for name, data in (("141-2-dead-sites.json", sites), ("141-2-blocked.json", blocks), ("141-2-website-wrong.json", wrong), ("141-2-mx-domains.json", {"no_mail": mx_domains, "dns_unknown": unknown}),
                       ("141-2-numbers.json", numbers)):
        with open(os.path.join(a.out_dir, name), "w") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=1)
    print(json.dumps(numbers, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
