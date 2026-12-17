#!/usr/bin/env python3
"""ROUND 178.2 — own-site contact crawler for the leaked companies that already have a website.

For every live leaked company with a non-empty `website`, fetch ONLY that site (registrable host of `website`):
  root, /contact, /contacto, /contact-us, /about, /about-us, /impressum, /kontakt, /nosotros
Every page goes through page_guard first (no block / 404 / parked / coming-soon page, no redirect to another host) and is
saved as evidence-178-2/<company_id>/NN-<host>.txt (line 1 URL, line 2 FETCHED). From the SAVED text only:
  phone       a tel: link, or a number on a line that carries a phone label (fax lines never)
  address     a postal block (street words + number, or a postal code), with city / state / zip / country when the block
              says them (US "City, ST 12345"; Mexico "C.P. 12345"; a country name in the block)
  country     only the country printed in that postal block
  legal_name  an entity-suffix name (Inc, LLC, Ltd, GmbH, S.A., S. de R.L., Pvt, BV, SARL, SRL, Pty) that carries a word of
              the company's name or site — a platform / payment / partner firm never (kind company_name -> legal_name, R175)
  person      a person's full name next to a job title on the same line or the line beside it
Each value becomes a candidate {company_id, kind, value, evidence_url (the page fetched), evidence_text (the saved line),
evidence_file, company_website}. FILL BLANK ONLY: a field already on the record is never a candidate — a different value is
logged in 178-2-conflicts.json, never queued. Guard: scripts/verify-own-site-evidence-url-required.mjs.

  python3 scripts/perfume-research/own_site_crawler_178.py --export <fresh engine export> [--limit N] [--workers 12]
"""
from __future__ import annotations

import argparse
import collections
import concurrent.futures
import datetime
import glob
import hashlib
import html
import json
import os
import re
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unicodedata
import urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import page_guard as pg  # noqa: E402
import lane_gate  # noqa: E402
from research_law import OUT, company_scope, name_from_address  # noqa: E402
from harvest_names import is_person  # noqa: E402
import pagetext as pt  # noqa: E402

PATHS = ["", "/contact", "/contacto", "/contact-us", "/about", "/about-us", "/impressum", "/kontakt", "/nosotros"]
# ROUND 179.8: a Shopify store answers 404 to every guessed path above; its contact data lives on these
SHOPIFY_PATHS = ["", "/policies/contact-information", "/pages/contact", "/pages/contact-us", "/pages/about-us"]
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"
_lock = threading.Lock()

# ---------- host -------------------------------------------------------------------------------------------------------
SECOND_LEVEL = {"com", "co", "net", "org", "gob", "gov", "edu", "ac", "or", "ne", "go"}


def registrable(host_or_url: str) -> str:
    """example.com / example.com.mx / example.co.uk — the same rule as the guard's registrableHost()."""
    h = host_or_url.strip().lower()
    if "://" in h:
        h = urllib.parse.urlparse(h).netloc
    h = re.sub(r"^www\d?\.", "", h.split("@")[-1].split(":")[0].strip("."))
    parts = [p for p in h.split(".") if p]
    if len(parts) > 2 and parts[-2] in SECOND_LEVEL and len(parts[-1]) == 2:
        return ".".join(parts[-3:])
    return ".".join(parts[-2:])


def site_root(website: str) -> str:
    if len((website or "").split()) != 1:
        return ""          # empty, or a note beside the URL ("unverified — a directory lists another firm"): not a verified own site
    s = website.strip()
    if not re.match(r"^https?://", s, re.I):
        s = "https://" + s.lstrip("/")
    u = urllib.parse.urlparse(s)
    if not u.netloc or "." not in u.netloc:
        return ""
    return f"{u.scheme}://{u.netloc}"


# ---------- fetch ------------------------------------------------------------------------------------------------------
CURL_FAIL = {6: "dns: host does not resolve", 7: "connect: connection refused", 28: "timeout: no answer", 52: "error: empty reply",
             56: "error: connection reset", 47: "error: redirect loop"}
TLS_EXIT = {35, 51, 53, 54, 58, 59, 60, 77, 80, 83, 90, 91}


def curl_fail(exit_code: int) -> str:
    """ROUND 179.8: why a GET got no HTTP answer, from curl's exit code (178.2 logged every one of these as a timeout)."""
    if exit_code in TLS_EXIT:
        return f"tls: certificate / handshake failed (curl {exit_code})"
    return CURL_FAIL.get(exit_code, f"timeout: no answer (curl {exit_code})")


def curl(url: str) -> tuple[int, str, str]:
    """(http code, final url, html) by a plain GET (this Python carries no CA bundle; curl does). No answer: (0, why, '')."""
    with tempfile.NamedTemporaryFile(suffix=".html") as tmp:
        try:
            out = subprocess.run(["curl", "-sL", "--max-redirs", "6", "-m", "20", "-A", UA, "-H", "Accept-Language: en-US,en;q=0.8,es;q=0.6",
                                  "-o", tmp.name, "-w", "%{http_code} %{url_effective}", url], capture_output=True, text=True, timeout=30)
        except subprocess.TimeoutExpired:
            return 0, "timeout: no answer", ""
        code, _, final = (out.stdout or "000 ").partition(" ")
        if int(code or 0) == 0 or (out.returncode and code.startswith("3")):      # a redirect whose target never answered (bad certificate ...)
            return 0, curl_fail(out.returncode), ""
        body = open(tmp.name, "rb").read(3_000_000).decode("utf-8", "ignore")
    return int(code or 0), final.strip() or url, body


def root_variants(base: str) -> list[str]:
    """ROUND 179.8: the same host a second way when the root gives no answer — www. on / off, and http:// after a TLS failure.
    Never another registrable host."""
    u = urllib.parse.urlparse(base)
    host = u.netloc
    other = host[4:] if host.startswith("www.") else "www." + host
    return [f"{u.scheme}://{other}", f"http://{host}", f"http://{other}"]


def text_of(dom: str) -> str:
    x = re.sub(r"(?is)<(script|style|noscript|svg)\b.*?</\1>", " ", dom)
    x = re.sub(r"(?i)<br\s*/?>|</(p|div|li|h\d|tr|td|address|span|a|footer|section)>", "\n", x)
    x = html.unescape(re.sub(r"<[^>]+>", " ", x))
    return "\n".join(re.sub(r"[ \t ]+", " ", ln).strip() for ln in x.splitlines() if ln.strip())


def tel_links(dom: str) -> list[str]:
    out = []
    for m in re.finditer(r'href=["\']tel:([^"\']+)["\']', dom, re.I):
        t = urllib.parse.unquote(html.unescape(m.group(1))).strip()
        if t and t not in out:
            out.append(t)
    return out


def page_copy(dom: str) -> str:
    t = text_of(dom)
    tels = tel_links(dom)
    return t + ("\n\n--- TEL LINKS ON THIS PAGE ---\n" + "\n".join(tels) if tels else "")


def chrome(url: str) -> str:
    prof = os.path.join(tempfile.gettempdir(), f"chrome-178-{threading.get_ident()}")
    try:
        out = subprocess.run([pt.CHROME, "--headless=new", "--disable-gpu", f"--user-data-dir={prof}", *pt.plain_http_flags(url),
                              "--virtual-time-budget=8000", "--timeout=20000", "--dump-dom", url], capture_output=True, text=True, timeout=45)
        return out.stdout or ""
    except subprocess.TimeoutExpired:
        return ""


LINK_WORD = re.compile(r"contact|contacto|cont[aá]ctanos|about|nosotros|quienes|qui[eé]nes|acerca|kontakt|impressum|team|equipo|our-story|historia", re.I)


