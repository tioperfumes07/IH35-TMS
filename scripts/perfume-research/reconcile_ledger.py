#!/usr/bin/env python3
"""reconcile_ledger.py — the ledger follows what was written (ROUND 147.1).

When a found value is written to a profile by hand (the Owner tab, an apply script), its "queued" candidate stays in the
queue and the owner is asked a question that is already answered. This job reads the queue and the profiles and writes a
decide file. It sends nothing: the lead posts the file. Decision fields only — a ledger row is never deleted or rewritten.

  A queued candidate is APPLIED (ledger only) when
    - company field (phone, address, city, state, country, website, facebook, instagram, linkedin, company_name):
      the value now equals the value on file — sameFieldValue() of contact-match.rules.ts; a phone also against other_phones;
    - person_name: a person with that name (nameKey() of the rules module) is now on the company;
    - person_title ("Name — Title"): that person is on the company with that title.
  A queued candidate is REJECTED when its company is merged (the survivor id is named) or archived.
  Anything else stays queued and is not in the decide file.

A person row can only be judged with the company's people on file. Companies whose people are missing or out of date in
the people file are listed in "people_needed" so the lead can export them again; their person rows stay queued.

Usage:
  python3 -I scripts/perfume-research/reconcile_ledger.py <queue.json> <companies-records.json> <people.json>[,<people2.json>] <decide-out.json> [--date YYYY-MM-DD]
"""
import collections, datetime, json, os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from runners.base import Rules  # noqa: E402

FIELD_OF = {"phone": "phone", "address": "address", "city": "city", "state": "state", "country": "country", "website": "website",
            "facebook": "facebook", "instagram": "instagram", "linkedin": "linkedin", "company_name": "name"}
PLACEHOLDER = ("", "not verified")


def blank(v) -> bool:
    return str(v or "").strip().lower() in PLACEHOLDER


def split_title(value: str) -> tuple[str, str]:
    cut = value.find(" — ")
    return (value.strip(), "") if cut < 0 else (value[:cut].strip(), value[cut + 3:].strip())


def rows_of(data) -> list[dict]:
    """A list, or the first list inside an export object ({"candidates": [...]}, {"rows": [...]})."""
    if isinstance(data, list):
        return data
    return next((v for v in data.values() if isinstance(v, list)), [])


def load_people(paths: list[str]) -> dict:
    """company id -> {"people": [...], "merged": survivor id or None, "archived": bool}. A later file wins."""
    out: dict = {}
    for p in paths:
        if p and os.path.exists(p):
            out.update({k.lower(): v for k, v in json.load(open(p)).items()})
    return out


def gone(company: dict | None, extra: dict | None) -> tuple[str, str] | None:
    """("rejected", reason) when the company is merged or archived."""
    survivor = (company or {}).get("merged_into_id") or (extra or {}).get("merged")
    if survivor:
        return "rejected", f"company merged into {survivor}"
    if (company or {}).get("archived_at") or (extra or {}).get("archived"):
        return "rejected", "company archived"
    return None


def people_known(company: dict | None, extra: dict | None) -> bool:
    """The people file can judge this company: it lists as many named people as the profile export counts."""
    if company is not None and (company.get("named_people_count") or 0) == 0 and (company.get("people_count") or 0) == 0:
        return True   # nobody on file: no person row can be "already written"
    if extra is None:
        return False
    named = sum(1 for p in extra.get("people") or [] if not blank(p.get("name")))
    return company is None or named >= (company.get("named_people_count") or 0)


