#!/usr/bin/env python3
"""ROUND 164.2 — turns card_mail_search.py output into the files the Lead applies.

  164-2-cards.json          [{card_id, card, phone, class, company_id, company, rule, evidence}]  rule 5 links, perfume/trade only
  164-2-create.json         {records:[{company:{name as they sign, source:'Master Database', country}, people:[{name, email}]}],
                             assign_after_create:[{record_index, card_ids}]}
  164-2-create-no-company.json  free-mail senders who never signed a company: no company name to create
  164-2-not-perfume.json    trucking, banks, lawyers, insurance, utilities, government, own staff — left out, with the reason
  164-2-shared-numbers.json the same file, with the owner's known groups marked

Nothing is written to the app. Read-only on every input.

  python3 scripts/perfume-research/card_mail_finish.py [--dir <applists>]
"""
from __future__ import annotations

import argparse
import collections
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from mail_senders import NOT_BUSINESS, PERFUME_NAME, STAFF  # noqa: E402
from mail_create_list import verdict  # noqa: E402

OWN_STAFF_NAMES = re.compile(r"\bernesto\s+santillana\b|\bt[ií]o\s*perfumes?\b", re.I)
CREDIT_INSURERS = re.compile(r"\b(allianz|coface|atradius|euler ?hermes)\b", re.I)
# Owner statement 12-14: these companies share one owner. Matched on the company name in the app.
KNOWN_GROUPS = [({"rs trading", "liberty perfumes"}, "owner said: RS Trading and Liberty Perfumes share Harish Rajwani")]


def domain_words(email: str) -> str:
    dom = email.split("@")[1] if "@" in email else ""
    return re.sub(r"[.\-_]", " ", dom.rsplit(".", 1)[0]) if dom else ""


def side(company: str, email: str, person: str = "") -> tuple[str, str]:
    """('perfume' | 'not_perfume' | 'own', why). A name that says perfume / fragrance / cosmetics is never flagged."""
    if STAFF.search(email or "") or OWN_STAFF_NAMES.search(person or "") or OWN_STAFF_NAMES.search(company or ""):
        return "own", "own staff or the owner's own address"
    m = CREDIT_INSURERS.search(f"{company or ''} {domain_words(email)}")
    if m:
        return "not_perfume", f'insurance: "{m.group(0)}"'
    text = f"{company or ''} {domain_words(email)}"
    if PERFUME_NAME.search(text):
        return "perfume", ""
    for kind, pat in NOT_BUSINESS:
        m = pat.search(company or "") or pat.search(domain_words(email))
        if m:
            return "not_perfume", f'{kind}: "{m.group(0).strip()}"'
    return "perfume", ""


def country_of(card: dict) -> str | None:
    """From the phone only: '+54 (AR)' -> AR, 'US area 516 (NY)' -> US, '+52 lada 81 (Monterrey)' -> MX."""
    w = str(card.get("where") or card.get("country") or "")
    if w.startswith("US area") or w.startswith("+1 "):
        return "US"
    if w.startswith("+52"):
        return "MX"
    m = re.match(r"\+\d+ \(([A-Z]{2})\)", w)
    return m.group(1) if m else None


def subjects_of(index_copy: str, emails: set[str], per_sender: int = 200) -> dict:
    """email -> subject lines of the mail it sent, read from a COPY of Envelope Index (read-only)."""
    import sqlite3
    con = sqlite3.connect(f"file:{index_copy}?mode=ro", uri=True)
    con.execute("PRAGMA query_only = ON")
    try:
        ids = {}
        for rid, addr in con.execute("SELECT ROWID, address FROM addresses"):
            e = (addr or "").lower().strip()
            if e in emails:
                ids.setdefault(e, []).append(rid)
        out = {}
        for e, rids in ids.items():
            q = ",".join(str(i) for i in rids)
            out[e] = [f"{p or ''}{t or ''}".strip() for p, t in con.execute(
                f"SELECT m.subject_prefix, s.subject FROM messages m JOIN subjects s ON s.ROWID = m.subject WHERE m.sender IN ({q}) ORDER BY m.date_sent DESC LIMIT {per_sender}")]
        return out
    finally:
        con.close()


