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
import subprocess
import sys
import tempfile
import threading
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
def curl(url: str) -> tuple[int, str, str]:
    """(http code, final url, html) by a plain GET (this Python carries no CA bundle; curl does)."""
    with tempfile.NamedTemporaryFile(suffix=".html") as tmp:
        try:
            out = subprocess.run(["curl", "-sL", "--max-redirs", "6", "-m", "20", "-A", UA, "-H", "Accept-Language: en-US,en;q=0.8,es;q=0.6",
                                  "-o", tmp.name, "-w", "%{http_code} %{url_effective}", url], capture_output=True, text=True, timeout=30)
        except subprocess.TimeoutExpired:
            return 0, url, ""
        code, _, final = (out.stdout or "000 ").partition(" ")
        body = open(tmp.name, "rb").read(3_000_000).decode("utf-8", "ignore")
    return int(code or 0), final.strip() or url, body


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


def contact_links(dom: str, page_url: str, site: str) -> list[str]:
    out = []
    for m in re.finditer(r'<a\b[^>]*href=["\']([^"\'#]+)["\'][^>]*>(.*?)</a>', dom, re.I | re.S):
        href, label = html.unescape(m.group(1)).strip(), re.sub(r"<[^>]+>", " ", m.group(2))
        if not (LINK_WORD.search(href) or LINK_WORD.search(label)) or href.lower().startswith(("mailto:", "tel:", "javascript:")):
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


def crawl(row: dict, root: str) -> dict:
    """Fetch the nine paths of one company's own site; save the guarded pages. -> {pages:[(url,path,text)], refused:[...]}"""
    base, site = row["root"], registrable(row["root"])
    pages, refused, seen = [], [], set()
    queue, tried = [base + p for p in PATHS], set()
    while queue:
        url = queue.pop(0)
        if url.rstrip("/").lower() in tried:
            continue
        tried.add(url.rstrip("/").lower())
        p = "" if url == base else url
        code, final, dom = curl(url)
        if code == 0:
            refused.append((url, "timeout: no answer"))
            if p == "":
                break          # the root does not answer: the other paths will not either
            continue
        if registrable(final) != site:
            refused.append((url, f"redirected off the company's own site to {urllib.parse.urlparse(final).netloc}"))
            continue
        how = "plain HTTP GET"
        if code < 400 and len(text_of(dom).split()) < 60 and os.path.exists(pt.CHROME):
            cdom = chrome(url)
            if len(text_of(cdom).split()) > len(text_of(dom).split()):
                dom, how = cdom, "headless Chrome"
        copy = page_copy(dom)
        why = pg.page_verdict(text_of(dom), code)
        if why:
            refused.append((url, why))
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
PHONE_LABEL = re.compile(r"\b(phone|tel[eé]?f?o?n?o?|tel\.?|t:|call( us)?|ll[aá]manos|whats ?app|celular|cel\.?|mobile|m[oó]vil|"
                         r"telephone|toll[- ]free|office|oficina|ph\.?)\b", re.I)
FAX = re.compile(r"\bfax\b", re.I)
NUMBER = re.compile(r"(?<![\w/.-])(\+?\(?\d[\d ().\-]{8,20}\d)(?![\w/-])")


def phone_ok(raw: str) -> str:
    digits = re.sub(r"\D", "", raw)
    if not 10 <= len(digits) <= 15 or len(set(digits)) <= 2:
        return ""
    if re.fullmatch(r"(19|20)\d{2}[ \-]?(19|20)\d{2}.*", raw.strip()):        # a year range, not a phone
        return ""
    return raw.strip().strip(".,;:")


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
        if FAX.search(ln) and not PHONE_LABEL.search(ln.split("fax")[0] if "fax" in ln.lower() else ln):
            continue
        ctx = ln if PHONE_LABEL.search(ln) else ""
        if not ctx and i and PHONE_LABEL.fullmatch(lines[i - 1].strip(" :")):
            ctx = lines[i - 1] + " " + ln
        if not ctx:
            continue
        for m in NUMBER.finditer(ln):
            if FAX.search(ln[max(0, m.start() - 12):m.start()]):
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
STREET = re.compile(r"\b(\d{1,6}\s+[\w.' -]{2,40}\s(st|street|ave|avenue|blvd|boulevard|rd|road|dr|drive|ln|lane|way|pkwy|parkway|hwy|highway|ct|court|pl|place|"
                    r"cir|circle|ter|terrace|sq|square)\b\.?|\b(calle|av\.?|avenida|blvd\.?|boulevard|calzada|carretera|privada|col\.?|colonia)\s+[\w.]"
                    r"|\b[\w-]+(stra(ss|ß)e|str\.|weg|gasse|platz|laan|straat|ulica|ul\.|rue|via|viale|corso|carrer|rua)\b\s*\d"
                    r"|\b(suite|ste\.?|unit|piso|oficina|local)\s*#?\d)", re.I)
