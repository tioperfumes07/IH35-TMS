#!/usr/bin/env python3
"""denue_lane.py — Mexico's official business directory for the Mexican companies (ROUND 149.1).

DENUE (Directorio Estadístico Nacional de Unidades Económicas) is published by INEGI, the federal statistics office: one
record per establishment with trade name, legal name (razón social), activity, address, phone, email and website. The
bulk files by state are free and need no account. They are downloaded ONCE, by hand of this job's --download, into
~/Downloads/_claude-work/registry-data/denue/ (never into the repo). A file that does not arrive as a zip (a robot check,
an error page) is recorded "blocked" and that state is not asked again.

  1. LIST   live companies with country Mexico, or a +52 phone, or a .mx email domain; a real business name.
            State = the state on file, else the state of the phone's area code (LADA, constants below).
  2. MATCH  a DENUE record is the company's when
              its phone is a phone on file (last 10 digits), OR
              its email is an email on file, OR
              its trade name or legal name equals the company name (nameKey of contact-match.rules.ts)
                AND its municipality or locality equals the city on file — only in activity classes that can sell
                perfume or cosmetics (a phone or email match is accepted in any class).
            Several records for one company and no single best one -> "ambiguous", nothing proposed.
            A person's name as legal name (persona física) stays a legal name: it is never turned into a contact.
  3. EMIT   the round file (132-1.json row format, "key" on every row), the numbers, and ledger payload files with
            method "registry". The evidence of a row is the saved DENUE record, copied field by field.

It sends nothing and writes nothing to production.

Usage:
  python3 -I scripts/perfume-research/denue_lane.py --list
  python3 -I scripts/perfume-research/denue_lane.py --download            # the states of the list, once
  python3 -I scripts/perfume-research/denue_lane.py --emit                # 149-1.json, numbers, payload
"""
import argparse, collections, csv, datetime, glob, io, json, os, re, subprocess, sys, time, unicodedata, zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from runners.base import Page, Rules, attempt, candidate  # noqa: E402

APPL = os.path.expanduser("~/Downloads/_claude-work/applists")
EVID = os.path.join(APPL, "evidence")
DATA = os.path.expanduser("~/Downloads/_claude-work/registry-data/denue")
BULK = "https://www.inegi.org.mx/contenidos/masiva/denue/denue_{code}_csv.zip"
ROUND = "149-1"
PARTS = {"15": ["15_1", "15_2"]}   # INEGI publishes the State of México in two files; the single name answers "page not found"


def files_of(code: str) -> list[str]:
    return PARTS.get(code, [code])


def whole(code: str) -> bool:
    """Every file of this state is on disk and is a zip."""
    return all(os.path.exists(p) and zipfile.is_zipfile(p) for p in (os.path.join(DATA, f"denue_{f}_csv.zip") for f in files_of(code)))

