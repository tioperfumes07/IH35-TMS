"""Source 2 — the company's own site: home, contact, about and legal pages. No search is needed when a domain exists."""
from __future__ import annotations

from .base import attempt
from .extract import facts, name_printed, wanted

METHOD = "own_site"
PATHS = ("", "/contact", "/contact-us", "/about", "/contacto", "/impressum")


def run(company: dict, ctx) -> tuple[list[dict], dict]:
    cid = company["company_id"]
    hosts = company.get("_own_hosts") or []
    if not hosts:
        return [], attempt(cid, METHOD, "no own domain on file", 0, note="no company domain or website on file")
    host, out, live = hosts[0], [], 0
    for path in PATHS:
        if live >= 3:
            break
        page = ctx.fetch(cid, f"https://{host}{path}")
        if not page or page.dead:
            continue
        live += 1
        out += facts(company, page, "own_site", wanted(company), page_name=name_printed(page.text, company.get("name") or ""))
    if live == 0:
        ctx.site_dead.add(cid)
        return [], attempt(cid, METHOD, f"https://{host}", 0, note="site dead: no page returned text")
    return out, attempt(cid, METHOD, f"https://{host}", len(out))
