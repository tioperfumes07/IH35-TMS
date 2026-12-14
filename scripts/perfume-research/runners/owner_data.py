"""Source 1 — the owner's own data: mail signatures and phone cards already saved as evidence files.

Reads only what is on disk for this company (files named mail-*.txt / card-*.txt in its evidence folder, written by
the mail reference tool). It never opens Mail or a mailbox itself.
"""
from __future__ import annotations

import glob
import os

from .base import attempt, read_page
from .extract import facts, wanted

METHOD = "owner_data"


def run(company: dict, ctx) -> tuple[list[dict], dict]:
    cid = company["company_id"]
    root = getattr(ctx.fetcher, "root", None) or os.path.expanduser("~/Downloads/_claude-work/applists/evidence")
    out: list[dict] = []
    files = sorted(glob.glob(os.path.join(root, cid, "mail-*.txt")) + glob.glob(os.path.join(root, cid, "card-*.txt")))
    for path in files:
        page = read_page(path)
        source = "owner_phone_card" if os.path.basename(path).startswith("card-") else "owner_mail"
        out += facts(company, page, source, [w for w in wanted(company) if w != "website"])
    return out, attempt(cid, METHOD, f"saved owner mail / phone cards ({len(files)} files)", len(out))