NOT_A_PAGE = ("mailto:", "tel:", "javascript:")


def contact_links(dom: str, page_url: str, site: str) -> list[str]:
    out = []
    for m in re.finditer(r'<a\b[^>]*href=["\']([^"\'#]+)["\'][^>]*>(.*?)</a>', dom, re.I | re.S):
        href, label = html.unescape(m.group(1)).strip(), re.sub(r"<[^>]+>", " ", m.group(2))
        if href.lower().startswith(NOT_A_PAGE):
            continue
        if not (LINK_WORD.search(href) or LINK_WORD.search(label)):
            continue
        u = urllib.parse.urljoin(page_url, href).split("#")[0]
        if registrable(u) == site and u not in out and not re.search(r"\.(pdf|jpg|png|zip)$", u, re.I):
            out.append(u)
    return out


def save(root: str, cid: str, url: str, copy: str, how: str = "plain HTTP GET") -> str:
    d = os.path.join(root, cid)
    with _lock:
        os.makedirs(d, exist_ok=True)
        n = len([f for f in os.listdir(d) if f.endswith(".txt")]) + 1
        path = os.path.join(d, f"{n:02d}-{urllib.parse.urlparse(url).netloc.replace(':', '_')}.txt")
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(f"URL: {url}\nFETCHED: {datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')} ({how})\n\n{copy}\n")
    return path


