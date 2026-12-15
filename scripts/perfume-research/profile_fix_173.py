#!/usr/bin/env python3
"""ROUND 173.2 — profile quality on records the owner can ALREADY mail (the row file ~/Desktop/12-14-2026-TIO-MAILABLE-PROFILES-TO-FIX.csv).

  needs "real business name"  (named after an email address): the name the business itself or the owner gives it, from
      1. the display name of one of its addresses in the owner's mail (From = their own; To = the owner's label for them)
         when it carries a company word, or when it is 2+ words and not a person's name ("possible")
      2. the recipient_name column of his Mac mail export (CONTACT SOURCES/IH35-TRANSP-MAC-LEAKS.csv), same test
      3. a phone card that carries one of its addresses and has company_text
    NEVER the domain (429 of them are free mail).
  needs "named person"  : a person's full name from the display of its address in his mail, the recipient_name of his Mac
      export, or the phone card's own name for that address. Written on the person row that already holds that address;
      never a second row for a person who exists (same name on the company already -> skipped).
Every value is saved as the line it came from (evidence/<company_id>/NN-owner-mail-*.txt) and judged by check_evidence.py.
Writes 173-2-bNN.json in batches of 25.

  python3 scripts/perfume-research/profile_fix_173.py --export <live export> --mail-index /tmp/<copy>/'Envelope Index'
"""
from __future__ import annotations

import argparse
import collections
import csv
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import mail_signatures as ms  # noqa: E402
from harvest_emails import EMAIL, mail_addresses  # noqa: E402
from corr_match import TRUCKING  # noqa: E402
from harvest_names import is_person, tidy  # noqa: E402
from research_law import name_from_address  # noqa: E402  L2
from mail_display_names import open_read_only  # noqa: E402

OWN = re.compile(r"t[ií]o\s*-?perfum|tiopmx|grandlux|eurolux|ih-?35|usmca|jorge\s+(pablo\s+)?mu[nñ]oz", re.I)
NOT_A_NAME = re.compile(r"^(info|sales|ventas|admin|contact|office|compras|customer|service|support|accounting|team|hello|orders?)\b", re.I)


def addresses(text: str) -> list[str]:
    return [e.lower() for e in EMAIL.findall(text or "")]


def classify(name: str) -> str:
    """'business' | 'person' | 'unclear' | '' for a display / recipient / card name."""
    n = tidy(name or "")
    if not n or "@" in n or OWN.search(n) or NOT_A_NAME.match(n) or len(n) < 3:
        return ""
    if ms.COMPANY.search(n) or ms.LEGAL_FORM.search(n):
        return "business"
    if is_person(n):
        return "person"
    return "unclear" if len(n.split()) >= 2 else ""


