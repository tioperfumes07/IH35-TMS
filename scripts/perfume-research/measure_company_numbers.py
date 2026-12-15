"""ROUND 172.3 — people who carry their company's main or other number, from an engine export ({companies, people}).

  carry      — a live person whose phones hold a number equal (last 10 digits) to the company's phone or other_phones;
  unlabelled — of those copies, the ones without a phone_labels entry (needs an export that carries phone_labels;
               without it, every copy counts as unlabelled).
Prints one JSON line: people, companies, copies, unlabelled, people_rows, phones_stored. Read-only; writes nothing.
Run: python3 -I scripts/perfume-research/measure_company_numbers.py EXPORT.json
"""
import json
import re
import sys


def key10(p):
    d = re.sub(r"\D", "", p or "")
    return d[-10:] if len(d) >= 10 else None


def measure(export):
    co_keys = {}
    for c in export.get("companies", []):
        ks = {key10(x) for x in [c.get("phone"), *(c.get("other_phones") or [])]}
        ks.discard(None)
        if ks:
            co_keys[c["id"]] = ks
    people = companies = copies = unlabelled = phones = 0
    hit_companies = set()
    for person in export.get("people", []):
        nums = person.get("phones") or []
        phones += len(nums)
        ks = co_keys.get(person.get("company_id"), set())
        labels = person.get("phone_labels") or {}
        mine = [k for k in {key10(n) for n in nums} if k and k in ks]
        if mine:
            people += 1
            hit_companies.add(person["company_id"])
            copies += len(mine)
            unlabelled += sum(1 for k in mine if (labels.get(k) or {}).get("label") != "company main")
    return {"people": people, "companies": len(hit_companies), "copies": copies, "unlabelled": unlabelled,
            "people_rows": len(export.get("people", [])), "phones_stored": phones,
            "has_labels": any("phone_labels" in p for p in export.get("people", []))}


if __name__ == "__main__":
    with open(sys.argv[1], encoding="utf-8") as f:
        print(json.dumps(measure(json.load(f))))
