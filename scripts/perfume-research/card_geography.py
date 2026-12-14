#!/usr/bin/env python3
"""CONTACT MATCH ENGINE — the owner's unassigned phone cards classed by the PHONE, then linked to a company (ROUND 161.2).

Owner: contacts from Europe, Asia, India, NJ, NY, Florida, California ... out of Laredo are probably work contacts; Mexico
is customers as well. The class comes from the phone only (country code, US area code, Mexican lada) — never from a name:

  A = outside the US and Mexico      B = US outside Laredo (area 956)      C = Mexico      D = Laredo 956 / Nuevo Laredo 867

For A, B and C a card is linked when one of these holds (the row says which):
  1  the tier-1 name rule (linkCardByName in the rules file);
  2  the tier-2 name rule AND the company's place on file agrees with the phone's place;
  3  the card's number is printed in a message that company sent the owner (the line is the evidence);
  4  the card name carries the full display name of a sender of a company whose place agrees with the phone's place.

It reads the Mail store read-only and writes proposal files only.

  python3 scripts/perfume-research/card_geography.py --out-dir <applists>
"""
from __future__ import annotations

import argparse
import collections
import glob
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import card_links as cl  # noqa: E402
import mail_signatures as ms  # noqa: E402
from mail_display_names import fold, open_read_only  # noqa: E402

REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
CALLING = {"7": "RU", "20": "EG", "27": "ZA", "30": "GR", "31": "NL", "32": "BE", "33": "FR", "34": "ES", "36": "HU", "39": "IT", "40": "RO", "41": "CH", "43": "AT", "44": "GB", "45": "DK",
           "46": "SE", "47": "NO", "48": "PL", "49": "DE", "51": "PE", "52": "MX", "53": "CU", "54": "AR", "55": "BR", "56": "CL", "57": "CO", "58": "VE", "60": "MY", "61": "AU", "62": "ID",
           "63": "PH", "64": "NZ", "65": "SG", "66": "TH", "81": "JP", "82": "KR", "84": "VN", "86": "CN", "90": "TR", "91": "IN", "92": "PK", "94": "LK", "351": "PT", "352": "LU", "353": "IE",
           "357": "CY", "358": "FI", "359": "BG", "370": "LT", "371": "LV", "372": "EE", "380": "UA", "381": "RS", "385": "HR", "386": "SI", "420": "CZ", "421": "SK", "502": "GT", "503": "SV",
           "504": "HN", "505": "NI", "506": "CR", "507": "PA", "591": "BO", "593": "EC", "595": "PY", "598": "UY", "852": "HK", "853": "MO", "880": "BD", "886": "TW", "961": "LB", "962": "JO",
           "965": "KW", "966": "SA", "968": "OM", "971": "AE", "972": "IL", "973": "BH", "974": "QA"}
CANADA = set("204 226 236 249 250 289 306 343 365 367 403 416 418 431 437 438 450 506 514 519 548 579 581 587 604 613 639 647 672 705 709 778 780 782 807 819 825 873 902 905".split())
CARIBBEAN = {"787": "PR", "939": "PR", "809": "DO", "829": "DO", "849": "DO", "876": "JM", "868": "TT", "242": "BS", "246": "BB", "441": "BM", "345": "KY", "340": "VI", "671": "GU"}
LADA = {"33": "Guadalajara", "55": "CDMX", "56": "CDMX", "81": "Monterrey", "867": "Nuevo Laredo", "222": "Puebla", "442": "Queretaro", "664": "Tijuana", "656": "Ciudad Juarez", "899": "Reynosa",
        "868": "Matamoros", "844": "Saltillo", "477": "Leon", "999": "Merida", "998": "Cancun", "667": "Culiacan", "662": "Hermosillo", "614": "Chihuahua", "444": "San Luis Potosi",
        "449": "Aguascalientes", "871": "Torreon", "833": "Tampico", "229": "Veracruz", "722": "Toluca", "878": "Piedras Negras", "686": "Mexicali", "443": "Morelia", "461": "Celaya"}