def main(argv=None) -> int:
    home = os.path.expanduser("~/Downloads/_claude-work/applists")
    ap = argparse.ArgumentParser()
    ap.add_argument("--rows", default=os.path.expanduser("~/Desktop/12-14-2026-TIO-MAILABLE-PROFILES-TO-FIX.csv"))
    ap.add_argument("--export", required=True)
    ap.add_argument("--raw", default=os.path.expanduser("~/Desktop/CONTACT SOURCES - RAW EXPORTS AND RESEARCH/IH35-TRANSP-MAC-LEAKS.csv"))
    ap.add_argument("--cards", default=os.path.join(home, "phone-cards-suggest-after-30551.json"))
    ap.add_argument("--evidence-root", default=os.path.join(home, "evidence"))
    ap.add_argument("--out-dir", default=home)
    ap.add_argument("--size", type=int, default=25)
    ap.add_argument("--mail-index", default="")
    a = ap.parse_args(argv)
    if not a.mail_index or "Library/Mail" in os.path.realpath(a.mail_index):
        print("refused: pass --mail-index <a copy of Envelope Index in /tmp>", file=sys.stderr)
        return 2
    rows = list(csv.DictReader(open(a.rows, encoding="utf-8-sig")))
    export = json.load(open(a.export, encoding="utf-8"))
    people = collections.defaultdict(list)
    for p in export["people"]:
        people[p.get("company_id")].append(p)

    # name sources per address: [(kind, name, date, evidence line, note)]
    src = collections.defaultdict(list)
    con = open_read_only(a.mail_index)
    try:
        last = mail_addresses(con)
    finally:
        con.close()
    for e, (d, sent, k, way) in last.items():
        if d and "@" not in d:
            date = ms.day(sent) if sent else "undated"
            src[e].append((way, d.strip(), date, f"{'From' if way == 'From' else 'To'}: {d.strip()} <{e}>  ({k} message(s), last {date})",
                           "the display name of this address in the owner's mail" + (" (their own From line)" if way == "From" else " (the owner's To line)")))
    for r in csv.DictReader(open(a.raw, encoding="utf-8", errors="ignore")):
        e, nm = (r.get("recipient") or "").lower().strip(), (r.get("recipient_name") or "").strip()
        if e and nm and "@" not in nm:
            src[e].append(("mac-export", nm, (r.get("date_utc") or "")[:10] or "undated",
                           f"{r.get('date_utc')} | from {r.get('sender')} | subject: {(r.get('subject') or '')[:80]} | to {nm} <{e}>",
                           "the recipient name of this address in the owner's Mac mail export"))
    cards = json.load(open(a.cards, encoding="utf-8"))
    cards = cards if isinstance(cards, list) else cards.get("cards", [])
    for c in cards:
        for e in addresses(json.dumps(c.get("emails") or [])):
            line = f"phone card {c.get('id')}: name {c.get('name') or ''} | company {c.get('company_text') or ''} | {e} | phones {', '.join(c.get('phones') or [])}"
            if (c.get("company_text") or "").strip():
                src[e].append(("card-company", c["company_text"].strip(), "undated", line, "the company_text of the owner's phone card that holds this address"))
            if (c.get("name") or "").strip():
                src[e].append(("card-name", c["name"].strip(), "undated", line, "the name on the owner's phone card that holds this address"))

    cache, out, n = {}, [], collections.Counter()
    order = {"From": 0, "card-company": 1, "To": 2, "mac-export": 3, "card-name": 4}
    for r in rows:
        cid, need = r["company_id"], r["needs"]
        emails = addresses(r["emails"])
        row = {"company_id": cid, "name": r["current_name"], "needs": need, "list": r["list"], "source_type": "owner_mail",
               "queries": ["display name on his mail", "recipient name in his Mac export", "phone card"], "urls_opened": [], "status": "none"}
        hits = sorted(((order.get(h[0], 9), e, h) for e in emails for h in src.get(e, ())), key=lambda x: x[0])
        n[f"need_{need}"] += 1
        if TRUCKING.search(r["current_name"]) or any(TRUCKING.search(e.split("@")[1]) for e in emails):
            out.append({**row, "notes": ["freight / logistics: not a perfume prospect, left for the owner"], "scope": "out"})
            n["out_of_scope_freight"] += 1
            continue
        if need == "real business name":
            for _, e, (kind, nm, date, line, note) in hits:
                cl = classify(nm)
                if kind == "card-name" or cl not in ("business", "unclear"):
                    continue
                if tidy(nm).lower() in {x.lower() for x in emails} or name_from_address(nm, emails):
                    continue
                ev = ms.save_evidence(a.evidence_root, cid, e, {"sig": [line], "date": date}, cache, note=note)
                row.update(company_name_found=tidy(nm), company_name_evidence=ev, company_name_how=note, status="data",
                           confidence="certain" if cl == "business" else "possible: a name that is not a person's but carries no company word")
                n[f"biz_{cl}_{kind}"] += 1
                break
            if not row.get("company_name_found"):
                n["biz_no_business_name_in_his_mail"] += 1
        if True:
            have = {(p.get("name") or "").strip().lower() for p in people.get(cid, [])}
            for _, e, (kind, nm, date, line, note) in hits:
                nm2 = tidy(nm)
                if kind == "card-company" or classify(nm2) != "person" or len(nm2.split()) < 2 or name_from_address(nm2, emails):
                    continue
                if nm2.lower() in have or nm2.lower() == (row.get("company_name_found") or "").lower():
                    n["person_already_on_company"] += 1
                    break
                ev = ms.save_evidence(a.evidence_root, cid, e, {"sig": [line], "date": date}, cache, note=note)
                row.update(people=[{"name": nm2, "email": e, "evidence_file": ev, "how": note, "confidence": "certain"}], status="data")
                n[f"person_{'on_email_named' if need == 'real business name' else 'on_no_person'}_{kind}"] += 1
                break
        out.append(row)
    for i in range(0, len(out), a.size):
        json.dump(out[i:i + a.size], open(os.path.join(a.out_dir, f"173-2-b{i // a.size + 1:02d}.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    n["batches"] = (len(out) + a.size - 1) // a.size
    print(json.dumps(dict(n), ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
