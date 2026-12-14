#!/usr/bin/env python3
"""CONTACT MATCH ENGINE — the unlinked phone cards searched in ALL the owner's mail (ROUND 164.2).

For every class A / B / C card that no rule linked (161-2-unlinked.json):
  NUMBER  every message that is not the owner's own is read once (read-only); a card number printed in it names the sender;
  NAME    the card's full name (2 or more words) equal to the words of a sender's display name names that sender.
Then, per card:
  rule 5  the sender's address belongs to a company in the app (the address is on file, or its own mail domain is the
          company's) -> link, with the printed line as evidence;
  create  the sender is not in the app -> a row for contacts/import (company as they sign, person, email, the card's number,
          country from the phone): a work contact with no profile.
A card whose senders point at two different companies is linked to neither. Also re-scores rule 2 of 161.2 and lists the
numbers two companies print.

  python3 scripts/perfume-research/card_mail_search.py [--out-dir <applists>]
"""
from __future__ import annotations

import argparse
import collections
import glob
import json
import multiprocessing
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import card_geography as cg  # noqa: E402
import card_links as cl  # noqa: E402
import mail_letterheads as ml  # noqa: E402
import mail_signatures as ms  # noqa: E402
from mail_display_names import clean, open_read_only  # noqa: E402
from mail_senders import is_bulk_address  # noqa: E402
from verify_dead_sites import FREE_MAIL  # noqa: E402

GENERIC = re.compile(r"^(?:perfum\w*|parfum\w*|fragranc\w*|fraganc\w*|cosmetic\w*|beauty|trading|international|group|grupo|sales|ventas|compras|oficina|office|team|info|admin|support|"
                     r"customer|service|servicio|the|and|inc|llc|corp|ltd|sa|cv|de|del|la|los|las|sr|sra|lic|ing|dr|dra|mr|mrs|ms)$")


def digits10(p) -> str:
    return re.sub(r"\D", "", str(p))[-10:]


def scan(args) -> list[tuple]:
    """One worker: [(last-10 digits, sender address row, date, excerpt)] for wanted numbers printed in these messages."""
    index, rows, wanted = args
    store, tails, out = ms.Store(index), {w[-8:] for w in wanted}, []
    for rowid, sent, url, sender in rows:
        raw = store.read(rowid, url)
        if not raw:
            continue
        try:
            text = "\n".join(ms.own_lines(ms.body_text(raw)))
        except Exception:
            continue
        seen = set()
        for line in text.split("\n"):
            for m in cg.NUMBER.finditer(line):
                d = re.sub(r"\D", "", m.group(0))
                if len(d) >= 10 and d[-8:] in tails and d[-10:] in wanted and d[-10:] not in seen:
                    seen.add(d[-10:])
                    out.append((d[-10:], sender, ms.day(sent), cg.excerpt(line, m.start(), m.end())))
    return out


def numbers_in_all_mail(con, index: str, wanted: set[str], skip_senders: set[int], workers: int = 8) -> dict:
    rows = [r for r in con.execute("SELECT m.ROWID, m.date_sent, b.url, m.sender FROM messages m JOIN mailboxes b ON b.ROWID = m.mailbox WHERE b.url NOT LIKE '%Sent%' ORDER BY m.date_sent DESC") if r[3] not in skip_senders]
    chunks = [(index, rows[i::workers], wanted) for i in range(workers)]
    with multiprocessing.Pool(workers) as pool:
        found = [x for part in pool.map(scan, chunks) for x in part]
    out = collections.defaultdict(list)
    for d, sender, date, line in sorted(found, key=lambda x: x[2], reverse=True):
        if not any(s == sender for s, _, _ in out[d]):
            out[d].append((sender, date, line))
    return {"found": out, "messages_read": len(rows)}


def name_words(name: str) -> frozenset:
    return frozenset(w for w in cg.words(name) if not GENERIC.match(w) and not w.isdigit())