def reconcile(queue: list[dict], companies: dict, people: dict, rules, date: str) -> dict:
    """Returns {"decide": [...], "numbers": {...}, "people_needed": [...], "company_missing": [...]}."""
    done = f"written by the lead {date}; ledger reconciled"
    ops, plan = [], []           # plan: (row, kind of check, slice of ops)
    decide, needed, missing = [], collections.OrderedDict(), collections.OrderedDict()
    for r in queue:
        if (r.get("decision") or "queued") != "queued":
            continue
        cid = (r.get("company_id") or "").lower()
        co, ex = companies.get(cid), people.get(cid)
        if co is None and ex is None:
            missing[cid] = r.get("company"); continue
        g = gone(co, ex)
        if g:
            decide.append({"id": r["id"], "decision": g[0], "reason": g[1]}); continue
        kind, value = r["kind"], r.get("value") or ""
        if kind in FIELD_OF:
            if co is None and kind != "linkedin":
                missing[cid] = r.get("company"); continue
            src = ex if kind == "linkedin" else co
            on_file = [(src or {}).get(FIELD_OF[kind])] + (list((co or {}).get("other_phones") or []) + list((ex or {}).get("other_phones") or []) if kind == "phone" else [])
            on_file = [v for v in on_file if not blank(v)]
            start = len(ops)
            compare_as = "city" if kind == "company_name" else kind   # a name is compared as plain text: case, spacing and punctuation aside
            ops += [{"fn": "sameFieldValue", "args": [compare_as, value, v]} for v in on_file]
            plan.append((r, "any", start, len(ops)))
        elif kind in ("person_name", "person_title"):
            if not people_known(co, ex):
                needed[cid] = r.get("company"); continue
            name, title = split_title(value) if kind == "person_title" else (value.strip(), "")
            folk = [p for p in (ex or {}).get("people") or [] if not blank(p.get("name"))]
            start = len(ops)
            ops.append({"fn": "nameKey", "args": [name]})
            for p in folk:
                ops.append({"fn": "nameKey", "args": [p.get("name")]})
                ops.append({"fn": "sameFieldValue", "args": ["city", title, p.get("title")]})   # plain text compare (case, spacing, punctuation)
            plan.append((r, kind, start, len(ops)))
    res = rules.many(ops)
    for r, how, a, b in plan:
        got = res[a:b]
        if how == "any":
            hit = any(got)
        else:
            mine, rest = got[0] if got else "", got[1:]
            pairs = [(rest[i], rest[i + 1]) for i in range(0, len(rest), 2)]
            hit = bool(mine) and any(k == mine and (how == "person_name" or same) for k, same in pairs)
        if hit:
            decide.append({"id": r["id"], "decision": "applied", "reason": done, "ledger_only": True})
    queued = sum(1 for r in queue if (r.get("decision") or "queued") == "queued")
    applied = sum(1 for d in decide if d["decision"] == "applied"); rejected = len(decide) - applied
    kinds = {r["id"]: r["kind"] for r in queue}
    return {"decide": decide,
            "numbers": {"queue_before": queued, "queue_after": queued - len(decide), "applied": applied, "rejected": rejected,
                        "applied_by_kind": dict(collections.Counter(kinds[d["id"]] for d in decide if d["decision"] == "applied").most_common()),
                        "rejected_by_reason": dict(collections.Counter(d["reason"].split(" into ")[0] for d in decide if d["decision"] == "rejected")),
                        "person_rows_not_judged": sum(1 for r in queue if (r.get("company_id") or "").lower() in needed and r["kind"] in ("person_name", "person_title")),
                        "rows_company_not_in_export": sum(1 for r in queue if (r.get("company_id") or "").lower() in missing)},
            "people_needed": [{"company_id": k, "company": v} for k, v in needed.items()],
            "company_missing": [{"company_id": k, "company": v} for k, v in missing.items()]}


def main(argv=None) -> int:
    a = list(sys.argv[1:] if argv is None else argv)
    date = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d")
    if "--date" in a:
        i = a.index("--date"); date = a[i + 1]; del a[i:i + 2]
    if len(a) != 4:
        print(__doc__); return 2
    queue_path, records_path, people_paths, out = a
    companies = {c["id"].lower(): c for c in rows_of(json.load(open(records_path)))}
    result = reconcile(rows_of(json.load(open(queue_path))), companies, load_people(people_paths.split(",")), Rules(), date)
    json.dump(result["decide"], open(out, "w"), indent=1, ensure_ascii=False)
    side = out[:-5] if out.endswith(".json") else out
    json.dump({k: result[k] for k in ("numbers", "people_needed", "company_missing")}, open(side.replace("-decide", "") + "-numbers.json", "w"), indent=1, ensure_ascii=False)
    print(json.dumps(result["numbers"], ensure_ascii=False))
    print(f"people_needed={len(result['people_needed'])} company_missing={len(result['company_missing'])}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
