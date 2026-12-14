#!/usr/bin/env python3
"""CONTACT MATCH ENGINE — vendor data from the invoices in the owner's mail (ROUND 159.2).

Owner: "you can get data from many vendors that i already work with by searching their invoices in the mail, opening pdf".
For every company with a trade subject in the mail (151-1-senders.json), read-only on the Mail index and the saved files:

  1. MEASURE: its messages that carry a PDF / XLS, by subject class (invoice_to_us / they_offer_us / other), and for each
     attachment whether Mail saved it on this Mac or only lists it in the index.
  2. Saved documents: page 1 / sheet 1 header through mail_letterheads.py (the header must name the company, or print its
     own email / domain). Judge-format rows; the tax-id line, fax and legal-name line of the same header ride along unjudged.
  3. Not saved: the newest 3 per company, invoices first, go to <prefix>-to-fetch.json for the lead / the owner.

The documents are read in place with pdftotext / openpyxl (no copy is made; nothing is written under ~/Library/Mail).

  python3 scripts/perfume-research/mail_invoices.py [--senders <151-1-senders.json>] [--records <export.json>] [--first-batch 8]
"""
from __future__ import annotations

import argparse
import collections
import datetime
import glob
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import mail_letterheads as ml  # noqa: E402
import mail_signatures as ms  # noqa: E402
from mail_display_names import open_read_only  # noqa: E402
from mail_senders import classify  # noqa: E402

BATCH = 40
TO_FETCH = 3
TAX_ID = re.compile(r"\b(?:R\.?F\.?C\.?|E\.?I\.?N\.?|tax ?id|fed(?:eral)? ?id|VAT(?: ?(?:no|reg|number))?|N\.?I\.?T\.?|C\.?N\.?P\.?J\.?|T\.?R\.?N\.?|C\.?U\.?I\.?T\.?|R\.?U\.?C\.?)\b\W{0,3}[A-Z0-9][A-Z0-9 .\-/]{5,24}", re.I)
INVOICE_NAME = re.compile(r"invoice|factura|inv[ _-]?\d|proforma|pro-forma|statement", re.I)


def missing_of(rec: dict | None) -> list[str]:
    rec = rec or {}
    return [f for f, keys in (("phone", ("phone",)), ("address", ("address",)), ("website", ("website",))) if not any(str(rec.get(k) or "").strip() for k in keys)]


def companies_of(senders: dict, records: list[dict]) -> list[dict]:
    """The companies with a trade subject that are not flagged as not-a-business, most vendor mail first."""
    recs = {r["id"]: r for r in records}
    out = [{"id": c["company_id"], "name": c["company"], "emails": [e.lower() for e in c.get("emails") or []], "missing": missing_of(recs.get(c["company_id"])),
            "vendor_side": c.get("vendor_side") or 0} for c in senders.get("companies", []) if c.get("trade_subject") and not c.get("not_business")]
    out.sort(key=lambda c: -c["vendor_side"])
    return out


def attachments(con, store: ms.Store, company: dict, addr: dict) -> list[dict]:
    """Every PDF / XLS attached to this company's own messages, newest first, with its subject class and whether it is on disk."""
    ids = [r for e in company["emails"] for r in addr.get(e, [])]
    if not ids:
        return []
    marks = ",".join("?" * len(ids))
    rows = con.execute(f"SELECT a.message, a.attachment_id, a.name, m.date_sent, b.url, m.sender, s.subject FROM attachments a JOIN messages m ON m.ROWID = a.message "
                       f"JOIN mailboxes b ON b.ROWID = m.mailbox LEFT JOIN subjects s ON s.ROWID = m.subject WHERE m.sender IN ({marks}) AND b.url NOT LIKE '%Sent%' ORDER BY m.date_sent DESC", ids).fetchall()
    out = []
    for mid, aid, name, sent, url, sender, subject in rows:
        if not (name or "").lower().endswith(ml.DOC_EXT):
            continue
        doc = {"message": mid, "attachment_id": aid, "name": name, "date": ms.day(sent), "url": url, "sender": sender, "subject": subject or ""}
        cls = classify(subject or "")
        doc["class"] = cls if cls in ("invoice_to_us", "they_offer_us") else "other"
        doc["on_disk"] = ml.path_of(store, doc) is not None
        out.append(doc)
    return out


