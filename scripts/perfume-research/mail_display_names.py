#!/usr/bin/env python3
"""CONTACT MATCH ENGINE — names the correspondents' own mail clients sent (ROUND 142.2). Owner data, read-only, $0.

Source: the Apple Mail index on the owner's Mac (sqlite). It is opened READ-ONLY (mode=ro); nothing is ever written under
~/Library/Mail, no message body is read, nothing leaves this machine. For every email on file of a live leaked company the
script collects the display names that address used AS SENDER (a recipient name is what someone else typed, so it is not read),
classifies each name by rule (tokens only — never by the origin of a name) and makes at most one proposal per email.

  python3 scripts/perfume-research/mail_display_names.py --out-dir <applists>

Writes 142-2-names.json and 142-2-numbers.json. It changes no record; the lead applies.
"""
from __future__ import annotations

import argparse
import collections
import datetime
import glob
import json
import os
import re
import sqlite3
import sys
import unicodedata

BUSINESS_STEMS = ("perfum", "parfum", "fragranc", "fraganc", "cosmet", "distribu", "wholesal", "import", "export")
BUSINESS_WORDS = frozenset("trading inc llc ltd sa srl gmbh co corp group beauty store shop company corporation limited sas sarl bv nv spa sl ltda cia cv pte plc "
                           "enterprises enterprise international intl industries holdings supply supplies sales market outlet boutique duty dutyfree "
                           "collection collections brand brands shipping logistics department dept division".split())
MAILBOX_WORDS = frozenset("info sales ventas admin administracion accounts accounting contact contacto contactos noreply no-reply donotreply support soporte office oficina orders "
                          "pedidos compras purchasing purchases customer service servicio atencion clientes cliente marketing billing facturacion hello hola mail email "
                          "team equipo enquiries inquiries reception recepcion webmaster postmaster newsletter news notifications notification help desk helpdesk "
                          "reservations bookings careers jobs hr press media general care customerservice customercare".split())
NAME_TOKEN = re.compile(r"^[^\W\d_]+(?:[.'’-][^\W\d_]*)*\.?$")  # letters, with an inner apostrophe / hyphen / initial dot