# INEGI state codes (clave de entidad) and the ways a state is written on file.
STATES = {
    "01": ("Aguascalientes", "ags"), "02": ("Baja California", "bc"), "03": ("Baja California Sur", "bcs"), "04": ("Campeche", "camp"),
    "05": ("Coahuila", "coah", "coahuila de zaragoza"), "06": ("Colima", "col"), "07": ("Chiapas", "chis"), "08": ("Chihuahua", "chih"),
    "09": ("Ciudad de México", "cdmx", "df", "distrito federal", "mexico city", "ciudad de mexico"), "10": ("Durango", "dgo"),
    "11": ("Guanajuato", "gto"), "12": ("Guerrero", "gro"), "13": ("Hidalgo", "hgo"), "14": ("Jalisco", "jal"),
    "15": ("México", "mex", "estado de mexico", "edomex", "edo mex", "edo de mexico"), "16": ("Michoacán", "mich", "michoacan de ocampo"),
    "17": ("Morelos", "mor"), "18": ("Nayarit", "nay"), "19": ("Nuevo León", "nl"), "20": ("Oaxaca", "oax"), "21": ("Puebla", "pue"),
    "22": ("Querétaro", "qro"), "23": ("Quintana Roo", "qr", "qroo"), "24": ("San Luis Potosí", "slp"), "25": ("Sinaloa", "sin"),
    "26": ("Sonora", "son"), "27": ("Tabasco", "tab"), "28": ("Tamaulipas", "tamps", "tam"), "29": ("Tlaxcala", "tlax"),
    "30": ("Veracruz", "ver", "veracruz de ignacio de la llave"), "31": ("Yucatán", "yuc"), "32": ("Zacatecas", "zac"),
}
# LADA (area code) -> state code. Only codes whose whole area lies in one state; an unknown code gives no state.
LADA = {
    "55": "09", "56": "09", "33": "14", "81": "19",
    "867": "28", "868": "28", "899": "28", "833": "28", "834": "28", "831": "28", "897": "28", "891": "28", "894": "28",
    "664": "02", "663": "02", "686": "02", "646": "02", "661": "02", "665": "02",
    "653": "26", "631": "26", "662": "26", "644": "26", "642": "26", "622": "26", "633": "26", "637": "26", "638": "26",
    "656": "08", "614": "08", "639": "08", "625": "08", "627": "08", "636": "08",
    "844": "05", "871": "05", "878": "05", "877": "05", "866": "05", "861": "05",
    "998": "23", "984": "23", "983": "23", "987": "23", "999": "31", "222": "21", "442": "22", "477": "11", "462": "11", "461": "11",
    "667": "25", "669": "25", "668": "25", "322": "14", "229": "30", "228": "30", "722": "15", "449": "01", "444": "24", "618": "10",
    "612": "03", "624": "03", "443": "16", "777": "17", "961": "07", "951": "20", "993": "27", "744": "12", "311": "18", "312": "06",
    "492": "32", "771": "13", "246": "29", "981": "04", "938": "04",
}
MX_COUNTRY = {"MX", "MEX", "MEXICO", "MÉXICO"}
# Activity classes (SCIAN) that can sell perfume or cosmetics, for a name + municipality match. Matched on the activity name.
SELLS = re.compile(r"perfumer|cosm[eé]tic|farmac|departamental|supermercado|minis[uú]per|regalo|bisuter|belleza|abarrotes|art[ií]culos de uso personal|"
                   r"comercio al por mayor de otros|tiendas importadoras|ropa|joyer", re.I)
STREET_OK = re.compile(r"^\d|^(calle|av|avenida|carrera|cra|rua)\b", re.I)
EMPTY = {"", "NINGUNO", "SN", "S/N", "0", "NO ESPECIFICADO", "ND"}
FIELDS = ["ID", "CLEE", "NOM_ESTAB", "RAZ_SOCIAL", "CODIGO_ACT", "NOMBRE_ACT", "TIPO_VIAL", "NOM_VIAL", "NUMERO_EXT", "LETRA_EXT", "NUMERO_INT", "LETRA_INT",
          "TIPO_ASENT", "NOMB_ASENT", "TIPOCENCOM", "NOM_CENCOM", "NUM_LOCAL", "COD_POSTAL", "ENTIDAD", "MUNICIPIO", "LOCALIDAD", "TELEFONO", "CORREOELEC", "WWW", "FECHA_ALTA"]


def plain(s) -> str:
    """Lower case, no accents, single spaces: how two place names are compared."""
    t = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode()
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9 ]+", " ", t.lower())).strip()


def digits(s) -> str:
    return re.sub(r"\D", "", str(s or ""))


def last10(s) -> str:
    d = digits(re.sub(r"\b(ext\.?|extension|x)\s*\d{1,6}\s*$", "", str(s or ""), flags=re.I))
    return d[-10:] if len(d) >= 10 else ""


def is_mx_phone(p) -> bool:
    raw, d = str(p or ""), digits(p)
    return bool(re.match(r"^\s*\(?\s*(\+|00)\s*52\b", raw)) or (d.startswith("52") and len(d) in (12, 13))


def state_of_text(text) -> str | None:
    t = plain(text).replace(" ", "") if len(plain(text)) <= 5 else plain(text)
    for code, names in STATES.items():
        if any(t == (plain(n).replace(" ", "") if len(plain(n)) <= 5 else plain(n)) for n in names):
            return code
    return None


def state_of_phone(p) -> str | None:
    """The state of a Mexican number's area code: 2 digits for the three big cities, 3 for the rest."""
    n = last10(p)
    return (LADA.get(n[:2]) or LADA.get(n[:3])) if n else None


