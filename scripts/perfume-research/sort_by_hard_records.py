#!/usr/bin/env python3
"""CONTACT MATCH ENGINE — which side of the business each "To sort" record is on, from hard records only (ROUND 146.2). Read-only, $0.

Sources, in this order:
  a  the app: quotes, sales orders and mailings sent TO the company (customer side); purchase orders placed WITH it and price lists
     held FROM it (vendor side). Read from an export of GET /contacts/companies/export?records=1 pulled by the lead.
  b  the owner's mail index, opened READ-ONLY: per address, how many messages each way and the CLASS of each first-message subject
     (offer / price list / invoice, or order). Only counts leave this script: no subject text, no body, nothing is sent.
  c  QuickBooks: there is no perfume-side customer / vendor link in the schema, so this source is not read.

Classes (rules, no guess):
  CUSTOMER  a customer-side record in the app, or 3+ customer-direction messages
  VENDOR    a vendor-side record in the app, or 3+ vendor-direction messages
  BOTH      both of the above
  NOT A BUSINESS CONTACT   leaked-only origin, no record in the app, 0 messages either way
  UNCLEAR   everything else

A mail signal counts only first messages (no RE: / FW: prefix), because a reply repeats the other side's subject:
  vendor direction   = they sent us an offer / price list / invoice / order confirmation  +  we sent them an order
  customer direction = we sent them an offer / price list / invoice / order confirmation  +  they sent us an order

  python3 scripts/perfume-research/sort_by_hard_records.py --view <audit-view.json> --records <companies-records.json> --out-dir <applists>

Writes 146-2-sort-proposal.json, 146-2-numbers.json and 146-2-summary.md. It changes no record.
"""
from __future__ import annotations

import argparse
import collections
import glob
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from mail_display_names import open_read_only  # noqa: E402

MAIL_MIN = 3
OWNER_SOURCES = frozenset({"Phone", "TIO email"})
OFFER = re.compile(r"price ?list|pricelist|stock ?list|stock offer|\boffers?\b|\bofertas?\b|lista de precios|listado de precios|\bprecios\b|\bquotation\b|\bquote\b|cotizaci[oó]n|"
                   r"\binvoices?\b|\bfacturas?\b|pro ?forma|\bavailability\b|disponibilidad|\bcatalog(?:ue|o)?\b", re.I)
ORDER = re.compile(r"purchase order|\bp\.?o\.?\b ?#?\d|\border\b|\borders\b|\bpedidos?\b|orden de compra|\bordenes?\b", re.I)
# "Your order has shipped" comes from the seller: the side that CONFIRMS an order is the vendor of that order.
CONFIRM = re.compile(r"your order|order confirm|order (?:has )?(?:been )?(?:shipped|received|placed|processed|dispatched|delivered)|order status|order update|thank you for your order|"
                     r"thanks for your order|(?:tu|su) pedido|confirmaci[oó]n de (?:tu |su |el )?pedido|pedido (?:enviado|recibido|confirmado)", re.I)
CLASSES = ("CUSTOMER", "VENDOR", "BOTH", "NOT A BUSINESS CONTACT", "UNCLEAR")


def subject_class(subject: str | None) -> str | None:
    """offer (an offer, a price list, a quotation, an invoice), order, confirm (the seller confirming an order), or None.
    A confirmation is read first; then an order wins over an offer: "order for your price list" is an order."""
    s = subject or ""
    if CONFIRM.search(s):
        return "confirm"
    if ORDER.search(s):
        return "order"
    return "offer" if OFFER.search(s) else None


def chunks(xs: list, n: int = 400):
    for i in range(0, len(xs), n):
        yield xs[i:i + n]


