#!/usr/bin/env python3
"""CONTACT MATCH ENGINE — link the owner's phone cards to companies by the card NAME (ROUND 159.2).

The rule is linkCardByName in apps/backend/src/perfume/contact-match.rules.ts (called through rules_bridge.ts, never
re-implemented here): tier 1 = a company word (4+ letters, not generic) AND a word of a person on that company; tier 2
(queue, never automatic) = the company word only, with exactly one live company carrying it.

People on a company come from the app's contacts export and from the names its senders use in the owner's mail.
It writes a proposal file only; nothing is assigned from here.

  python3 scripts/perfume-research/card_links.py --cards <cards.json> [...] --records <export.json> --contacts <contacts-view.json> [--senders <151-1-senders.json>] --out <159-2-cards.json>
"""
from __future__ import annotations

import argparse
import collections
import json
import os
import subprocess
import sys

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))


def rows_of(path: str) -> list[dict]:
    d = json.load(open(path, encoding="utf-8"))
    return d if isinstance(d, list) else next((v for v in d.values() if isinstance(v, list)), [])


def companies_of(records: list[dict], contacts: list[dict], senders: dict | None) -> list[dict]:
    """Live companies (not merged, not archived, not named by an email) with the names of their people."""
    people = collections.defaultdict(set)
    for r in contacts:
        if r.get("kind") == "person" and r.get("company_id") and r.get("name"):
            people[r["company_id"]].add(r["name"])
    for c in (senders or {}).get("companies", []):
        for name in c.get("names_used") or []:
            people[c["company_id"]].add(name)
    return [{"id": r["id"], "name": r["name"], "people": sorted(people.get(r["id"], ()))} for r in records
            if r.get("name") and not r.get("merged_into_id") and not r.get("archived_at") and not r.get("name_is_email")]


def unassigned(paths: list[str]) -> list[dict]:
    out, seen = [], set()
    for p in paths:
        for c in rows_of(p):
            cid = c.get("id") or c.get("card_id")
            if cid in seen or c.get("assigned_company_id") or c.get("archived_at") or c.get("company_id") or (c.get("kind") not in (None, "phone_card")):
                continue
            seen.add(cid)
            out.append({"id": cid, "name": c.get("name") or c.get("card_name") or "", "phones": c.get("phones") or []})
    return out


def link(cards: list[dict], companies: list[dict], bridge=None) -> list[dict]:
    bridge = bridge or (lambda ops: json.loads(subprocess.run(["npx", "tsx", "scripts/perfume-research/rules_bridge.ts"], input=json.dumps(ops), capture_output=True, text=True, cwd=REPO, check=True).stdout))
    answers = bridge([{"fn": "linkCardsByName", "args": [[c["name"] for c in cards], companies]}])[0]
    name_of = {c["id"]: c["name"] for c in companies}
    return [{"tier": a["tier"], "card_id": c["id"], "card": c["name"], "card_phone": (c["phones"] or [""])[0], "company_id": a["companyId"], "company": name_of.get(a["companyId"]),
             "company_word": a["companyWord"], "person_word": a["personWord"], "why": a["reason"]} for c, a in zip(cards, answers)]


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cards", nargs="+", required=True)
    ap.add_argument("--records", required=True)
    ap.add_argument("--contacts", required=True)
    ap.add_argument("--senders", default=None)
    ap.add_argument("--out", required=True)
    a = ap.parse_args(argv)
    companies = companies_of(rows_of(a.records), rows_of(a.contacts), json.load(open(a.senders, encoding="utf-8")) if a.senders else None)
    cards = unassigned(a.cards)
    out = link(cards, companies)
    linked = sorted((r for r in out if r["tier"]), key=lambda r: (r["tier"], r["company"] or ""))
    json.dump(linked, open(a.out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    why = collections.Counter(r["why"].split('"')[0].split(":")[0][:60] for r in out if not r["tier"])
    print(json.dumps({"cards": len(cards), "live_companies": len(companies), "tier_1": sum(r["tier"] == 1 for r in out), "tier_2": sum(r["tier"] == 2 for r in out), "not_linked": dict(why)}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