def place_of(phone: str, us_state) -> dict:
    """{class, country, area, where} from the number alone. us_state(area3) is the rules' area-code table."""
    raw = str(phone or "").strip()
    d = re.sub(r"\D", "", raw)
    intl = raw.startswith("+") or raw.startswith("00")
    if raw.startswith("00"):
        d = d[2:]
    none = {"class": None, "country": None, "area": None, "where": "the number carries no country code or known area"}
    if intl and not d.startswith("1"):
        code = next((d[:n] for n in (3, 2, 1) if d[:n] in CALLING), None)
        if not code:
            return none
        country = CALLING[code]
        if country != "MX":
            return {"class": "A", "country": country, "area": None, "where": f"+{code} ({country})"}
        nat = d[2:][1:] if len(d[2:]) == 11 and d[2:].startswith("1") else d[2:]   # +52 1 ... (old mobile prefix)
        lada = nat[:2] if nat[:2] in LADA else nat[:3]
        return {"class": "D" if lada == "867" else "C", "country": "MX", "area": lada, "where": f"+52 lada {lada}" + (f" ({LADA[lada]})" if lada in LADA else "")}
    nat = d[1:] if len(d) == 11 and d.startswith("1") else d
    if len(nat) != 10:
        return none
    area = nat[:3]
    if area == "867":   # stored as +1 867 by the phone book; on this owner's phone 867 is Nuevo Laredo
        return {"class": "D", "country": "MX", "area": "867", "where": "area 867 (Nuevo Laredo)"}
    if area == "956":
        return {"class": "D", "country": "US", "area": "956", "where": "area 956 (Laredo / south Texas)"}
    if area in CANADA or area in CARIBBEAN:
        c = "CA" if area in CANADA else CARIBBEAN[area]
        return {"class": "A", "country": c, "area": area, "where": f"+1 {area} ({c})"}
    st = us_state(area)
    if st:
        return {"class": "B", "country": "US", "area": area, "region": st, "where": f"US area {area} ({st})"}
    if not intl and (nat[:2] in ("33", "55", "56", "81") or area in LADA):   # ten digits, no country code, a Mexican lada and not a US area
        lada = nat[:2] if nat[:2] in ("33", "55", "56", "81") else area
        return {"class": "C", "country": "MX", "area": lada, "where": f"lada {lada} ({LADA[lada]}), no country code written"}
    return none


def agrees(p: dict, company_place: dict) -> bool:
    """The company's place on file agrees with the phone's: same country; in the US the same state when the phone gives one."""
    if not p.get("country") or company_place.get("country") != p["country"]:
        return False
    return p["country"] != "US" or (bool(p.get("region")) and company_place.get("region") == p["region"])


def bridge(ops: list[dict]) -> list:
    return json.loads(subprocess.run(["npx", "tsx", "scripts/perfume-research/rules_bridge.ts"], input=json.dumps(ops), capture_output=True, text=True, cwd=REPO, check=True).stdout)


NUMBER = re.compile(r"\+?\d[\d ().\-/]{6,22}\d")


def excerpt(line: str, start: int, end: int, around: int = 70) -> str:
    """The number with at most 70 characters each side: a long flattened line is never copied whole, and the number is never cut off."""
    return re.sub(r"\s+", " ", line[max(0, start - around):end + around]).strip()