def finish(linked: list[dict], create: list[dict], shared: list[dict], subjects: dict | None = None) -> dict:
    """subjects: email -> subject lines. A create needs a POSITIVE perfume/trade signal (verdict of mail_create_list);
    'undetermined' is held, never created."""
    cards, left_out, records, assign, no_company, held = [], [], [], [], [], []
    for r in linked:
        s, why = side(r.get("company") or "", r.get("sender") or "", r.get("card") or "")
        if s != "perfume":
            left_out.append({"card_id": r["card_id"], "card": r["card"], "phone": r["phone"], "would_link_to": r.get("company"), "sender": r.get("sender"), "side": s, "why": why})
            continue
        cards.append({"card_id": r["card_id"], "card": r["card"], "phone": r["phone"], "class": r["class"], "company_id": r["company_id"],
                      "company": r.get("company"), "rule": 5, "evidence": r.get("evidence") or "", "by": r.get("by"), "sender": r.get("sender")})
    by_name: dict[str, int] = {}
    for r in create:
        s, why = side(r.get("company") or "", r.get("email") or "", r.get("person") or "")
        if s == "perfume" and subjects is not None:
            v = verdict(r.get("email") or "", [x for x in (r.get("company"), r.get("person")) if x], subjects.get((r.get("email") or "").lower(), []))
            s, why = ("perfume", v["why"]) if v["side"] == "perfume" else (v["side"], v["why"])
        if s == "undetermined":
            held.append({k: r.get(k) for k in ("card_id", "card", "phone", "class", "person", "email", "company", "company_from", "evidence_line")} | {"why_held": why})
            continue
        if s != "perfume":
            left_out.append({"card_id": r["card_id"], "card": r["card"], "phone": r["phone"], "would_create": r.get("company"), "sender": r.get("email"), "side": s, "why": why})
            continue
        name = (r.get("company") or "").strip()
        if not name:
            no_company.append({k: r.get(k) for k in ("card_id", "card", "phone", "class", "person", "email", "country", "evidence_line", "company_from")})
            continue
        key = name.lower()
        if key not in by_name:
            by_name[key] = len(records)
            records.append({"company": {"name": name, "source": "Master Database", "country": country_of(r)}, "people": []})
            assign.append({"record_index": by_name[key], "company": name, "card_ids": [], "evidence": []})
        i = by_name[key]
        if not any(p["email"] == r["email"] and p["name"] == r["person"] for p in records[i]["people"]):
            records[i]["people"].append({"name": r["person"], "email": r["email"]})
        assign[i]["card_ids"].append(r["card_id"])
        assign[i]["evidence"].append({"card_id": r["card_id"], "found_by": r.get("found_by"), "line": r.get("evidence_line"), "company_from": r.get("company_from"), "perfume_signal": why})
    seen = collections.Counter(c.get("company_id") for row in shared for c in row.get("companies", []))
    for row in shared:
        notes = []
        comps = row.get("companies", [])
        for c in comps:
            if seen[c.get("company_id")] >= 5:
                notes.append(f'{c.get("company")} co-prints numbers on {seen[c.get("company_id")]} rows: it re-sends other companies\' lists or contacts, not one group')
        for c in comps:
            initials = "".join(w[0] for w in re.findall(r"[A-Za-z]+", c.get("company") or "") if w.lower() not in ("inc", "llc", "ltd", "corp", "co", "the", "and", "of"))
            for d in comps:
                first = re.findall(r"[A-Za-z]+", d.get("company") or "")[:1]
                if d is not c and len(initials) >= 3 and first and first[0].lower() == initials.lower():
                    notes.append(f'{d.get("company")} reads as the initials of {c.get("company")}: likely one company on two records')
        row["readings"] = notes
        names = [(c.get("company") or "").strip().lower() for c in row.get("companies", [])]
        row["owner_known_group"] = next((note for group, note in KNOWN_GROUPS if all(any(g in n for n in names) for g in group)), None)
    return {"cards": cards, "create": {"records": records, "assign_after_create": assign}, "no_company": no_company, "not_perfume": left_out, "held": held, "shared": shared}


FREE = re.compile(r"^(gmail|hotmail|yahoo|outlook|live|msn|icloud|me|aol|prodigy|protonmail)\.", re.I)


def host(url: str) -> str:
    return re.sub(r"^https?://(?:www\.)?", "", str(url or "").lower()).split("/")[0]


