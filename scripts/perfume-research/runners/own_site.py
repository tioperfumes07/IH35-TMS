"""Source 2 — the company's own site: home, contact, about and legal pages. No search is needed when a domain exists."""
from __future__ import annotations

import re
import urllib.parse

from .base import attempt
from .extract import classify_page, facts, name_printed, wanted

METHOD = "own_site"
MAX_FETCHES = 8
NOT_FOUND = re.compile(r"\b404\b|not found|no encontrad|nicht gefunden|introuvable|non trovat|не найден", re.I)
# Which contact-page words to try first, by the site's country ending. English always follows; then every other word.
LANGUAGE_WORDS = {
    "es": ("contacto", "contactanos", "aviso legal", "quienes somos"), "de": ("kontakt", "impressum"), "it": ("contatti", "chi siamo", "note legali"),
    "fr": ("nous contacter", "mentions legales"), "ru": ("контакты", "о компании"),
}
ENDINGS = {"es": "es", "mx": "es", "ar": "es", "co": "es", "cl": "es", "pe": "es", "do": "es", "ve": "es", "de": "de", "at": "de", "ch": "de", "pl": "de", "cz": "de",
           "it": "it", "sm": "it", "fr": "fr", "be": "fr", "ru": "ru", "by": "ru", "kz": "ru"}
ENGLISH = ("contact", "contact us", "about", "about us", "legal")


def paths_for(host: str, words: list[str]) -> list[str]:
    """Home page, then one path per CONTACT_PAGE_WORDS entry — every language the list has, the site's own language first."""
    first = LANGUAGE_WORDS.get(ENDINGS.get(host.rsplit(".", 1)[-1], ""), ())
    ordered = [w for w in first if w in words] + [w for w in ENGLISH if w in words] + [w for w in words if w not in first and w not in ENGLISH]
    return [""] + list(dict.fromkeys("/" + w.replace(" ", "-") for w in ordered))


def is_contact_page(url: str, words: list[str]) -> bool:
    path = urllib.parse.unquote(urllib.parse.urlparse(url).path).lower().replace("_", "-")
    return any(w.replace(" ", "-") in path for w in words)


def run(company: dict, ctx) -> tuple[list[dict], dict]:
    cid = company["company_id"]
    hosts = company.get("_own_hosts") or []
    words = ctx.rules.contact_page_words()
    name = company.get("name") or ""
    # Saved pages are read first: they cost nothing. The company's own pages are those on its domain, and pages on another
    # host that print its email (a second site of the company). Contact / about / legal pages go before the rest.
    saved = [p for p in ctx.saved_pages(cid) if classify_page(p, company, hosts) == "own_site"]
    saved.sort(key=lambda p: not is_contact_page(p.url, words))
    out, live, texts = [], 0, set()
    for page in saved[:12]:
        ctx.opened.setdefault(cid, set()).add(page.url)
        live += 1
        texts.add(hash(page.text))
        out += facts(company, page, "own_site", wanted(company), page_name=name_printed(page.text, name))
    if not hosts:
        if live:
            return out, attempt(cid, METHOD, "saved pages that print the company's email", len(out))
        return [], attempt(cid, METHOD, "no own domain on file", 0, note="no company domain or website on file")
    host, failed, fetched = hosts[0], 0, 0
    for path in paths_for(host, words):
        if live >= 3 or failed >= 2 or fetched >= MAX_FETCHES:
            break  # enough pages read, or the site is not answering: do not wait on every path
        page = ctx.fetch(cid, f"https://{host}{path}")
        fetched += 1
        if not page or page.dead:
            failed += 1
            if path == "" and live == 0:
                break  # the home page itself gave nothing: the site is dead
            continue
        if hash(page.text) in texts or (path and NOT_FOUND.search(page.text[:400])):
            continue  # a "not found" page, or the home page served again under another path: not a new page
        texts.add(hash(page.text))
        live += 1
        out += facts(company, page, "own_site", wanted(company), page_name=name_printed(page.text, name))
    if live == 0:
        ctx.site_dead.add(cid)
        return [], attempt(cid, METHOD, f"https://{host}", 0, note="site dead: no page returned text")
    return out, attempt(cid, METHOD, f"https://{host}", len(out))