US_CITY_ZIP = re.compile(r"([A-Z][A-Za-z .'-]{1,30}),\s*([A-Z]{2})\.?\s+(\d{5})(?:-\d{4})?\b")
MX_CP = re.compile(r"\bC\.?\s?P\.?\s*:?\s*(\d{5})\b", re.I)
EU_ZIP_CITY = re.compile(r"\b(\d{4,5}|\d{2}-\d{3})\s+([A-ZÄÖÜÉ][\wäöüéèàçñ' -]{2,30})\b")


def country_in(block: str) -> str:
    low = " " + re.sub(r"[^\wáéíóúñäöüç.' ]+", " ", block.lower()) + " "
    for k in sorted(COUNTRIES, key=len, reverse=True):
        if re.search(rf"(?<![\w.]){re.escape(k)}(?![\w])", low):
            if k in ("uk", "uae", "usa") and not re.search(rf"\b{k}\b", block, re.I):
                continue
            return COUNTRIES[k]
    return ""


SKIP_ADDR = re.compile(r"©|copyright|cookie|privacy|shipping|free shipping|\$\d|order|cart|subscribe|newsletter|http|www\.|@", re.I)


def addresses(text: str) -> list[dict]:
    lines = [ln for ln in text.splitlines() if not ln.startswith("--- TEL")]
    out = []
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
        rec = {"address": b[:300], "evidence_text": " | ".join(block)[:400]}
        m = US_CITY_ZIP.search(b)
        if m and m.group(2) in US_STATES:
            rec.update(city=m.group(1).strip(), state=m.group(2), zip=m.group(3), country="United States")
        cp = MX_CP.search(b)
        if cp:
            rec.update(zip=cp.group(1))
            rec.setdefault("country", "")
        c = country_in(b)
        if c:
            rec["country"] = c
        if not (m or cp or EU_ZIP_CITY.search(b) or c):
            continue                  # a street line without a postal code or a country is not a postal block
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
                   r"sales manager|account manager|head of [a-z]+|gesch[aä]ftsf[uü]hrer(in)?|inhaber(in)?|chief [a-z]+ officer)\b", re.I)
PERSON = re.compile(r"^([A-ZÁÉÍÓÚÑÄÖÜ][a-záéíóúñäöüß'’\-]+(?:\s(?:de|del|la|van|von|da|di)?\s?[A-ZÁÉÍÓÚÑÄÖÜ][a-záéíóúñäöüß'’\-]+){1,3})$")
NOT_PERSON_WORD = re.compile(r"^(contact|about|our|the|team|store|shop|sales|customer|service|support|home|news|privacy|terms|policy|"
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
        parts = re.split(r"\s*[,|–—:]\s*|\s+-\s+|\s{2,}", ln)
        if len(parts) >= 2:                       # "Director internacional: Santiago Letamendia" / "Jane Roe, CEO"
            for k, p in enumerate(parts):
                before_title = k + 1 < len(parts) and TITLE.search(parts[k + 1])
                after_colon = k > 0 and TITLE.search(parts[k - 1]) and re.search(re.escape(parts[k - 1]) + r"\s*:", ln)
                if before_title or after_colon:
                    cands.append((p, ln))
        if len(ln.split()) <= 6 and not re.search(r"\d", ln):   # a line that is ONLY a title: the name is the line beside it
            for j in (i - 1, i + 1):
                if 0 <= j < len(lines) and lines[j] and len(lines[j]) <= 40 and not TITLE.search(lines[j]):
                    cands.append((lines[j], f"{lines[min(i, j)]} | {lines[max(i, j)]}"))
        for c, ev in cands:
            c = c.strip(" .")
            m = PERSON.match(c)
            if not m or any(NOT_PERSON_WORD.match(w) for w in c.split()) or TITLE.search(c) or not is_person(c):
                continue
            if set(norm_words(c)) & set(norm_words(name)):
                continue          # the company's own name, not a person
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
            if add("address", a["address"], url, path, a["evidence_text"]) == "conflict":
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


def main(argv=None) -> int:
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
            answered = bool(res["pages"]) or any(not w.startswith("timeout") for _, w in res["refused"])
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