def printed_numbers(con, store: ms.Store, companies: list[dict], wanted: set[str], per_company: int = 400, log=print) -> dict:
    """last-10 digits -> [(company id, sender, date, the printed line)] for card numbers printed in a message a company sent."""
    addr = collections.defaultdict(list)
    for rid, a in con.execute("SELECT ROWID, address FROM addresses"):
        addr[(a or "").lower()].append(rid)
    tails = {w[-8:] for w in wanted}
    out = collections.defaultdict(list)
    for k, c in enumerate(companies):
        for e in c["emails"]:
            ids = addr.get(e, [])
            if not ids:
                continue
            marks = ",".join("?" * len(ids))
            for rowid, sent, url in con.execute(f"SELECT m.ROWID, m.date_sent, b.url FROM messages m JOIN mailboxes b ON b.ROWID = m.mailbox WHERE m.sender IN ({marks}) ORDER BY m.date_sent DESC LIMIT {int(per_company)}", ids):
                raw = store.read(rowid, url)
                if not raw:
                    continue
                try:
                    text = "\n".join(ms.own_lines(ms.body_text(raw)))
                except Exception:
                    continue
                for line in text.split("\n"):
                    for m in NUMBER.finditer(line):
                        d = re.sub(r"\D", "", m.group(0))
                        if len(d) >= 10 and d[-8:] in tails and d[-10:] in wanted and not any(x[0] == c["id"] for x in out[d[-10:]]):
                            out[d[-10:]].append((c["id"], e, ms.day(sent), excerpt(line, m.start(), m.end())))
        if (k + 1) % 100 == 0:
            log(f"{k + 1}/{len(companies)} companies' mail read")
    return out


def words(name: str) -> set[str]:
    return {w for w in re.split(r"[^a-z0-9]+", fold(name or "")) if len(w) >= 3}


def run(cards: list[dict], companies: list[dict], senders: dict, tier_rows: list[dict], printed: dict, mail_names: set, evidence_root: str, ask=bridge) -> dict:
    areas = sorted({re.sub(r"\D", "", str(p))[-10:][:3] for c in cards for p in c["phones"]})
    answers = ask([{"fn": "placeOfPhone", "args": ["+1" + a + "5550100"]} for a in areas] + [{"fn": "placeOfRecord", "args": [c["record"]]} for c in companies])
    state = {a: (r or {}).get("region") for a, r in zip(areas, answers)}
    place = {c["id"]: r or {} for c, r in zip(companies, answers[len(areas):])}
    name_of = {c["id"]: c["name"] for c in companies}
    tier = {r["card_id"]: r for r in tier_rows}
    by_sender = collections.defaultdict(set)   # frozenset(words of a display name) -> company ids
    for c in senders.get("companies", []):
        for n in c.get("names_used") or []:
            w = words(n)
            if len(w) >= 2 and c["company_id"] in place:
                by_sender[frozenset(w)].add(c["company_id"])
    linked, unlinked, counts = [], [], collections.defaultdict(collections.Counter)
    cache: dict = {}
    for card in cards:
        ps = [(p, place_of(p, state.get)) for p in card["phones"]]
        first = next(((p, x) for p, x in ps if x["class"]), (card["phones"][0] if card["phones"] else "", {"class": None, "where": "no number"}))
        cls = first[1]["class"] or "unknown"
        counts[cls]["cards"] += 1
        if cls not in ("A", "B", "C"):
            continue
        hit = None
        t = tier.get(card["id"])
        if t and t["tier"] == 1:
            hit = (t["company_id"], 1, t["why"], "")
        if not hit and t and t["tier"] == 2 and any(agrees(x, place.get(t["company_id"], {})) for _, x in ps):
            hit = (t["company_id"], 2, f"{t['why'].split(':')[0]}; the company's place on file ({place[t['company_id']].get('country')} {place[t['company_id']].get('region') or ''}) agrees with the phone ({first[1]['where']})".replace("  ", " "), "")
        if not hit:
            found = [x for p in card["phones"] for x in printed.get(re.sub(r"\D", "", str(p))[-10:], [])]
            ids = {x[0] for x in found}
            if len(ids) == 1:
                cid, sender, date, line = found[0]
                ev = ms.save_evidence(evidence_root, cid, sender, {"sig": [line], "date": date}, cache, note="the one line of a message that prints the card's number; no message body")
                hit = (cid, 3, f"the card's number is printed in a message this company sent on {date}", ev)
            elif len(ids) > 1:
                counts[cls]["number_printed_by_two_companies"] += 1
        if not hit:
            cw = words(card["name"])
            ids = {cid for w, cids in by_sender.items() if w <= cw for cid in cids if any(agrees(x, place.get(cid, {})) for _, x in ps)}
            if len(ids) == 1:
                cid = next(iter(ids))
                hit = (cid, 4, f"the card name carries the full display name of a sender of this company, and its place on file agrees with the phone ({first[1]['where']})", "")
        base = {"card_id": card["id"], "card": card["name"], "phone": first[0], "class": cls, "where": first[1]["where"]}
        if hit:
            counts[cls][f"rule_{hit[1]}"] += 1
            linked.append({**base, "company_id": hit[0], "company": name_of.get(hit[0]), "rule": hit[1], "evidence": hit[3] or hit[2], "why": hit[2]})
        else:
            counts[cls]["unlinked"] += 1
            cw = words(card["name"])
            unlinked.append({**base, "all_phones": card["phones"], "name_in_mail": bool(len(cw) >= 2 and any(cw <= n for n in mail_names)),
                             "name_note": t["why"] if t and not t["tier"] else ""})
    return {"linked": linked, "unlinked": unlinked, "counts": {k: dict(v) for k, v in sorted(counts.items())}}


