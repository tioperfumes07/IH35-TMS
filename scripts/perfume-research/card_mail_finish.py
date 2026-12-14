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
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from mail_senders import NOT_BUSINESS, PERFUME_NAME, STAFF  # noqa: E402

OWN_STAFF_NAMES = re.compile(r"\bernesto\s+santillana\b", re.I)
# Owner statement 12-14: these companies share one owner. Matched on the company name in the app.
KNOWN_GROUPS = [({"rs trading", "liberty perfumes"}, "owner said: RS Trading and Liberty Perfumes share Harish Rajwani")]


def domain_words(email: str) -> str:
    dom = email.split("@")[1] if "@" in email else ""
    return re.sub(r"[.\-_]", " ", dom.rsplit(".", 1)[0]) if dom else ""


def side(company: str, email: str, person: str = "") -> tuple[str, str]:
    """('perfume' | 'not_perfume' | 'own', why). A name that says perfume / fragrance / cosmetics is never flagged."""
    if STAFF.search(email or "") or OWN_STAFF_NAMES.search(person or "") or OWN_STAFF_NAMES.search(company or ""):
        return "own", "own staff or the owner's own address"
    text = f"{company or ''} {domain_words(email)}"
    if PERFUME_NAME.search(text):
        return "perfume", ""
    for kind, pat in NOT_BUSINESS:
        m = pat.search(company or "") or pat.search(domain_words(email))
        if m:
            return "not_perfume", f'{kind}: "{m.group(0).strip()}"'
    return "perfume", ""


def country_of(card: dict) -> str | None:
    m = re.search(r"\(([A-Z]{2})\)", str(card.get("country") or card.get("where") or ""))
    return m.group(1) if m else (card.get("country") or None)


def finish(linked: list[dict], create: list[dict], shared: list[dict]) -> dict:
    cards, left_out, records, assign, no_company = [], [], [], [], []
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
        assign[i]["evidence"].append({"card_id": r["card_id"], "found_by": r.get("found_by"), "line": r.get("evidence_line"), "company_from": r.get("company_from")})
    for row in shared:
        names = {(c.get("company") or "").strip().lower() for c in row.get("companies", [])}
        row["owner_known_group"] = next((note for group, note in KNOWN_GROUPS if group <= names), None)
    return {"cards": cards, "create": {"records": records, "assign_after_create": assign}, "no_company": no_company, "not_perfume": left_out, "shared": shared}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", default=os.path.expanduser("~/Downloads/_claude-work/applists"))
    a = ap.parse_args(argv)
    load = lambda n: json.load(open(os.path.join(a.dir, n), encoding="utf-8"))
    dump = lambda n, d: json.dump(d, open(os.path.join(a.dir, n), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    raw = load("164-2-create.json")
    if isinstance(raw, list):              # the search's flat list: keep it as -raw, the import shape takes its name
        dump("164-2-create-raw.json", raw)
    raw = load("164-2-create-raw.json")
    out = finish(load("164-2-linked.json"), raw, load("164-2-shared-numbers.json"))
    dump("164-2-cards.json", out["cards"])
    dump("164-2-create.json", out["create"])
    dump("164-2-create-no-company.json", out["no_company"])
    dump("164-2-not-perfume.json", out["not_perfume"])
    dump("164-2-shared-numbers.json", out["shared"])
    print(json.dumps({"linked_rule5": len(out["cards"]), "create_companies": len(out["create"]["records"]),
                      "create_cards": sum(len(x["card_ids"]) for x in out["create"]["assign_after_create"]),
                      "no_company_name": len(out["no_company"]), "not_perfume": len(out["not_perfume"]), "shared": len(out["shared"])}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
