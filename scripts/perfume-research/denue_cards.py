#!/usr/bin/env python3
"""denue_cards.py — the owner's unassigned Mexican phone cards against DENUE, by phone number, nationwide (ROUND 150.1).

Owner 12-13: "search everywhere for the telephone numbers from my contacts app, those that are not assigned to companies."
DENUE (INEGI) prints a phone for most establishments, so it can answer a Mexican number directly. This job reads the bulk
files denue_lane.py downloads (all 32 states) and matches on ONE key only: the last 10 digits of the phone. No name is
ever used to find a record.

  1. CARDS   audit-view.json rows of kind "phone_card" with no company. A number is tried when it is written +52, or is a
             bare 10-digit number whose first 2-3 digits are a Mexican area code (LADA table of denue_lane.py). A bare
             number is flagged no_country_code: the same digits can be a US number.
  2. MATCH   one establishment on the number -> "card belongs to <trade name / legal name>".
             several establishments (a group's switchboard) -> all listed; the proposal is the one whose name shares a
             word with the card's name, else "several — lead decides".
  3. PEOPLE  the phones of people on Mexican companies that have no address: a phone match gives the establishment's
             address, as a row for the judge. A record under another name than the company is flagged to hold.

It sends nothing and writes nothing to production. Evidence = the saved DENUE record, under evidence/card-<id>/ or
evidence/<company id>/.

Usage:
  python3 -I scripts/perfume-research/denue_cards.py --download     # the 32 state files, once
  python3 -I scripts/perfume-research/denue_cards.py --emit         # 150-1-cards.json, 150-1.json, numbers, payload
"""
import argparse, collections, glob, json, os, re, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import denue_lane as dl  # noqa: E402
from runners.base import Rules  # noqa: E402

APPL = dl.APPL
ROUND = "150-1"
ALL_STATES = sorted(dl.STATES)
# What the owner wants to see at a glance: is the number a perfume shop, a carrier, a customs broker ...
GROUPS = [
    ("perfume / cosmetics", r"perfumer|cosm[eé]tic"),
    ("pharmacy", r"farmac"),
    ("beauty salon", r"belleza|peluquer"),
    ("customs broker / forwarding", r"aduanal|intermediaci[oó]n de comercio|agencias de carga|servicios de intermediaci[oó]n para el transporte"),
    ("transport", r"transporte|autotransporte|mensajer|paqueter|mudanza|gr[uú]as"),
    ("department / variety / gift store", r"departamental|supermercado|minis[uú]per|regalo|abarrotes|bisuter|joyer"),
    ("clothing / shoes", r"ropa|calzado|zapat"),
    ("other retail", r"comercio al por menor"),
    ("wholesale", r"comercio al por mayor"),
    ("restaurant / hotel", r"restaurante|alimentos|hotel|bares|cafeter"),
    ("health", r"consultorio|m[eé]dic|hospital|dental|laboratorio"),
    ("bank / finance / insurance", r"banca|financier|seguros|cr[eé]dito|cambio"),
    ("government / school / association", r"administraci[oó]n p[uú]blica|escuela|educaci|asociaci"),
    ("manufacturing", r"fabricaci|elaboraci|industria|maquinado|confecci"),
]


def group_of(activity: str) -> str:
    return next((g for g, pat in GROUPS if re.search(pat, activity or "", re.I)), "other services")


def mx_number(p) -> dict | None:
    """{"last10", "no_country_code"} when the number is tried, else None. +1 and other country codes are never tried."""
    raw, d = str(p or "").strip(), dl.digits(p)
    if dl.is_mx_phone(raw):
        n = d[-10:]
        return {"last10": n, "no_country_code": False} if len(n) == 10 else None
    if re.match(r"^\s*\(?\s*(\+|00)", raw):
        return None                      # another country's code is written
    if len(d) == 10 and (d[:2] in dl.LADA or d[:3] in dl.LADA):
        return {"last10": d, "no_country_code": True}
    return None


def cards_of(view: list[dict]) -> list[dict]:
    """Step 1. Unassigned phone cards with at least one Mexican number; each number once."""
    out = []
    for r in view:
        if r.get("kind") != "phone_card" or r.get("company_id"):
            continue
        nums, seen = [], set()
        for p in r.get("phones") or []:
            m = mx_number(p)
            if m and m["last10"] not in seen:
                seen.add(m["last10"]); nums.append({**m, "printed": p})
        if nums:
            out.append({"id": r["id"], "name": r.get("name"), "numbers": nums})
    return out


