#!/usr/bin/env python3
"""CONTACT MATCH ENGINE — complete a company's profile from ALL its mail, and match the owner's phone cards (ROUND 156.2).

Owner order: the companies that exchanged mail with him should be completed from that mail and from his phone contacts.
Read-only on the Mail index and the message files; $0; the evidence files hold the printed lines only. For each company:

  1. the signature blocks of ALL its own messages (not the newest few);
  2. its signatures QUOTED inside the owner's replies — only the quote whose header names one of the company's emails;
  3. the letterheads of the documents it attached (mail_letterheads.py);
  4. the website = its own mail domain (never a free-mail domain), only when the saved lines print that domain as a site;
  5. phone cards: a card belongs to the company when (a) the card's number is printed in the company's signature or
     letterhead, or (b) the card's name is the full name of a person who signs for the company. A card that fits two
     companies is assigned to neither.

The value rule of ROUND 150.2 is unchanged: a value is taken when it is printed in 2 or more of the sender's messages, or in
1 block that also prints the sender's own name and email.

  python3 scripts/perfume-research/mail_profiles.py [--list <153-1-leaked-mail.json>] [--out-dir <applists>]

Writes 156-2.json and 156-2-bNN.json (judge format, 40 companies a batch), 156-2-cards.json, 156-2-names.json,
156-2-still.json, 156-2-numbers.json. It changes no record; the lead applies after the judge.
"""
from __future__ import annotations

import argparse
import collections
import datetime
import email
import email.policy
import glob
import html
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import mail_letterheads as ml  # noqa: E402
import mail_signatures as ms  # noqa: E402
from mail_display_names import clean, fold, open_read_only, squeeze  # noqa: E402
from verify_dead_sites import FREE_MAIL  # noqa: E402

BATCH = 40
MAX_MESSAGES = 3000      # per sender address; the newest first
QUOTE_HEAD = re.compile(r"^(?:On .{4,200} wrote:|El .{4,200} escribi[oó]:|Le .{4,200} a [eé]crit ?:|Il .{4,200} ha scritto:|Em .{4,200} escreveu:|(?:From|De|Da|Von)[ \t]*:[ \t]*\S.*)$", re.I)
HEAD_FIELD = re.compile(r"^(?:Sent|Enviado(?: el)?|Date|Fecha|To|Para|Cc|Subject|Asunto|Importance|Importancia)[ \t]*:", re.I)


# ---------------------------------------------------------------------------------------------------- quoted signatures
def full_text(raw: bytes) -> str:
    """The whole text of a message file, quoted reply INCLUDED (ms.body_text cuts an HTML quote; here the quote is what is read)."""
    head, _, rest = raw.partition(b"\n")
    data = rest[:int(head)] if head.strip().isdigit() else raw
    msg = email.message_from_bytes(data, policy=email.policy.default)
    plain = html_part = None
    for part in (msg.walk() if msg.is_multipart() else [msg]):
        kind = part.get_content_type()
        if part.get_content_disposition() == "attachment" or kind not in ("text/plain", "text/html"):
            continue
        try:
            text = part.get_content()
        except Exception:
            continue
        if kind == "text/plain" and plain is None and text.strip():
            plain = text
        elif kind == "text/html" and html_part is None and text.strip():
            html_part = text
    if plain is not None:
        return plain
    if not html_part:
        return ""
    doc = re.sub(r"(?is)<(script|style|head)\b.*?</\1>", " ", html_part)
    doc = re.sub(r"(?i)<br\s*/?>|</(?:p|div|li|h\d|tr|td|table|blockquote)>|<blockquote[^>]*>", "\n", doc)
    return html.unescape(re.sub(r"<[^>]+>", " ", doc))