def company_name_for(card: dict, display: str, signed: str) -> tuple[str, str]:
    """Lead 22:44: never the domain. (1) the card's company_text, (2) the display name the sender signs with when it is not a
    person's name, (3) the company line of the signature / letterhead. ('', 'none') when none of them gives a name."""
    import mail_signatures as ms
    if (card.get("company_text") or "").strip():
        return card["company_text"].strip(), "card company_text"
    d = (display or "").strip()
    if d and "@" not in d and "." not in d.split()[-1] and not (ms.PERSON.match(d) and not ms.COMPANY.search(d)):
        return d, "sender display name"
    if (signed or "").strip() and "." not in signed.strip().split()[-1]:
        return signed.strip(), "signature / letterhead"
    return "", "none"


def rebuild_create(raw: list[dict], keep_ids: set, cards: dict, export: dict) -> dict:
    """The import shape with company names from company_name_for, the domain in domain + website, and every record checked
    against the live export (same own domain / website, same name, or a person with the same email) so nothing is created twice."""
    by_dom, by_name, by_email = {}, {}, {}
    for c in export["companies"]:
        for d in {host(c.get("website")), (c.get("domain") or "").lower()} - {""}:
            by_dom.setdefault(d, c)
        by_name.setdefault(re.sub(r"[^a-z0-9]", "", (c.get("name") or "").lower()), c)
    for p in export["people"]:
        if p.get("email") and p.get("company_id"):
            by_email.setdefault(p["email"].lower(), p["company_id"])
    live = {c["id"]: c for c in export["companies"]}
    records, assign, already, held = [], [], [], []
    for r in raw:
        if r["card_id"] not in keep_ids:
            continue
        card = cards.get(r["card_id"], {})
        email = (r.get("email") or "").lower()
        dom = email.split("@")[1] if "@" in email and not FREE.match(email.split("@")[1]) else ""
        name, name_from = company_name_for(card, r.get("person") if r.get("found_by") == "name" else "", r.get("company") if r.get("company_from") == "their signature" else "")
        found = (by_email.get(email) and live.get(by_email[email])) or (dom and by_dom.get(dom)) or (name and by_name.get(re.sub(r"[^a-z0-9]", "", name.lower())))
        if found:
            already.append({"card_id": r["card_id"], "card": r["card"], "phone": r["phone"], "company_id": found["id"], "company": found["name"],
                            "why": "already in the app (same email, own domain or name): assign the card, do not create", "evidence": r.get("evidence_line")})
            continue
        if not name:
            held.append({**{k: r.get(k) for k in ("card_id", "card", "phone", "email")}, "why_held": "no company name on the card, in the sender's display name or in a signature; never the domain"})
            continue
        records.append({"company": {"name": name, "source": "Master Database", "country": country_of(r), "domain": dom or None, "website": dom or None},
                        "people": [{"name": card.get("name") or r.get("person"), "email": email}]})
        assign.append({"record_index": len(records) - 1, "company": name, "name_from": name_from, "card_ids": [r["card_id"]],
                       "evidence": [{"card_id": r["card_id"], "line": r.get("evidence_line"), "found_by": r.get("found_by")}]})
    return {"records": records, "assign_after_create": assign, "already_in_app": already, "held": held}


