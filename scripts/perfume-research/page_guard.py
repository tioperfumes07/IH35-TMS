#!/usr/bin/env python3
"""ROUND 174.2 — what a fetcher may SAVE as a company's evidence. Shared by pagetext.py, site_email_lane.py and extract.py.

Two checks, both before a file is written:
  page_verdict(text, http_code)        -> "" when the page is content, else the reason it is NOT evidence:
                                          blocked (401/403/429/503, Cloudflare "Attention Required" / "Just a moment", captcha,
                                          access denied), gone (404/410, "page not found"), error (5xx), parked (for sale,
                                          parking, suspended, default server page), coming soon / under construction, empty.
  host_belongs(url, own_domains, name) -> "" when the URL's host is the company's own (one of its email domains, or its
                                          host carries the company's name), else the reason: a search-result / social /
                                          directory / whois / parking host, or another firm's site.
A refused page is never saved: it is appended to evidence/_refused-174-2.jsonl ({company_id, url, reason, at}) so a retry can
route the company to another source (his own mail) instead of counting it as researched.
"""
from __future__ import annotations

import datetime
import json
import os
import re
import unicodedata

CHALLENGE = re.compile(r"attention required|just a moment|security check|one more step|please wait while we|checking your browser|cf-browser-verification|cf-chl|ddos protection by|"
                       r"verify you are (a )?human|are you a robot|captcha|access denied|request blocked|you have been blocked|"
                       r"incapsula|perimeterx|enable javascript and cookies to continue|403 forbidden|forbidden", re.I)
GONE = re.compile(r"404 not found|page not found|p[aá]gina no encontrada|error 404|not found on this server|410 gone|"
                  r"this page (does not|doesn.t) exist|no se encontr[oó] la p[aá]gina", re.I)
ERROR = re.compile(r"error 5\d\d|50[0-4] (internal server error|bad gateway|service unavailable|gateway time-?out)|"
                   r"service (temporarily )?unavailable|site can.?t be reached|this site can.?t be reached|err_[a-z_]+", re.I)
PARKED = re.compile(r"domain (is )?for sale|buy this domain|this domain may be for sale|parked (free|domain|by)|domain parking|"
                    r"hugedomains|sedo\b|dan\.com|afternic|bodis|account (has been )?suspended|this account has been suspended|"
                    r"default web (site )?page|it works!|apache2? (ubuntu )?default page|welcome to nginx|index of /|"
                    r"domain has expired|renew (your|this) domain|website expired|godaddy\b.*(parked|domain)", re.I)
SOON = re.compile(r"coming soon|pr[oó]ximamente|under construction|en construcci[oó]n|launching soon|site is being built|"
                  r"we.?ll be back soon|maintenance mode|en mantenimiento", re.I)
# hosts that are never a company's own site, whatever the search engine pointed at
FOREIGN_HOST = re.compile(r"(^|\.)(facebook|fb|instagram|linkedin|twitter|x|youtube|tiktok|pinterest|whatsapp|wa|threads|"
                          r"microsoft|bing|live|msn|google|goo|gstatic|apple|amazon|ebay|etsy|mercadolibre|wikipedia|wikidata|"
                          r"yelp|bbb|dnb|zoominfo|rocketreach|signalhire|lusha|apollo|crunchbase|bloomberg|opencorporates|"
                          r"voterdirectory|voterrecords|informer|allbiz|all-biz|alibaba|aliexpress|indiamart|tradeindia|"
                          r"made-in-china|globalsources|kompass|europages|yellowpages|paginasamarillas|seccionamarilla|"
                          r"manta|cylex|hotfrog|brownbook|chamberofcommerce|buzzfile|wyzen|whois|who\.is|domaintools|"
                          r"godaddy|namecheap|sedo|hugedomains|dan|afternic|bodis|duckduckgo|yahoo|baidu|yandex|"
                          r"tripadvisor|foursquare|mapquest|waze|linktr|linktree|bit|tinyurl|wix|wixsite|weebly|"
                          r"squarespace|blogspot|wordpress)\.[a-z.]+$", re.I)
FREE_MAIL = re.compile(r"^(gmail|googlemail|hotmail|outlook|live|msn|yahoo|ymail|aol|icloud|me|mac|prodigy|att|sbcglobal|"
                       r"bellsouth|comcast|verizon|cox|earthlink|protonmail|gmx|mail|zoho|rocketmail|terra|uol|bol|ig|"
                       r"hotmail\.co|yahoo\.co|t-online|web|libero|orange|wanadoo|free|laposte|rediffmail)\.", re.I)