def fold(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", s or "") if not unicodedata.combining(c)).casefold()


def squeeze(s: str) -> str:
    return re.sub(r"[\W_]", "", fold(s))  # letters of every script and digits stay


def clean(name: str) -> str:
    """The display name as sent, without the quotes mail clients wrap around it. Nothing is re-ordered or re-cased."""
    return re.sub(r"\s+", " ", (name or "").strip().strip("\"'“”‘’<>").strip())


def tokens(name: str) -> list[str]:
    return [t for t in re.split(r"[\s,;/|()\[\]]+", name) if t]


def domain_label(email: str) -> str:
    """mail.rex-trading.com.mx -> rex-trading: the label that names the company."""
    parts = email.rsplit("@", 1)[-1].lower().split(".")
    while len(parts) > 1 and (len(parts[-1]) <= 3 or parts[-1] in ("com", "net", "org")):
        if len(parts) == 2 and len(parts[0]) > 3:
            break
        parts.pop()
    return parts[-1] if len(parts) == 1 else parts[-2] if parts[-1] in ("com", "net", "org", "co") else parts[-1] if len(parts[-1]) > 3 else parts[-2]


def classify(name: str, email: str) -> str:
    """PERSON | BUSINESS | MAILBOX | UNUSABLE | OTHER — by rule, on the tokens only.
    OTHER = no rule fits (a single given name, five or more words, a name that is the mailbox's local part): no proposal."""
    n = clean(name)
    local = email.split("@")[0]
    if not n or "@" in n or fold(n) == fold(email) or (len(re.sub(r"\D", "", n)) >= 7 and not re.search(r"[^\W\d_]{3}", n)):
        return "UNUSABLE"
    if squeeze(n) == squeeze(email) or re.search(r"(?<![\w.])[\w-]+\.(?:com|net|org|mx|co|es|us|ae|hk|cn|uk|ca|it|fr|de|br|ar|cl|pe|do|pa|in)\b", fold(n)):
        return "UNUSABLE"  # the email itself written with a space ("maria rex.com"), or a bare domain
    toks = tokens(n)
    low = [squeeze(t) for t in toks]
    low = [t for t in low if t]
    if not low:
        return "UNUSABLE"
    if all(t in MAILBOX_WORDS for t in low) or (squeeze(n) == squeeze(local) and squeeze(local) in MAILBOX_WORDS):
        return "MAILBOX"
    if any(t in BUSINESS_WORDS or t.startswith(BUSINESS_STEMS) for t in low) or re.search(r"duty[ -]?free", fold(n)) or squeeze(n) == squeeze(domain_label(email)):
        return "BUSINESS"
    if fold(n) == fold(local) or squeeze(n) == squeeze(local) and len(toks) == 1:
        return "OTHER"
    if 2 <= len(toks) <= 4 and all(NAME_TOKEN.match(t) for t in toks) and not any(t in MAILBOX_WORDS for t in low):
        return "PERSON"
    return "OTHER"


def same_person(a: str, b: str) -> bool:
    """Two spellings of one name: the same words in any order or case ("Smith, John" / "JOHN SMITH"), or one inside the other
    ("John Smith" / "John A. Smith")."""
    x, y = {squeeze(t) for t in tokens(clean(a))} - {""}, {squeeze(t) for t in tokens(clean(b))} - {""}
    return bool(x) and bool(y) and (x <= y or y <= x)


def propose(email: str, names: list[dict], company_name: str | None) -> dict:
    """At most ONE proposal for an email. A person name goes to the contact. A business name goes to the company only when it
    was used by 2 or more messages or equals the domain label. Two different person names on one address: a conflict, nothing."""
    people = sorted((n for n in names if n["class"] == "PERSON"), key=lambda n: (-n["messages"], n["name"]))
    groups: list[list[dict]] = []
    for p in people:
        g = next((g for g in groups if all(same_person(p["name"], q["name"]) for q in g)), None)
        (g.append(p) if g else groups.append([p]))
    business = sorted((n for n in names if n["class"] == "BUSINESS" and (n["messages"] >= 2 or squeeze(n["name"]) == squeeze(domain_label(email)))), key=lambda n: (-n["messages"], n["name"]))
    out = {"proposal": "none", "kind": "none", "value": None, "conflict": None, "also_business_name": business[0]["name"] if business else None}
    if len(groups) > 1:
        out["conflict"] = [g[0]["name"] for g in groups]
        return out
    if groups:
        best = groups[0][0]
        return {**out, "proposal": f"person name → {best['name']}", "kind": "person", "value": best["name"]}
    if business:
        return {**out, "proposal": f"company name → {business[0]['name']}", "kind": "company", "value": business[0]["name"], "also_business_name": None}
    return out


def open_read_only(path: str) -> sqlite3.Connection:
    """The mail index is opened read-only: sqlite refuses every write on this connection."""
    con = sqlite3.connect(f"file:{path}?mode=ro", uri=True, timeout=30)
    con.execute("PRAGMA query_only = ON")
    return con


def sender_names(con: sqlite3.Connection, emails: set[str]) -> dict:
    """email -> [{name, messages, first_seen, last_seen}] for the addresses that SENT mail. Recipient rows are never read."""
    rows = [(rid, addr.lower(), comment) for rid, addr, comment in con.execute("SELECT ROWID, address, comment FROM addresses") if addr and addr.lower() in emails]
    out: dict = collections.defaultdict(list)
    ids = [r[0] for r in rows]
    stats: dict = {}
    for i in range(0, len(ids), 400):
        chunk = ids[i:i + 400]
        q = f"SELECT sender, COUNT(*), MIN(date_sent), MAX(date_sent) FROM messages WHERE sender IN ({','.join('?' * len(chunk))}) GROUP BY sender"
        stats.update({s: (n, lo, hi) for s, n, lo, hi in con.execute(q, chunk)})
    day = lambda t: datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%d") if t and t > 0 else None
    for rid, addr, comment in rows:
        if rid in stats:
            n, lo, hi = stats[rid]
            out[addr].append({"name": clean(comment), "messages": n, "first_seen": day(lo), "last_seen": day(hi)})
    merged: dict = {}
    for addr, items in out.items():
        by: dict = {}
        for it in items:  # the same name can sit in two address rows
            k = it["name"]
            if k in by:
                by[k] = {"name": k, "messages": by[k]["messages"] + it["messages"], "first_seen": min(filter(None, [by[k]["first_seen"], it["first_seen"]]), default=None),
                         "last_seen": max(filter(None, [by[k]["last_seen"], it["last_seen"]]), default=None)}
            else:
                by[k] = it
        merged[addr] = sorted(by.values(), key=lambda n: (-n["messages"], n["name"]))
    return merged


def contacts_on_file(status_final: str, audit_view: str) -> dict:
    """email -> {company_id, company name on file} for the live leaked companies."""
    live = {r["id"]: r for r in json.load(open(status_final)) if not r.get("merged") and not r.get("archived")}
    out: dict = {}
    for r in live.values():
        for e in r.get("emails") or []:
            out.setdefault(e.lower(), {"company_id": r["id"], "name_on_file": r.get("name"), "has_person": bool(r.get("person")), "person_on_file": None})
    if audit_view and os.path.isfile(audit_view):
        for p in json.load(open(audit_view)):
            e = (p.get("email") or "").lower()
            if e and p.get("company_id") in live:
                r = live[p["company_id"]]
                c = out.setdefault(e, {"company_id": r["id"], "name_on_file": r.get("name"), "has_person": bool(r.get("person")), "person_on_file": None})
                if p.get("name") and "@" not in p["name"]:
                    c["person_on_file"] = c["person_on_file"] or p["name"]
    return out


def build(con: sqlite3.Connection, contacts: dict) -> tuple[list[dict], dict]:
    seen = sender_names(con, set(contacts))
    rows, n = [], collections.Counter()
    for email in sorted(contacts):
        c = contacts[email]
        names = [{**x, "class": classify(x["name"], email)} for x in seen.get(email, [])]
        is_email = "@" in (c["name_on_file"] or "") or not c["name_on_file"]
        p = propose(email, names, c["name_on_file"])
        on_file = c.get("person_on_file") if p["kind"] == "person" else c["name_on_file"] if p["kind"] == "company" else None
        if p["kind"] == "none":
            p["against_file"] = None
        elif not on_file or "@" in on_file:
            p["against_file"] = "nothing on file"
        else:
            p["against_file"] = "same as on file" if (same_person(on_file, p["value"]) if p["kind"] == "person" else squeeze(on_file) == squeeze(p["value"])) else "different from on file"
        n[f"{p['kind']}_{p['against_file']}".replace(" ", "_")] += p["kind"] != "none"
        row = {"company_id": c["company_id"], "name_on_file": c["name_on_file"], "person_on_file": c.get("person_on_file"), "company_named_after_email": is_email, "email": email,
               "display_names": [{"name": x["name"], "class": x["class"], "messages": x["messages"], "first_seen": x["first_seen"], "last_seen": x["last_seen"]} for x in names], **p}
        rows.append(row)
        n["emails_checked"] += 1
        n["with_sender_display_name"] += bool(names)
        n["with_usable_name"] += any(x["class"] in ("PERSON", "BUSINESS") for x in names)
        n["person_proposals"] += p["kind"] == "person"
        n["business_proposals"] += p["kind"] == "company"
        n["conflicts"] += bool(p["conflict"])
        for x in names:
            n[f"names_{x['class']}"] += 1
    companies = collections.defaultdict(list)
    for r in rows:
        companies[r["company_id"]].append(r)
    named_email = {cid for cid, rs in companies.items() if rs[0]["company_named_after_email"]}
    n["emails_of_email_named_companies"] = sum(r["company_named_after_email"] for r in rows)
    n["emails_of_email_named_companies_that_ever_sent_mail"] = sum(1 for r in rows if r["company_named_after_email"] and r["display_names"])
    n["companies"] = len(companies)
    n["companies_named_after_email"] = len(named_email)
    n["email_named_companies_with_a_business_name"] = sum(1 for cid in named_email if any(r["kind"] == "company" or r["also_business_name"] for r in companies[cid]))
    n["email_named_companies_with_a_person_name"] = sum(1 for cid in named_email if any(r["kind"] == "person" for r in companies[cid]))
    n["companies_without_person_that_get_one"] = sum(1 for cid, rs in companies.items() if not contacts[rs[0]["email"]]["has_person"] and any(r["kind"] == "person" for r in rs))
    return rows, dict(n)


def main(argv=None) -> int:
    home = os.path.expanduser("~/Downloads/_claude-work/applists")
    found = sorted(glob.glob(os.path.expanduser("~/Library/Mail/V*/MailData/Envelope Index")))
    ap = argparse.ArgumentParser(description="Display names senders used in the owner's mail, for the emails on file. Read-only; nothing leaves this machine.")
    ap.add_argument("--index", default=found[-1] if found else "", help="the Apple Mail 'Envelope Index' sqlite file (opened read-only)")
    ap.add_argument("--status-final", default=os.path.join(home, "leaked-status-final.json"))
    ap.add_argument("--audit-view", default=os.path.join(home, "audit-view.json"))
    ap.add_argument("--out-dir", required=True)
    a = ap.parse_args(argv)
    if not a.index or not os.path.isfile(a.index):
        sys.exit("mail index not found")
    con = open_read_only(a.index)
    try:
        rows, numbers = build(con, contacts_on_file(a.status_final, a.audit_view))
    finally:
        con.close()
    numbers.update(conflict_list=[{"email": r["email"], "names": r["conflict"]} for r in rows if r["conflict"]], mail_index="opened read-only (mode=ro, query_only)", spent_usd=0.0)
    os.makedirs(a.out_dir, exist_ok=True)
    for name, data in (("142-2-names.json", rows), ("142-2-numbers.json", numbers)):
        with open(os.path.join(a.out_dir, name), "w") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=1)
    print(json.dumps({k: v for k, v in numbers.items() if k != "conflict_list"}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