def main(argv=None) -> int:
    home = os.path.expanduser("~/Downloads/_claude-work/applists")
    ap = argparse.ArgumentParser()
    ap.add_argument("--cards", nargs="*", default=[os.path.join(home, f) for f in ("phone-cards-suggest-after-30551.json", "contacts-view-12-12.json", "cards-business-names.json")])
    ap.add_argument("--records", default=os.path.join(home, "146-2-companies-records.json"))
    ap.add_argument("--contacts", default=os.path.join(home, "contacts-view-12-12.json"))
    ap.add_argument("--senders", default=os.path.join(home, "151-1-senders.json"))
    ap.add_argument("--evidence-root", default=os.path.join(home, "evidence"))
    ap.add_argument("--out-dir", default=home)
    ap.add_argument("--mail-index", default="", help="a COPY of Envelope Index (law: never the live file); message files are still read under ~/Library/Mail")
    a = ap.parse_args(argv)
    if not a.mail_index or "Library/Mail" in os.path.realpath(a.mail_index):
        print("refused: pass --mail-index <a copy of Envelope Index in /tmp>; the live index is never opened", file=sys.stderr)
        return 2
    records = cl.rows_of(a.records)
    senders = json.load(open(a.senders, encoding="utf-8"))
    live = cl.companies_of(records, cl.rows_of(a.contacts), senders)
    rec = {r["id"]: r for r in records}
    companies = [{**c, "record": {k: rec[c["id"]].get(k) for k in ("name", "address", "city", "state", "country", "website")} | {"phones": [p for p in [rec[c["id"]].get("phone")] if p]}} for c in live]
    cards = cl.unassigned(a.cards)
    tier_rows = cl.link(cards, live)
    mail_companies = [{"id": c["company_id"], "emails": [e.lower() for e in c.get("emails") or []]} for c in senders.get("companies", []) if c["company_id"] in rec and not c.get("not_business")]
    wanted = {d[-10:] for c in cards for d in [re.sub(r"\D", "", str(p)) for p in c["phones"]] if len(d) >= 10}
    index = next(iter(sorted(glob.glob(os.path.expanduser("~/Library/Mail/V*/MailData/Envelope Index")), reverse=True)))
    con = open_read_only(a.mail_index)
    try:
        printed = printed_numbers(con, ms.Store(index), mail_companies, wanted)
        mail_names = {frozenset(words(c)) for (c,) in con.execute("SELECT DISTINCT comment FROM addresses WHERE comment IS NOT NULL AND comment != ''")}
    finally:
        con.close()
    out = run(cards, companies, senders, tier_rows, printed, mail_names, a.evidence_root)
    out["counts"]["_all"] = {"cards": len(cards), "linked": len(out["linked"]), "unlinked_A_B_C": len(out["unlinked"]), "card_numbers_found_printed_in_company_mail": len(printed)}
    for name, key in (("161-2-cards.json", "linked"), ("161-2-unlinked.json", "unlinked"), ("161-2-counts.json", "counts")):
        json.dump(out[key], open(os.path.join(a.out_dir, name), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(json.dumps(out["counts"], ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
