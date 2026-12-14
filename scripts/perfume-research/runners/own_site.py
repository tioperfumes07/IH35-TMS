"""Source 2 — the company's own site: home, contact, about and legal pages. No search is needed when a domain exists."""
from __future__ import annotations

from .base import attempt, host_of
from .extract import facts, name_printed, wanted

METHOD = "own_site"
PATHS = ("", "/contact", "/contact-us", "/about", "/contacto", "/impressum")


def run(company: dict, ctx) -> tuple[list[dict], dict]:
    cid = company["company_id"]
    hosts = company.get("_own_hosts") or []
    if not hosts:
        return [], attempt(cid, METHOD, "no own domain on file", 0, note="no company domain or website on file")
    host, out, live = hosts[0], [], 0
    # Saved pages of the own domain are read first: they cost nothing and may be pages no fixed path would reach.
    for page in [p for p in ctx.saved_pages(cid) if host_of(p.url) in hosts][:8]:
        ctx.opened.setdefault(cid, set()).add(page.url)
        live += 1
        out += facts(company, page, "own_site", wanted(company), page_name=name_printed(page.text, company.get("name") or ""))
    failed = 0
    for path in PATHS:
        if live >= 3 or failed >= 2:
            break  # enough pages read, or the site is not answering: do not wait on every path
        page = ctx.fetch(cid, f"https://{host}{path}")
        if not page or page.dead:
            failed += 1
            if path == "" and live == 0:
                break  # the home page itself gave nothing: the site is dead
            continue
        live += 1
        out += facts(company, page, "own_site", wanted(company), page_name=name_printed(page.text, company.get("name") or ""))
    if live == 0:
        ctx.site_dead.add(cid)
        return [], attempt(cid, METHOD, f"https://{host}", 0, note="site dead: no page returned text")
    return out, attempt(cid, METHOD, f"https://{host}", len(out))