def select(companies: list[dict]) -> list[dict]:
    """Step 1. Each company gets _state (INEGI code or None), _state_from and _why (country / phone / email)."""
    out = []
    for c in companies:
        if c.get("archived_at") or c.get("merged_into_id") or c.get("name_is_email") or "@" in (c.get("name") or "") or not (c.get("name") or "").strip():
            continue
        phones = [p for p in [c.get("phone")] + list(c.get("other_phones") or []) if p]
        why = []
        if (c.get("country") or "").strip().upper() in MX_COUNTRY:
            why.append("country")
        if any(is_mx_phone(p) for p in phones):
            why.append("phone")
        if any(str(e).strip().lower().endswith(".mx") for e in c.get("emails") or []):
            why.append("email")
        if not why:
            continue
        st, src = state_of_text(c.get("state")), "state on file"
        if not st:
            st, src = next((s for s in (state_of_phone(p) for p in phones) if s), None), "phone area code"
        out.append({**c, "_state": st, "_state_from": src if st else "unknown", "_why": why})
    return out


# ------------------------------------------------------------------------------------------------------------ the bulk files
def download(codes: list[str], sleep=time.sleep, log=print) -> dict:
    """One request per state file. Anything that is not a zip is "blocked": written to blocked.json and never asked again."""
    os.makedirs(DATA, exist_ok=True)
    note = os.path.join(DATA, "blocked.json")
    blocked = json.load(open(note)) if os.path.exists(note) else {}
    for code in [f for c in codes for f in files_of(c)]:
        path = os.path.join(DATA, f"denue_{code}_csv.zip")
        if code in blocked or (os.path.exists(path) and zipfile.is_zipfile(path)):
            continue
        url = BULK.format(code=code)
        why = None
        for _ in range(4):   # a big file can outlast one request: the same file is continued, never asked for from the start again
            r = subprocess.run(["curl", "-s", "-m", "900", "-C", "-", "-A", "Mozilla/5.0 research-fetch", "-o", path, url])
            if os.path.exists(path) and open(path, "rb").read(2) != b"PK":
                why = "the answer is not a zip file (robot check or error page)"; break
            if r.returncode == 0 or zipfile.is_zipfile(path):
                break
            sleep(3)
        if not why and not (os.path.exists(path) and zipfile.is_zipfile(path)):
            why = "the download did not finish"
        if why:
            blocked[code] = {"url": url, "why": why, "at": now()}
            if os.path.exists(path) and "not a zip" in why:
                os.remove(path)
            json.dump(blocked, open(note, "w"), indent=1)
        log(f"{code} {'blocked' if code in blocked else os.path.getsize(path)}")
        sleep(3)
    return blocked


def now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def records(code: str):
    """Every record of one state file as a dict of the published columns (values stripped)."""
    for part in files_of(code):
        with zipfile.ZipFile(os.path.join(DATA, f"denue_{part}_csv.zip")) as z:
            for name in z.namelist():
                if "conjunto_de_datos" in name and name.lower().endswith(".csv"):
                    with z.open(name) as fh:
                        rd = csv.reader(io.TextIOWrapper(fh, encoding="latin-1", newline=""))
                        head = [h.strip().upper() for h in next(rd)]
                        for row in rd:
                            yield {**{h: (v or "").strip() for h, v in zip(head, row)}, "_FILE": part}


def cheap_key(name) -> str:
    """A fast first cut on the name (the rules module decides): letters and digits, no S.A. de C.V. and the like."""
    t = re.sub(r"\b(s ?a ?p ?i|s ?a|s de r ?l|de c ?v|de r ?l|s ?c|a ?c|s ?a ?b|m ?i)\b", " ", plain(name))
    return re.sub(r"\s+", "", t)


