#!/usr/bin/env python3
"""CONTACT MATCH ENGINE — what is inside "Not relevant", and which of it looks real (ROUND 144.2). Read-only, $0.

"Not relevant" on Perfume > Leads > Sort contacts is every archived, un-merged company (contactCounts().deleted). This script
reads an EXPORT of those companies (the result of Q5 in sql/144-2-not-relevant.sql, run by the lead in an owner session), counts
them, and lists the ones the owner should look at before they stay set aside:

  a  has a sale, quote, purchase or a mailing sent to it
  b  is one of the owner's own phone contacts, or a mail correspondent (3 or more messages either way in the mail index)
  c  got a research value applied in the last 36 hours
  d  is in the leaked list and has an email on a company domain (not a free mail provider)

The mail index is opened READ-ONLY (mode=ro, query_only); only message COUNTS per address are read, never a body or a subject.
It also splits "To sort" (the contacts view export) into leaked-only records and the owner's own contacts.

  python3 scripts/perfume-research/set_aside_review.py --archived <144-2-archived-companies.json> --out-dir <applists>

Writes 144-2-set-aside-to-review.json, 144-2-set-aside-to-review.csv and 144-2-numbers.json. It changes no record.
"""
from __future__ import annotations

import argparse
import collections
import csv
import glob
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from mail_display_names import open_read_only  # noqa: E402
from verify_dead_sites import FREE_MAIL  # noqa: E402

MAIL_MIN = 3
OWNER_SOURCES = frozenset({"Phone", "TIO email"})
LEAKED = "Leaked"
WHY = {"a": "has business on file", "b": "the owner's own contact", "c": "research value applied in the last 36 hours", "d": "leaked list, company-domain email"}


def mail_counts(con, emails: set[str]) -> dict:
    """email -> {"from": messages it sent the owner, "to": messages addressed to it}. Counts only."""
    ids: dict = collections.defaultdict(list)
    for rid, addr in con.execute("SELECT ROWID, address FROM addresses"):
        if addr and addr.lower() in emails:
            ids[addr.lower()].append(rid)
    by_row: dict = {}
    rows = [r for rs in ids.values() for r in rs]
    for i in range(0, len(rows), 400):
        chunk = rows[i:i + 400]
        marks = ",".join("?" * len(chunk))
        for rid, n in con.execute(f"SELECT sender, COUNT(*) FROM messages WHERE sender IN ({marks}) GROUP BY sender", chunk):
            by_row.setdefault(rid, [0, 0])[0] = n
        for rid, n in con.execute(f"SELECT address, COUNT(*) FROM recipients WHERE address IN ({marks}) GROUP BY address", chunk):
            by_row.setdefault(rid, [0, 0])[1] = n
    return {e: {"from": sum(by_row.get(r, [0, 0])[0] for r in rs), "to": sum(by_row.get(r, [0, 0])[1] for r in rs)} for e, rs in ids.items()}


def company_domain_emails(emails: list[str]) -> list[str]:
    return [e for e in emails if "@" in e and not FREE_MAIL.match(e.rsplit("@", 1)[1])]


def reasons(row: dict, mail: dict) -> dict:
    """Why a set-aside company looks real: {letter: text}. Empty = nothing says so."""
    out: dict = {}
    business = [label for key, label in (("has_sales_order", "sales order"), ("has_quote", "quote"), ("has_purchase_order", "purchase order"),
                                         ("was_sent_a_mailing", "a mailing was sent to it")) if row.get(key)]
    if business:
        out["a"] = ", ".join(business)
    owner = []
    if row.get("from_owner_phone_contact"):
        owner.append("owner's phone contact")
    for e in row.get("emails") or []:
        m = mail.get(e.lower())
        if m and m["from"] + m["to"] >= MAIL_MIN:
            owner.append(f"mail with {e}: {m['from']} received, {m['to']} sent")
    if owner:
        out["b"] = "; ".join(owner)
    if row.get("research_applied_last_36h"):
        out["c"] = WHY["c"]
    own = company_domain_emails([e.lower() for e in row.get("emails") or []])
    if row.get("in_leaked_list") and own:
        out["d"] = "leaked list, email on its own domain: " + ", ".join(own[:3])
    return out