def people_of(view: list[dict], companies: list[dict]) -> list[dict]:
    """Step 3. Mexican companies with a blank address and the phones of their people."""
    blank = {c["id"]: c for c in dl.select(companies) if "country" in c["_why"] and not (c.get("address") or "").strip()}
    by: dict = collections.defaultdict(list)
    for r in view:
        if r.get("kind") == "person" and r.get("company_id") in blank:
            for p in r.get("phones") or []:
                n = dl.last10(p)
                if n and not re.match(r"^\s*\(?\s*(\+|00)\s*(?!52\b)\d", str(p)):
                    by[r["company_id"]].append({"last10": n, "printed": p, "person": r.get("name")})
    return [{**blank[cid], "_people_phones": v} for cid, v in by.items()]


def scan(wanted: set[str], codes: list[str], reader=dl.records, log=print) -> dict:
    """One pass over the state files: the records whose phone is wanted, and how many phones DENUE prints."""
    hits: dict = collections.defaultdict(list)
    phones, records = set(), 0
    for code in codes:
        n = 0
        for r in reader(code):
            n += 1
            t = dl.last10(r.get("TELEFONO"))
            if not t:
                continue
            phones.add(t)
            if t in wanted:
                hits[t].append({"rec": {k: r.get(k, "") for k in dl.FIELDS}, "state_file": r.get("_FILE", code), "state": code})
        records += n
        log(f"read {code}: {n} records")
    return {"hits": hits, "records": records, "phones": len(phones)}


def words(v) -> set[str]:
    return {w for w in dl.plain(v).split() if len(w) >= 3 and w not in dl.SMALL}


def establishments(found: list[dict]) -> list[dict]:
    """One entry per DENUE establishment (the same record is never counted twice)."""
    seen, out = set(), []
    for f in found:
        if f["rec"]["ID"] not in seen:
            seen.add(f["rec"]["ID"]); out.append(f)
    return out


def proposal(card_name, ests: list[dict]) -> dict:
    """Step 2. The rule for one number."""
    label = lambda r: r["NOM_ESTAB"] if not r["RAZ_SOCIAL"] or dl.plain(r["RAZ_SOCIAL"]) == dl.plain(r["NOM_ESTAB"]) else f"{r['NOM_ESTAB']} / {r['RAZ_SOCIAL']}"
    if not ests:
        return {"outcome": "none", "proposal": "no DENUE establishment prints this number"}
    if len(ests) == 1:
        return {"outcome": "one", "proposal": f"card belongs to {label(ests[0]['rec'])}", "pick": ests[0]["rec"]["ID"]}
    mine = words(card_name)
    named = [e for e in ests if mine and mine & (words(e["rec"]["NOM_ESTAB"]) | words(e["rec"]["RAZ_SOCIAL"]))]
    if len(named) == 1:
        return {"outcome": "several", "proposal": f"card belongs to {label(named[0]['rec'])} (shares a word with the card name; {len(ests)} establishments print this number)", "pick": named[0]["rec"]["ID"]}
    legal = {dl.cheap_key(e["rec"]["RAZ_SOCIAL"]) for e in ests if e["rec"]["RAZ_SOCIAL"]}
    same_owner = f" — all under the legal name {ests[0]['rec']['RAZ_SOCIAL']}" if len(legal) == 1 and all(e["rec"]["RAZ_SOCIAL"] for e in ests) else ""
    return {"outcome": "several", "proposal": f"several — lead decides ({len(ests)} establishments print this number{same_owner})", "pick": None}


def record_view(e: dict, evidence: str) -> dict:
    r = e["rec"]
    return {"denue_id": r["ID"], "trade_name": r["NOM_ESTAB"], "legal_name": r["RAZ_SOCIAL"], "activity": r["NOMBRE_ACT"], "activity_group": group_of(r["NOMBRE_ACT"]),
            "street": dl.street_of(r), "colonia": " ".join(v for v in (r["TIPO_ASENT"], r["NOMB_ASENT"]) if v), "municipality": r["MUNICIPIO"], "state": r["ENTIDAD"],
            "postal_code": r["COD_POSTAL"], "phone": r["TELEFONO"], "email": r["CORREOELEC"], "website": r["WWW"], "evidence_file": evidence}