LEGAL = {"inc", "llc", "ltd", "corp", "co", "sa", "de", "cv", "srl", "sl", "gmbh", "the", "and", "y", "s", "a", "c", "v", "rl",
         "sas", "limited", "company", "group", "grupo", "international", "trading", "perfumes", "perfume", "fragrances", "store", "shop"}


def _words(text: str) -> list[str]:
    t = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode().lower()
    return re.findall(r"[a-z0-9]+", t)


# an OFFICIAL registry is evidence under the owner's rule (a government business-entity record), whatever its host
REGISTRY_HOST = re.compile(r"(\.gov(\.[a-z]{2})?|\.gob\.[a-z]{2}|\.gouv\.fr|\.gc\.ca|companieshouse\.gov\.uk|\.gv\.at|\.admin\.ch)$", re.I)


def host_of(url: str) -> str:
    m = re.match(r"^[a-z]+://([^/:?#]+)", (url or "").strip(), re.I)
    return re.sub(r"^www\d?\.", "", m.group(1).lower()) if m else ""


def page_verdict(text: str, http_code: int | None = None) -> str:
    t = (text or "").strip()
    if http_code:
        if http_code in (401, 403, 406, 429, 451, 503):
            return f"blocked: HTTP {http_code}"
        if http_code in (404, 410):
            return f"gone: HTTP {http_code}"
        if http_code >= 500:
            return f"error: HTTP {http_code}"
        if http_code >= 400:
            return f"blocked: HTTP {http_code}"
    words = len(t.split())
    if words < 25:
        return "empty: almost no text"
    head = t[:1500]
    # the markers only decide on a SHORT page: a real shop that says "coming soon" about one product keeps its content
    if words < 400:
        for rx, why in ((CHALLENGE, "blocked: challenge / access-denied page"), (GONE, "gone: page not found"),
                        (ERROR, "error: server error page"), (PARKED, "parked: parking / for-sale / default page"),
                        (SOON, "coming soon / under construction")):
            if rx.search(head):
                return why
    elif CHALLENGE.search(head[:300]) or PARKED.search(head[:300]):
        return "blocked or parked: marker in the page title"
    return ""


def host_belongs(url: str, own_domains, company_name: str) -> str:
    h = host_of(url)
    if not h:
        return "not a URL"
    if REGISTRY_HOST.search(h):
        return ""
    if FOREIGN_HOST.search(h):
        return f"foreign: {h} is a search / social / directory / whois / parking host, never a company's own site"
    for d in own_domains or ():
        d = (d or "").lower().strip()
        if d and not FREE_MAIL.match(d) and (h == d or h.endswith("." + d) or d.endswith("." + h)):
            return ""
    label = re.sub(r"[^a-z0-9]", "", h.split(".")[0] if not h.split(".")[0] in ("shop", "store", "tienda") else h.split(".")[1])
    words = [w for w in _words(company_name) if w not in LEGAL and len(w) >= 3]
    if "@" in (company_name or ""):   # a record named after its address: only the local part names it, never the mail host
        company_name = company_name.split("@")[0]
        words = [w for w in _words(company_name) if w not in LEGAL and len(w) >= 3]
    joined = "".join(_words(company_name))
    if label and len(label) >= 4 and (label in joined or (len(joined) >= 4 and joined in label)):
        return ""
    if words and any(len(w) >= 5 and w in label for w in words) and sum(1 for w in words if w in label) >= min(2, len(words)):
        return ""
    return f"foreign: {h} is neither one of the company's email domains nor named after it"


def refuse(evidence_root: str, company_id: str, url: str, reason: str) -> None:
    os.makedirs(evidence_root, exist_ok=True)
    with open(os.path.join(evidence_root, "_refused-174-2.jsonl"), "a", encoding="utf-8") as fh:
        fh.write(json.dumps({"company_id": company_id, "url": url, "reason": reason,
                             "at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}, ensure_ascii=False) + "\n")


def company_identity(export: dict, company_id: str) -> tuple[set, str]:
    """(own email domains, name) of one company in an engine export."""
    name = next((c.get("name") or "" for c in export["companies"] if c["id"] == company_id), "")
    doms = set()
    for p in export["people"]:
        if p.get("company_id") == company_id:
            for e in [p.get("email"), *(p.get("other_emails") or [])]:
                if e and "@" in e:
                    doms.add(e.rsplit("@", 1)[1].lower())
    if "@" in name:
        doms.add(name.rsplit("@", 1)[1].lower().strip())
    return doms, name