def mail_signals(con, emails: set[str]) -> dict:
    """email -> counts. "We" = an address that has sent a message filed in a Sent mailbox."""
    ours = {r[0] for r in con.execute("SELECT DISTINCT m.sender FROM messages m JOIN mailboxes b ON b.ROWID = m.mailbox WHERE b.url LIKE '%Sent%'")}
    ids: dict = collections.defaultdict(list)
    for rid, addr in con.execute("SELECT ROWID, address FROM addresses"):
        if addr and addr.lower() in emails and rid not in ours:
            ids[addr.lower()].append(rid)
    row_of = {rid: e for e, rs in ids.items() for rid in rs}
    zero = lambda: {"received": 0, "sent": 0, "they_sent_offer": 0, "they_sent_order": 0, "they_sent_confirm": 0, "we_sent_offer": 0, "we_sent_order": 0, "we_sent_confirm": 0}
    out: dict = collections.defaultdict(zero)
    first = "(m.subject_prefix IS NULL OR m.subject_prefix = '')"
    for chunk in chunks(list(row_of)):
        marks = ",".join("?" * len(chunk))
        for rid, subject, is_first in con.execute(
                f"SELECT m.sender, s.subject, {first} FROM messages m LEFT JOIN subjects s ON s.ROWID = m.subject WHERE m.sender IN ({marks})", chunk):
            o = out[row_of[rid]]
            o["received"] += 1
            cls = subject_class(subject) if is_first else None
            if cls:
                o[f"they_sent_{cls}"] += 1
    if ours:
        our_marks = ",".join(str(int(x)) for x in ours)
        for chunk in chunks(list(row_of)):
            marks = ",".join("?" * len(chunk))
            for rid, subject, is_first in con.execute(
                    f"SELECT r.address, s.subject, {first} FROM recipients r JOIN messages m ON m.ROWID = r.message LEFT JOIN subjects s ON s.ROWID = m.subject "
                    f"WHERE r.address IN ({marks}) AND m.sender IN ({our_marks})", chunk):
                o = out[row_of[rid]]
                o["sent"] += 1
                cls = subject_class(subject) if is_first else None
                if cls:
                    o[f"we_sent_{cls}"] += 1
    return dict(out)


def origin_of(sources) -> str:
    src = set(sources or [])
    if src & OWNER_SOURCES:
        return "owner"
    if src == {"Leaked"}:
        return "leaked_only"
    if "Leaked" in src:
        return "leaked_and_research"
    return "research_only" if src else "no_origin"


def classify(origin: str, records: dict | None, mail: dict | None) -> tuple[str, list[str]]:
    """The class and the records that decide it."""
    rec, m = records or {}, mail or {}
    customer, vendor = [], []
    for key, words in (("sales_orders", "sales order(s) in the app"), ("quotes", "quote(s) in the app"), ("mailings_sent", "mailing(s) sent to it from the app")):
        if rec.get(key):
            customer.append(f"{rec[key]} {words}")
    for key, words in (("purchase_orders", "purchase order(s) in the app"), ("vendor_price_lists", "price list(s) held from it in the app")):
        if rec.get(key):
            vendor.append(f"{rec[key]} {words}")
    we_offer, they_order = m.get("we_sent_offer", 0) + m.get("we_sent_confirm", 0), m.get("they_sent_order", 0)
    they_offer, we_order = m.get("they_sent_offer", 0) + m.get("they_sent_confirm", 0), m.get("we_sent_order", 0)
    c_mail, v_mail = we_offer + they_order, they_offer + we_order
    if c_mail >= MAIL_MIN:
        customer.append(f"mail: we sent {we_offer} offer / price list / invoice / order confirmation, they sent {they_order} order")
    if v_mail >= MAIL_MIN:
        vendor.append(f"mail: they sent {they_offer} offer / price list / invoice / order confirmation, we sent {we_order} order")
    if customer and vendor:
        return "BOTH", customer + vendor
    if customer:
        return "CUSTOMER", customer
    if vendor:
        return "VENDOR", vendor
    traffic = m.get("received", 0) + m.get("sent", 0)
    if origin == "leaked_only" and traffic == 0:
        return "NOT A BUSINESS CONTACT", ["leaked list only", "no record in the app", "0 messages either way"]
    why = [f"{m.get('received', 0)} messages received, {m.get('sent', 0)} sent"]
    if c_mail or v_mail:
        why.append(f"under {MAIL_MIN} deciding messages (customer direction {c_mail}, vendor direction {v_mail})")
    return "UNCLEAR", why


def build(view: list[dict], records: dict, mail: dict) -> list[dict]:
    out = []
    for r in view:
        if r.get("status") not in ("pending", "lead"):
            continue
        email = (r.get("email") or "").lower() or None
        origin = origin_of(r.get("sources"))
        rec = records.get(r.get("company_id")) if r.get("company_id") else None
        cls, why = classify(origin, rec, mail.get(email) if email else None)
        out.append({"id": r["id"], "kind": r.get("kind"), "name": r.get("name") or r.get("email") or r.get("company") or ", ".join((r.get("phones") or [])[:1]) or "(no name on file)", "email": email, "company_id": r.get("company_id"), "company": r.get("company"),
                    "origin": origin, "class": cls, "decided_by": why, "mail": mail.get(email) if email else None,
                    "app_records": {k: rec.get(k) for k in ("quotes", "sales_orders", "mailings_sent", "purchase_orders", "vendor_price_lists")} if rec else None})
    return out


