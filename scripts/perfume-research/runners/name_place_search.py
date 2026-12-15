"""Source 4 — business name + place search: the business's own site or own Facebook / Instagram page."""
from __future__ import annotations

import os
import sys

from .base import attempt

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import lane_gate  # noqa: E402
from .extract import facts, name_printed, open_leads, wanted

METHOD = "name_place_search"
ALLOW = ("own_site", "own_social")


def run(company: dict, ctx) -> tuple[list[dict], dict]:
    cid, name = company["company_id"], (company.get("name") or "").strip()
    if not lane_gate.owner_order(METHOD):
        # L11: the paid name / website search is STOPPED by the owner (2 websites in 445) — recorded, never searched.
        return [], attempt(cid, METHOD, "stopped by the owner (L11)", 0, outcome="blocked", note=f"blocked: {lane_gate.STOPPED[METHOD]}")
    if not name or "@" in name or company.get("_provider_name") or company.get("is_individual"):
        # A provider name, an email used as a name, or a private person: never searched by name.
        return [], attempt(cid, METHOD, "not searched by name", 0, note="record has no business name")
    where = company.get("city") or company.get("state") or (company.get("_place") or {}).get("region") or ""
    query = f'"{name}" perfume {where} contact phone'.replace("  ", " ")
    leads = ctx.paid_search(cid, query)
    out = []
    for page, source in open_leads(company, ctx, leads, ALLOW):
        printed = name_printed(page.text, name)
        if not printed:
            continue  # the page does not print the exact business name
        out += facts(company, page, source, wanted(company), page_name=printed)
    return out, attempt(cid, METHOD, query, len(out))