def company_index(records: list[dict], contacts: list[dict], senders: dict) -> tuple[dict, dict]:
    """email -> company id (addresses on file), own mail domain -> company id (only when exactly one live company has it)."""
    live = {r["id"] for r in records if not r.get("merged_into_id") and not r.get("archived_at")}
    by_email, by_domain = {}, collections.defaultdict(set)
    def add(email, cid):
        email = (email or "").lower().strip()
        if "@" in email and cid in live:
            by_email.setdefault(email, cid)
            dom = email.split("@")[1]
            if not FREE_MAIL.match(dom):
                by_domain[dom].add(cid)
    for r in contacts:
        add(r.get("email"), r.get("company_id"))
    for c in senders.get("companies", []):
        for e in c.get("emails") or []:
            add(e, c["company_id"])
    for r in records:
        host = re.sub(r"^https?://(?:www\.)?", "", str(r.get("website") or "").lower()).split("/")[0]
        if host and r["id"] in live and not FREE_MAIL.match(host):
            by_domain[host].add(r["id"])
    return by_email, {d: next(iter(c)) for d, c in by_domain.items() if len(c) == 1}


def company_of(email: str, by_email: dict, by_domain: dict) -> str | None:
    email = email.lower()
    return by_email.get(email) or by_domain.get(email.split("@")[1] if "@" in email else "")


def decide(cards: list[dict], found: dict, addr_of: dict, names_of: dict, by_email: dict, by_domain: dict, company_name: dict, skip_domains: set, signs_as=lambda email: "", save=lambda cid, email, date, line, note: "") -> dict:
    """addr_of: address row -> email. names_of: frozenset(display-name words) -> [(email, display name)]."""
    linked, create, nothing, n = [], [], [], collections.Counter()
    for card in cards:
        hits = []   # (email, how, date, line, display name)
        for p in card.get("all_phones") or [card["phone"]]:
            for sender, date, line in found.get(digits10(p), []):
                hits.append((addr_of.get(sender, ""), "number", date, line, ""))
        cw = name_words(card["card"])
        if len(cw) >= 2:
            for email, display in names_of.get(cw, []):
                hits.append((email, "name", "", f"From: {display} <{email}>", display))
        hits = [h for h in hits if "@" in h[0] and h[0].split("@")[1] not in skip_domains and not is_bulk_address(h[0])]
        if not hits:
            n["not_in_mail"] += 1
            nothing.append({k: card[k] for k in ("card_id", "card", "phone", "class", "where")})
            continue
        n["in_mail"] += 1
        companies = {company_of(h[0], by_email, by_domain) for h in hits} - {None}
        base = {k: card[k] for k in ("card_id", "card", "phone", "class", "where")}
        if len(companies) == 1:
            cid = next(iter(companies))
            email, how, date, line, _ = next(h for h in hits if company_of(h[0], by_email, by_domain) == cid)
            ev = save(cid, email, date, line, "the one line of a message that prints the card's number; no message body" if how == "number" else "the sender line of the mail index (display name and address); no message body")
            n[f"rule_5_by_{how}"] += 1
            linked.append({**base, "company_id": cid, "company": company_name.get(cid), "rule": 5, "by": how, "sender": email, "evidence": ev or line,
                           "why": f"the card's {how} is in mail from {email}, an address of this company"})
        elif len(companies) > 1:
            n["senders_of_two_companies"] += 1
            nothing.append({**base, "note": "its name or number is in mail from senders of two different companies: " + ", ".join(sorted(str(company_name.get(c)) for c in companies))})
        else:
            # Not in the app: prefer the sender found by the number; one row per card.
            email, how, date, line, display = sorted(hits, key=lambda h: (h[1] != "number", h[0]))[0]
            dom = email.split("@")[1]
            n["create"] += 1
            n[f"create_by_{how}"] += 1
            create.append({"company": signs_as(email) or ("" if FREE_MAIL.match(dom) else dom), "company_from": "their signature" if signs_as(email) else ("their own mail domain" if not FREE_MAIL.match(dom) else "none: free mail, no company line signed"),
                           "person": display or card["card"], "email": email, "phone": card["phone"], "country": card.get("country") or card["where"], "source": "owner phone card + owner mail",
                           "card_id": card["card_id"], "card": card["card"], "class": card["class"], "found_by": how, "evidence_line": line, "other_senders": sorted({h[0] for h in hits} - {email})[:5]})
    return {"linked": linked, "create": create, "nothing": nothing, "numbers": dict(n)}