def review_rows(archived: list[dict], mail: dict) -> list[dict]:
    rows = []
    for r in archived:
        why = reasons(r, mail)
        if not why:
            continue
        rows.append({"company_id": r["company_id"], "company": r.get("name"), "people": r.get("people") or [], "emails": r.get("emails") or [],
                     "phone": r.get("phone"), "source_kind": r.get("source_kind"), "set_aside_at": r.get("archived_at"), "reasons": sorted(why), "why": why})
    return sorted(rows, key=lambda x: (-len(x["reasons"]), x["reasons"], (x["company"] or "").lower()))


def archived_numbers(archived: list[dict], review: list[dict]) -> dict:
    has = lambda v: bool(v and str(v).strip() and str(v).strip().lower() != "not verified")
    return {"companies": len(archived),
            "by_source_kind": dict(collections.Counter(r.get("source_kind") or "(none)" for r in archived).most_common()),
            "by_day": dict(sorted(collections.Counter(str(r.get("archived_at") or "")[:10] for r in archived).items(), reverse=True)),
            "has_phone": sum(has(r.get("phone")) for r in archived), "has_email": sum(bool(r.get("emails")) for r in archived),
            "has_orders_or_quotes": sum(bool(r.get("has_sales_order") or r.get("has_quote") or r.get("has_purchase_order")) for r in archived),
            "was_approved": sum(bool(r.get("was_approved")) for r in archived),
            "review_rows": len(review), **{f"review_{k}": sum(k in r["reasons"] for r in review) for k in "abcd"}}


def to_sort_split(view: list[dict]) -> dict:
    """The sort queue = contacts-view rows with status pending or lead. Leaked-only = the only origin on file is a leak list."""
    queue = [r for r in view if r.get("status") in ("pending", "lead")]
    kind = collections.Counter()
    for r in queue:
        src = set(r.get("sources") or [])
        if src & OWNER_SOURCES:
            kind["owner"] += 1
        elif src == {LEAKED}:
            kind["leaked_only"] += 1
        elif LEAKED in src:
            kind["leaked_and_research"] += 1
        elif src:
            kind["research_only"] += 1
        else:
            kind["no_origin_on_file"] += 1
    return {"to_sort": len(queue), **{k: kind[k] for k in ("leaked_only", "owner", "leaked_and_research", "research_only", "no_origin_on_file")},
            "owner_phone_cards": sum(r.get("kind") == "phone_card" for r in queue)}


def write_csv(path: str, rows: list[dict]) -> None:
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["company", "people", "emails", "phone", "why it looks real", "reasons", "company_id"])
        for r in rows:
            w.writerow([r["company"], "; ".join(r["people"]), "; ".join(r["emails"]), r["phone"] or "", " | ".join(f"({k}) {r['why'][k]}" for k in r["reasons"]),
                        "".join(r["reasons"]), r["company_id"]])


def load_rows(path: str) -> list[dict]:
    data = json.load(open(path, encoding="utf-8"))
    rows = data["rows"] if isinstance(data, dict) else data
    for r in rows:  # the export route names the key id
        r.setdefault("company_id", r.get("id"))
    return rows


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--archived", help="JSON export of Q5 (one row per not-relevant company). Without it only the to-sort split is written.")
    ap.add_argument("--view", help="contacts view export (audit-view.json) for the to-sort split")
    ap.add_argument("--mail-index", default=None, help="Apple Mail 'Envelope Index' (opened read-only). Default: the newest under ~/Library/Mail.")
    ap.add_argument("--no-mail", action="store_true")
    ap.add_argument("--out-dir", required=True)
    a = ap.parse_args(argv)
    numbers: dict = {}
    if a.view:
        numbers["to_sort"] = to_sort_split(load_rows(a.view))
    if a.archived:
        archived = load_rows(a.archived)
        mail: dict = {}
        if not a.no_mail:
            found = a.mail_index or next(iter(sorted(glob.glob(os.path.expanduser("~/Library/Mail/V*/MailData/Envelope Index")), reverse=True)), None)
            if found:
                con = open_read_only(found)
                try:
                    mail = mail_counts(con, {e.lower() for r in archived for e in r.get("emails") or []})
                finally:
                    con.close()
                numbers["mail_index"] = "opened read-only"
        review = review_rows(archived, mail)
        numbers["not_relevant"] = archived_numbers(archived, review)
        json.dump(review, open(os.path.join(a.out_dir, "144-2-set-aside-to-review.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        write_csv(os.path.join(a.out_dir, "144-2-set-aside-to-review.csv"), review)
    json.dump(numbers, open(os.path.join(a.out_dir, "144-2-numbers.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(json.dumps(numbers, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