def extras(evidence_root: str, row: dict) -> None:
    """Tax-id line, fax and legal-name line printed in the same saved header (not judged; each carries its evidence file)."""
    files = [p["evidence_file"] for p in row.get("phone", [])] + ([row["address"]["evidence_file"]] if row.get("address") else [])
    for rel in dict.fromkeys(files):
        try:
            lines = open(os.path.join(evidence_root, rel), encoding="utf-8").read().split("\n")[3:]
        except OSError:
            continue
        for line in lines:
            if "tax_id_line" not in row and TAX_ID.search(line):
                row["tax_id_line"] = {"value": line.strip(), "evidence_file": rel}
            if "legal_name_line" not in row and ms.LEGAL_FORM.search(line) and not re.search(r"\d{3}", line):
                row["legal_name_line"] = {"value": line.strip(), "evidence_file": rel}
            m = re.search(r"\bfax\b", line, re.I)
            if "fax" not in row and m:
                nums = ml.letterhead_phones(line[m.end():])
                if nums:
                    row["fax"] = {"value": nums[0], "evidence_file": rel}

NOT_THEIR_ADDRESS = re.compile(r"\b(?:bank|banco|beneficiary|beneficiario|swift|aba|routing|remit)\b", re.I)


def clean(row: dict, n: collections.Counter) -> None:
    """Seen live on the first run: the fax printed a second time as a phone, a bank's address under "Bank Address:", and
    number runs that are not phones (a 5-digit group with no + in front). None of them is a letterhead value."""
    fax = ms.key_of("phone", row["fax"]["value"]) if row.get("fax") else None
    keep = []
    for p in row.get("phone", []):
        groups = re.findall(r"\d+", p["value"])
        if ms.key_of("phone", p["value"]) == fax or p.get("label") == "fax":
            n["refused_phone_is_the_fax"] += 1
        elif not p["value"].lstrip().startswith("+") and any(len(g) == 5 for g in groups):
            n["refused_number_run_not_a_phone"] += 1
        else:
            keep.append(p)
    if "phone" in row:
        row["phone"] = keep
        if not keep:
            del row["phone"]
    a = row.get("address")
    if a and NOT_THEIR_ADDRESS.search(" ".join(str(a.get(k) or "") for k in ("full_line_as_printed", "street"))):
        n["refused_address_of_a_bank"] += 1
        del row["address"]