def numbers(rows: list[dict], have_records: bool, have_mail: bool) -> dict:
    by = collections.Counter(r["class"] for r in rows)
    cross = collections.Counter((r["class"], r["origin"]) for r in rows)
    return {"to_sort": len(rows), **{c: by[c] for c in CLASSES}, "by_class_and_origin": {c: {o: n for (cc, o), n in sorted(cross.items()) if cc == c} for c in CLASSES},
            "decided_by_app_record": sum(any(w.endswith(("in the app", "from the app")) and w[:1].isdigit() for w in r["decided_by"]) for r in rows),
            "decided_by_mail": sum(any(w.startswith("mail:") for w in r["decided_by"]) for r in rows),
            "sources": {"a_app_records": "read" if have_records else "NOT READ: no records export given", "b_mail_index": "read, read-only" if have_mail else "NOT READ",
                        "c_quickbooks": "not read: no perfume-side customer / vendor link in the schema"}}


def summary(rows: list[dict], n: dict) -> str:
    marked = n["CUSTOMER"] + n["VENDOR"] + n["BOTH"]
    app = n["decided_by_app_record"]
    with_email = sum(bool(r["email"]) for r in rows)
    with_mail = sum(bool(r["mail"]) for r in rows)
    we_sent = sum(bool(r["mail"] and r["mail"].get("sent")) for r in rows)
    lines = [f"# To sort {n['to_sort']:,}: what the records already say", "",
             f"- Customer: {n['CUSTOMER']:,}", f"- Vendor: {n['VENDOR']:,}", f"- Both: {n['BOTH']:,}",
             f"- Not a business contact so far: {n['NOT A BUSINESS CONTACT']:,} (from a leaked list only; no record with them and no mail either way)",
             f"- Unclear: {n['UNCLEAR']:,}", "",
             "How it was decided: records in the app (quotes, orders, purchases, price lists, mailings) and your mail (who sent whom offers, price lists, invoices and orders; "
             "3 or more such messages needed). No message was opened. Nothing was changed.", "",
             "What limits these numbers:",
             f"- The app decided {app:,} of them: none of these records has a quote, an order, a purchase or a mailing in the app yet.",
             f"- Mail decided {n['decided_by_mail']:,}. {with_email:,} of the {n['to_sort']:,} have an email and {with_mail:,} of those are in your mail on this Mac.",
             f"- Mail you SENT is mostly not on this Mac ({we_sent:,} of these records have any), so customers are under-counted; vendors, who write to you, are easier to see.", ""]
    for c in CLASSES:
        ex = [r for r in rows if r["class"] == c and r["name"] != "(no name on file)"][:10]
        lines.append(f"**{c.capitalize()} — examples:** " + ("; ".join(str(r["name"]) for r in ex) if ex else "none"))
    lines += ["", "If you say yes, on your Sort screen:",
              f"- {marked:,} records arrive already marked customer / vendor / both, each with the reason shown. You confirm them in bulk.",
              f"- {n['NOT A BUSINESS CONTACT']:,} arrive in one group, \"leaked list only, no dealings yet\". You decide the group at once: keep them as leads, or set them aside (any can be put back).",
              f"- {n['UNCLEAR']:,} stay one by one, as today.",
              "- Nothing is approved or set aside until you press the button. Nothing is built until you answer."]
    return "\n".join(lines) + "\n"


def load_rows(path: str) -> list[dict]:
    data = json.load(open(path, encoding="utf-8"))
    return data["rows"] if isinstance(data, dict) else data


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--view", required=True, help="contacts view export (audit-view.json)")
    ap.add_argument("--records", help="JSON export of GET /contacts/companies/export?records=1")
    ap.add_argument("--mail-index", default=None)
    ap.add_argument("--no-mail", action="store_true")
    ap.add_argument("--out-dir", required=True)
    a = ap.parse_args(argv)
    view = load_rows(a.view)
    records = {r["id"]: r for r in load_rows(a.records)} if a.records else {}
    mail: dict = {}
    have_mail = False
    if not a.no_mail:
        found = a.mail_index or next(iter(sorted(glob.glob(os.path.expanduser("~/Library/Mail/V*/MailData/Envelope Index")), reverse=True)), None)
        if found:
            con = open_read_only(found)
            try:
                mail = mail_signals(con, {(r.get("email") or "").lower() for r in view if r.get("email") and r.get("status") in ("pending", "lead")})
            finally:
                con.close()
            have_mail = True
    rows = build(view, records, mail)
    n = numbers(rows, bool(a.records), have_mail)
    os.makedirs(a.out_dir, exist_ok=True)
    json.dump(rows, open(os.path.join(a.out_dir, "146-2-sort-proposal.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    json.dump(n, open(os.path.join(a.out_dir, "146-2-numbers.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    open(os.path.join(a.out_dir, "146-2-summary.md"), "w", encoding="utf-8").write(summary(rows, n))
    print(json.dumps(n, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