def refuse(root: str, cid: str, url: str, why: str) -> None:
    with _lock:
        os.makedirs(root, exist_ok=True)
        with open(os.path.join(root, "_refused-178-2.jsonl"), "a", encoding="utf-8") as fh:
            fh.write(json.dumps({"company_id": cid, "url": url, "reason": why, "at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}) + "\n")


SHOPIFY_EDGE = "23.227.38."          # every Shopify store answers from this range, and it counts requests per CLIENT, not per store
EDGE_PACE = float(os.environ.get("OWN_SITE_EDGE_PACE", "0.5"))
_edge_lock, _edge_next = threading.Lock(), [0.0]


def on_shopify(url: str) -> bool:
    try:
        return socket.gethostbyname(urllib.parse.urlparse(url).hostname or "").startswith(SHOPIFY_EDGE)
    except (OSError, UnicodeError):
        return False


def edge_wait(extra: float = 0.0) -> None:
    """One queue for ALL Shopify stores: 20 workers on 20 stores are one client to that edge (HTTP 429 on 72 home pages, 179.2)."""
    with _edge_lock:
        at = max(time.monotonic(), _edge_next[0])
        _edge_next[0] = at + EDGE_PACE + extra
    time.sleep(max(0.0, at - time.monotonic()))


THROTTLED = {429, 403, 503}
PACE = float(os.environ.get("OWN_SITE_PACE", "0.8"))      # seconds between two pages of ONE site (178.2 sent nine at once: HTTP 429)


def canonical_ok(dom: str, url: str) -> bool:
    """Chrome does not say where a redirect landed: a page whose canonical / og:url names another host is not this site's page."""
    for m in re.finditer(r'<(?:link[^>]+rel=["\']canonical["\'][^>]*href|meta[^>]+property=["\']og:url["\'][^>]*content)=["\']([^"\']+)', dom, re.I):
        if m.group(1).startswith("http") and registrable(m.group(1)) != registrable(url):
            return False
    return True


def fetch(url: str, shopify: bool = False) -> tuple[int, str, str, str]:
    """(code, final, dom, how). A 429 / 403 / 503 is tried ONCE more after a pause, then ONCE in headless Chrome — never a loop."""
    if shopify:
        edge_wait()
    code, final, dom = curl(url)
    how = "plain HTTP GET"
    if code in THROTTLED:
        if shopify:
            edge_wait(5 if code == 429 else 0)     # the whole edge waits, not this store alone
        time.sleep(6 if code == 429 else 2)
        code, final, dom = curl(url)
        if code in THROTTLED and os.path.exists(pt.CHROME) and registrable(final) == registrable(url):
            cdom = chrome(final)
            if len(text_of(cdom).split()) >= 60 and not pg.page_verdict(text_of(cdom), 200) and canonical_ok(cdom, url):
                return 200, final, cdom, "headless Chrome (plain GET answered HTTP 429/403/503)"
    if code and code < 400 and len(text_of(dom).split()) < 60 and os.path.exists(pt.CHROME) and registrable(final) == registrable(url):
        cdom = chrome(final)
        if len(text_of(cdom).split()) > len(text_of(dom).split()) and canonical_ok(cdom, url):
            dom, how = cdom, "headless Chrome"
    return code, final, dom, how


def crawl(row: dict, root: str) -> dict:
    """Fetch the nine paths of one company's own site; save the guarded pages. -> {pages:[(url,path,text)], refused:[...]}"""
    base, site = row["root"], registrable(row["root"])
    pages, refused, seen = [], [], set()
    shopify = on_shopify(base)
    code, final, dom, how = fetch(base, shopify)
    if code == 0:                                  # ROUND 179.8: the root gave no answer — the same host a second way, once each
        first = final
        for alt in root_variants(base):
            code, final, dom, how = fetch(alt)
            if code:
                base = alt
                break
        if code == 0:
            refused.append((row["root"], first))
            for url, why in refused:
                refuse(root, row["company_id"], url, why)
            return {"pages": [], "refused": refused}
    first_answer = (code, final, dom, how)
    queue, tried = [base + p for p in (SHOPIFY_PATHS if shopify else PATHS)], set()
    while queue:
        url = queue.pop(0)
        if url.rstrip("/").lower() in tried:
            continue
        tried.add(url.rstrip("/").lower())
        if first_answer:
            code, final, dom, how = first_answer
            first_answer = None
        else:
            time.sleep(PACE)
            code, final, dom, how = fetch(url, shopify)
        if code == 0:
            refused.append((url, final))
            continue
        if registrable(final) != site:
            refused.append((url, f"redirected off the company's own site to {urllib.parse.urlparse(final).netloc}"))
            if url == base:
                break          # the whole site moved to another host
            continue
        copy = page_copy(dom)
        why = pg.page_verdict(text_of(dom), code if not how.startswith("headless Chrome (") else 200)
        if why:
            refused.append((url, why))
            if url == base and why.startswith(("blocked", "parked")):
                break          # ROUND 179.8: the home page refused us twice and Chrome too, or the domain is for sale
            continue
        h = hashlib.sha1(copy.encode()).hexdigest()
        if h in seen:          # /contacto answered with the home page again
            continue
        seen.add(h)
        if url == base:        # the home page's OWN contact / about / team links (Shopify /pages/contact, /contact-us.html ...)
            for link in contact_links(dom, final, site)[:4]:
                queue.insert(len(pages), link)
        pages.append((final, save(root, row["company_id"], final, copy, how), copy))
    for url, why in refused:
        refuse(root, row["company_id"], url, why)
    return {"pages": pages, "refused": refused}


# ---------- extract ----------------------------------------------------------------------------------------------------
PHONE_LABEL = re.compile(r"(?<![\w])(phone|t[eé]l[eé]?f?o?n?o?s?|tel\.?|call( us)?|ll[aá]m[ae]nos|whats ?app|celular|cel\.?|mobile|m[oó]vil|"
                         r"telephone|toll[- ]free|office|oficina|ph\.?|hotline|text( to [a-z]+)?|sms|전화|contacto|contact( us)?( at)?:?)(?![\w])", re.I)
# ROUND 179.8: the one-letter labels a contact block prints before a number ("T: +357 25310125", "P: 480-968-7980", "M +39 ...")
SHORT_LABEL = re.compile(r"(?:^|[\s|])(?:t|p|m|tel|t[eé]l|mob|ph)\s*[:.]?\s*(?=[+(]?\d)", re.I)
FAX = re.compile(r"\bfax\b", re.I)
FAX_BEFORE = re.compile(r"(?:\bfax|(?:^|[\s|])f)\s*[:.]?\s*$", re.I)
NUMBER = re.compile(r"(?<![\w/.-])(\(?\+?\s?\(?\d[\d ().\-]{8,20}\d)(?![\w/-])")
ID_LINE = re.compile(r"\b(nip|regon|krs|vat|abn|acn|rfc|cnpj|cif|nif|ein|duns|reg(?:istration)?\.?\s*(?:no|number|nr)|tax\s?id|rcs|siren|siret|hrb|iban|gst|"
                     r"license|licencia)\b|등록번호|税号", re.I)          # a tax / registry number, never a phone
PHONE_WORD = re.compile(r".*\b(tel|phone|t[eé]l)", re.I)
CODE_LINE = re.compile(r"\{[%{]|%\}|\\u003|function\s*\(|\"\s*:\s*[\"\[{]")     # a template / JSON left in the page text
PLACEHOLDER = ("1234567890", "0123456789", "9876543210", "5555555555")


def phone_ok(raw: str) -> str:
    digits = re.sub(r"\D", "", raw)
    if not 10 <= len(digits) <= 15 or len(set(digits)) <= 2 or any(p in digits for p in PLACEHOLDER):
        return ""
    if re.match(r"(19|20)\d{2}[.\-/](0?[1-9]|1[0-2])[.\-/]?\d", raw.strip()) or re.search(r"(?:\b\d\s+){4}", raw):      # a date / version, a pager
        return ""
    if re.match(r"\(?\+\s?0", raw.strip()) or (len(digits) > 12 and re.fullmatch(r"\d+", raw.strip())):     # "+00 ..." / a product code
        return ""
    if re.fullmatch(r"(19|20)\d{2}[ \-]?(19|20)\d{2}.*", raw.strip()):        # a year range, not a phone
        return ""
    return raw.strip().strip(".,;:")


def bare_phone_line(ln: str) -> bool:
    """ROUND 179.8: a short line that is only a phone number (a footer / contact block prints "+1 (908) 222-8080" alone)."""
    m = NUMBER.search(ln)
    if len(ln) > 60 or not m or re.fullmatch(r"\d+", m.group(1).strip()):      # digits with no +, space, dash or dot say nothing
        return False
    rest = NUMBER.sub(" ", ln)
    return len(re.findall(r"[A-Za-zÀ-ÿ]{2,}", rest)) <= 2 and not re.search(r"[$€£@]|sku|isbn|order|#\s?\d", ln, re.I)


def phones(text: str) -> list[tuple[str, str]]:
    out, lines = [], text.splitlines()
    if "--- TEL LINKS ON THIS PAGE ---" in text:
        for ln in text.split("--- TEL LINKS ON THIS PAGE ---", 1)[1].splitlines():
            v = phone_ok(ln)
            if v:
                out.append((v, f"tel: link on the page: {ln.strip()}"))
    for i, ln in enumerate(lines):
        if ln.startswith("--- TEL LINKS"):
            break
        if ID_LINE.search(ln) and not PHONE_WORD.match(ln) or CODE_LINE.search(ln) or len(ln) > 600:
            continue
        if FAX.search(ln) and not PHONE_LABEL.search(ln.split("fax")[0] if "fax" in ln.lower() else ln):
            continue
        ctx = ln if (PHONE_LABEL.search(ln) or SHORT_LABEL.search(ln) or bare_phone_line(ln)) else ""
        if not ctx and i and PHONE_LABEL.fullmatch(lines[i - 1].strip(" :")):
            ctx = lines[i - 1] + " " + ln
        if not ctx:
            continue
        for m in NUMBER.finditer(ln):
            if FAX_BEFORE.search(ln[max(0, m.start() - 12):m.start()]):
                continue
            v = phone_ok(m.group(1))
            if v:
                out.append((v, ctx.strip()[:300]))
    return out


US_STATES = {"AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD", "MA",
             "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN",
             "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY", "DC", "PR"}
COUNTRIES = {"united states": "United States", "usa": "United States", "u.s.a.": "United States", "estados unidos": "United States",
             "mexico": "Mexico", "méxico": "Mexico", "canada": "Canada", "united kingdom": "United Kingdom", "uk": "United Kingdom",
             "england": "United Kingdom", "france": "France", "spain": "Spain", "españa": "Spain", "italy": "Italy", "italia": "Italy",
             "germany": "Germany", "deutschland": "Germany", "netherlands": "Netherlands", "the netherlands": "Netherlands",
             "belgium": "Belgium", "switzerland": "Switzerland", "schweiz": "Switzerland", "austria": "Austria", "österreich": "Austria",
             "poland": "Poland", "polska": "Poland", "portugal": "Portugal", "ireland": "Ireland", "sweden": "Sweden", "denmark": "Denmark",
             "norway": "Norway", "finland": "Finland", "greece": "Greece", "turkey": "Turkey", "türkiye": "Turkey",
             "united arab emirates": "United Arab Emirates", "uae": "United Arab Emirates", "dubai": "United Arab Emirates",
             "saudi arabia": "Saudi Arabia", "india": "India", "china": "China", "hong kong": "Hong Kong", "singapore": "Singapore",
             "japan": "Japan", "korea": "South Korea", "south korea": "South Korea", "australia": "Australia", "new zealand": "New Zealand",
             "brazil": "Brazil", "brasil": "Brazil", "argentina": "Argentina", "colombia": "Colombia", "chile": "Chile", "peru": "Peru",
             "perú": "Peru", "guatemala": "Guatemala", "panama": "Panama", "panamá": "Panama", "costa rica": "Costa Rica",
             "dominican republic": "Dominican Republic", "república dominicana": "Dominican Republic", "puerto rico": "Puerto Rico",
             "israel": "Israel", "lebanon": "Lebanon", "egypt": "Egypt", "south africa": "South Africa", "nigeria": "Nigeria",
             "pakistan": "Pakistan", "bangladesh": "Bangladesh", "vietnam": "Vietnam", "thailand": "Thailand", "philippines": "Philippines",
             "indonesia": "Indonesia", "malaysia": "Malaysia", "czech republic": "Czech Republic", "hungary": "Hungary", "romania": "Romania",
             "bulgaria": "Bulgaria", "ukraine": "Ukraine", "lithuania": "Lithuania", "latvia": "Latvia", "estonia": "Estonia"}
STREET = re.compile(r"\b(\d{1,6}[A-Za-z]?\s+[\w.' -]{2,40}\s(st|street|ave|avenue|blvd|boulevard|rd|road|dr|drive|ln|lane|way|pkwy|parkway|hwy|highway|ct|court|pl|place|"
                    r"cir|circle|ter|terrace|sq|square)\b\.?|\b(calle|av\.?|avenida|blvd\.?|boulevard|calzada|carretera|privada|col\.?|colonia)\s+[\w.]"
                    r"|\b[\w-]+(stra(ss|ß)e|str\.|weg|gasse|platz|laan|straat|ulica|ul\.|rue|via|viale|corso|carrer|rua)\b\s*\d"
                    r"|\b(suite|ste\.?|unit|piso|oficina|local)\s*#?\d)", re.I)
US_CITY_ZIP = re.compile(r"([A-Z][A-Za-z .'-]{1,30}),\s*([A-Z]{2})\.?\s+(\d{5})(?:-\d{4})?\b")
MX_CP = re.compile(r"\bC\.?\s?P\.?\s*:?\s*(\d{5})\b", re.I)
EU_ZIP_CITY = re.compile(r"\b(\d{4,5}|\d{2}-\d{3})\s+([A-ZÄÖÜÉ][\wäöüéèàçñ' -]{2,30})\b")


CITY_CUT = re.compile(r"(?i)^.*\b(?:st|street|ave|avenue|blvd|boulevard|rd|road|dr|drive|ln|lane|way|pkwy|parkway|hwy|highway|ct|court|pl|place|aly|alley|"
                      r"suite|ste|unit|floor|fl|#\s?\d+)\b\.?,?\s+")


def city_of(raw: str) -> str:
    """ROUND 179.8: the city of "City, ST 12345" is the words after the street ("16A ORCHARD ST. NEW YORK, NY" -> NEW YORK)."""
    return CITY_CUT.sub("", raw).strip(" .,")


def country_in(block: str) -> str:
    low = " " + re.sub(r"[^\wáéíóúñäöüç.' ]+", " ", block.lower()) + " "
    for k in sorted(COUNTRIES, key=len, reverse=True):
        if re.search(rf"(?<![\w.]){re.escape(k)}(?![\w])", low):
            if k in ("uk", "uae", "usa") and not re.search(rf"\b{k}\b", block, re.I):
                continue
            return COUNTRIES[k]
    return ""


SKIP_ADDR = re.compile(r"©|copyright|cookie|privacy|shipping|free shipping|\$\d|order|cart|subscribe|newsletter|http|www\.|@", re.I)


ADDR_LABEL = re.compile(r"(?i)^(?:(?:showroom|office|our|store|mailing|registered|physical)\s+)?(?:address|office|direcci[oó]n|adresse|domicilio|headquarters)\s*:\s*")


def addresses(text: str) -> list[dict]:
    lines = text.split("--- TEL LINKS ON THIS PAGE ---", 1)[0].splitlines()    # the page text, not the tel: link list
    out, used = [], set()
    for i, ln in enumerate(lines):
        if len(ln) > 220 or SKIP_ADDR.search(ln) or not STREET.search(ln):
            continue
        block = [ln]
        for nxt in lines[i + 1:i + 3]:     # a postal block carries on for at most two short lines
            if len(nxt) <= 80 and not SKIP_ADDR.search(nxt) and not STREET.search(nxt) and (US_CITY_ZIP.search(nxt) or MX_CP.search(nxt) or EU_ZIP_CITY.search(nxt) or country_in(nxt)):
                block.append(nxt)
            else:
                break
        b = ", ".join(x.strip(" ,") for x in block)
        b = ADDR_LABEL.sub("", b)
        rec = {"address": b[:300], "evidence_text": " | ".join(block)[:400]}
        m = US_CITY_ZIP.search(b)
        if m and m.group(2) in US_STATES:
            rec.update(city=city_of(m.group(1)), state=m.group(2), zip=m.group(3), country="United States")
        cp = MX_CP.search(b)
        if cp:
            rec.update(zip=cp.group(1))
            rec.setdefault("country", "")
        c = country_in(b)
        if c:
            rec["country"] = c
        if not (m or cp or EU_ZIP_CITY.search(b) or c):
            continue                  # a street line without a postal code or a country is not a postal block
        used.update(range(i, i + len(block)))
        out.append(rec)
    # ROUND 179.8: a "City, ST 12345" / "C.P. 12345" / "75007 Paris, France" line the street rule above did not see — a street
    # word it does not know ("107 Westwing Aly", "74943 CA-111", "DIAZ MIRON, 1819/NO. 311 ... C.P. 22000"), or no street line.
    for i, ln in enumerate(lines):
        if i in used or len(ln) > 160 or SKIP_ADDR.search(ln):
            continue
        m = US_CITY_ZIP.search(ln)
        us = bool(m and m.group(2) in US_STATES)
        cp = MX_CP.search(ln)
        eu = EU_ZIP_CITY.search(ln) if country_in(ln) not in ("", "United States") else None
        if eu and (country_in(eu.group(2)) or not re.search(r"[A-Za-zÀ-ÿ]{3,}", eu.group(2))):
            eu = None                                       # "31010 Italia": the country, not a city
        if eu and len(eu.group(1)) == 4 and country_in(ln) in ("Mexico", "France", "Italy", "Spain", "Germany", "Greece", "Turkey", "Poland"):
            eu = None                                       # five-digit countries: "Acebo 5224 Los Encinos" is a house number
        if eu and (re.fullmatch(r"(19|20)\d{2}", eu.group(1)) or len(ln) > 100):
            eu = None                                       # "En 2013 La Marina ... Forbes México": a year in a sentence
        if not (us or cp or eu):
            continue
        head = ln[:(m.start() if us else cp.start() if cp else eu.start())]
        prev = lines[i - 1].strip() if i else ""
        if re.search(r"\d", head) and re.search(r"[A-Za-z]{3,}", head):
            block = [ln]                                    # the street is on the same line, before the city
        elif prev and i - 1 not in used and len(prev) <= 80 and re.match(r"^\s*\d{1,6}[A-Za-z]?\b|^\s*[A-Za-z].*\b\d{1,6}\b", prev) \
                and not SKIP_ADDR.search(prev) and not bare_phone_line(prev) and not PHONE_LABEL.search(prev) and not TITLE.search(prev):
            block = [prev, ln]                              # the street line right above
        else:
            block = []                                      # only city / state / zip / country: those fields, no street address
        rec = {"evidence_text": " | ".join(block or [ln])[:400]}
        if block:
            rec["address"] = ADDR_LABEL.sub("", ", ".join(x.strip(" ,") for x in block))[:300]
        if us:
            rec.update(city=city_of(m.group(1)), state=m.group(2), zip=m.group(3), country="United States")
        if cp:
            rec["zip"] = cp.group(1)
        c = country_in(ln)
        if c:
            rec["country"] = c
        if eu and not us and not cp:
            rec.update(zip=eu.group(1), city=eu.group(2).strip(" ,"))
        used.add(i)
        out.append(rec)
    return out


SUFFIX = (r"(?:Inc\.?|Incorporated|LLC|L\.L\.C\.|Ltd\.?|Limited|GmbH|S\.A\.(?:\s?de\s?C\.V\.)?|S\.\s?de\s?R\.L\.(?:\s?de\s?C\.V\.)?|"
          r"S\.A\.P\.I\.(?:\s?de\s?C\.V\.)?|Pvt\.?\s?Ltd\.?|B\.?V\.?|SARL|S\.?R\.?L\.?|Pty\.?\s?Ltd\.?|Corp\.?|Corporation|S\.L\.|S\.p\.A\.|AG|Sp\.\s?z\s?o\.o\.)")
LEGAL = re.compile(rf"(?<![\w])((?:[a-z]?[A-Z0-9][\w&'’.\-]*\s)(?:(?:[A-Z0-9][\w&'’.\-]*|and|&|de|y|of|the|von|van|der|da)\s){{0,5}}[A-Z0-9]?[\w&'’.\-]*,?\s?{SUFFIX}|[a-z]?[A-Z0-9][\w&'’.\-]*,?\s{SUFFIX})(?![\w])(?!\s+Edition)")
UI_LEAD = re.compile(r"^(?:learn more about|about us|about|contact us|contact|home\s*-|welcome to|send message|company name:?|address:?|"
                     r"operated by|based in(?: [A-Z][a-z]+){1,2}|copyright|all rights reserved|the)\s+", re.I)
PLATFORM = re.compile(r"\b(shopify|wix|squarespace|wordpress|automattic|godaddy|google|apple|meta|facebook|instagram|amazon|paypal|visa|"
                      r"mastercard|stripe|klarna|afterpay|affirm|microsoft|adobe|bigcommerce|woocommerce|salesforce|mailchimp|hubspot|"
                      r"cloudflare|yotpo|zendesk|fedex|ups|dhl|usps|estafeta|mercado ?libre|oxxo)\b", re.I)


def norm_words(s: str) -> list[str]:
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()
    return [w for w in re.findall(r"[a-z0-9]+", s) if w not in pg.LEGAL and len(w) >= 3]


def legal_names(text: str, name: str, site: str) -> list[tuple[str, str]]:
    own = set(norm_words(name)) | {registrable(site).split(".")[0]}
    out = []
    for ln in text.splitlines():
        if len(ln) > 300:
            continue
        for m in LEGAL.finditer(ln):
            v = re.sub(r"^(?:©|\(c\)|copyright|\d{4}(?:\s?[-–]\s?\d{4})?|all rights reserved|by|of|from|at)\s+", "", m.group(1).strip(), flags=re.I)
            v = re.sub(r"^(?:\d{4}(?:\s?[-–]\s?\d{4})?)\s+", "", v).strip(" ,.")
            v = re.sub(r"^(?:an?\s+)?d\.?b\.?a\.?\s+(?:of\s+)?", "", v, flags=re.I).strip(" ,.")
            for _ in range(3):
                v = UI_LEAD.sub("", v).strip(" ,.-")
            if PLATFORM.search(v) or len(v) < 5 or OUT.search(v):      # L9: a freight / logistics entity is not this prospect's name
                continue
            words = norm_words(v)
            label = registrable(site).split(".")[0]
            if not words or not (set(words) & own or label in "".join(words) or "".join(words) in label):
                continue
            out.append((v, ln.strip()[:300]))
    return out


TITLE = re.compile(r"\b(ceo|cfo|coo|cto|founder|co-?founder|owner|president|vice president|vp|director|managing director|general manager|"
                   r"manager|gerente|director(a)? general|directora?|fundador(a)?|propietari[oa]|due[ñn]o|presidente|"
                   r"sales manager|account manager|head of [a-z]+|gesch[aä]ftsf[uü]hrer(in)?|inhaber(in)?|chief [a-z]+ officer)\b(?!['’]s)", re.I)
PERSON = re.compile(r"^([A-ZÁÉÍÓÚÑÄÖÜ](?:[a-z]{1,2}[A-Z])?[a-záéíóúñäöüß'’\-]+(?:-[A-ZÁÉÍÓÚÑ][a-záéíóúñäöüß]+)?(?:\s[A-Z]\.?)?(?:\s(?:de|del|la|van|von|da|di)?\s?[A-ZÁÉÍÓÚÑÄÖÜ](?:[a-z]{1,2}[A-Z])?[a-záéíóúñäöüß'’\-]+(?:-[A-ZÁÉÍÓÚÑ][a-záéíóúñäöüß]+)?){1,3})$")     # McDaniels / MacDonald (179.8)
# ROUND 179.8: "Perry Antelman CEO, Founder" / "Adolfo Castro Rivas CHIEF EXECUTIVE OFFICER" (the name, then the title, no comma),
# "Katherine Patch Sleipnes (President)", "Gerente General-Raúl Suárez"
NAME_THEN_TITLE = re.compile(r"^[-–•·*\s]*([A-ZÁÉÍÓÚÑÄÖÜ][\w'’.\- ]{3,40}?)\s*\(?\s*(?=(?:co-?)?(?:ceo|cfo|coo|cto|founder|owner|president|chief|managing director|"
                             r"general manager|director|gerente|fundador|presidente|propietari)\b)", re.I)
HONORIFIC_NAME = re.compile(r"\b(?:Mr|Mrs|Ms|Sr|Sra|Dr)\.?\s+([A-ZÁÉÍÓÚÑ][\w'’\-]+(?:\s[A-ZÁÉÍÓÚÑ][\w'’\-]+){1,2})")   # "CEO Mr. Maty Av-Zuk"
TITLE_THEN_NAME = re.compile(r"(?:gerente general|director(?:a)? general|ceo|founder|owner|president(?:e)?|fundador(?:a)?)\s*[-–]\s*([A-ZÁÉÍÓÚÑ][\w'’.\- ]{3,40}?)\s*:?\s*$", re.I)
NOT_PERSON_WORD = re.compile(r"^(maison|malware|contact|about|our|the|team|store|shop|sales|customer|service|support|home|news|privacy|terms|policy|"
                             r"perfume|fragrance|beauty|cosmetics|collection|new|best|gift|shipping|returns|free|call|email|phone|address|"
                             r"monday|tuesday|wednesday|thursday|friday|saturday|sunday|hours|open|closed|follow|meet|read|more|learn|"
                             r"united|states|mexico|city|street|avenue|suite|director|manager|founder|owner|president|mi|mis|tu|su|cuenta|pedido|pedidos|"
                             r"pago|pagos|medios|tracking|carrito|compras|inicio|tienda|productos|ofertas|marcas|login|account|cart|"
                             r"checkout|wishlist|search|menu|blog|faq|careers|jobs|events|press|brands|products|categories)$", re.I)


def TITLE_RANK(t: str) -> int:
    t = t.lower()
    for i, w in enumerate(("owner", "propietari", "due", "inhaber", "founder", "fundador", "ceo", "chief", "president", "presidente",
                           "managing director", "general manager", "director", "gesch", "buyer", "purchas", "sales manager", "vp", "vice")):
        if w in t:
            return i
    return 99


ORG_WORD = re.compile(r"^(chapter|region|affairs|division|department|dept|group|office|offices|services|service|products|product|sales|"
                      r"marketing|operations|finance|legal|business|development|international|global|national|regional|americas|europe|"
                      r"asia|latam|emea|north|south|east|west|central|board|committee|council|foundation|institute|university|college|"
                      r"school|center|centre|company|corporation|holdings|partners|capital|ventures|lending|retail|wholesale|brand|brands|"
                      r"media|digital|editorial|production|design|creative|studio|studios|labs|lab|projects|project|division|unit|"
                      r"america|canada|york|texas|florida|california|london|paris|dubai|miami|toronto|madrid|spain|france|italy|germany|"
                      r"mexico|china|india|japan|club|association|network|forum|summit|awards|magazine|news|journal|times|daily|weekly|"
                      r"resources|human|people|talent|technology|technologies|systems|solutions|logistics|supply|chain|procurement|"
                      r"mitarbeiter|freie|team|staff|members|member|customer|client|clients|support|care|success|relations|investor|"
                      r"investors|press|public|communications|strategy|innovation|research|quality|compliance|risk|security|data|new|"
                      r"job|description|management|experience|professional|trio|restaurant|remodeling|babes|prairie|stock|account|"
                      r"key|senior|junior|executive|chief|head|manager|director|founder|owner|president|vice|officer|general|"
                      r"advisor|chairman|chair|partner|editor|expert|e-commerce|ecommerce|events|event|and|&)$", re.I)


def other_firm(evidence: str, company: str, website: str) -> bool:
    """True when the evidence line ties the title to ANOTHER organisation ("Owner, Luxe Beauty Boutique", "Director at BeautyCo",
    "CEO, Vape Central"): a testimonial or a partner, not this company's person."""
    own = set(norm_words(company)) | {registrable(website or "").split(".")[0]}
    line = re.sub(r"\s*\(title: [^)]*\)\s*$", "", evidence)
    for part in line.split(" | "):
        m = TITLE.search(part)
        if not m:
            continue
        tail = part[m.end():]
        caps = [w for w in re.findall(r"[A-ZÁÉÍÓÚÑ][\w&'’.\-]*", tail) if not ORG_WORD.match(w.strip(".,"))]
        if caps and not (set(norm_words(" ".join(caps))) & own or any(o and o in "".join(norm_words(" ".join(caps))) for o in own if len(o) >= 4)):
            return True
    return False


def plausible(kind: str, value: str) -> str:
    """'' when a found value reads like what its kind says, else why not (applied to every candidate, ROUND 179.2)."""
    words = value.split()
    if kind == "person_name":
        if any(ORG_WORD.match(w.strip(".,")) for w in words):
            return "an organisation / place / department word, not a person's name"
        if not 2 <= len(words) <= 4:
            return "not a first + last name"
    if kind == "address" and (len(words) > 25 or PHONE_LABEL.match(value) or CODE_LINE.search(value)):
        return "a sentence or a phone line, not a postal block"
    if kind == "company_name":
        core = re.sub(SUFFIX + r"\.?$", "", value).strip(" ,.")
        if len(norm_words(core)) < 1 or re.match(r"(?i)^(private|public|limited|establishment|incorporated|company|the)\b", core):
            return "a legal suffix or a sentence fragment, not a company name"
        if len(words) > 8:
            return "a sentence, not a company name"
    return ""


def persons(text: str, name: str) -> list[tuple[str, str, str]]:
    """(person, title, evidence line): a full name on the line with a title, or on the line right above / below a title line."""
    lines = [ln.strip() for ln in text.splitlines()]
    out, seen = [], set()
    for i, ln in enumerate(lines):
        if not ln or len(ln) > 90 or len(ln.split()) > 10 or "©" in ln or not TITLE.search(ln):
            continue
        cands = []
        for rx in (NAME_THEN_TITLE, TITLE_THEN_NAME, HONORIFIC_NAME):
            mm = rx.search(ln)
            if mm and not TITLE.search(mm.group(1)):
                cands.append((mm.group(1), ln))
        parts = re.split(r"\s*[,|–—:]\s*|\s+-\s+|\s{2,}", ln)
        if len(parts) >= 2:                       # "Director internacional: Santiago Letamendia" / "Jane Roe, CEO"
            for k, p in enumerate(parts):
                before_title = k + 1 < len(parts) and TITLE.search(parts[k + 1])
                after_colon = k > 0 and TITLE.search(parts[k - 1]) and re.search(re.escape(parts[k - 1]) + r"\s*:", ln)
                if before_title or after_colon:
                    cands.append((p, ln))
        if len(ln.split()) <= 8 and not re.search(r"\d{3,}|\d[\d,.]*\s*(?:years?|yrs|a[ñn]os)", ln):   # a line that is ONLY a title: the name is the line beside it
            above = lines[i - 1].strip(" ,.") if i else ""
            # ROUND 179.8: "Fabrice Adolphe / Chief Executive Officer / Idah Muthama / Sales Manager": a name above owns the title
            for j in ((i - 1,) if PERSON.match(above) and is_person(above) else (i - 1, i + 1)):
                if 0 <= j < len(lines) and lines[j] and len(lines[j]) <= 90 and not TITLE.search(re.split(r"\s+[-–|]\s+", lines[j])[0]):
                    # ROUND 179.8: "Maria E Reyna - Certified Trichologist" beside "Owner": the name is the part before the dash
                    cands.append((re.split(r"\s+[-–|]\s+|,\s", lines[j])[0], f"{lines[min(i, j)]} | {lines[max(i, j)]}"))
        for c, ev in cands:
            c = re.sub(r"\s+[A-Z]{2,4}$", "", c.strip(" .,;:-–•·*()")).strip(" ,")     # "Michael F. Albanese CPA" -> the name, as printed
            m = PERSON.match(c)
            if not m or any(NOT_PERSON_WORD.match(w) for w in c.split()) or TITLE.search(c) or not is_person(c):
                continue
            if norm_words(c) and set(norm_words(c)) <= set(norm_words(name)):
                continue          # the company's own name, not a person ("Missy McDaniels" of Missy Hair Boutique is a person)
            key = c.lower()
            if key in seen:
                continue
            seen.add(key)
            out.append((c, TITLE.search(ln).group(0), ev[:300]))
    return out


# ---------- per company ------------------------------------------------------------------------------------------------
FIELDS = ("phone", "address", "city", "state", "zip", "country")


def norm_val(kind: str, v: str) -> str:
    if kind == "phone":
        return re.sub(r"\D", "", v)[-10:]
    return re.sub(r"[^a-z0-9]", "", unicodedata.normalize("NFKD", v or "").encode("ascii", "ignore").decode().lower())


ISO = {"us": "United States", "usa": "United States", "mx": "Mexico", "ca": "Canada", "gb": "United Kingdom", "uk": "United Kingdom", "it": "Italy",
       "es": "Spain", "fr": "France", "de": "Germany", "ch": "Switzerland", "hk": "Hong Kong", "ae": "United Arab Emirates", "uae": "United Arab Emirates",
       "in": "India", "cn": "China", "nl": "Netherlands", "be": "Belgium", "pl": "Poland", "pt": "Portugal", "br": "Brazil", "co": "Colombia", "pa": "Panama"}


def country_same(on: str, found: str) -> bool:
    """ROUND 179.8: "US" / "U.S.A." on file and "United States" on the page are one country (86 of 100 logged conflicts)."""
    f = lambda v: ISO.get(re.sub(r"[^a-z]", "", v.lower())) or COUNTRIES.get(v.strip().lower()) or v.strip()
    return f(on) == f(found)


STREET_AT = re.compile(r"(?<![\w#-])(\d{1,6})[A-Za-z]?\s+(?=[A-Za-z0-9])")


def from_number(a: str) -> str:
    """the address from its house number on: a label or the firm's name printed before it is not the street"""
    m = STREET_AT.search(a or "")
    return a[m.start():] if m else (a or "")


def addr_key(a: str) -> tuple[str, str]:
    """(house number, 5-digit zip) of an address: "6990 NW 25th St." and "6990 NW 25th St., Miami, Florida 33122" are one place."""
    a = re.sub(r"(?i)\b(?:suite|ste|unit|#|apt|piso|local|oficina)\s*[#-]?\s*\w+", " ", a or "")
    num = re.match(r"\s*(\d{1,6})[A-Za-z]?\b", from_number(a))
    z = re.findall(r"\b(\d{5})(?:-\d{4})?\b", a)
    return (num.group(1) if num else "", z[-1] if z else "")


def street_words(a: str) -> set[str]:
    """the words of the street after the house number, without street types / directions / units"""
    m = re.match(r"\s*\d{1,6}[A-Za-z]?\b(.*)", from_number(a))
    words = re.findall(r"[a-z0-9]+", unicodedata.normalize("NFKD", (m.group(1) if m else "").split(",")[0]).encode("ascii", "ignore").decode().lower())
    return {re.sub(r"(?<=\d)(st|nd|rd|th)$", "", w) for w in words} - {"st", "street", "ave", "avenue", "blvd", "boulevard", "rd", "road", "dr", "drive",
            "ln", "lane", "way", "n", "s", "e", "w", "nw", "ne", "sw", "se", "north", "south", "east", "west", "suite", "ste", "unit", "pkwy", "hwy", "ct", "pl"}


def addr_same(on: str, found: str) -> bool:
    """ROUND 179.8: 179.2 compared the whole normalised text, so the address on file printed with its city / zip (or "Rd" as
    "Road") was logged as a conflict — and blocked the city / state / zip fill. The same place = same house number AND a shared
    street word, and no two different zips. Everything else stays a conflict (a same city or a same number alone proves nothing)."""
    (n1, z1), (n2, z2) = addr_key(on), addr_key(found)
    if z1 and z2 and z1 != z2:
        return False
    return bool(n1 and n1 == n2 and street_words(on) & street_words(found))


def judge(row: dict, crawled: dict) -> tuple[list[dict], list[dict]]:
    co, cid = row["company"], row["company_id"]
    cands, conflicts, got = [], [], set()
    on_file_phones = {norm_val("phone", p) for p in [co.get("phone"), *(co.get("other_phones") or [])] if p}
    people_on = {p.lower() for p in row["people_names"]}

    def conflict(kind, value, on, url):
        if not any(x["kind"] == kind and norm_val(kind, x["found"]) == norm_val(kind, value) for x in conflicts):
            conflicts.append({"company_id": cid, "company": co.get("name"), "kind": kind, "found": value, "on_file": on, "evidence_url": url})

    def add(kind, value, url, path, ev, field=None):
        field = field or kind
        on = (co.get(field) or "").strip() if field in co else ""
        if kind == "phone":
            if norm_val("phone", value) in on_file_phones:
                return
            if on_file_phones:
                conflict(kind, value, co.get("phone"), url)
                return
        elif kind == "person_name":
            if value.lower() in people_on:
                return
        elif on:
            if (kind == "address" and addr_same(on, value)) or (kind == "country" and country_same(on, value)):
                return
            if norm_val(kind, on) != norm_val(kind, value):
                conflict(kind, value, on, url)
                return "conflict"
            return
        if (kind, norm_val(kind, value)) in got or (kind not in ("person_name",) and any(c["kind"] == kind for c in cands)):
            return              # one value per field: the first page that prints it (home, then contact, then about)
        if plausible(kind, value):
            return
        got.add((kind, norm_val(kind, value)))
        cands.append({"company_id": cid, "company": co.get("name"), "company_website": co.get("website"), "kind": kind, "value": value,
                      "evidence_url": url, "evidence_text": ev, "evidence_file": os.path.relpath(path, row["evidence_root"]),
                      "source_type": "own_site"})

    for url, path, text in crawled["pages"]:
        for v, ev in phones(text):
            add("phone", v, url, path, ev)
        for a in addresses(text):
            on_addr = norm_val("address", co.get("address") or "")
            if not a.get("address") and on_addr and not (a.get("zip") and norm_val("zip", a["zip"]) in on_addr):
                continue          # a city line that is not the address on file never fills its city / zip / country
            if a.get("address") and add("address", a["address"], url, path, a["evidence_text"]) == "conflict":
                continue          # a block that is not the address on file never fills its city / zip / country
            for k in ("city", "state", "zip", "country"):
                if a.get(k):
                    add(k, a[k], url, path, a["evidence_text"])
        for v, ev in legal_names(text, co.get("name") or "", row["root"]):
            if norm_words(v) == norm_words(co.get("name") or "") and not (co.get("legal_name") or "").strip():
                continue          # R175-3: the trade name in another spelling is not a legal name
            add("company_name", v, url, path, ev, field="legal_name")
        top = sorted(persons(text, co.get("name") or ""), key=lambda x: TITLE_RANK(x[1]))
        for v, title, ev in top:
            if sum(1 for c in cands if c["kind"] == "person_name") >= 3:
                break             # at most three people per company: the highest titles
            if name_from_address(v, row["emails"], text) or other_firm(ev, co.get("name") or "", co.get("website") or ""):
                continue          # L2: never a name read off an address
            add("person_name", v, url, path, f"{ev} (title: {title})")
    return cands, conflicts


OWN_STAFF = re.compile(r"^\s*(tpmx|cannes|paris|ih35)\s*-", re.I)   # the owner's own staff / companies are never researched


def saved_pages(root: str, cid: str) -> dict:
    """ROUND 179.2 --rejudge: the pages already saved for this company (newest copy of each URL), read back from evidence."""
    by_url = {}
    for path in sorted(glob.glob(os.path.join(root, cid, "*.txt"))):
        raw = open(path, encoding="utf-8", errors="ignore").read()
        head, _, body = raw.partition("\n\n")
        url = head.split("\n", 1)[0][5:].strip() if head.startswith("URL:") else ""
        if url:
            by_url[url] = (url, path, body)
    return {"pages": list(by_url.values()), "refused": []}


def targets(export: dict, leaked: list[dict] | None) -> list[dict]:
    """leaked=None: every live company with a website (ROUND 179.2); else only the leaked list (178.2)."""
    co = {c["id"]: c for c in export["companies"]}
    emails, names = collections.defaultdict(list), collections.defaultdict(list)
    for p in export["people"]:
        if p.get("company_id"):
            emails[p["company_id"]] += [e.lower() for e in [p.get("email"), *(p.get("other_emails") or [])] if e]
            if (p.get("name") or "").strip():
                names[p["company_id"]].append(p["name"].strip())
    out = []
    ids = [L["id"] for L in leaked] if leaked is not None else sorted(co)
    for cid in ids:
        c = co.get(cid)
        if not c or not (c.get("website") or "").strip() or OWN_STAFF.match(c.get("name") or ""):
            continue
        doms = {e.rsplit("@", 1)[1] for e in emails[c["id"]] if "@" in e}
        own = sorted(d for d in doms if not pg.FREE_MAIL.match(d))
        out.append({"company_id": c["id"], "company": c, "root": site_root(c["website"]), "emails": emails[c["id"]],
                    "people_names": names[c["id"]], "own_domain": bool(own)})
    return out


# ROUND 179.8: lines the 179.2 extractor missed on saved own-site pages (file named), and lines it must keep refusing.
SELFTEST = [
    ("phone", "+1 (908) 222-8080", ["+1 (908) 222-8080"]),                                  # 025a5cf0/02-mbfragrances.com.txt
    ("phone", "Tél : (+91) 044-49721021", ["(+91) 044-49721021"]),                           # 003dbfd4/02-sfpsons.com.txt
    ("phone", "T: +357 25310125", ["+357 25310125"]),                                         # 39b73559/02-www.scentscity.eu.txt
    ("phone", "P: 480-968-7980", ["480-968-7980"]),                                           # 5ce0e5f6/03-www.makabeauty.com.txt
    ("phone", "Llámenos: (507) 474-3606 / 474-3607", ["(507) 474-3606"]),                    # 7356ae8d/01-www.aeroboutiquepanama.com.txt
    ("phone", "or contact our customer service representative at: 1-866-267-4437.", ["1-866-267-4437"]),
    ("phone", "FAX 02-6078-2856", []),
    ("phone", "1 234 567 890", []),
    ("phone", "eingetragen im RCS von Paris unter der Nummer 539 328 526, mit Sitz in 91 rue de Grenelle, 75007 Paris", []),
    ("address", "107 Westwing Aly\nMedia, PA 19063", ["107 Westwing Aly, Media, PA 19063|Media|PA|19063"]),   # cff994fa/01-southeastfragrance.com.txt
    ("address", "Address: 74943 CA-111, Indian Wells, CA 92210", ["74943 CA-111, Indian Wells, CA 92210|Indian Wells|CA|92210"]),
    ("address", "16A ORCHARD ST. NEW YORK, NY 10002", ["16A ORCHARD ST. NEW YORK, NY 10002|NEW YORK|NY|10002"]),   # c8db8a8d/01-aedesdevenustas.com.txt
    ("address", "PALM DESERT, CA 92260", ["|PALM DESERT|CA|92260"]),                                          # 3260eba6/01-www.thebodydeli.com.txt
    ("address", "31010 Italia", []),
    ("address", "Free shipping on orders, Austin, TX 78701", []),
    ("phone", "2026.05.04 11:14", []),                                                       # Kmonds: a date
    ("phone", "1 2 3 4 5 6 7 8 9 10 11 12", []),                                              # Walgreens: a pager
    ("address", "Acebo 5224 Los Encinos, Nuevo Laredo,Tamaulipas,Mexico.", []),
    ("phone", "NIP: 725-191-32-33", []),                                                     # Beauty Gallery: the Polish tax number
    ("phone", "사업자등록번호 120-81-26337", []),                                             # Thehandsome: the Korean business number
    ("phone", "10579154206901", []),                                                          # Kitsch: a product code
    ("phone", "Mobile : +00 234 678 9012", []),                                               # Hollywood Style USA: a template number
    ("address", "En 2013 La Marina y El Bodegón reconocidas por Forbes México.", []),         # Bodesa: a year
    ("addr_same", "100 Main St\n100 Broadway, New York, NY 10005", [False]),
    ("person", "Owner\nMaria E Reyna - Certified Trichologist, Hair Stylist (51 yrs)", ["Maria E Reyna"]),   # 001faa23/03-www.neopelproducts.com.txt
    ("person", "Missy McDaniels\nFounder, Missy Hair Boutique®", ["Missy McDaniels"]),                       # 0e19f2bc/03-missyhairboutique.com.txt
    ("person", "Perry Antelman CEO, Founder", ["Perry Antelman"]),                                           # 6444bc90/01-www.aidanceproducts.com.txt
    ("person", "-Katherine Patch Sleipnes (President)", ["Katherine Patch Sleipnes"]),                        # 7ae6d3b2/02-www.internationalbrandbuilders.com.txt
    ("person", "Timur Solodov,\nfounder & perfumer", ["Timur Solodov"]),                                      # 3fd97f92/03-noseperfumes.com.txt
    ("person", "Fabrice Adolphe\nChief Executive Officer\nIdah Muthama", ["Fabrice Adolphe"]),    # Harleysltd: not two CEOs
    ("person", "Meet Our Founder / CEO", []),
    ("person", "Sales Manager", []),
    ("addr_same", "6990 NW 25th St.\n6990 NW 25th St., Miami, Florida 33122", [True]),       # was logged as a conflict in 179.2
    ("addr_same", "6453 W Rogers Cir Ste S9, Boca Raton, FL 33487\n6453 West Rogers Circle, Suite S-9, Boca Raton, FLORIDA 33487 - USA", [True]),
    ("addr_same", "10133 USA Today Way, Miramar, FL 33025\nAddress: 10133 Usa Today Way, Miramar Florida 33025 United States", [True]),
    ("country_same", "US\nUnited States", [True]),
    ("country_same", "France\nUnited States", [False]),
    ("addr_same", "2141 Palomar Airport Rd Ste 200, Carlsbad, CA 92011-1425\n2141 Palomar Airport Road", [True]),
    ("addr_same", "13507 Auburn Oaks, San Antonio, TX 78247-3708\n13482 San Pedro Ave #103", [False]),
]


def selftest() -> list[str]:
    bad = []
    for kind, text, want in SELFTEST:
        if kind == "phone":
            got = [v for v, _ in phones(text)]
        elif kind == "country_same":
            got = [country_same(*text.split("\n"))]
        elif kind == "addr_same":
            got = [addr_same(*text.split("\n"))]
        elif kind == "address":
            got = [f"{a.get('address', '')}|{a.get('city', '')}|{a.get('state', '')}|{a.get('zip', '')}" for a in addresses(text)]
        else:
            got = [v for v, _, _ in persons(text, "Missy Hair Boutique" if "Missy" in text else "Acme")]
        if got != want:
            bad.append(f"{kind} {text[:50]!r}: want {want}, got {got}")
    return bad


def main(argv=None) -> int:
    if argv is None and sys.argv[1:] == ["--selftest"]:
        bad = selftest()
        print(f"own_site_crawler_178 --selftest: {'FAIL' if bad else 'PASS'} ({len(SELFTEST)} cases)")
        for b in bad:
            print("  - " + b)
        return 1 if bad else 0
    home = os.path.expanduser("~/Downloads/_claude-work/applists")
    ap = argparse.ArgumentParser()
    ap.add_argument("--export", required=True)
    ap.add_argument("--leaked", default=os.path.join(home, "leaked-status-final.json"))
    ap.add_argument("--evidence-root", default=os.path.join(home, "evidence-178-2"))
    ap.add_argument("--out", default=os.path.join(home, "178-2-candidates.json"))
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--rejudge", action="store_true", help="re-extract from the pages already saved under --evidence-root; no fetch")
    ap.add_argument("--offset", type=int, default=0, help="chunking: skip the first N targets (stable order)")
    ap.add_argument("--all-companies", action="store_true", help="every live company with a website, not only the leaked list (179.2)")
    ap.add_argument("--workers", type=int, default=12)
    a = ap.parse_args(argv)
    export = json.load(open(a.export, encoding="utf-8"))
    rows = targets(export, None if a.all_companies else json.load(open(a.leaked, encoding="utf-8")))
    rows = rows[a.offset: (a.offset + a.limit) if a.limit else None]
    n = collections.Counter(targets=len(rows), own_domain_targets=sum(r["own_domain"] for r in rows))
    todo = []
    for r in rows:
        r["evidence_root"] = a.evidence_root
        if not r["root"]:
            n["skipped_invalid_website"] += 1
        elif company_scope(r["company"].get("name") or "", r["emails"])[0] == "out":
            n["skipped_out_of_scope_L9"] += 1
        elif pg.FOREIGN_HOST.search(urllib.parse.urlparse(r["root"]).netloc.lower().removeprefix("www.")):
            n["skipped_social_or_platform_page"] += 1
        else:
            todo.append(r)
    gate = lane_gate.YieldGate("own_site_crawler_178")
    cands, conflicts, per = [], [], []
    with concurrent.futures.ThreadPoolExecutor(a.workers) as pool:
        futs = {pool.submit(saved_pages if a.rejudge else crawl, *((a.evidence_root, r["company_id"]) if a.rejudge else (r, a.evidence_root))): r for r in todo}
        for f in concurrent.futures.as_completed(futs):
            r = futs[f]
            if f.cancelled():
                n["not_crawled_lane_stopped"] += 1
                continue
            res = f.result()
            c, k = judge(r, res)
            answered = bool(res["pages"]) or any(not w.startswith(("timeout", "dns", "tls", "connect")) for _, w in res["refused"])
            gate.record(answered, bool(c))
            if gate.stop() and not n["stopped_by_yield_gate"]:
                n["stopped_by_yield_gate"] = 1
                print(gate.stop(), file=sys.stderr)
                for other in futs:
                    other.cancel()
            n["sites_fetched"] += 1
            n["sites_fetched_own_domain"] += r["own_domain"]
            n["sites_with_a_saved_page"] += bool(res["pages"])
            n["pages_saved"] += len(res["pages"])
            n["pages_refused"] += len(res["refused"])
            n["companies_with_a_candidate"] += bool(c)
            cands += c
            conflicts += k
            per.append({"company_id": r["company_id"], "root": r["root"], "pages": [u for u, _, _ in res["pages"]],
                        "refused": [{"url": u, "reason": w} for u, w in res["refused"]], "candidates": len(c)})
    n.update({f"candidates_{k}": v for k, v in collections.Counter(c["kind"] for c in cands).items()})
    n["conflicts_logged"] = len(conflicts)
    n["yield_per_100"] = gate.per_100()
    json.dump(cands, open(a.out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    json.dump(conflicts, open(a.out.replace("candidates", "conflicts"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    json.dump(per, open(a.out.replace("candidates", "sites"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(json.dumps(dict(n), ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