def quoted_of(text: str, emails: list[str]) -> list[list[str]]:
    """The quoted messages of THIS company inside one of the owner's messages: for each quote header that names one of the
    company's emails, the lines under it up to the next quote header. A quote of anyone else is never returned."""
    lines = [re.sub(r"[ \t]+", " ", re.sub(r"^(?:[ \t]*>)+[ \t]?", "", x.replace(" ", " "))).strip() for x in text.replace("\r", "").split("\n")]
    out, i = [], 0
    while i < len(lines):
        joined = lines[i] + (" " + lines[i + 1] if i + 1 < len(lines) else "")   # a long "On ... wrote:" header wraps onto a second line
        is_head = QUOTE_HEAD.match(lines[i]) or (lines[i].startswith(("On ", "El ")) and QUOTE_HEAD.match(joined))
        if not is_head:
            i += 1
            continue
        head_text = (joined if not QUOTE_HEAD.match(lines[i]) else lines[i]).lower()
        j = i + (1 if QUOTE_HEAD.match(lines[i]) else 2)
        while j < len(lines) and (HEAD_FIELD.match(lines[j]) or not lines[j]) and j - i < 10:   # "Sent: / To: / Subject:" of an Outlook header
            j += 1   # the To: / Cc: lines name the owner and others, never the writer: they are not part of the header that is matched
        body = []
        while j < len(lines) and not QUOTE_HEAD.match(lines[j]) and not re.match(r"^-{2,} ?(?:Original Message|Mensaje original|Forwarded message|Mensaje reenviado)", lines[j], re.I):
            if lines[j].startswith(("On ", "El ")) and j + 1 < len(lines) and QUOTE_HEAD.match(lines[j] + " " + lines[j + 1]):
                break
            body.append(lines[j])
            j += 1
        if any(e in head_text for e in emails) and body:
            out.append(body)
        i = j if j > i else i + 1
    return out


# ---------------------------------------------------------------------------------------------------- one company
def sender_of(con, addr: dict, comments: dict, email_addr: str) -> dict | None:
    ids = addr.get(email_addr, [])
    if not ids:
        return None
    names = collections.Counter(clean(comments[i]) for i in ids if clean(comments.get(i) or ""))
    return {"email": email_addr, "ids": ids, "name": names.most_common(1)[0][0] if names else ""}


def owner_senders(con) -> list[int]:
    """The owner's own sending addresses: the address rows that send from a Sent folder, and every address at one of the
    owner's own mail domains (ml.own_domains: the domains that receive in his mailboxes). Most of his replies are kept as
    copies in the inboxes of his company accounts, not in a Sent folder on this Mac."""
    out = {r[0] for r in con.execute("SELECT DISTINCT m.sender FROM messages m JOIN mailboxes b ON b.ROWID = m.mailbox WHERE b.url LIKE '%Sent%'")}
    domains = ml.own_domains(con)
    for rid, a in con.execute("SELECT ROWID, address FROM addresses"):
        if a and "@" in a and a.lower().split("@")[1] in domains:
            out.add(rid)
    return sorted(out)


def owner_phones(con, store: ms.Store, ours: list[int], sample: int = 600) -> set[str]:
    """The phones the OWNER signs with: the numbers in the signature blocks of his own newest messages. Never taken for a company."""
    mine = ",".join(str(int(x)) for x in ours) or "-1"
    rows = con.execute(f"SELECT m.ROWID, b.url FROM messages m JOIN mailboxes b ON b.ROWID = m.mailbox WHERE m.sender IN ({mine}) ORDER BY m.date_sent DESC LIMIT {int(sample)}").fetchall()
    out: set[str] = set()
    for rowid, url in rows:
        raw = store.read(rowid, url)
        if not raw:
            continue
        try:
            sig = ms.signature(ms.body_text(raw))
        except Exception:
            continue
        out |= {ms.key_of("phone", p["value"]) for p in ms.extract(sig, "", "x@x.invalid")["phones"]}
    return out


