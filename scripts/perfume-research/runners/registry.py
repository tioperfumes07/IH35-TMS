"""Source 6 — official registries. Only registries with an open page are read; a robot check is never worked around.

Florida (Sunbiz) has an open entity-name search. For any other place the runner reads registry pages that the search
runners surfaced; when there is none the attempt is 'blocked', so the company stays "not finished", never "none".
"""
from __future__ import annotations

import urllib.parse

from .base import attempt
from .extract import facts, name_printed, open_leads, wanted

METHOD = "registry"
OPEN_SEARCH = {"FL": "https://search.sunbiz.org/Inquiry/CorporationSearch/SearchResults?inquirytype=EntityName&searchTerm={q}"}


def run(company: dict, ctx) -> tuple[list[dict], dict]:
    cid, name = company["company_id"], (company.get("name") or "").strip()
    region = (company.get("_place") or {}).get("region")
    pages = open_leads(company, ctx, ctx.leads.get(cid, []), ("registry",))
    query = "registry pages among the search leads"
    if region in OPEN_SEARCH and name and not company.get("_provider_name"):
        query = OPEN_SEARCH[region].format(q=urllib.parse.quote(name))
        page = ctx.fetch(cid, query)
        if page and not page.dead:
            pages.append((page, "registry"))
    if not pages:
        why = f"no open registry page for {region or 'an unknown place'}"
        return [], attempt(cid, METHOD, query, 0, outcome="blocked", note=f"blocked: {why}")
    out = []
    for page, source in pages:
        printed = name_printed(page.text, name)
        if printed:  # a registry record counts only when it prints the exact entity name
            out += facts(company, page, source, [w for w in wanted(company) if w == "address"], page_name=printed)
    return out, attempt(cid, METHOD, query, len(out))