def find(todo: list[dict], codes: list[str], reader=records, log=print) -> dict:
    """Step 2, first pass over the files: company id -> the records sharing a phone, an email or the cheap name key."""
    by_phone, by_mail, by_name = collections.defaultdict(list), collections.defaultdict(list), collections.defaultdict(list)
    for c in todo:
        for p in [c.get("phone")] + list(c.get("other_phones") or []):
            if last10(p):
                by_phone[last10(p)].append(c["id"])
        for e in c.get("emails") or []:
            by_mail[str(e).strip().lower()].append(c["id"])
        if len(cheap_key(c["name"])) >= 4:
            by_name[cheap_key(c["name"])].append(c["id"])
    hits: dict = collections.defaultdict(list)
    read = {}
    for code in codes:
        n = 0
        for r in reader(code):
            n += 1
            keys = set()
            for cid in by_phone.get(last10(r.get("TELEFONO")), []) if r.get("TELEFONO") else []:
                keys.add((cid, "phone"))
            for cid in by_mail.get(r.get("CORREOELEC", "").lower(), []) if r.get("CORREOELEC") else []:
                keys.add((cid, "email"))
            for nm in (r.get("NOM_ESTAB"), r.get("RAZ_SOCIAL")):
                for cid in by_name.get(cheap_key(nm), []) if nm else []:
                    keys.add((cid, "name"))
            for cid, how in keys:
                hits[cid].append({"how": how, "rec": {k: r.get(k, "") for k in FIELDS}, "state_file": r.get("_FILE", code), "state": code})
        read[code] = n
        log(f"read {code}: {n} records")
    return {"hits": hits, "records_read": read}


def decide(company: dict, found: list[dict], rules) -> dict:
    """Step 2, the rule. found = this company's candidates from find(); several entries can be the same record."""
    recs: dict = {}
    for f in found:
        recs.setdefault(f["rec"]["ID"], {"rec": f["rec"], "state_file": f["state_file"], "hows": set()})["hows"].add(f["how"])
    my_key = rules.one("nameKey", company["name"])
    common = bool(rules.one("isCommonWordName", company["name"]))   # "Perfume", "Cosmetics": a name alone proves nothing
    city = plain(company.get("city"))
    keyed = []
    for x in recs.values():
        r = x["rec"]
        name_same = bool(my_key) and my_key in (rules.one("nameKey", r["NOM_ESTAB"]), rules.one("nameKey", r["RAZ_SOCIAL"]))
        place_same = bool(city) and city in (plain(r["MUNICIPIO"]), plain(r["LOCALIDAD"]))
        key = "phone" if "phone" in x["hows"] else "email" if "email" in x["hows"] else "name+municipality" if name_same and place_same and not common and SELLS.search(r["NOMBRE_ACT"]) else None
        x.update(name_same=name_same, place_same=place_same, key=key)
        if key:
            keyed.append(x)
    if not keyed:
        named = [x for x in recs.values() if x["name_same"]]
        return {"outcome": "not_found", "why": f"{len(named)} record(s) with this name, none in the city on file or in a class that sells perfume" if named else "no record with a phone, an email or the name on file"}
    # The strongest key wins; with several records on that key, the one that also carries the name.
    for strength in ("phone", "email", "name+municipality"):
        best = [x for x in keyed if x["key"] == strength]
        if not best:
            continue
        if len(best) > 1 and any(x["name_same"] for x in best):
            best = [x for x in best if x["name_same"]]
        if len(best) > 1 and any(x["place_same"] for x in best):
            best = [x for x in best if x["place_same"]]
        if len(best) == 1:
            return {"outcome": "matched", "key": strength, "record": best[0]["rec"], "state_file": best[0]["state_file"],
                    "name_same": best[0]["name_same"] or name_close(company["name"], best[0]["rec"]), "place_same": best[0]["place_same"] or not city}
        return {"outcome": "ambiguous", "key": strength, "why": f"{len(best)} DENUE records share this {strength}", "ids": [x["rec"]["ID"] for x in best][:10]}
    return {"outcome": "not_found", "why": "no key"}


SMALL = {"de", "del", "la", "las", "el", "los", "y", "the", "and", "sa", "cv", "rl", "sucursal"}


def name_close(name: str, r: dict) -> bool:
    """The record's trade or legal name and the name on file are one name written two ways: the words of the shorter are all in
    the longer ("TIO PERFUMES" / "TIO Perfumes de Mexico", "Perfumes D' Paula" / "PERFUMES DE PAULA"), or half of all words are shared."""
    words = lambda v: {w for w in plain(v).split() if len(w) >= 3 and w not in SMALL}
    mine = words(name)
    for other in (words(r["NOM_ESTAB"]), words(r["RAZ_SOCIAL"])):
        if mine and other and (mine <= other or other <= mine or len(mine & other) * 2 >= len(mine | other)):
            return True
    return False