def quoted_blocks(con, store: ms.Store, s: dict, emails: list[str], ours: list[int]) -> list[dict]:
    """Signature blocks of this sender quoted in the owner's own messages to them. The owner's message is found by its sender
    (one of his sending addresses) in ANY mailbox: a Gmail reply lives in All Mail, not only in a Sent folder."""
    marks = ",".join("?" * len(s["ids"]))
    mine = ",".join(str(int(x)) for x in ours) or "-1"
    rows = con.execute(f"SELECT DISTINCT m.ROWID, m.date_sent, b.url FROM messages m JOIN mailboxes b ON b.ROWID = m.mailbox JOIN recipients r ON r.message = m.ROWID "
                       f"WHERE r.address IN ({marks}) AND m.sender IN ({mine}) ORDER BY m.date_sent DESC LIMIT {MAX_MESSAGES}", s["ids"]).fetchall()
    out = []
    for rowid, sent, url in rows:
        raw = store.read(rowid, url)
        if not raw:
            continue
        try:
            quotes = quoted_of(full_text(raw), [s["email"]])
        except Exception:
            continue
        for body in quotes:
            sig = ms.signature("\n".join(body), s["name"])
            if sig:
                b = ms.extract(sig, s["name"], s["email"])
                b.update(sig=sig, date=ms.day(sent), quoted=True)
                out.append(b)
    return out


NOT_A_NAME = re.compile(r"\b(?:the|and|you|your|have|nice|good|great|day|week|weekend|thanks?|regards|best|sent|from|buen|buena|buenas|buenos|d[ií]a|tarde|tardes|gracias|saludos|"
                        r"feliz|que|para|por|con|una?|los|las|mi|mis|my|our|team|equipo|ventas|sales|department|departamento|customer|service|servicio)\b", re.I)


def signer(block: dict) -> None:
    """When the sender has no display name to compare with, the signer is the FIRST line under the closing, if that line is a
    person's full name (2 to 5 words, each capitalised; not a title, not a company, not a phrase). It is marked as read that
    way, never counts as "the sender's own name" for the one-message rule, and so needs 2 messages to be taken."""
    if block.get("name") or not block.get("sig"):
        return
    line = block["sig"][0].strip(" ,.;-")
    words = line.split()
    if any(len(w) == 1 for w in words):
        return   # "A VER ASI": a one-letter word with no dot is a phrase, not an initial
    if (2 <= len(words) <= 5 and ms.PERSON.match(line) and all(w[0].isupper() for w in words if w.lower() not in ("de", "del", "la", "van", "von", "da", "dos", "di"))
            and not ms.TITLE.search(line) and not ms.COMPANY.search(line) and not NOT_A_NAME.search(line)):
        block["name"], block["name_from"] = line, "first line under the closing"


def theirs(block: dict, sender_email: str, his_phones: set[str], own_mail: set[str]) -> bool:
    """False when the block is not this sender's own signature: it prints one of the owner's phones or mail domains (the
    owner's or his staff's signature), or it prints an email and none of them is the sender's (free mail: the same address;
    own domain: any address at that domain) — a forwarded or nested signature of somebody else."""
    text = "\n".join(block["sig"]).lower()
    if any(d in text for d in own_mail) or any(ms.key_of("phone", p["value"]) in his_phones for p in block["phones"]):
        return False
    mails = [m.lower() for m in ms.EMAIL.findall(text)]
    domain = sender_email.split("@")[1]
    if mails and not any(m == sender_email or (not FREE_MAIL.match(domain) and m.endswith("@" + domain)) for m in mails):
        return False
    return True


def name_key(name: str) -> frozenset:
    return frozenset(t for t in re.split(r"[^\w]+", fold(name)) if len(t) > 1 and not t.isdigit())