def run(con, store: ms.Store, companies: list[dict], evidence_root: str, log=print) -> dict:
    addr = collections.defaultdict(list)
    mail_of = {}
    for rid, a in con.execute("SELECT ROWID, address FROM addresses"):
        addr[(a or "").lower()].append(rid)
        mail_of[rid] = (a or "").lower()
    n = collections.Counter(companies=len(companies))
    by_class = collections.defaultdict(collections.Counter)
    to_fetch = []
    for c in companies:
        docs = attachments(con, store, c, addr)
        n["companies_with_a_pdf_or_xls"] += bool(docs)
        n["companies_with_one_on_disk"] += any(d["on_disk"] for d in docs)
        n["companies_with_none_on_disk_but_some_listed"] += bool(docs) and not any(d["on_disk"] for d in docs)
        for cls in ("invoice_to_us", "they_offer_us", "other"):
            by_class[cls]["messages"] += len({d["message"] for d in docs if d["class"] == cls})
        for d in docs:
            by_class[d["class"]]["attachments"] += 1
            by_class[d["class"]]["downloaded" if d["on_disk"] else "listed_not_downloaded"] += 1
            n["attachments_downloaded" if d["on_disk"] else "attachments_to_fetch_all"] += 1
        if not any(d["on_disk"] for d in docs if d["class"] != "other" or INVOICE_NAME.search(d["name"])) or c["missing"]:
            want = sorted((d for d in docs if not d["on_disk"]), key=lambda d: (0 if d["class"] == "invoice_to_us" or INVOICE_NAME.search(d["name"]) else 1 if d["class"] == "they_offer_us" else 2))
            seen = set()
            for d in want:
                if d["name"] in seen or len(seen) >= TO_FETCH:
                    continue
                seen.add(d["name"])
                box = re.sub(r"^\w+://", "", d["url"])
                to_fetch.append({"company_id": c["id"], "company": c["name"], "mailbox": box, "sender": mail_of.get(d["sender"], ""), "date": d["date"], "subject": d["subject"][:160], "attachment_name": d["name"], "class": d["class"], "missing": c["missing"]})
    rows, held, numbers = ml.run(con, store, companies, evidence_root, log=log)
    for r in rows:
        extras(evidence_root, r)
        clean(r, n)
    rows = [r for r in rows if any(k in r for k in ("phone", "address", "website_in_letterhead"))]
    missing = {c["id"]: c["missing"] for c in companies}
    for r in rows:
        r["missing_before"] = missing[r["company_id"]]
    n.update({k: v for k, v in numbers.items() if k != "companies"})
    n["to_fetch_rows"] = len(to_fetch)
    n["companies_in_to_fetch"] = len({t["company_id"] for t in to_fetch})
    for f, key in (("phone", "phone"), ("address", "address")):
        n[f"missing_{f}_found"] = sum(1 for r in rows if f in r["missing_before"] and key in r)
    n["rows"] = len(rows)
    n["phones"], n["addresses"], n["websites_in_letterhead"] = sum(len(r.get("phone", [])) for r in rows), sum(1 for r in rows if "address" in r), sum(1 for r in rows if "website_in_letterhead" in r)
    n["tax_id_lines"], n["fax"], n["legal_name_lines"] = (sum(1 for r in rows if k in r) for k in ("tax_id_line", "fax", "legal_name_line"))
    return {"rows": rows, "held": held, "to_fetch": to_fetch, "numbers": {**dict(n), "by_subject_class": {k: dict(v) for k, v in by_class.items()}}}


def main(argv=None) -> int:
    home = os.path.expanduser("~/Downloads/_claude-work/applists")
    ap = argparse.ArgumentParser()
    ap.add_argument("--senders", default=os.path.join(home, "151-1-senders.json"))
    ap.add_argument("--records", default=os.path.join(home, "146-2-companies-records.json"))
    ap.add_argument("--mail-index", default=None)
    ap.add_argument("--evidence-root", default=os.path.join(home, "evidence"))
    ap.add_argument("--out-dir", default=home)
    ap.add_argument("--prefix", default="159-2")
    ap.add_argument("--batch-prefix", default="157-2", help="the lead's loop picks up <batch-prefix>-bNN")
    ap.add_argument("--first-batch", type=int, default=8)
    ap.add_argument("--judge", default=os.path.expanduser("~/Downloads/_claude-work/tools/check_evidence.py"))
    a = ap.parse_args(argv)
    companies = companies_of(json.load(open(a.senders, encoding="utf-8")), ms.load_rows(a.records))
    index = a.mail_index or next(iter(sorted(glob.glob(os.path.expanduser("~/Library/Mail/V*/MailData/Envelope Index")), reverse=True)), None)
    if not index:
        print("no mail index found", file=sys.stderr)
        return 2
    con = open_read_only(index)
    try:
        out = run(con, ms.Store(index), companies, a.evidence_root)
    finally:
        con.close()
    out["numbers"]["written_at"] = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    dump = lambda name, data: json.dump(data, open(os.path.join(a.out_dir, name), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    dump(f"{a.prefix}.json", out["rows"])
    dump(f"{a.prefix}-held.json", out["held"])
    dump(f"{a.prefix}-to-fetch.json", out["to_fetch"])
    verdicts = []
    for b in range(0, len(out["rows"]), BATCH):
        name = f"{a.batch_prefix}-b{a.first_batch + b // BATCH:02d}.json"
        dump(name, out["rows"][b:b + BATCH])
        if os.path.isfile(a.judge):
            verdicts.append(name + ": " + subprocess.run([sys.executable, a.judge, os.path.join(a.out_dir, name)], capture_output=True, text=True).stdout.strip())
    out["numbers"]["judge"] = verdicts
    dump(f"{a.prefix}-numbers.json", out["numbers"])
    print(json.dumps(out["numbers"], ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