def shared_numbers(cards: list[dict], found: dict, addr_of: dict, by_email: dict, by_domain: dict, rec: dict, senders: dict, skip_domains: set) -> list[dict]:
    """Card numbers that senders of two or more companies print, with what those companies share on file (ROUND 164.2 b)."""
    people = collections.defaultdict(set)
    for c in senders.get("companies", []):
        people[c["company_id"]] |= {frozenset(cg.words(n)) for n in c.get("names_used") or [] if len(cg.words(n)) >= 2}
    out = []
    for card in cards:
        for p in card.get("all_phones") or [card["phone"]]:
            by_company = collections.defaultdict(list)
            for sender, date, line in found.get(digits10(p), []):
                email = addr_of.get(sender, "")
                cid = company_of(email, by_email, by_domain) if "@" in email and email.split("@")[1] not in skip_domains else None
                if cid:
                    by_company[cid].append({"sender": email, "date": date, "line": line})
            if len(by_company) < 2:
                continue
            ids = sorted(by_company)
            same = []
            if len({(rec[i].get("address") or "").strip().lower() for i in ids} - {""}) == 1 and all(rec[i].get("address") for i in ids):
                same.append("same street address on file")
            if len({digits10(rec[i].get("phone") or "") for i in ids} - {""}) == 1 and all(rec[i].get("phone") for i in ids):
                same.append("same phone on file")
            common = set.intersection(*(people[i] for i in ids)) if all(people[i] for i in ids) else set()
            if common:
                same.append("a sender with the same full name writes for each of them")
            if len({s["sender"] for v in by_company.values() for s in v}) < sum(len({s["sender"] for s in v}) for v in by_company.values()):
                same.append("the same address writes for more than one of them")
            out.append({"card_id": card["card_id"], "card": card["card"], "number": p, "companies": [{"company_id": i, "company": rec[i].get("name"), "city": rec[i].get("city"), "state": rec[i].get("state"),
                        "country": rec[i].get("country"), "printed_in": by_company[i][:2]} for i in ids], "shared_on_file": same,
                        "reading": "signals of one owner or one group: " + "; ".join(same) if same else "no shared signal on file: the number may be a person who works with both, or a line quoted in a forwarded message"})
    return out


def rule2_kept(rows: list[dict], person_words: set[str], company_words: dict) -> tuple[list[dict], list[dict]]:
    """161.2 rule 2 re-scored (lead 22:30 UTC): kept only when the company word is not a word of people's names, and the
    company record is not named after a person (every distinctive word of its name is a word of people's names)."""
    kept, dropped = [], []
    for r in rows:
        word = (re.search(r'"([^"]+)"', r.get("why") or "") or [None, ""])[1]
        own = company_words.get(r["company_id"], set())
        if word in person_words:
            dropped.append({**r, "dropped_because": f'"{word}" is a first name or surname in the owner\'s mail and contacts'})
        elif own and own <= person_words:
            dropped.append({**r, "dropped_because": "the company record is named after a person"})
        else:
            kept.append(r)
    return kept, dropped


