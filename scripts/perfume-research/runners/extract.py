"""Reads facts out of saved page text. Every value is returned exactly as printed (copy, never compose)."""
from __future__ import annotations

import re

from .base import Lead, Page, candidate, host_of

PHONE = re.compile(r"\+?\(?\d{1,4}\)?[\s.\-]?\(?\d{2,4}\)?[\s.\-]\d{3,4}[\s.\-]\d{3,5}")
EMAIL = re.compile(r"[\w.+\-]+@[\w\-]+\.[\w.\-]*[A-Za-z]")
STREET = re.compile(
    r"\b(\d{1,6}\s+(?:[A-Za-z0-9.'#-]+\s+){0,5}?(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Parkway|Pkwy|Highway|Hwy|Way|Lane|Ln|Court|Ct|Place|Pl|Plaza|Terrace|Trail)\b\.?"
    r"(?:[ ,]+(?:Suite|Ste|Unit|#)\.?\s*[A-Za-z0-9-]+)?)", re.I)
CITY_STATE_ZIP = re.compile(r"([A-Z][A-Za-z .'-]{2,30}),\s*([A-Z]{2})\.?\s+(\d{5})(?:-\d{4})?")

DIRECTORY = re.compile(r"(yelp\.|yellowpages|manta\.com|bbb\.org|zoominfo|dnb\.com|naicslist|opencorporates|importgenius|panjiva|mapquest|nextdoor|chamberofcommerce|"
                       r"bizapedia|buzzfile|cortera|datamyne|volza|trademap|rocketreach|apollo\.io|lusha|crunchbase|kompass|europages|alibaba|amazon\.|ebay\.|linkedin\.com)", re.I)
PEOPLE_SEARCH = re.compile(r"(whitepages|spokeo|beenverified|truepeoplesearch|fastpeoplesearch|radaris|peoplefinders|intelius|mylife|thatsthem|nuwber|"
                           r"instantcheckmate|truthfinder|peekyou|clustrmaps|usphonebook|411\.com)", re.I)
PRESS = re.compile(r"(news|times\.|herald|tribune|gazette|journal|magazine|wwd\.com|prnewswire|businesswire|medium\.com|blogspot|wordpress\.com|reddit\.com|basenotes)", re.I)
SOCIAL = re.compile(r"(^|\.)(facebook|instagram)\.com$", re.I)
REGISTRY = re.compile(r"(sunbiz\.org|dos\.ny\.gov|sos\.state\.tx\.us|sos\.texas\.gov|bizfileonline\.sos\.ca\.gov|njportal\.com|uspto\.gov|inegi\.org\.mx|sec\.gov)$", re.I)
TENANT = re.compile(r"(mall|plaza|outlets?\b|market|galleria|shoppes|expo|tradeshow|trade-show|exhibitor|/stores?/|/tenants?/|/directory/|/vendors?/)", re.I)


def phones_in(text: str) -> list[str]:
    return list(dict.fromkeys(p.strip() for p in PHONE.findall(text) if len(re.sub(r"\D", "", p)) >= 10))


def emails_in(text: str) -> list[str]:
    return list(dict.fromkeys(e.lower() for e in EMAIL.findall(text)))


def address_in(text: str) -> tuple[str, dict] | None:
    """First printed street line, with the city / state / zip that follows it on the page (if any)."""
    m = STREET.search(text)
    if not m:
        return None
    place: dict = {}
    c = CITY_STATE_ZIP.search(text, m.end(), m.end() + 120)
    if c:
        place = {"city": c.group(1).strip(), "state": c.group(2), "zip": c.group(3)}
    return m.group(1).strip(), place


def name_printed(text: str, name: str) -> str | None:
    """The company name exactly as the page prints it, or None."""
    words = [re.escape(w) for w in re.split(r"\s+", (name or "").strip()) if w]
    if not words:
        return None
    m = re.search(r"\b" + r"[\s,.&'-]*".join(words) + r"\b", text, re.I)
    return m.group(0) if m else None


def classify(lead_url: str, company: dict, own_hosts: list[str]) -> str:
    """Source type of a result page, or a NOT_EVIDENCE type when it may only be a lead."""
    host = host_of(lead_url)
    if PEOPLE_SEARCH.search(host):
        return "people_search"
    if SOCIAL.search(host):
        return "own_social"
    if REGISTRY.search(host):
        return "registry"
    if host in own_hosts:
        return "own_site"
    if DIRECTORY.search(host):
        return "directory"
    if TENANT.search(lead_url):
        return "tenant_page"
    if PRESS.search(host):
        return "press"
    # An unknown host counts as the business's own site only when the host itself carries the business name
    # or the mailbox name (perfumehut12@gmail.com -> perfumehut.com). Anything else is treated as a directory.
    squeezed = re.sub(r"[^a-z0-9]", "", host.rsplit(".", 1)[0])
    keys = [re.sub(r"[^a-z0-9]", "", (company.get("name") or "").lower())] + [re.sub(r"[^a-z]", "", e.split("@")[0]) for e in company.get("_emails", [])]
    return "own_site" if any(len(k) >= 5 and (k in squeezed or squeezed in k) for k in keys) and len(squeezed) >= 5 else "directory"


def facts(company: dict, page: Page, source_type: str, want: list[str], page_name: str | None = None) -> list[dict]:
    """Candidates for the fields this record is missing, read from one saved page."""
    out: list[dict] = []
    cid = company["company_id"]
    addr = address_in(page.text)
    place = addr[1] if addr else None
    if "phone" in want:
        for p in phones_in(page.text)[:3]:
            out.append(candidate(cid, "phone", p, source_type, page, place=place, page_name=page_name))
    if "address" in want and addr:
        out.append(candidate(cid, "address", addr[0], source_type, page, place=place, page_name=page_name))
        for k in ("city", "state"):
            if place.get(k):
                out.append(candidate(cid, k, place[k], source_type, page, place=place, page_name=page_name))
    if "website" in want and source_type == "own_site":
        host = host_of(page.url)
        if host:
            out.append(candidate(cid, "website", host, source_type, page, place=place, page_name=page_name))
    return out


def wanted(company: dict) -> list[str]:
    """Fill-blank only: the engine looks for the fields this record does not have."""
    missing = company.get("missing")
    if missing is not None:
        return [m for m in missing if m in ("phone", "address", "website")]
    return [k for k in ("phone", "address", "website") if not company.get(k)]


def open_leads(company: dict, ctx, leads: list[Lead], allow: tuple[str, ...], limit: int = 3) -> list[tuple[Page, str]]:
    """Open the best leads whose source type is allowed. Directories, people-search and press are never opened."""
    pages: list[tuple[Page, str]] = []
    for lead in leads:
        if len(pages) >= limit:
            break
        st = classify(lead.url, company, company.get("_own_hosts", []))
        if st not in allow:
            continue
        page = ctx.fetch(company["company_id"], lead.url)
        if page and not page.dead:
            pages.append((page, st))
    return pages
