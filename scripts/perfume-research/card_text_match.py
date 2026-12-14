#!/usr/bin/env python3
"""ROUND 166.2 — the phone cards' own company_text and emails, used as the first two rules, then settled against the mail.

Rules, in order, for every unlinked card (161-2-unlinked.json ids, fields from the phone-card file):
  E  a card email is an address on file of exactly one live company, or its own (non-free) domain is one live company's -> link
  T  company_text, minus generic words, equals the name of exactly one live company -> link
Then, cards with company_text that E/T did not settle:
  his own   name / company_text / label prefixed TPMX- / Cannes- / Paris- / IH35- -> the owner's own staff and books, never companies
  business  company_text is a business name with no own-domain email; person: company_text is the person's own name.
            The name is looked up as a mail sender (display name in the Mail index, or a name a company's senders use in
            151-1-senders.json): sender of a company in the app -> link (evidence = the sender line); sender not in the app ->
            create (company as company_text for a business name, as they sign / their domain for a person); no trace -> listed.
Creates must be perfume / beauty / trade: card_mail_finish.side + the sender's own subjects (verdict); else not-perfume / held.

  python3 scripts/perfume-research/card_text_match.py --mail-index /tmp/<copy>/'Envelope Index'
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
import card_geography as cg  # noqa: E402
import card_mail_finish as cf  # noqa: E402
import mail_signatures as ms  # noqa: E402
from card_mail_search import company_index, company_of, name_words  # noqa: E402
from mail_create_list import verdict  # noqa: E402
from mail_display_names import clean, open_read_only  # noqa: E402
from mail_senders import is_bulk_address  # noqa: E402
from verify_dead_sites import FREE_MAIL  # noqa: E402

OWN_PREFIX = re.compile(r"^\s*(tpmx|cannes|paris|ih-?35)\s*[-–]", re.I)


def own_domain(email: str) -> bool:
    return "@" in email and not FREE_MAIL.match(email.split("@")[1].lower())


def kind_of(card: dict) -> str:
    """own | ct_own_domain | ct_business | ct_person | no_company_text."""
    if any(OWN_PREFIX.match(str(card.get(k) or "")) for k in ("name", "company_text")):
        return "own"
    ct = (card.get("company_text") or "").strip()
    if not ct:
        return "no_company_text"
    if any(own_domain(str(e)) for e in card.get("emails") or []):
        return "ct_own_domain"
    if ms.COMPANY.search(ct) or ms.LEGAL_FORM.search(ct):
        return "ct_business"
    w, pw = set(cg.words(ct)), set(cg.words(card.get("name") or ""))
    if (w and w <= pw) or (ms.PERSON.match(ct) and 2 <= len(ct.split()) <= 4):
        return "ct_person"
    return "ct_business"


def rule_e(card: dict, by_email: dict, by_domain: dict) -> tuple[str, str] | None:
    hits = {(company_of(str(e).lower(), by_email, by_domain), str(e).lower()) for e in card.get("emails") or [] if "@" in str(e)}
    ids = {c for c, _ in hits if c}
    if len(ids) == 1:
        cid = next(iter(ids))
        return cid, f"the card's email {next(e for c, e in hits if c == cid)} is an address (or own domain) of this company"
    return None


LEGAL = {"inc", "llc", "ltd", "corp", "co", "sa", "cv", "de", "srl", "sl", "gmbh", "the"}


def rule_t(card: dict, by_name: dict, full_name: dict | None = None) -> tuple[str, str] | None:
    """One distinctive word is not enough when the company's name has more words than the card's text
    ("Price" is not "Perfume Price", "Euro" is not "Euro Fragrances LLC")."""
    w = name_words(card.get("company_text") or "")
    ids = by_name.get(w, set()) if len(w) >= 1 else set()
    if len(ids) != 1:
        return None
    cid = next(iter(ids))
    if len(w) == 1 and full_name is not None:
        if set(cg.words(card["company_text"])) - LEGAL != set(cg.words(full_name.get(cid) or "")) - LEGAL:
            return None
    return cid, f'the card\'s company_text "{card["company_text"]}" is this company\'s name'



def full_words(text: str) -> frozenset:
    return frozenset(set(cg.words(text or "")) - LEGAL)


def settle(card: dict, kind: str, names_of: dict, sender_company: dict, by_email: dict, by_domain: dict, own: set) -> dict:
    """Look the business name / the person name up among mail senders. -> {'how': link|create|none, ...}"""
    key = name_words(card["company_text"] if kind == "ct_business" else (card.get("company_text") or card.get("name") or ""))
    if len(key) < (1 if kind == "ct_business" else 2):
        return {"how": "none", "why": "too few distinctive words to look up"}
    # one distinctive word must be the whole name ("Price" is not "Perfume Price"): single-word keys use the full words
    if len(key) == 1:
        key = full_words(card["company_text"] if kind == "ct_business" else (card.get("company_text") or card.get("name") or ""))
    cids = sender_company.get(key, set())
    if len(cids) == 1:
        return {"how": "link", "company_id": next(iter(cids)), "evidence": f'"{card["company_text"]}" is a name this company\'s senders use in the owner\'s mail (151-1-senders names_used)'}
    hits = [(e, d) for e, d in names_of.get(key, []) if e.split("@")[1] not in own and not is_bulk_address(e)]
    if not hits:
        return {"how": "none", "why": "the name is not a sender in the owner's mail"}
    ids = {company_of(e, by_email, by_domain) for e, _ in hits} - {None}
    if len(ids) == 1:
        cid = next(iter(ids))
        e, d = next(h for h in hits if company_of(h[0], by_email, by_domain) == cid)
        return {"how": "link", "company_id": cid, "evidence": f"From: {d} <{e}> — an address of this company"}
    if len(ids) > 1:
        return {"how": "none", "why": "senders of two different companies carry this name"}
    e, d = sorted(hits, key=lambda h: (not own_domain(h[0]), h[0]))[0]
    return {"how": "create", "email": e, "display": d, "evidence": f"From: {d} <{e}>"}


def main(argv=None) -> int:
    home = os.path.expanduser("~/Downloads/_claude-work/applists")
    ap = argparse.ArgumentParser()
    ap.add_argument("--cards", default=os.path.join(home, "phone-cards-suggest-after-30551.json"))
    ap.add_argument("--unlinked", default=os.path.join(home, "161-2-unlinked.json"))
    ap.add_argument("--records", default=os.path.join(home, "146-2-companies-records.json"))
    ap.add_argument("--export", default=os.path.join(home, "157-3-export.json"))
    ap.add_argument("--contacts", default=os.path.join(home, "contacts-view-12-12.json"))
    ap.add_argument("--senders", default=os.path.join(home, "151-1-senders.json"))
    ap.add_argument("--out-dir", default=home)
    ap.add_argument("--mail-index", default="")
    a = ap.parse_args(argv)
    if not a.mail_index or "Library/Mail" in os.path.realpath(a.mail_index):
        print("refused: pass --mail-index <a copy of Envelope Index in /tmp>; the live index is never opened", file=sys.stderr)
        return 2
    import card_links as cl
    allcards = {c["id"]: c for c in json.load(open(a.cards, encoding="utf-8"))}
    base = [allcards[u["card_id"]] | {"_u": u} for u in json.load(open(a.unlinked, encoding="utf-8")) if u["card_id"] in allcards]
    exported = {c["id"] for c in json.load(open(a.export, encoding="utf-8"))["companies"]}
    records = [r for r in cl.rows_of(a.records) if r["id"] in exported]     # live today: in the 17:06 export
    contacts, senders = cl.rows_of(a.contacts), json.load(open(a.senders, encoding="utf-8"))
    by_email, by_domain = company_index(records, contacts, senders)
    live = {r["id"] for r in records}
    name = {r["id"]: r["name"] for r in records}
    by_name = collections.defaultdict(set)
    for r in records:
        w = name_words(r["name"] or "")
        if w:
            by_name[w].add(r["id"])
    sender_company = collections.defaultdict(set)
    for c in senders.get("companies", []):
        if c["company_id"] in live and not c.get("not_business"):
            for n in c.get("names_used") or []:
                w = name_words(n)
                if len(w) >= 2:
                    sender_company[w].add(c["company_id"])
                elif w:
                    sender_company[full_words(n)].add(c["company_id"])
    real_index = next(iter(sorted(glob.glob(os.path.expanduser("~/Library/Mail/V*/MailData/Envelope Index")), reverse=True)))
    con = open_read_only(a.mail_index)
    store, sig_cache = ms.Store(real_index), {}
    try:
        import mail_letterheads as ml
        own = set(ml.own_domains(con))
        names_of, ids_of = collections.defaultdict(list), collections.defaultdict(list)
        for rid, address, comment in con.execute("SELECT ROWID, address, comment FROM addresses"):
            address = (address or "").lower()
            ids_of[address].append(rid)
            display = clean(comment or "")
            w = name_words(display)
            if len(w) == 1:
                w = full_words(display)
            if w and "@" in address and (address, display) not in names_of[w]:
                names_of[w].append((address, display))

        def signs_as(email: str) -> str:
            if email not in sig_cache:
                s = {"email": email, "ids": ids_of.get(email, []), "name": ""}
                got = ms.accepted(ms.blocks_of(con, store, s, per_sender=8, look_at=40)) if s["ids"] else {}
                sig_cache[email] = next((v for v, _ in got.get("company", [])), "")
            return sig_cache[email]

        n, out = collections.Counter(), collections.defaultdict(list)
        pending = []
        for c in base:
            u = c["_u"]
            row = {"card_id": c["id"], "card": c.get("name"), "phone": u["phone"], "class": u["class"], "company_text": c.get("company_text"), "emails": c.get("emails") or []}
            k = kind_of(c)
            n[f"kind_{k}"] += 1
            if k == "own":
                out["own"].append({**row, "why": "TPMX- / Cannes- / Paris- / IH35- prefix: the owner's own staff and books"})
                continue
            hit = rule_e(c, by_email, by_domain)
            rule = "E"
            if not hit and k != "no_company_text":
                hit, rule = rule_t(c, by_name, name), "T"
            if hit:
                n[f"rule_{rule}"] += 1
                out["link"].append({**row, "company_id": hit[0], "company": name.get(hit[0]), "rule": rule, "evidence": hit[1]})
                continue
            if k not in ("ct_business", "ct_person"):
                n[f"left_{k}"] += 1
                continue
            s = settle(c, k, names_of, sender_company, by_email, by_domain, own)
            if s["how"] == "link":
                n[f"{k}_link"] += 1
                out["link"].append({**row, "company_id": s["company_id"], "company": name.get(s["company_id"]), "rule": f"mail-{k}", "evidence": s["evidence"]})
            elif s["how"] == "create":
                company = c["company_text"] if k == "ct_business" else (signs_as(s["email"]) or (s["email"].split("@")[1] if own_domain(s["email"]) else ""))
                pending.append({**row, "kind": k, "company": company, "person": c.get("name"), "email": s["email"], "where": u["where"], "evidence_line": s["evidence"],
                                "found_by": "name", "company_from": "card company_text" if k == "ct_business" else ("their signature" if sig_cache.get(s["email"]) else "their own mail domain")})
            else:
                n[f"{k}_no_trace"] += 1
                out["no_trace"].append({**row, "kind": k, "why": s["why"]})
        subs = cf.subjects_of(a.mail_index, {p["email"] for p in pending})
    finally:
        con.close()
    fin = cf.finish([], pending, [], subs)
    n["create_companies"], n["create_cards"] = len(fin["create"]["records"]), sum(len(x["card_ids"]) for x in fin["create"]["assign_after_create"])
    n["create_not_perfume"], n["create_held"], n["create_no_company"] = len(fin["not_perfume"]), len(fin["held"]), len(fin["no_company"])
    n["cards"] = len(base)
    n["settled_by_E_T"] = n["rule_E"] + n["rule_T"]
    n["settled_total"] = len(out["link"]) + n["create_cards"] + len(out["own"])
    dump = lambda f, d: json.dump(d, open(os.path.join(a.out_dir, f), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    dump("166-2-link.json", out["link"])
    dump("166-2-create.json", fin["create"])
    dump("166-2-his-own-people.json", out["own"])
    dump("166-2-no-trace.json", out["no_trace"])
    dump("166-2-not-perfume.json", fin["not_perfume"])
    dump("166-2-create-held.json", fin["held"] + [{**x, "why_held": "free mail, no company signed"} for x in fin["no_company"]])
    dump("166-2-numbers.json", dict(n))
    print(json.dumps(dict(n), ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