def same_address(on_file, r: dict) -> bool:
    """The address on file already is this one: it carries the outside number and the last word of the road name."""
    have, road = plain(on_file).split(), plain(r["NOM_VIAL"]).split()
    return bool(road) and road[-1] in have and (r["NUMERO_EXT"].upper() in EMPTY or plain(r["NUMERO_EXT"]) in have)


class Batched:
    """The rules module asked once for every name of the run (one process), then answered from memory; anything else goes straight through."""

    def __init__(self, rules, names: list[str]):
        self.rules = rules
        names = sorted({n for n in names if n})
        res = rules.many([op for n in names for op in ({"fn": "nameKey", "args": [n]}, {"fn": "isCommonWordName", "args": [n]})]) if names else []
        self.key = {n: res[2 * i] for i, n in enumerate(names)}
        self.common = {n: res[2 * i + 1] for i, n in enumerate(names)}

    def one(self, fn: str, *args):
        if fn == "nameKey" and args[0] in self.key:
            return self.key[args[0]]
        if fn == "isCommonWordName" and args[0] in self.common:
            return self.common[args[0]]
        return self.rules.one(fn, *args) if args and args[0] else None


# ------------------------------------------------------------------------------------------------------------ rows + payload
def street_of(r: dict) -> str:
    """Street as INEGI gives it, field after field: road type, road name, outside number (letter), inside number."""
    ext = " ".join(v for v in (r["NUMERO_EXT"], r["LETRA_EXT"]) if v.upper() not in EMPTY)
    inside = " ".join(v for v in (r["NUMERO_INT"], r["LETRA_INT"]) if v.upper() not in EMPTY)
    return " ".join(v for v in (r["TIPO_VIAL"], r["NOM_VIAL"], ext, f"INT {inside}" if inside else "") if v)


def save_evidence(company_id: str, d: dict, root: str = EVID) -> str:
    """The matched record, copied: one line of values in file order, then one "COLUMN: value" line per column."""
    r = d["record"]
    folder = os.path.join(root, company_id); os.makedirs(folder, exist_ok=True)
    n = len(glob.glob(os.path.join(folder, "*.txt"))) + 1
    existing = [p for p in glob.glob(os.path.join(folder, "*-denue.inegi.org.mx.txt")) if f"ID: {r['ID']}\n" in open(p, errors="ignore").read()]
    path = existing[0] if existing else os.path.join(folder, f"{n:02d}-denue.inegi.org.mx.txt")
    with open(path, "w") as fh:
        fh.write(f"URL: {BULK.format(code=d['state_file'])}\nFETCHED: {now()}\n\n")
        fh.write("DENUE (INEGI) — one record of the bulk file, copied as published.\n\n")
        fh.write(" ".join(r[k] for k in FIELDS if r[k]) + "\n\n")
        fh.write("\n".join(f"{k}: {r[k]}" for k in FIELDS) + "\n")
    return path


def row_of(c: dict, d: dict, ev_rel: str) -> dict:
    r = d["record"]
    url = BULK.format(code=d["state_file"])
    row = {"key": f"{c['id']}:denue", "company_id": c["id"], "name": c["name"], "status": "data",
           "queries": [f"registry: DENUE (INEGI) bulk file {url}"], "urls_opened": [url],
           "registry": {"registry": "DENUE (INEGI)", "record_id": r["ID"], "clee": r["CLEE"], "trade_name": r["NOM_ESTAB"], "legal_name": r["RAZ_SOCIAL"],
                        "activity": r["NOMBRE_ACT"], "matched_on": d["key"], "first_listed": r["FECHA_ALTA"], "evidence_file": ev_rel},
           "notes": []}
    if not d.get("name_same"):
        row["name_differs"] = True
        row["notes"].append({"field": "other", "value": r["NOM_ESTAB"] or r["RAZ_SOCIAL"], "evidence_file": ev_rel,
                             "why": f"matched on the {d['key']} only: the DENUE name is not the name on file — hold; a phone can be shared or passed on"})
    if d.get("place_same") is False:
        row["other_city"] = True
    street = street_of(r)
    addr = {"street": street, "colonia": " ".join(v for v in (r["TIPO_ASENT"], r["NOMB_ASENT"]) if v), "city": r["MUNICIPIO"], "state": r["ENTIDAD"],
            "postal_code": r["COD_POSTAL"], "country": "Mexico", "evidence_file": ev_rel}
    if r["NOM_VIAL"] and STREET_OK.search(street):
        row["address"] = addr
    elif r["NOM_VIAL"]:
        row["notes"].append({"field": "address", "value": street, "evidence_file": ev_rel,
                             "why": "official address; the street does not start with a number, Calle or Avenida, so the judge takes it as a note"})
    if last10(r["TELEFONO"]):
        row["phone"] = [{"value": r["TELEFONO"], "evidence_file": ev_rel}]
    legal = r["RAZ_SOCIAL"] or r["NOM_ESTAB"]
    if legal and d.get("name_same"):
        row["company_name_found"], row["company_name_evidence"] = legal, ev_rel
    for field, value in (("email", r["CORREOELEC"]), ("website", r["WWW"])):
        if value:
            row["notes"].append({"field": "other", "value": value, "evidence_file": ev_rel, "why": f"{field} on the DENUE record"})
    row["_address"] = addr if r["NOM_VIAL"] else None
    return row