def sister_pairs(shared: list[dict]) -> list[dict]:
    """Lead 22:44 shape for CC-3's sister-company link (sister companies are never merged):
    {a_company_id, a_name, b_company_id, b_name, phone, evidence, looks_like: same_owner | same_group | unclear}."""
    import itertools
    out = []
    for row in shared:
        comps = sorted(row.get("companies", []), key=lambda c: c.get("company_id") or "")
        on_file = row.get("shared_on_file") or []
        readings = row.get("readings") or []
        for a, b in itertools.combinations(comps, 2):
            pair_reads = [x for x in readings if (a.get("company") or "") in x and (b.get("company") or "") in x]
            resender = [x for x in readings if "re-sends" in x and ((a.get("company") or "") in x or (b.get("company") or "") in x)]
            if row.get("owner_known_group") and any(g in (a.get("company") or "").lower() for g in ("rs trading", "liberty perfumes")) \
                    and any(g in (b.get("company") or "").lower() for g in ("rs trading", "liberty perfumes")):
                looks, why = "same_owner", row["owner_known_group"]
            elif any("same full name" in x or "same address writes" in x for x in on_file):
                looks, why = "same_owner", "; ".join(on_file)
            elif pair_reads or any("same street address" in x or "same phone" in x for x in on_file):
                looks, why = "same_group", "; ".join(pair_reads + on_file)
            else:
                looks, why = "unclear", "; ".join(resender) or row.get("reading") or "no shared signal on file"
            ev = [f'{c.get("company")}: {p.get("sender")} {p.get("date")}: {p.get("line")}' for c in (a, b) for p in (c.get("printed_in") or [])[:1]]
            out.append({"a_company_id": a.get("company_id"), "a_name": a.get("company"), "b_company_id": b.get("company_id"), "b_name": b.get("company"),
                        "phone": row.get("number"), "card_id": row.get("card_id"), "card": row.get("card"), "evidence": " | ".join(ev),
                        "looks_like": looks, "why": why})
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", default=os.path.expanduser("~/Downloads/_claude-work/applists"))
    ap.add_argument("--mail-index", default="", help="a COPY of Envelope Index in /tmp (subjects decide perfume / trade)")
    ap.add_argument("--rebuild-against", default="", help="a live engine export: rename 164-2-create.json (never a domain) and drop what is already in the app; "
                                                         "also writes 164-2-shared-numbers.json as sister pairs")
    ap.add_argument("--cards", default=os.path.expanduser("~/Downloads/_claude-work/applists/phone-cards-suggest-after-30551.json"))
    a = ap.parse_args(argv)
    if a.rebuild_against:
        load = lambda n: json.load(open(os.path.join(a.dir, n), encoding="utf-8"))
        dump = lambda n, d: json.dump(d, open(os.path.join(a.dir, n), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        prev = load("164-2-create.json")
        keep = {i for x in prev.get("assign_after_create", []) for i in x["card_ids"]}
        cards = {c["id"]: c for c in json.load(open(a.cards, encoding="utf-8"))}
        out = rebuild_create(load("164-2-create-raw.json"), keep, cards, json.load(open(a.rebuild_against, encoding="utf-8")))
        dump("164-2-create.json", out)
        shared = load("164-2-shared-numbers.json")
        if shared and "a_company_id" not in shared[0]:
            dump("164-2-shared-numbers-rows.json", shared)
        pairs = sister_pairs(load("164-2-shared-numbers-rows.json"))
        dump("164-2-shared-numbers.json", pairs)
        import collections as _c
        print(json.dumps({"create": len(out["records"]), "already_in_app": len(out["already_in_app"]), "held": len(out["held"]),
                          "sister_pairs": len(pairs), "looks_like": dict(_c.Counter(p["looks_like"] for p in pairs))}))
        return 0
    if not a.mail_index:
        ap.error("--mail-index is required")
    load = lambda n: json.load(open(os.path.join(a.dir, n), encoding="utf-8"))
    dump = lambda n, d: json.dump(d, open(os.path.join(a.dir, n), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    raw = load("164-2-create.json")
    if isinstance(raw, list):              # the search's flat list: keep it as -raw, the import shape takes its name
        dump("164-2-create-raw.json", raw)
    raw = load("164-2-create-raw.json")
    if "Library/Mail" in os.path.realpath(a.mail_index):
        print("refused: --mail-index must be a copy, never the live index", file=sys.stderr)
        return 2
    subs = subjects_of(a.mail_index, {(r.get("email") or "").lower() for r in raw})
    out = finish(load("164-2-linked.json"), raw, load("164-2-shared-numbers.json"), subs)
    dump("164-2-cards.json", out["cards"])
    dump("164-2-create.json", out["create"])
    dump("164-2-create-no-company.json", out["no_company"])
    dump("164-2-not-perfume.json", out["not_perfume"])
    dump("164-2-create-held.json", out["held"])
    # 161.2 counted a two-company number only for a card that rules 1 and 2 did not link (rule 3 needs exactly one company)
    linked_161 = {r["card_id"] for r in load("161-2-cards.json") if r["rule"] in (1, 2, 3)}
    for row in out["shared"]:
        row["in_161_2_count_of_13"] = row["card_id"] not in linked_161
    dump("164-2-shared-numbers.json", out["shared"])
    print(json.dumps({"linked_rule5": len(out["cards"]), "create_companies": len(out["create"]["records"]),
                      "create_cards": sum(len(x["card_ids"]) for x in out["create"]["assign_after_create"]),
                      "no_company_name": len(out["no_company"]), "not_perfume": len(out["not_perfume"]), "held_undetermined": len(out["held"]), "shared": len(out["shared"])}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