def card_rows(cards: list[dict], hits: dict, save=dl.save_evidence, keep: int = 12) -> list[dict]:
    """One row per card and number tried."""
    rows = []
    for c in cards:
        for n in c["numbers"]:
            ests = establishments(hits.get(n["last10"], []))
            p = proposal(c["name"], ests)
            recs = [record_view(e, os.path.relpath(save(f"card-{c['id']}", {"record": e["rec"], "state_file": e["state_file"]}), dl.EVID)) for e in ests[:keep]]
            rows.append({"card_id": c["id"], "card_name": c["name"], "card_phone": n["printed"], "last10": n["last10"], "no_country_code": n["no_country_code"],
                         "outcome": p["outcome"], "proposal": p["proposal"], "picked_denue_id": p.get("pick"), "establishments": len(ests),
                         # the number is the only key; this says whether the card's own name also points at the record (a number can be passed on)
                         "card_name_shares_a_word": bool(words(c["name"]) & {w for e in ests for w in words(e["rec"]["NOM_ESTAB"]) | words(e["rec"]["RAZ_SOCIAL"])}),
                         "denue": recs,
                         **({"not_listed": len(ests) - keep} if len(ests) > keep else {})})
    return rows


def company_rows(companies: list[dict], hits: dict, rules) -> tuple[list[dict], list[dict]]:
    """Step 3. (judge rows, ledger candidates). One establishment on a person's phone -> its address; several -> a note, nothing proposed."""
    rows, cands = [], []
    for c in companies:
        ests, via = [], {}
        for ph in c["_people_phones"]:
            for e in establishments(hits.get(ph["last10"], [])):
                if e["rec"]["ID"] not in via:
                    via[e["rec"]["ID"]] = ph; ests.append(e)
        if not ests:
            continue
        if len(ests) > 1:
            close = [e for e in ests if dl.name_close(c["name"], e["rec"])]
            if len(close) != 1:
                rows.append({"key": f"{c['id']}:denue-people-phone", "company_id": c["id"], "name": c["name"], "status": "ambiguous", "queries": ["registry: DENUE (INEGI) bulk files, by a person's phone"],
                             "urls_opened": [dl.BULK.format(code=ests[0]["state_file"])],
                             "notes": [{"field": "other", "value": f"{len(ests)} DENUE establishments print a phone of a person on file", "evidence_file": "", "why": "several records, no single one under the company's name: nothing proposed"}]})
                continue
            ests = close
        e = ests[0]; ph = via[e["rec"]["ID"]]
        d = {"record": e["rec"], "state_file": e["state_file"], "key": f"phone of a person on file ({ph['printed']})", "name_same": dl.name_close(c["name"], e["rec"]),
             "place_same": not dl.plain(c.get("city")) or dl.plain(c.get("city")) in (dl.plain(e["rec"]["MUNICIPIO"]), dl.plain(e["rec"]["LOCALIDAD"]))}
        ev = dl.save_evidence(c["id"], d)
        row = dl.row_of(c, d, os.path.relpath(ev, dl.EVID))
        row["key"] = f"{c['id']}:denue-people-phone"
        cands += dl.payload_of(c, d, row, ev, rules)
        row.pop("_address", None); rows.append(row)
    return rows, cands


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--view", default=os.path.join(APPL, "audit-view.json")); ap.add_argument("--export", default=os.path.join(APPL, "146-2-companies-records.json"))
    ap.add_argument("--download", action="store_true"); ap.add_argument("--emit", action="store_true")
    a = ap.parse_args(argv)
    if a.download:
        dl.download(ALL_STATES)
    if a.emit:
        view = json.load(open(a.view)); view = view if isinstance(view, list) else next(v for v in view.values() if isinstance(v, list))
        data = json.load(open(a.export)); data = data if isinstance(data, list) else data.get("rows", [])
        cards, companies = cards_of(view), people_of(view, data)
        have = [c for c in ALL_STATES if dl.whole(c)]
        wanted = {n["last10"] for c in cards for n in c["numbers"]} | {p["last10"] for c in companies for p in c["_people_phones"]}
        found = scan(wanted, have)
        rows = card_rows(cards, found["hits"])
        json.dump(rows, open(os.path.join(APPL, f"{ROUND}-cards.json"), "w"), indent=1, ensure_ascii=False)
        crow, cands = company_rows(companies, found["hits"], Rules())
        json.dump(crow, open(os.path.join(APPL, f"{ROUND}.json"), "w"), indent=1, ensure_ascii=False)
        # a card is counted once, by its best number: one establishment, else several, else none
        best: dict = {}
        for r in rows:
            rank = {"one": 0, "several": 1, "none": 2}[r["outcome"]]
            if r["card_id"] not in best or rank < best[r["card_id"]][0]:
                best[r["card_id"]] = (rank, r)
        picked = [r for _, r in best.values()]
        first = lambda r: next((x for x in r["denue"] if x["denue_id"] == r["picked_denue_id"]), r["denue"][0]) if r["denue"] else None
        matched = [r for r in picked if r["outcome"] != "none"]
        blocked = json.load(open(os.path.join(dl.DATA, "blocked.json"))) if os.path.exists(os.path.join(dl.DATA, "blocked.json")) else {}
        numbers = {"denue_states_indexed": len(have), "denue_states_missing": [c for c in ALL_STATES if c not in have], "denue_blocked": blocked,
                   "denue_records": found["records"], "denue_phones_indexed": found["phones"],
                   "unassigned_cards": sum(1 for r in view if r.get("kind") == "phone_card" and not r.get("company_id")),
                   "mx_cards_tried": len(cards), "mx_numbers_tried": len(rows), "cards_with_no_country_code": sum(1 for c in cards if all(n["no_country_code"] for n in c["numbers"])),
                   "one_establishment": sum(1 for r in picked if r["outcome"] == "one"), "several_establishments": sum(1 for r in picked if r["outcome"] == "several"),
                   "several_with_a_pick": sum(1 for r in picked if r["outcome"] == "several" and r["picked_denue_id"]), "no_match": sum(1 for r in picked if r["outcome"] == "none"),
                   "matched_by_state": dict(collections.Counter(first(r)["state"] for r in matched).most_common()),
                   "matched_by_activity_group": dict(collections.Counter(first(r)["activity_group"] for r in matched).most_common()),
                   "matched_by_activity_class": dict(collections.Counter(first(r)["activity"] for r in matched).most_common()),
                   "matched_on_a_number_with_no_country_code": sum(1 for r in matched if r["no_country_code"]),
                   "matched_and_card_name_shares_a_word": sum(1 for r in matched if r["card_name_shares_a_word"]),
                   "companies_no_address_with_people_phones": len(companies), "company_people_phone_matches": sum(1 for r in crow if r["status"] == "data"),
                   "company_people_phone_ambiguous": sum(1 for r in crow if r["status"] == "ambiguous"),
                   "company_addresses": sum(1 for r in crow if r.get("address")), "company_addresses_as_notes": sum(1 for r in crow if any(n["field"] == "address" for n in r.get("notes", []))),
                   "company_name_differs_hold": sum(1 for r in crow if r.get("name_differs"))}
        json.dump(numbers, open(os.path.join(APPL, f"{ROUND}-numbers.json"), "w"), indent=1, ensure_ascii=False)
        out = os.path.join(APPL, f"{ROUND}-payload"); os.makedirs(out, exist_ok=True)
        for old in glob.glob(os.path.join(out, "*.json")):
            os.remove(old)
        json.dump({"candidates": cands}, open(os.path.join(out, "candidates-001.json"), "w"), ensure_ascii=False)
        json.dump({"round": "150.1", "send_in_this_order": [{"file": "candidates-001.json", "method": "POST", "path": "/api/v1/perfume/research/candidates", "rows": len(cands)}],
                   "note": "company rows only (item 4). A phone card is not a company: its proposals are in 150-1-cards.json for the lead to assign by hand."},
                  open(os.path.join(out, "manifest.json"), "w"), indent=1)
        print(json.dumps({k: v for k, v in numbers.items() if k != "matched_by_activity_class"}, indent=1, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