def main(argv=None) -> int:
    home = os.path.expanduser("~/Downloads/_claude-work/applists")
    ap = argparse.ArgumentParser()
    ap.add_argument("--unlinked", default=os.path.join(home, "161-2-unlinked.json"))
    ap.add_argument("--linked", default=os.path.join(home, "161-2-cards.json"))
    ap.add_argument("--records", default=os.path.join(home, "146-2-companies-records.json"))
    ap.add_argument("--contacts", default=os.path.join(home, "contacts-view-12-12.json"))
    ap.add_argument("--senders", default=os.path.join(home, "151-1-senders.json"))
    ap.add_argument("--evidence-root", default=os.path.join(home, "evidence"))
    ap.add_argument("--out-dir", default=home)
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--mail-index", default="", help="a COPY of Envelope Index (law: read the copy, never the live file); message files are still found under ~/Library/Mail")
    a = ap.parse_args(argv)
    cards = json.load(open(a.unlinked, encoding="utf-8"))
    records, contacts, senders = cl.rows_of(a.records), cl.rows_of(a.contacts), json.load(open(a.senders, encoding="utf-8"))
    by_email, by_domain = company_index(records, contacts, senders)
    company_name = {r["id"]: r["name"] for r in records}
    index = next(iter(sorted(glob.glob(os.path.expanduser("~/Library/Mail/V*/MailData/Envelope Index")), reverse=True)))
    if not a.mail_index or os.path.realpath(a.mail_index) == os.path.realpath(index):
        print("refused: pass --mail-index <a copy of Envelope Index in /tmp>; the live index is never opened", file=sys.stderr)
        return 2
    con = open_read_only(a.mail_index)
    try:
        own = set(ml.own_domains(con))
        addr_of, names_of, person_words = {}, collections.defaultdict(list), set()
        for rid, address, comment in con.execute("SELECT ROWID, address, comment FROM addresses"):
            address = (address or "").lower()
            addr_of[rid] = address
            display = clean(comment or "")
            w = name_words(display)
            if len(w) >= 2 and "@" in address and (address, display) not in names_of[w]:
                names_of[w].append((address, display))
            if 2 <= len(display.split()) <= 4 and ms.PERSON.match(display) and not ms.COMPANY.search(display) and not ms.LEGAL_FORM.search(display):
                person_words |= w
        skip = {rid for rid, e in addr_of.items() if "@" in e and e.split("@")[1] in own}
        already = json.load(open(a.linked, encoding="utf-8"))
        wanted = {digits10(p) for c in cards for p in (c.get("all_phones") or [c["phone"]]) if len(re.sub(r"\D", "", str(p))) >= 10}
        wanted |= {digits10(c["phone"]) for c in already if len(re.sub(r"\D", "", str(c["phone"]))) >= 10}
        scanned = numbers_in_all_mail(con, index, wanted, skip, a.workers)
        store, cache, sig_cache = ms.Store(index), {}, {}
        ids_of = collections.defaultdict(list)
        for rid, e in addr_of.items():
            ids_of[e].append(rid)

        def signs_as(email: str) -> str:
            if email not in sig_cache:
                s = {"email": email, "ids": ids_of.get(email, []), "name": ""}
                got = ms.accepted(ms.blocks_of(con, store, s, per_sender=8, look_at=40)) if s["ids"] else {}
                sig_cache[email] = next((v for v, _ in got.get("company", [])), "")
            return sig_cache[email]

        save = lambda cid, email, date, line, note: ms.save_evidence(a.evidence_root, cid, email, {"sig": [line], "date": date or "undated"}, cache, note=note)
        out = decide(cards, scanned["found"], addr_of, names_of, by_email, by_domain, company_name, own, signs_as, save)
        shared = shared_numbers(cards + already, scanned["found"], addr_of, by_email, by_domain, {r["id"]: r for r in records}, senders, own)
    finally:
        con.close()
    for r in contacts:
        if r.get("kind") == "person" and r.get("name"):
            person_words |= name_words(r["name"])
    rule2 = [r for r in json.load(open(a.linked, encoding="utf-8")) if r["rule"] == 2]
    kept, dropped = rule2_kept(rule2, person_words, {r["id"]: set(name_words(r["name"] or "")) for r in records})
    out["numbers"].update(cards=len(cards), messages_read=scanned["messages_read"], card_numbers_found_in_any_mail=len(scanned["found"]), rule2_before=len(rule2), rule2_kept=len(kept))
    dump = lambda name, data: json.dump(data, open(os.path.join(a.out_dir, name), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    dump("164-2-linked.json", out["linked"])
    dump("164-2-create.json", out["create"])
    dump("164-2-not-found.json", out["nothing"])
    dump("161-2-rule2-kept.json", kept)
    dump("161-2-rule2-dropped.json", dropped)
    dump("164-2-shared-numbers.json", shared)
    out["numbers"]["numbers_printed_by_two_companies"] = len(shared)
    dump("164-2-numbers.json", out["numbers"])
    print(json.dumps(out["numbers"], ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
