#!/usr/bin/env python3
"""CONTACT MATCH ENGINE — letterheads of the documents the correspondents sent (ROUND 153.2). Owner data, read-only, $0.

Signatures do not print most of the phones and addresses that are missing (ROUND 150.2). An invoice, a price list or an offer
does: its first lines are the sender's letterhead. For each company of the lead's list this script:

  1. reads the Apple Mail index READ-ONLY to list the documents (pdf / xlsx / xls) attached to the company's OWN messages;
  2. opens the newest of those files that Mail has saved, for reading, and keeps ONLY the header: the first lines of the first
     page or sheet, cut at the first "bill to / ship to / customer" line and at the first table heading — what follows is the
     owner's own data or the goods, never the sender's letterhead;
  3. takes a phone, an address or a website from a header only when that same header also names the company (its name, its
     own email domain or one of its emails), and never a value that the headers of two different companies print (that is
     the owner's own address, or a carrier's);

Nothing is written under ~/Library/Mail. No document is copied: the evidence files hold the header lines only.

  python3 scripts/perfume-research/mail_letterheads.py [--companies <trade-incomplete.json>] [--out-dir <applists>]

Writes 153-2.json (round-file rows, source owner_mail), 153-2-held.json (headers that print a phone or an address but do not
name the company: for the lead to rule, nothing taken) and 153-2-numbers.json. It changes no record; the lead applies after
the judge (check_evidence.py).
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
import mail_signatures as ms  # noqa: E402
from mail_display_names import open_read_only, squeeze  # noqa: E402
from runners.extract import EMAIL, address_in, name_printed, phones_in  # noqa: E402
from verify_dead_sites import FREE_MAIL  # noqa: E402

DOC_EXT = (".pdf", ".xlsx", ".xlsm", ".xls")
HEAD_LINES = 14        # lines of the first page / sheet that can be a letterhead
MAX_DOCS = 25          # headers read per company
LOOK_AT = 400          # newest attachments listed per company (most were never downloaded by Mail and are not on disk)
TRADE_NAME = re.compile(r"invoice|factura|inv[ _-]?\d|price|precio|lista|list|offer|oferta|quot|cotiza|order|pedido|proforma|pro-forma|stock|catalog|inventor|statement|estado de cuenta|remision", re.I)
# The header ends where the document turns to the buyer or to the goods.
STOP = re.compile(r"^\W*(?:bill(?:ed)?[ -]?to|ship(?:ped)?[ -]?to|sold[ -]?to|deliver(?:y)?[ -]?to|invoice[ -]?to|customer|client[e]?|buyer|consignee|attn|attention|"
                  r"facturar a|facturado a|enviar a|embarcar a|vendido a|comprador|destinatario|receptor|para|to)\b[ \t]*[:.]?", re.I)
TABLE = re.compile(r"\b(?:descriptions?|descripci[oó]n(?:es)?|qty|quantity|cantidad|upc|sku|ean|barcode|item ?(?:no|#|code)?|ref ?#|price|precio|unit price|precio unit\w*|importe|amount|total|subtotal)\b", re.I)
# The document's title on a line of its own. Under a letterhead (2 or more lines above it) what follows is the buyer.
TITLE_LINE = re.compile(r"^\W*(?:commercial |pro-?forma |sales |tax |purchase )?(?:invoice|factura|statement|estado de cuenta|price ?list|lista de precios|proforma|order|pedido|"
                        r"quote|quotation|cotizaci[oó]n|offer|oferta|packing ?list|receipt|recibo|remisi[oó]n)(?: ?(?:no\.?|#|n[uú]m\.?)? ?[\w-]*)?\W*$", re.I)
GENERIC = re.compile(r"perfum\w*|parfum\w*|fragranc\w*|fraganc\w*|cosmetic\w*|beauty|trading|international|internacional|group|grupo|global|world|duty|free|"
                     r"distribu\w*|wholesale|import\w*|export\w*|the|and|inc|llc|ltd|corp|company|usa|new|san|los|las|del", re.I)
# A letter: under the sender's block comes the date, then the ADDRESSEE (the owner) and the salutation. The header ends at the date.
DATE_LINE = re.compile(r"^\W*(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|ene|abr|ago|dic)[a-z]*\.? \d{1,2},? \d{4}|\d{1,2} (?:de )?[a-z]{3,10}\.? (?:de )?\d{4}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})\W*$", re.I)
SALUTATION = re.compile(r"^\W*(?:dear|estimad[oa]s?|apreciable|a quien corresponda|to whom it may concern|hello|hi|hola)\b", re.I)
ADDRESS_WITHIN = 6      # an address is a letterhead address only in the first lines of the header
WEBSITE = ms.WEBSITE
NOT_A_SITE = ms.NOT_A_SITE


# ---------------------------------------------------------------------------------------------------- reading a document
def pdf_lines(path: str) -> list[str]:
    """Text of page 1 in reading order (pdftotext). A scanned page gives nothing; nothing is guessed from an image."""
    try:
        out = subprocess.run(["pdftotext", "-l", "1", "-q", path, "-"], capture_output=True, timeout=20).stdout.decode("utf-8", "ignore")
    except (OSError, subprocess.SubprocessError):
        return []
    return out.split("\n")


def sheet_lines(path: str) -> list[str]:
    """The first rows of the first sheet, one line per row: the printed cells joined by two spaces."""
    rows: list[list] = []
    try:
        if path.lower().endswith(".xls"):
            import xlrd
            sh = xlrd.open_workbook(path, on_demand=True).sheet_by_index(0)
            rows = [sh.row_values(r) for r in range(min(sh.nrows, HEAD_LINES * 2))]
        else:
            import openpyxl
            wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
            for k, row in enumerate(wb.worksheets[0].iter_rows(values_only=True)):
                if k >= HEAD_LINES * 2:
                    break
                rows.append(list(row))
            wb.close()
    except Exception:
        return []
    return [row_line(row) for row in rows]


def row_line(row: list) -> str:
    """One sheet row as a line: the first run of ADJACENT printed cells. A sheet often prints the seller on the left and the
    buyer (the owner) on the right of the same rows; the cells after an empty column belong to the other block and are not read."""
    cells, started = [], False
    for v in row:
        text = "" if v is None else (str(int(v)) if isinstance(v, float) and v.is_integer() else str(v).strip())
        if text:
            cells.append(text)
            started = True
        elif started:
            break
    return "  ".join(cells)


def header(lines: list[str], skip: tuple[str, ...] = ()) -> list[str]:
    """The letterhead lines: the first HEAD_LINES printed lines, cut at the buyer block or the table heading. A header that
    names one of `skip` (the owner's own mail domains) is the OWNER'S letterhead (his own invoice, sent back to him): none of it is read."""
    out = []
    for raw in lines:
        line = re.sub(r"[ \t]+", " ", raw.replace(" ", " ")).strip()
        if not line:
            continue
        if any(s in line.lower() for s in skip):
            return []
        if STOP.match(line) or SALUTATION.match(line) or len(TABLE.findall(line)) >= 2 or (len(out) >= 2 and (TITLE_LINE.match(line) or DATE_LINE.match(line))):
            break
        if len(line) <= 160:
            out.append(line)
        if len(out) >= HEAD_LINES:
            break
    return out


def names_company(head: list[str], company: dict) -> str | None:
    """How the header names the company: its name, its own (not free-mail) email domain, or one of its emails. Else None."""
    text = "\n".join(head)
    low = text.lower()
    for e in company.get("emails") or []:
        e = e.lower()
        if e in low:
            return f"prints {e}"
        domain = e.split("@")[1] if "@" in e else ""
        if domain and not FREE_MAIL.match(domain) and (domain in low or (len(domain.split(".")[0]) >= 5 and domain.split(".")[0] in squeeze(text))):
            return f"prints the domain {domain}"
    name = (company.get("name") or "").strip()
    bare = EMAIL.sub(" ", text)
    if "@" not in name and len(squeeze(name)) >= 5 and name_printed(bare, name):
        return f"prints the name {name_printed(bare, name)}"
    # The name on file is often shortened ("Seven Star Dist Inc." for "Seven Star Distributors Inc."): its first two words,
    # printed together, name the company too — when neither is a word of the trade that many companies share.
    words = re.findall(r"[^\W\d_]{3,}", name)
    if "@" not in name and len(words) >= 2 and not any(GENERIC.fullmatch(w) for w in words[:2]) and name_printed(bare, " ".join(words[:2])):
        return f"prints the first two words of the name: {name_printed(bare, ' '.join(words[:2]))}"
    return None


def letterhead_phones(line: str) -> list[str]:
    """Phones of a header line. A row of prices ("3.3 58.75 117.5") is not a phone: a number written with dots has no spaces."""
    return [p for p in phones_in(line) if len(re.sub(r"\D", "", p)) >= 10 and not ("." in p and " " in p.strip())]


def read_header(head: list[str], company: dict) -> dict:
    """Phones, address and website printed in one header. Every value is a copy of printed text."""
    out = {"identity": names_company(head, company), "phones": [], "address": None, "website": None}
    for line in head:
        for p in letterhead_phones(line):
            out["phones"].append({"value": p, "label": ms.label_of(line, p)})
    addr = address_in("\n".join(head[:ADDRESS_WITHIN]))   # further down it is somebody else's (ROUND 156.2: an insurance letter printed the addressee's home address on line 10)
    if addr and ms.JUDGE_STREET.match(addr[0].lower()):
        out["address"] = {"street": addr[0], **addr[1], "full_line_as_printed": next((x for x in head if addr[0] in x), addr[0])}
    domains = {e.lower().split("@")[1] for e in company.get("emails") or [] if "@" in e}
    for line in head:
        for m in WEBSITE.finditer(EMAIL.sub(" ", line)):
            host = re.sub(r"^https?://", "", m.group(1).lower()).removeprefix("www.")
            if "." in host and not NOT_A_SITE.search(host + ".") and not FREE_MAIL.match(host) and not re.fullmatch(r"[\d.]+", host) and (m.group(1).lower().startswith(("http", "www.")) or host in domains):
                out["website"] = out["website"] or host
    return out


# ---------------------------------------------------------------------------------------------------- the mail store
def documents(con, store: ms.Store, sender_ids: list[int]) -> list[dict]:
    """The documents attached to these senders' messages that Mail has saved on disk, newest first; trade-named files first."""
    if not sender_ids:
        return []
    marks = ",".join("?" * len(sender_ids))
    rows = con.execute(f"SELECT a.message, a.attachment_id, a.name, m.date_sent, b.url, m.sender FROM attachments a JOIN messages m ON m.ROWID = a.message "
                       f"JOIN mailboxes b ON b.ROWID = m.mailbox WHERE m.sender IN ({marks}) AND b.url NOT LIKE '%Sent%' ORDER BY m.date_sent DESC LIMIT {LOOK_AT * 4}", sender_ids).fetchall()
    out, seen = [], set()
    for mid, aid, name, sent, url, sender in rows:
        if not (name or "").lower().endswith(DOC_EXT) or name in seen:
            continue
        seen.add(name)
        out.append({"message": mid, "attachment_id": aid, "name": name, "date": ms.day(sent), "url": url, "sender": sender})
        if len(out) >= LOOK_AT:
            break
    out.sort(key=lambda d: 0 if TRADE_NAME.search(d["name"]) else 1)   # stable: newest first inside each group
    return out


def path_of(store: ms.Store, doc: dict) -> str | None:
    """Where Mail saved the attachment: <mailbox>/<id>/Data/<digits>/Attachments/<message>/<attachment id>/<name>. Read-only."""
    mid = doc["message"]
    sub = [c for c in reversed(str(mid // 1000))] if mid >= 1000 else []
    for data in store.box_dirs(doc["url"]):
        base = os.path.join(data, *sub, "Attachments", str(mid))
        for p in (os.path.join(base, str(doc["attachment_id"]), doc["name"]), *glob.glob(os.path.join(glob.escape(base), "*", glob.escape(doc["name"])))):
            if os.path.isfile(p):
                return p
    return None


OWN_DOMAIN_SHARE = 0.01


def own_domains(con) -> tuple[str, ...]:
    """The owner's own mail domains (not free-mail): the domains that RECEIVE in his mailboxes — each is the address of at
    least OWN_DOMAIN_SHARE of all recipient rows outside the Sent folders (a correspondent's domain is a fraction of that).
    Used only to refuse a header, never to accept one."""
    rows = con.execute("SELECT a.address, COUNT(*) FROM recipients r JOIN messages m ON m.ROWID = r.message JOIN mailboxes b ON b.ROWID = m.mailbox "
                       "JOIN addresses a ON a.ROWID = r.address WHERE b.url NOT LIKE '%Sent%' GROUP BY a.address")
    count: collections.Counter = collections.Counter()
    total = 0
    for a, k in rows:
        total += k
        if a and "@" in a and not FREE_MAIL.match(a.lower().split("@")[1]):
            count[a.lower().split("@")[1]] += k
    return tuple(sorted(d for d, k in count.items() if total and k / total >= OWN_DOMAIN_SHARE))


def key_of(kind: str, value) -> str:
    return re.sub(r"\D", "", value)[-10:] if kind == "phone" else squeeze(value["street"] if kind == "address" else str(value))


def run(con, store: ms.Store, companies: list[dict], evidence_root: str, log=print, read=None) -> tuple[list[dict], list[dict], dict]:
    """read(path) -> lines is the document reader (tests pass their own)."""
    read = read or (lambda p: pdf_lines(p) if p.lower().endswith(".pdf") else sheet_lines(p))
    addr = collections.defaultdict(list)
    mail_of = {}
    for rid, a in con.execute("SELECT ROWID, address FROM addresses"):
        addr[(a or "").lower()].append(rid)
        mail_of[rid] = (a or "").lower()
    skip = own_domains(con)
    n = collections.Counter(companies=len(companies))
    found: dict[str, list[dict]] = {}
    held: list[dict] = []
    owner_phones: set[str] = set()
    for k, c in enumerate(companies):
        ids = [r for e in c.get("emails") or [] for r in addr.get(e.lower(), [])]
        docs = documents(con, store, ids)
        n["companies_with_a_document_listed"] += bool(docs)
        heads = []
        for doc in docs:
            if len(heads) >= MAX_DOCS:
                break
            path = path_of(store, doc)
            if not path:
                n["documents_not_saved_on_disk"] += 1
                continue
            n["documents_opened"] += 1
            lines = read(path)
            head = header(lines, skip)
            if not head and any(s in x.lower() for x in lines[:HEAD_LINES * 3] for s in skip):
                # The owner's own letterhead: its phones are remembered so they are never taken from the buyer block of another document.
                first = [re.sub(r"[ \t]+", " ", x).strip() for x in lines if x.strip()][:HEAD_LINES]
                owner_phones.update(key_of("phone", p) for x in first for p in letterhead_phones(x))
                n["documents_with_the_owners_own_letterhead"] += 1
                continue
            if not head:
                n["documents_with_no_text_header"] += 1
                continue
            h = read_header(head, c)
            h.update(head=head, doc=doc)
            heads.append(h)
        n["companies_with_a_header_read"] += bool(heads)
        named = [h for h in heads if h["identity"]]
        n["companies_whose_header_names_them"] += bool(named)
        found[c["id"]] = named
        unnamed = [h for h in heads if not h["identity"] and (h["phones"] or h["address"])]
        if unnamed and not any(h["phones"] or h["address"] for h in named):
            # Held for the lead: the document came from the company's own address, but its header does not name the company.
            held.append({"company_id": c["id"], "name": c.get("name"), "emails": c.get("emails"), "missing": c.get("missing"), "why": "the header does not print the company's name, domain or email",
                         "headers": [{"document": h["doc"]["name"], "sent": h["doc"]["date"], "header_lines": h["head"][:8]} for h in unnamed[:3]]})
        if (k + 1) % 25 == 0:
            log(f"{k + 1}/{len(companies)} companies read")
    # A value printed in the headers of two different companies is not a letterhead value (the owner's own address, a carrier's).
    owners = collections.defaultdict(set)
    for cid, heads in found.items():
        for h in heads:
            for p in h["phones"]:
                owners[("phone", key_of("phone", p["value"]))].add(cid)
            for kind in ("address", "website"):
                if h[kind]:
                    owners[(kind, key_of(kind, h[kind]))].add(cid)
    shared = {k for k, v in owners.items() if len(v) >= 2} | {("phone", p) for p in owner_phones}
    n["owner_phones_known"] = len(owner_phones)
    n["values_dropped_as_shared_by_two_companies"] = len(shared)
    rows, cache = [], {}
    for c in companies:
        row = {"company_id": c["id"], "name": c.get("name"), "source_type": "owner_mail", "queries": [], "urls_opened": [], "notes": [], "status": "data"}
        for h in found[c["id"]]:
            sender = mail_of.get(h["doc"]["sender"], "")
            ev = lambda h=h, sender=sender: ms.save_evidence(evidence_root, c["id"], sender, {"sig": h["head"], "date": h["doc"]["date"]}, cache,
                                                             note=f"ATTACHMENT: {h['doc']['name']} — header lines of the document only; the header {h['identity']}")
            took = False
            for p in h["phones"]:
                if ("phone", key_of("phone", p["value"])) not in shared and key_of("phone", p["value"]) not in {key_of("phone", x["value"]) for x in row.get("phone", [])} and len(row.get("phone", [])) < 3:
                    row.setdefault("phone", []).append({**p, "evidence_file": ev(), "from_document": h["doc"]["name"]})
                    took = True
            if h["address"] and "address" not in row and ("address", key_of("address", h["address"])) not in shared:
                row["address"] = {**h["address"], "evidence_file": ev(), "from_document": h["doc"]["name"]}
                took = True
            if h["website"] and "website_in_letterhead" not in row and ("website", key_of("website", h["website"])) not in shared:
                row["website_in_letterhead"] = {"value": h["website"], "evidence_file": ev()}   # not "website": the judge takes a website only from an opened page
                took = True
            if took:
                row["queries"].append(f"owner mail: header of {h['doc']['name']} sent {h['doc']['date']} ({h['identity']})")
        if any(key in row for key in ("phone", "address", "website_in_letterhead")):
            rows.append(row)
    missing = lambda c, f: f in (c.get("missing") or [])
    by_id = {r["company_id"]: r for r in rows}
    for f, key in (("phone", "phone"), ("address", "address"), ("website", "website_in_letterhead")):
        n[f"missing_{f}"] = sum(missing(c, f) for c in companies)
        n[f"missing_{f}_found"] = sum(1 for c in companies if missing(c, f) and key in by_id.get(c["id"], {}))
    n["rows"], n["held_for_the_lead"] = len(rows), len(held)
    return rows, held, dict(n)


def main(argv=None) -> int:
    home = os.path.expanduser("~/Downloads/_claude-work/applists")
    ap = argparse.ArgumentParser()
    ap.add_argument("--companies", default=os.path.join(home, "trade-incomplete.json"), help="the lead's list ({id, name, emails, missing})")
    ap.add_argument("--mail-index", default=None)
    ap.add_argument("--evidence-root", default=os.path.join(home, "evidence"))
    ap.add_argument("--out-dir", default=home)
    a = ap.parse_args(argv)
    index = a.mail_index or next(iter(sorted(glob.glob(os.path.expanduser("~/Library/Mail/V*/MailData/Envelope Index")), reverse=True)), None)
    if not index:
        print("no mail index found", file=sys.stderr)
        return 2
    con = open_read_only(index)
    try:
        rows, held, numbers = run(con, ms.Store(index), ms.load_rows(a.companies), a.evidence_root)
    finally:
        con.close()
    numbers["written_at"] = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    for name, data in (("153-2.json", rows), ("153-2-held.json", held), ("153-2-numbers.json", numbers)):
        json.dump(data, open(os.path.join(a.out_dir, name), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(json.dumps(numbers, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