def run(con, store: ms.Store, companies: list[dict], cards: list[dict], evidence_root: str, log=print) -> dict:
    addr, comments = collections.defaultdict(list), {}
    for rid, a, c in con.execute("SELECT ROWID, address, comment FROM addresses"):
        addr[(a or "").lower()].append(rid)
        comments[rid] = c or ""
    n = collections.Counter(companies=len(companies))
    ours = owner_senders(con)
    own_mail = set(ml.own_domains(con))
    his_phones = owner_phones(con, store, ours)
    n["owner_phones_known"] = len(his_phones)
    cache: dict = {}
    rows, names, still = [], [], []
    printed_phones: dict[str, dict] = collections.defaultdict(dict)   # company id -> last 10 digits -> (sender, block)
    signers: dict[str, dict] = collections.defaultdict(dict)          # company id -> name key -> (name, sender, block)
    lh_rows, lh_held, lh_n = ml.run(con, store, [{"id": c["id"], "name": c["name"], "emails": c["emails"], "missing": c["missing"]} for c in companies], evidence_root, log=lambda *_: None)
    letterhead = {r["company_id"]: r for r in lh_rows}
    n["letterhead_rows"] = len(lh_rows)
    for k, c in enumerate(companies):
        cid = c["id"]
        own_domains = {e.split("@")[1] for e in c["emails"] if "@" in e and not FREE_MAIL.match(e.split("@")[1])}
        row = {"company_id": cid, "name": c["name"], "source_type": "owner_mail", "queries": [], "urls_opened": [], "notes": [], "missing_before": c["missing"]}
        if any(e.split("@")[1] in own_mail for e in c["emails"] if "@" in e):
            # One of the owner's own addresses (a scanner, a staff mailbox): its signature is the owner's, not a correspondent's.
            row["notes"].append({"field": "other", "value": "skipped", "evidence_file": "", "why": "an address at one of the owner's own mail domains: not a correspondent"})
            row["status"] = "none"
            rows.append(row)
            still.append({"company_id": cid, "name": c["name"], "lacks": c["missing"], "emails": len(c["emails"]), "messages_in": c.get("msgs_in"), "note": "the owner's own address"})
            n["owner_own_addresses_skipped"] += 1
            continue
        for e in c["emails"]:
            s = sender_of(con, addr, comments, e)
            if not s:
                continue
            own = ms.blocks_of(con, store, s, per_sender=MAX_MESSAGES, look_at=MAX_MESSAGES)
            quoted = quoted_blocks(con, store, s, c["emails"], ours)
            for b in own + quoted:
                signer(b)
            blocks = [b for b in own + quoted if theirs(b, e, his_phones, own_mail)]
            n["blocks_refused_as_someone_elses"] += len(own) + len(quoted) - len(blocks)
            n["messages_read"] += s.get("bodies_read", 0)
            n["signature_blocks"] += len(own)
            n["quoted_signature_blocks"] += len(quoted)
            if not blocks:
                continue
            row["queries"].append(f"owner mail: {len(blocks)} signature blocks of {e} ({sum(1 for b in blocks if b.get('quoted'))} of them quoted in the owner's replies)")
            site = next((d for d in own_domains if d == e.split("@")[1]), "")
            note = lambda b: ("signature lines quoted in the owner's reply; no message body" if b.get("quoted") else "signature lines of one message; no message body")
            ev = lambda i, site_host="": ms.save_evidence(evidence_root, cid, e, blocks[i], cache, note=note(blocks[i]), prints_site=site_host)
            for b_i, b in enumerate(blocks):   # every printed phone and every full-name signer, for the phone cards
                for p in b["phones"]:
                    if ms.key_of("phone", p["value"]) not in his_phones:
                        printed_phones[cid].setdefault(ms.key_of("phone", p["value"]), (e, b_i, blocks))
                if b["name"] and len(name_key(b["name"])) >= 2:
                    signers[cid].setdefault(name_key(b["name"]), (b["name"], e, b_i, blocks))
            got = ms.accepted(blocks)
            for p, i in got.get("phone", []):
                if ms.key_of("phone", p["value"]) in his_phones:
                    n["owner_phone_refused"] += 1
                    continue
                if ms.key_of("phone", p["value"]) not in {ms.key_of("phone", x["value"]) for x in row.get("phone", [])} and len(row.get("phone", [])) < 4:
                    row.setdefault("phone", []).append({"value": p["value"], "label": p["label"], "evidence_file": ev(i), "from_email": e, "quoted": bool(blocks[i].get("quoted"))})
            for v, i in got.get("address", [])[:1]:
                row.setdefault("address", {**v, "evidence_file": ev(i), "from_email": e})
            name = next(iter(got.get("name", [])), None)
            title = next(iter(got.get("title", [])), None)
            if name and squeeze(name[0]) not in {squeeze(x["name"]) for x in row.get("people", [])}:
                row.setdefault("people", []).append({"name": name[0], "email": e, "evidence_file": ev(name[1]), "company": c["name"], **({"title": title[0]} if title else {}),
                                                     **({"name_from": blocks[name[1]]["name_from"]} if blocks[name[1]].get("name_from") else {})})
            for v, i in got.get("company", [])[:1]:
                row.setdefault("company_name_found", v)
                row.setdefault("company_name_evidence", ev(i))
            for v, i in got.get("website", []):
                if site and v.removeprefix("www.") == site and "website" not in row:
                    row["website"] = "https://" + site                       # rule 4: the company's own mail domain, printed as its site
                    row["website_evidence"] = ev(i, site)
        lh = letterhead.get(cid)
        if lh:
            row["queries"] += lh["queries"]
            for p in lh.get("phone", []):
                printed_phones[cid].setdefault(ms.key_of("phone", p["value"]), None)
                if ms.key_of("phone", p["value"]) not in {ms.key_of("phone", x["value"]) for x in row.get("phone", [])} and len(row.get("phone", [])) < 4:
                    row.setdefault("phone", []).append(p)
            if lh.get("address"):
                row.setdefault("address", lh["address"])
            if lh.get("website_in_letterhead"):
                row.setdefault("website_in_letterhead", lh["website_in_letterhead"])
        keep = {"phone": "phone", "address": "address", "website": "website", "person": "people"}
        lacks = [m for m in c["missing"] if keep.get(m, m) not in row]
        if c.get("named_after_email") and "company_name_found" not in row:
            lacks.append("business name")
        if c.get("named_after_email") and row.get("company_name_found"):
            names.append({"company_id": cid, "name_on_file": c["name"], "business_name_they_sign_with": row["company_name_found"], "evidence_file": row["company_name_evidence"]})
        row["status"] = "data" if any(x in row for x in ("phone", "address", "website", "people", "company_name_found")) else "none"
        if lacks:
            still.append({"company_id": cid, "name": c["name"], "lacks": lacks, "emails": len(c["emails"]), "messages_in": c.get("msgs_in"), "signature_blocks_found": sum(1 for q in row["queries"] if "signature blocks" in q and not q.startswith("owner mail: 0 "))})
        rows.append(row)
        if (k + 1) % 20 == 0:
            log(f"{k + 1}/{len(companies)} companies read")
    # ------------------------------------------------------------------------------------------------ phone cards
    by_phone, by_name = collections.defaultdict(set), collections.defaultdict(set)
    for cid, d in printed_phones.items():
        for key in d:
            by_phone[key].add(cid)
    for cid, d in signers.items():
        for key in d:
            by_name[key].add(cid)
    assigned, ambiguous = [], 0
    for card in cards:
        hits = {}
        for ph in card.get("phones") or []:
            key = re.sub(r"\D", "", str(ph))[-10:]
            if len(key) == 10 and key in by_phone:
                for cid in by_phone[key]:
                    hits.setdefault(cid, ("number", key, str(ph)))
        key = name_key(card.get("name") or "")
        if len(key) >= 2 and key in by_name:
            for cid in by_name[key]:
                hits.setdefault(cid, ("name", key, (card.get("phones") or [""])[0]))
        if len(hits) > 1:
            ambiguous += 1
            continue
        for cid, (how, key, phone) in hits.items():
            ref = printed_phones[cid].get(key) if how == "number" else signers[cid][key][1:]
            if ref:
                e, i, blocks = ref
                evf = ms.save_evidence(evidence_root, cid, e, blocks[i], cache, note="signature lines quoted in the owner's reply; no message body" if blocks[i].get("quoted") else "signature lines of one message; no message body")
            else:
                evf = next((p["evidence_file"] for p in letterhead.get(cid, {}).get("phone", []) if ms.key_of("phone", p["value"]) == key), "")
            why = (f"the card's number is printed in this company's {'letterhead' if not ref else 'signature'}" if how == "number"
                   else f"the card's name is the full name of the person who signs for this company ({signers[cid][key][0]})")
            assigned.append({"card_id": card["id"], "card_name": card.get("name"), "card_phone": phone, "company_id": cid, "company": next(c["name"] for c in companies if c["id"] == cid), "why": why, "evidence_file": evf})
    miss = lambda f: sum(1 for c in companies if f in c["missing"])
    got = lambda f, key: sum(1 for c, r in zip(companies, rows) if f in c["missing"] and key in r)
    n.update(cards_read=len(cards), cards_assigned=len(assigned), cards_fitting_two_companies=ambiguous,
             missing_phone=miss("phone"), phones=got("phone", "phone"), missing_address=miss("address"), addresses=got("address", "address"),
             missing_website=miss("website"), websites=got("website", "website"), missing_person=miss("person"), people=got("person", "people"),
             email_named=sum(1 for c in companies if c.get("named_after_email")), names=len(names), still_incomplete=len(still))
    return {"rows": rows, "cards": assigned, "names": names, "still": still, "numbers": dict(n)}


