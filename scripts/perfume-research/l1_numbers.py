#!/usr/bin/env python3
"""L1 — the four numbers every lane reports (contact research law): mailable before / after, complete profiles before / after.

From an engine export ({companies, people}, GET /research/engine/export paged), read only:
  mailable  a live company whose name is not an email address and that has at least one email on a live person
            (the owner baseline's READY + EMAIL, NO NAMED PERSON: a business he can send a price list to)
  complete  a live company with a phone (phone or other_phones), an address, a website and a named person (a person whose name
            is not blank and not an email) — the final_status.py COMPLETE rule
  python3 -I scripts/perfume-research/l1_numbers.py BEFORE.json [AFTER.json]
"""
import json
import sys


def numbers(export: dict) -> dict:
    people = {}
    for p in export.get("people", []):
        people.setdefault(p["company_id"], []).append(p)
    mailable = complete = legal = 0
    for c in export.get("companies", []):
        ps = people.get(c["id"], [])
        named_co = "@" not in (c.get("name") or "")
        has_email = any((p.get("email") or "").strip() or any((e or "").strip() for e in p.get("other_emails") or []) for p in ps)
        named_person = any((p.get("name") or "").strip() and "@" not in p["name"] for p in ps)
        if named_co and has_email:
            mailable += 1
        if (c.get("phone") or (c.get("other_phones") or [])) and (c.get("address") or "").strip() and (c.get("website") or "").strip() and named_person:
            complete += 1
        if (c.get("legal_name") or "").strip():
            legal += 1
    return {"companies": len(export.get("companies", [])), "mailable": mailable, "complete": complete, "with_legal_name": legal}


if __name__ == "__main__":
    out = [numbers(json.load(open(f, encoding="utf-8"))) for f in sys.argv[1:]]
    if len(out) == 2:
        print(json.dumps({"before": out[0], "after": out[1], "mailable_delta": out[1]["mailable"] - out[0]["mailable"], "complete_delta": out[1]["complete"] - out[0]["complete"]}))
    else:
        print(json.dumps(out[0]))
