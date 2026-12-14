"""Source 7 — LinkedIn people by company. INTERFACE ONLY: there is no scraping code here and there never will be.

LinkedIn is read by the owner's own signed-in browser. This runner records that the method is still owed; results
are imported later as candidates with source type 'linkedin' and scored by scoreCandidate() like any other.
"""
from __future__ import annotations

from .base import attempt

METHOD = "linkedin"


def run(company: dict, ctx) -> tuple[list[dict], dict]:
    return [], attempt(company["company_id"], METHOD, "people by company", 0, outcome="blocked", note="blocked: needs the owner's signed-in browser")