def companies_of(listing: list[dict]) -> list[dict]:
    """The list has one row per email; this groups it per company and keeps the incomplete ones, most mail first."""
    by: dict[str, dict] = {}
    for r in listing:
        c = by.setdefault(r["company_id"], {"id": r["company_id"], "name": r.get("company"), "emails": [], "missing": [], "named_after_email": False, "msgs_in": 0})
        c["emails"].append(r["email"].lower())
        c["missing"] = sorted(set(c["missing"]) | set(r.get("missing") or []))
        c["named_after_email"] = c["named_after_email"] or bool(r.get("company_named_after_email"))
        c["msgs_in"] += r.get("msgs_in") or 0
    out = [c for c in by.values() if c["missing"] or c["named_after_email"]]
    out.sort(key=lambda c: -c["msgs_in"])
    return out


def main(argv=None) -> int:
    home = os.path.expanduser("~/Downloads/_claude-work/applists")
    ap = argparse.ArgumentParser()
    ap.add_argument("--list", default=os.path.join(home, "153-1-leaked-mail.json"))
    ap.add_argument("--cards", nargs="*", default=[os.path.join(home, "phone-cards-unassigned-12-11-1850.json"), os.path.join(home, "cards-business-names.json")])
    ap.add_argument("--mail-index", default=None)
    ap.add_argument("--evidence-root", default=os.path.join(home, "evidence"))
    ap.add_argument("--out-dir", default=home)
    a = ap.parse_args(argv)
    companies = companies_of(ms.load_rows(a.list))
    cards, seen = [], set()
    for path in a.cards:
        for card in (ms.load_rows(path) if os.path.isfile(path) else []):
            if card.get("id") not in seen and not card.get("assigned_company_id") and not card.get("archived_at"):
                seen.add(card.get("id"))
                cards.append(card)
    index = a.mail_index or next(iter(sorted(glob.glob(os.path.expanduser("~/Library/Mail/V*/MailData/Envelope Index")), reverse=True)), None)
    if not index:
        print("no mail index found", file=sys.stderr)
        return 2
    con = open_read_only(index)
    try:
        out = run(con, ms.Store(index), companies, cards, a.evidence_root)
    finally:
        con.close()
    out["numbers"]["written_at"] = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    dump = lambda name, data: json.dump(data, open(os.path.join(a.out_dir, name), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    dump("156-2.json", out["rows"])
    for b in range(0, len(out["rows"]), BATCH):
        dump(f"156-2-b{b // BATCH + 1:02d}.json", out["rows"][b:b + BATCH])
    for name, key in (("156-2-cards.json", "cards"), ("156-2-names.json", "names"), ("156-2-still.json", "still"), ("156-2-numbers.json", "numbers")):
        dump(name, out[key])
    print(json.dumps(out["numbers"], ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
