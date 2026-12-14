"""Source 3 — exact-email search: pages that print this record's email. One paid search per email, two emails at most."""
from __future__ import annotations

from .base import attempt
from .extract import classify, emails_in, facts, name_printed, open_leads, wanted

METHOD = "exact_email_search"
ALLOW = ("own_site", "own_social", "tenant_page", "registry")


def run(company: dict, ctx) -> tuple[list[dict], dict]:
    cid = company["company_id"]
    emails = [e for e in company.get("_emails", []) if not company.get("_mailbox", {}).get(e)][:2]
    if not emails:
        return [], attempt(cid, METHOD, "no email on file", 0, note="no personal or company email to search")
    out, queries = [], []
    # Saved pages that already print the email are read first; when they give a fact the paid search is not made.
    for page in ctx.saved_pages(cid):
        source = classify(page.url, company, company.get("_own_hosts", []))
        if source in ALLOW and page.url not in ctx.opened.get(cid, set()) and any(e in emails_in(page.text) for e in emails):
            ctx.opened.setdefault(cid, set()).add(page.url)
            out += facts(company, page, source, wanted(company), page_name=name_printed(page.text, company.get("name") or ""))
    if out:
        return out, attempt(cid, METHOD, "saved pages that print the email (no paid search)", len(out))
    for email in emails:
        query = f'"{email}"'
        leads = ctx.paid_search(cid, query)  # SpendLimit / RateLimited leave this method NOT done
        queries.append(query)
        hits = [l for l in leads if email in (l.text or "").lower()] or leads
        for page, source in open_leads(company, ctx, hits, ALLOW):
            if email not in emails_in(page.text):
                continue  # the page does not print the email: not about this record
            out += facts(company, page, source, wanted(company), page_name=name_printed(page.text, company.get("name") or ""))
    return out, attempt(cid, METHOD, " | ".join(queries), len(out))
