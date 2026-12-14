"""Source 5 — tenant and exhibitor pages (mall, market, trade show) that print the email or the exact business name.

Uses the leads the two search runners already paid for; it never runs a search of its own.
"""
from __future__ import annotations

from .base import attempt
from .extract import emails_in, facts, name_printed, open_leads, wanted

METHOD = "tenant_pages"


def run(company: dict, ctx) -> tuple[list[dict], dict]:
    cid = company["company_id"]
    if not ctx.searched_ok.get(cid):
        return [], attempt(cid, METHOD, "leads of the search runners", 0, outcome="blocked", note="blocked: no search has returned for this company yet")
    out = []
    for page, source in open_leads(company, ctx, ctx.leads.get(cid, []), ("tenant_page",)):
        printed = name_printed(page.text, company.get("name") or "")
        if not printed and not any(e in emails_in(page.text) for e in company.get("_emails", [])):
            continue
        out += facts(company, page, source, [w for w in wanted(company) if w != "website"], page_name=printed)
    return out, attempt(cid, METHOD, "leads of the search runners", len(out))