def payload_of(c: dict, d: dict, row: dict, ev_abs: str, rules) -> list[dict]:
    """Ledger candidates: only what is blank on file or differs from it. Built through candidate()."""
    r, page = d["record"], Page(url=BULK.format(code=d["state_file"]), evidence_file=ev_abs, text=open(ev_abs).read().split("\n", 2)[2])
    out = []
    hold = "" if d.get("name_same") else f"HOLD — matched on the {d['key']} only, DENUE name \"{r['NOM_ESTAB'] or r['RAZ_SOCIAL']}\" is not the name on file. "

    if d.get("place_same") is False:
        hold += "The record is in another city than the one on file — it may be a branch. "

    def add(kind: str, value: str, on_file, label: str):
        if not value:
            return
        if on_file and str(on_file).strip() and str(on_file).strip().lower() != "not verified":
            if rules.one("sameFieldValue", "city" if kind == "company_name" else kind, value, on_file):
                return
            reason = f"{hold}found {value} ({label}, DENUE record {r['ID']}); on file {on_file}"[:500]
        else:
            reason = f"{hold}{label} (DENUE record {r['ID']}, matched on {d['key']}): blank on file, not yet written"
        k = candidate(c["id"], kind, value, "registry", page)
        out.append({"company_id": k["company_id"], "kind": kind, "value": k["value"], "source_type": "registry", "source_url": k["source_url"],
                    "evidence_file": os.path.relpath(ev_abs, EVID), "found_at": k["found_at"], "found_by": "cc1", "decision": "queued", "reason": reason})

    a = row.get("_address")
    if a:
        full = ", ".join(v for v in (a["street"], a["colonia"], f"{a['postal_code']} {a['city']}".strip(), a["state"]) if v)
        if not same_address(c.get("address"), r):
            add("address", full, c.get("address"), "official address")
        if plain(c.get("city")) not in (plain(r["MUNICIPIO"]), plain(r["LOCALIDAD"])):
            add("city", a["city"], c.get("city"), "municipality")
        if state_of_text(c.get("state")) != d["state_file"][:2]:
            add("state", a["state"], c.get("state"), "state")
    phones = [c.get("phone")] + list(c.get("other_phones") or [])
    if last10(r["TELEFONO"]) and not any(last10(p) == last10(r["TELEFONO"]) for p in phones if p):
        add("phone", r["TELEFONO"], c.get("phone"), "phone")
    add("website", r["WWW"], c.get("website"), "website")
    if r["RAZ_SOCIAL"] and d.get("name_same"):
        add("company_name", r["RAZ_SOCIAL"], c.get("name"), "legal name (razón social) — a name to look at, never a rename")
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--export", default=os.path.join(APPL, "146-2-companies-records.json"))
    ap.add_argument("--list", action="store_true"); ap.add_argument("--download", action="store_true"); ap.add_argument("--emit", action="store_true")
    a = ap.parse_args(argv)
    data = json.load(open(a.export))
    todo = select(data if isinstance(data, list) else data.get("rows", []))
    by_state = collections.Counter(STATES[c["_state"]][0] if c["_state"] else "(no state)" for c in todo)
    codes = sorted({c["_state"] for c in todo if c["_state"]})
    if a.list:
        print(json.dumps({"mx_companies": len(todo), "by_state": dict(by_state.most_common()), "state_from": dict(collections.Counter(c["_state_from"] for c in todo)),
                          "why": dict(collections.Counter("+".join(c["_why"]) for c in todo)), "state_files": codes}, indent=1, ensure_ascii=False))
    if a.download:
        download(codes)
    if a.emit:
        rules = Rules()
        blocked = json.load(open(os.path.join(DATA, "blocked.json"))) if os.path.exists(os.path.join(DATA, "blocked.json")) else {}
        have = [c for c in codes if whole(c)]
        found = find(todo, have)
        rules = Batched(rules, [c["name"] for c in todo] + [n for hs in found["hits"].values() for h in hs for n in (h["rec"]["NOM_ESTAB"], h["rec"]["RAZ_SOCIAL"])])
        rows, cands, atts, outcomes, keys, amb = [], [], [], collections.Counter(), collections.Counter(), []
        for c in todo:
            d = decide(c, found["hits"].get(c["id"], []), rules)
            outcomes[d["outcome"]] += 1
            n = 0
            if d["outcome"] == "matched":
                keys[d["key"]] += 1
                ev = save_evidence(c["id"], d)
                row = row_of(c, d, os.path.relpath(ev, EVID))
                mine = payload_of(c, d, row, ev, rules)
                cands += mine; n = len(mine)
                row.pop("_address", None); rows.append(row)
            elif d["outcome"] == "ambiguous":
                amb.append({"company_id": c["id"], "name": c["name"], "city": c.get("city"), "why": d["why"], "denue_ids": d["ids"]})
                rows.append({"key": f"{c['id']}:denue", "company_id": c["id"], "name": c["name"], "status": "ambiguous", "notes": [{"field": "other", "value": d["why"], "evidence_file": "", "why": "several records, no single one: nothing proposed"}],
                             "queries": ["registry: DENUE (INEGI) bulk files"], "urls_opened": [BULK.format(code=x) for x in have][:3]})
            if c["_state"] not in have:
                continue   # its own state file was not read: nothing counts as tried for this company
            atts.append({k: v for k, v in attempt(c["id"], "registry", f"DENUE (INEGI) bulk files, states {' '.join(have)}: phone, email, name + municipality", n).items()
                         if k in ("company_id", "method", "query", "result_count", "at")})
        json.dump(rows, open(os.path.join(APPL, f"{ROUND}.json"), "w"), indent=1, ensure_ascii=False)
        numbers = {"mx_companies": len(todo), "by_state": dict(by_state.most_common()), "state_files_read": found["records_read"], "state_files_blocked": blocked,
                   "matched": outcomes["matched"], "matched_by": dict(keys), "ambiguous": outcomes["ambiguous"], "not_found": outcomes["not_found"],
                   "addresses": sum(1 for r in rows if r.get("address")), "addresses_as_notes": sum(1 for r in rows if any(n["field"] == "address" for n in r.get("notes", []))),
                   "phones": sum(1 for r in rows if r.get("phone")), "name_differs_hold": sum(1 for r in rows if r.get("name_differs")), "other_city": sum(1 for r in rows if r.get("other_city")), "candidates_by_kind": dict(collections.Counter(x["kind"] for x in cands)), "ambiguous_list": amb}
        json.dump(numbers, open(os.path.join(APPL, f"{ROUND}-numbers.json"), "w"), indent=1, ensure_ascii=False)
        out = os.path.join(APPL, f"{ROUND}-payload"); os.makedirs(out, exist_ok=True)
        for old in glob.glob(os.path.join(out, "*.json")):
            os.remove(old)
        manifest = []
        for key, items, path in (("candidates", cands, "/api/v1/perfume/research/candidates"), ("attempts", atts, "/api/v1/perfume/research/attempts")):
            for i in range(0, len(items), 500):
                f = f"{key}-{i // 500 + 1:03d}.json"
                json.dump({key: items[i:i + 500]}, open(os.path.join(out, f), "w"), ensure_ascii=False)
                manifest.append({"file": f, "method": "POST", "path": path, "rows": len(items[i:i + 500])})
        json.dump({"round": "149.1", "send_in_this_order": manifest, "candidates": len(cands), "attempts": len(atts)}, open(os.path.join(out, "manifest.json"), "w"), indent=1)
        print(json.dumps({k: v for k, v in numbers.items() if k != "ambiguous_list"}, indent=1, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
