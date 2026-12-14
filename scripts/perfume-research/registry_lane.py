#!/usr/bin/env python3
"""registry_lane.py — official state business registries for the US companies still missing an address or a named person
(ROUND 145.3). Reads pages only through pagetext.py (free public pages, one request per 3 seconds per registry). It sends
nothing to the app and holds no login: it writes a research file, a numbers file and payload files for the lead to post.

  1. LIST   companies with country US (or a US phone), a real business name, and (address blank OR no named person);
            grouped by the state on file, else by the phone's area code (placeOfPhone in contact-match.rules.ts).
  2. RUN    one registry per state. A registry whose page shows a robot check, refuses the request, or gives no result page to
            a plain page read is recorded "blocked" after ONE request and skipped — nothing is worked around.
  3. MATCH  a record is the company's ONLY when the legal name is exactly the name on file (punctuation and Inc / LLC / Corp
            removed) AND a key agrees: the record's mailing city is the city on file, or an officer is a person on file.
            Several records with that name and no key -> "ambiguous"; one record and no key -> "name only". Nothing proposed.
  4. An inactive / forfeited record is kept as a fact (status, date) and its address and officers are never proposed.

Usage:
  python3 -I scripts/perfume-research/registry_lane.py --list                       # the count per state, nothing fetched
  python3 -I scripts/perfume-research/registry_lane.py --run TX [--limit N]         # one registry
  python3 -I scripts/perfume-research/registry_lane.py --emit                       # 145-3.json, numbers, payload files
"""
import argparse, collections, datetime, glob, json, os, re, subprocess, sys, time, urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
APPL = os.path.expanduser("~/Downloads/_claude-work/applists")
EVID = os.path.join(APPL, "evidence")
PAGETEXT = os.path.expanduser("~/Downloads/_claude-work/tools/pagetext.py")
STATE_DIR = os.path.join(APPL, "145-3-state")
GAP = 3.0
BATCH = 500
US = {"US", "USA", "UNITED STATES", "UNITED STATES OF AMERICA"}
STATE_NAMES = {"florida": "FL", "new york": "NY", "texas": "TX", "new jersey": "NJ", "california": "CA"}
STATES = set("AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC PR".split())
SUFFIX = {"INC", "INCORPORATED", "LLC", "CORP", "CORPORATION", "LTD", "LIMITED", "LP", "LLP"}
# The free public search page of each registry, in the order to run. {q} is the company name.
REGISTRIES = collections.OrderedDict([
    ("FL", ("Florida Division of Corporations (Sunbiz)", "https://search.sunbiz.org/Inquiry/CorporationSearch/SearchResults?inquirytype=EntityName&searchTerm={q}")),
    ("NY", ("New York Department of State", "https://apps.dos.ny.gov/publicInquiry/EntityListDisplay?searchValue={q}")),
    ("TX", ("Texas Comptroller franchise tax account search", "https://comptroller.texas.gov/data-search/franchise-tax?name={q}")),
    ("NJ", ("New Jersey Division of Revenue business name search", "https://www.njportal.com/DOR/BusinessNameSearch/Search/BusinessName?businessName={q}")),
    ("CA", ("California Secretary of State (bizfile)", "https://bizfileonline.sos.ca.gov/search/business?SearchValue={q}")),
])
# Official open-data sets (ROUND 146.3): the state's own data portal, one name query per company, no key. {w} is the filter.
OPEN_DATA = collections.OrderedDict([
    ("NY", ("New York Department of State — Active Corporations: Beginning 1800 (data.ny.gov)", "https://data.ny.gov/resource/n9v6-gdp6.json", "current_entity_name")),
    ("CT", ("Connecticut Secretary of the State — Business Registry, Business Master (data.ct.gov)", "https://data.ct.gov/resource/n7gp-d28j.json", "name")),
    ("CO", ("Colorado Secretary of State — Business Entities in Colorado (data.colorado.gov)", "https://data.colorado.gov/resource/4ykn-tg5h.json", "entityname")),
])
NOT_ACTIVE = re.compile(r"dissol|delinq|withdr|revok|expir|forfeit|cancel|inactive|terminat|merged|convert|ended|noncompliant", re.I)
# A registered-agent service is never a contact and its address is never the company's.
AGENT_SERVICE = re.compile(r"\b(c\s*t corporation|corporation system|corporation service|registered agents?|legalzoom|incorp|csc\b|cogency|northwest registered|"
                           r"national registered|united states corporation agents|harvard business services|vcorp|paracorp|agent solutions|filings?)\b", re.I)
TX_DETAIL = "https://comptroller.texas.gov/data-search/franchise-tax/{id}"
ROBOT = re.compile(r"security verification|verifies you are not a bot|blocked by our security service|captcha|are you a robot|access denied|unusual traffic", re.I)


def legal_key(name: str) -> str:
    """The name two records are compared on: no bracketed note, no punctuation, no Inc / LLC / Corp."""
    words = re.sub(r"[^A-Z0-9 ]+", " ", re.sub(r"\([^)]*\)", " ", (name or "").upper().replace("&", " AND "))).split()
    while words and words[-1] in SUFFIX:
        words.pop()
    return " ".join(w for w in words if w not in ("L", "C") or len(words) < 3)


def search_name(name: str) -> str:
    """What is typed into a registry's name search: the name as written (apostrophes and & kept — the Texas search matches from
    the start of the printed name), without a bracketed note and without a trailing Inc / LLC / Corp."""
    words = re.sub(r"\([^)]*\)", " ", name or "").replace(",", " ").split()
    while len(words) > 1 and re.sub(r"[^A-Z]", "", words[-1].upper()) in SUFFIX:
        words.pop()
    return " ".join(words).lower()


def squash(s) -> str:
    return re.sub(r"[^a-z0-9]+", "", str(s or "").lower())


def bridge(ops: list[dict]) -> list:
    r = subprocess.run(["npx", "tsx", "scripts/perfume-research/rules_bridge.ts"], input=json.dumps(ops), capture_output=True, text=True, cwd=REPO)
    if r.returncode != 0:
        sys.exit(f"rules bridge failed: {r.stderr.strip()[-300:]}")
    return json.loads(r.stdout)


def select(companies: list[dict], rules=bridge) -> tuple[list[dict], dict]:
    """Step 1. Returns the companies to look up (with _state and _state_from) and why the others were left out."""
    ops = []
    for c in companies:
        ops += [{"fn": "isCommonWordName", "args": [c.get("name")]}, {"fn": "placeOfPhone", "args": [c.get("phone") or (c.get("other_phones") or [None])[0]]}]
    res = rules(ops)
    out, left = [], collections.Counter()
    for i, c in enumerate(companies):
        common, place = res[2 * i], res[2 * i + 1] or {}
        country = (c.get("country") or "").strip().upper()
        if not (country in US or (country in ("", "NOT VERIFIED") and place.get("country") == "US")):
            continue
        if c.get("archived_at") or c.get("merged_into_id"):
            left["archived or merged"] += 1; continue
        if c.get("name_is_email") or "@" in (c.get("name") or ""):
            left["name is an email"] += 1; continue
        if common:
            left["common-word name"] += 1; continue
        if (c.get("address") or "").strip() and (c.get("named_people_count") or 0) > 0:
            left["has an address and a named person"] += 1; continue
        st = (c.get("state") or "").strip()
        st, src = STATE_NAMES.get(st.lower(), st.upper()), "state on file"
        if st not in STATES:
            st, src = (place.get("region") if place.get("country") == "US" else None), "phone area code"
        out.append({**c, "_state": st or "??", "_state_from": src if st else "unknown"})
    return out, dict(left)


def read_page(company_id: str, url: str) -> tuple[str, str]:
    """(evidence file relative to the evidence folder, page text without the two header lines). ('', '') when nothing was saved."""
    r = subprocess.run([sys.executable, "-I", PAGETEXT, company_id, url], capture_output=True, text=True, timeout=180)
    path = next((w for line in (r.stdout + r.stderr).splitlines() for w in line.split() if w.endswith(".txt") and os.path.isfile(w)), "")
    if not path:
        return "", ""
    return os.path.relpath(path, EVID), "\n".join(open(path, errors="ignore").read().split("\n")[2:])


def page_json(text: str):
    try:
        return json.loads(text[text.index("{"):text.rindex("}") + 1])
    except ValueError:
        return None


def blocked_reason(state: str, text: str) -> str | None:
    """Why a search page cannot be used, or None when it answered with results."""
    if ROBOT.search(text):
        return "robot check or refusal: " + re.sub(r"\s+", " ", ROBOT.search(text).group(0))
    if state == "TX":
        d = page_json(text)
        return None if isinstance(d, dict) and d.get("success") is not None else "the search did not answer with its result list"
    if len(text.strip()) < 200:
        return "the page is empty to a plain page read (the search needs a form or a script)"
    return "no result list on the page: the search is a form, not a page that can be read"


def decide_tx(company: dict, hits: list[dict], details: dict, people: list[str]) -> dict:
    """Step 3 for Texas. hits = the search rows with exactly the company's legal name; details = taxpayerId -> record."""
    keyed = []
    for h in hits:
        d = details.get(h["taxpayerId"]) or {}
        officers = [o for o in d.get("officerInfo") or [] if (o.get("AGNT_NM") or "").strip()]
        city = squash(company.get("city")) and squash(company.get("city")) == squash(d.get("mailingAddressCity"))
        officer = next((o["AGNT_NM"] for o in officers if any(squash(p) == squash(o["AGNT_NM"]) for p in people if p)), None)
        if city or officer:
            keyed.append((d, "the mailing city is the city on file" if city else f"officer {officer} is a person on file"))
    if len(keyed) == 1:
        d, key = keyed[0]
        active = (d.get("rightToTransactTX") or "").upper() == "ACTIVE" and (d.get("sosRegistrationStatus") or "ACTIVE").upper() in ("ACTIVE", "")
        return {"outcome": "matched" if active else "inactive", "key": key, "record": d}
    if len(keyed) > 1:
        return {"outcome": "ambiguous", "why": f"{len(keyed)} records with this name agree with the file"}
    if len(hits) > 1:
        return {"outcome": "ambiguous", "why": f"{len(hits)} records with this name and none agrees with the city or a person on file"}
    if len(hits) == 1:
        return {"outcome": "name_only", "why": "one record with this name; its city is not the city on file and no officer is on file"}
    return {"outcome": "not_found", "why": "no record with exactly this legal name"}


def _addr(label: str, street, city, state, zipc, own: bool = True) -> dict | None:
    street = (street or "").strip()
    return {"label": label, "street": street, "city": (city or "").strip(), "state": (state or "").strip(), "zip": (zipc or "").strip(), "own": own} if street else None


def norm_tx(d: dict) -> dict:
    active = (d.get("rightToTransactTX") or "").upper() == "ACTIVE" and (d.get("sosRegistrationStatus") or "ACTIVE").upper() in ("ACTIVE", "")
    officers = []
    for o in d.get("officerInfo") or []:
        name, title = (o.get("AGNT_NM") or "").strip(), (o.get("AGNT_TITL_TX") or "").strip()
        if name and not AGENT_SERVICE.search(name) and not any(p["name"] == name and p["title"] == title for p in officers):
            officers.append({"name": name, "title": title})
    return {"id": d.get("taxpayerId"), "name": d.get("name"), "active": active, "status": f"{d.get('rightToTransactTX')} / {d.get('sosRegistrationStatus')}",
            "date": d.get("effectiveSosRegistrationDate"), "file_number": d.get("sosFileNumber"), "emails": [],
            "addresses": [a for a in [_addr("mailing address", d.get("mailingAddressStreet"), d.get("mailingAddressCity"), d.get("mailingAddressState"), d.get("mailingAddressZip"))] if a],
            "officers": officers, "_evidence": d.get("_evidence"), "_url": d.get("_url")}


def norm_open(state: str, d: dict) -> dict:
    """One open-data row as the common record. Only an address the registry gives as the company's own is kept as "own"."""
    if state == "NY":
        agent = d.get("registered_agent_name") or ""
        service = lambda *v: any(AGENT_SERVICE.search(x or "") for x in v)
        at_agent = squash(d.get("location_address_1")) == squash(d.get("registered_agent_address_1")) and service(agent)
        own_process = legal_key(d.get("dos_process_name")) == legal_key(d.get("current_entity_name"))
        addresses = [_addr("location", d.get("location_address_1"), d.get("location_city"), d.get("location_state"), d.get("location_zip"), own=not at_agent),
                     _addr("address for service of process, in the company's name" if own_process else "address for service of process (another name)",
                           d.get("dos_process_address_1"), d.get("dos_process_city"), d.get("dos_process_state"), d.get("dos_process_zip"), own=own_process and not service(d.get("dos_process_name")))]
        chair = (d.get("chairman_name") or "").strip()
        officers = [{"name": chair, "title": "Chairman"}] if chair and not service(chair) and legal_key(chair) != legal_key(d.get("current_entity_name")) else []
        return {"id": d.get("dos_id"), "name": d.get("current_entity_name"), "active": True, "status": "listed in Active Corporations", "date": (d.get("initial_dos_filing_date") or "")[:10],
                "addresses": [a for a in addresses if a], "officers": officers, "emails": []}
    if state == "CT":
        status = " / ".join(x for x in (d.get("status"), d.get("sub_status")) if x)
        return {"id": d.get("accountnumber"), "name": d.get("name"), "active": (d.get("status") or "") == "Active", "status": status, "date": (d.get("date_registration") or "")[:10],
                "addresses": [a for a in [_addr("business address", d.get("billingstreet"), d.get("billingcity"), d.get("billingstate"), d.get("billingpostalcode"))] if a],
                "officers": [], "emails": [e for e in [(d.get("business_email_address") or "").strip().lower()] if e]}
    status = d.get("entitystatus") or ""
    return {"id": d.get("entityid"), "name": d.get("entityname"), "active": bool(status) and not NOT_ACTIVE.search(status), "status": status, "date": (d.get("entityformdate") or "")[:10],
            "addresses": [a for a in [_addr("principal address", d.get("principaladdress1"), d.get("principalcity"), d.get("principalstate"), d.get("principalzipcode"))] if a],
            "officers": [], "emails": []}


def decide(company: dict, records: list[dict], people: list[str]) -> dict:
    """Step 3 for any registry: records = the common records whose legal name is exactly the company's."""
    keyed = []
    for d in records:
        city = squash(company.get("city")) and any(squash(company.get("city")) == squash(a["city"]) for a in d["addresses"] if a["own"])
        officer = next((o["name"] for o in d["officers"] if any(squash(p) == squash(o["name"]) for p in people if p)), None)
        email = next((e for e in d["emails"] if e in [str(x).strip().lower() for x in company.get("emails") or []]), None)
        if city or officer or email:
            keyed.append((d, "the registry address city is the city on file" if city else f"officer {officer} is a person on file" if officer else "the registry prints an email on file"))
    if len(keyed) == 1:
        return {"outcome": "matched" if keyed[0][0]["active"] else "inactive", "key": keyed[0][1], "norm": keyed[0][0]}
    if len(keyed) > 1:
        return {"outcome": "ambiguous", "why": f"{len(keyed)} records with this name agree with the file"}
    if len(records) > 1:
        return {"outcome": "ambiguous", "why": f"{len(records)} records with this name and none agrees with the city, an email or a person on file"}
    if len(records) == 1:
        return {"outcome": "name_only", "why": "one record with this name; its city is not the city on file and no email or officer is on file"}
    return {"outcome": "not_found", "why": "no record with exactly this legal name"}


def open_query(state: str, name: str) -> str:
    _, url, field = OPEN_DATA[state]
    where = f"starts_with(upper({field}),'{search_name(name).upper().replace(chr(39), chr(39) * 2)}')"
    return f"{url}?$limit=50&$order={field}&$where={urllib.parse.quote(where)}"


def run_open(state: str, todo: list[dict], people_of: dict, limit: int | None = None, reader=read_page, sleep=time.sleep, log=print) -> None:
    """ROUND 146.3: one query per company against the state's open-data set. The saved answer is the evidence."""
    os.makedirs(STATE_DIR, exist_ok=True)
    path = os.path.join(STATE_DIR, f"{state}-open.json")
    done = json.load(open(path)) if os.path.exists(path) else {}
    label = OPEN_DATA[state][0]
    for n, c in enumerate(todo[:limit] if limit else todo):
        cid = c["id"]
        if cid in done:
            continue
        url = open_query(state, c["name"])
        ev, text = reader(cid, url); sleep(GAP)
        rec = {"registry": label, "query": url, "at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "evidence": [ev] if ev else [], "urls": [url], "asked": True}
        try:
            rows = json.loads(text[text.index("["):text.rindex("]") + 1])
        except ValueError:
            rows = None
        if not isinstance(rows, list) or (rows and not isinstance(rows[0], dict)):
            rec.update(outcome="blocked", why="the data set did not answer with rows")
        else:
            same = [{**norm_open(state, r), "_evidence": ev, "_url": url} for r in rows if legal_key(r.get(OPEN_DATA[state][2])) == legal_key(c["name"])]
            rec.update(decide(c, same, people_of.get(cid, [])), listed=len(rows))
        done[cid] = rec
        json.dump(done, open(path, "w"), indent=1, ensure_ascii=False)
        log(f"{state} {n + 1}/{len(todo)} {c['name'][:40]!r}: {rec['outcome']}")


def run_state(state: str, todo: list[dict], people_of: dict, limit: int | None = None, reader=read_page, sleep=time.sleep, log=print) -> None:
    """Step 2. Results go to 145-3-state/<state>.json after every company, so an interrupted run resumes."""
    os.makedirs(STATE_DIR, exist_ok=True)
    path = os.path.join(STATE_DIR, f"{state}.json")
    done = json.load(open(path)) if os.path.exists(path) else {}
    label, search = REGISTRIES[state]
    for n, c in enumerate(todo[:limit] if limit else todo):
        cid = c["id"]
        if cid in done:
            continue
        blocked = next((r for r in done.values() if r["outcome"] == "blocked"), None)
        url = search.format(q=urllib.parse.quote(search_name(c["name"]) if state == "TX" else c["name"]))
        now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        if blocked:   # the registry already refused once: recorded for every company, no more requests
            done[cid] = {"outcome": "blocked", "why": blocked["why"], "registry": label, "query": url, "at": now, "evidence": [blocked["evidence"][0]] if blocked.get("evidence") else [], "asked": False}
        else:
            ev, text = reader(cid, url); sleep(GAP)
            rec = {"registry": label, "query": url, "at": now, "evidence": [ev] if ev else [], "urls": [url], "asked": True}
            why = blocked_reason(state, text)
            if why:
                rec.update(outcome="blocked", why=why)
            else:
                rows = [r for r in (page_json(text) or {}).get("data") or [] if legal_key(r.get("name")) == legal_key(c["name"])]
                details = {}
                for r in rows[:5]:
                    durl = TX_DETAIL.format(id=r["taxpayerId"])
                    dev, dtext = reader(cid, durl); sleep(GAP)
                    d = (page_json(dtext) or {}).get("data")
                    if isinstance(d, dict):
                        details[r["taxpayerId"]] = {**d, "_evidence": dev, "_url": durl}
                    rec["urls"].append(durl); rec["evidence"] += [dev] if dev else []
                rec.update(decide_tx(c, rows[:5], details, people_of.get(cid, [])), listed=len((page_json(text) or {}).get("data") or []))
            done[cid] = rec
        json.dump(done, open(path, "w"), indent=1, ensure_ascii=False)
        if done[cid].get("asked"):
            log(f"{state} {n + 1}/{len(todo)} {c['name'][:40]!r}: {done[cid]['outcome']}")


def row_of(c: dict, r: dict) -> dict | None:
    """One 132-1.json row for a matched or an inactive record. Every value is copied from the saved record text."""
    if r["outcome"] not in ("matched", "inactive"):
        return None
    d = r.get("norm") or norm_tx(r["record"]); ev = d["_evidence"]
    row = {"company_id": c["id"], "name": c["name"], "status": "data" if r["outcome"] == "matched" else "registry_inactive",
           "queries": [f"registry: {r['query']}"] + [f"pagetext: {u}" for u in r["urls"]], "urls_opened": r["urls"],
           "registry": {"registry": r["registry"], "legal_name": d.get("name"), "registry_status": d.get("status"), "registration_date": d.get("date"), "record_id": d.get("id"),
                        "matched_on": r["key"], "evidence_file": ev, "url": d["_url"]},
           "notes": []}
    if r["outcome"] == "inactive":
        row["notes"].append({"field": "registry_status", "value": d.get("status"), "evidence_file": ev,
                             "why": "the registry record is not active: kept as a fact; its address and officers are not proposed"})
        return row
    own = [a for a in d["addresses"] if a["own"]]
    if own:
        row["address"] = {"street": own[0]["street"], "city": own[0]["city"], "state": own[0]["state"], "zip": own[0]["zip"], "evidence_file": ev, "kind": own[0]["label"]}
    if d["officers"]:   # a registered agent is listed only when the registry also gives him as an officer
        row["people"] = [{"name": o["name"], "title": o["title"], "evidence_file": ev, "url": d["_url"]} for o in d["officers"]]
    return row


def payload(todo: list[dict], results: dict) -> tuple[list[dict], list[dict]]:
    """Ledger rows. A blocked registry is recorded under the method name registry_blocked, which counts for no method: a
    company whose registry could not be read stays "not finished", never "not public"."""
    cands, atts = [], []
    for c in todo:
        r = results.get(c["id"])
        if not r:
            continue
        row = row_of(c, r)
        n = 0
        if row and row["status"] == "data":
            base = {"company_id": c["id"], "source_type": "registry", "source_url": row["registry"]["url"], "evidence_file": row["registry"]["evidence_file"], "found_at": r["at"], "found_by": "cc3", "decision": "queued"}
            a = row.get("address")
            blank = lambda k: not (c.get(k) or "").strip()
            if a:
                full = ", ".join(x for x in (a["street"], a["city"], f"{a['state']} {a['zip']}".strip()) if x)
                onfile, street = (c.get("address") or "").strip(), a["street"].split()
                same = len(street) > 1 and re.search(rf"\b{re.escape(street[0])}\s+{re.escape(street[1])}\b", onfile, re.I)
                if blank("address"):
                    cands.append({**base, "kind": "address", "value": full, "reason": f"registry {a['kind']} ({r['registry']}): blank on file, not yet written"})
                elif not same:   # the owner decides: a mailing address is often a home or an accountant, not the shop
                    cands.append({**base, "kind": "address", "value": full, "reason": f"found {full} (registry {a['kind']}); on file {onfile}"[:500]})
                for kind, value in (("city", a["city"]), ("state", a["state"])):
                    if value and blank(kind):
                        cands.append({**base, "kind": kind, "value": value, "reason": f"registry record ({r['registry']}): blank on file, not yet written"})
            seen = set()
            who = "person not on file" if not (c.get("named_people_count") or 0) else "not compared with the named people on file"
            for p in row.get("people", []):
                if p["name"] not in seen:
                    seen.add(p["name"]); cands.append({**base, "kind": "person_name", "value": p["name"], "reason": f"registry officer ({r['registry']}): {who}"})
                if p["title"]:
                    cands.append({**base, "kind": "person_title", "value": f"{p['name']} — {p['title']}", "reason": f"registry officer ({r['registry']}): {who}"})
            n = len([x for x in cands if x["company_id"] == c["id"]])
        atts.append({"company_id": c["id"], "method": "registry_blocked" if r["outcome"] == "blocked" else "registry", "query": r["query"][:1000], "result_count": n, "at": r["at"]})
    return cands, atts


def numbers(todo: list[dict], results: dict) -> dict:
    by: dict = collections.defaultdict(collections.Counter)
    for c in todo:
        r = results.get(c["id"])
        by[c["_state"]]["tried" if r else "not run"] += 1
        if r:
            by[c["_state"]][r["outcome"]] += 1
    rows = [row_of(c, results[c["id"]]) for c in todo if c["id"] in results]
    rows = [r for r in rows if r]
    return {"per_state": {s: dict(v) for s, v in by.items()},
            "addresses_proposed": sum(1 for r in rows if r.get("address")), "people_proposed": sum(len(r.get("people", [])) for r in rows),
            "inactive": [{"company_id": r["company_id"], "name": r["name"], "status": r["notes"][0]["value"], "registration_date": r["registry"]["registration_date"], "registry": r["registry"]["registry"]} for r in rows if r["status"] == "registry_inactive"],
            "blocked_why": {s: next((results[c["id"]]["why"] for c in todo if c["_state"] == s and results.get(c["id"], {}).get("outcome") == "blocked"), None) for s in by}}


def load_results(open_data: bool = False) -> dict:
    out = {}
    for f in glob.glob(os.path.join(STATE_DIR, "*.json")):
        if f.endswith("-open.json") == open_data:
            out.update(json.load(open(f)))
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--export", default=os.path.join(APPL, "companies-export.json"))
    ap.add_argument("--list", action="store_true"); ap.add_argument("--run", metavar="STATE"); ap.add_argument("--limit", type=int)
    ap.add_argument("--run-open", metavar="STATE", help="ROUND 146.3: the state's official open-data set")
    ap.add_argument("--emit", action="store_true"); ap.add_argument("--open", action="store_true", help="emit the open-data results")
    ap.add_argument("--out", default="145-3", help="name of the research file and of the payload folder")
    a = ap.parse_args()
    todo, left = select(json.load(open(a.export)))
    extra = os.path.join(APPL, "onfile-extra.json")
    people_of = {k.lower(): [p.get("name") for p in v.get("people") or []] for k, v in (json.load(open(extra)) if os.path.exists(extra) else {}).items()}
    if a.list:
        print(json.dumps({"selected": len(todo), "left_out": left, "per_state": dict(collections.Counter(c["_state"] for c in todo).most_common()),
                          "state_from": dict(collections.Counter(c["_state_from"] for c in todo))}, indent=1))
    if a.run:
        run_state(a.run, [c for c in todo if c["_state"] == a.run], people_of, a.limit)
    if a.run_open:
        run_open(a.run_open, [c for c in todo if c["_state"] == a.run_open], people_of, a.limit)
    if a.emit:
        results = load_results(a.open)
        todo = [c for c in todo if c["id"] in results]
        rows = [r for r in (row_of(c, results[c["id"]]) for c in todo if c["id"] in results) if r]
        json.dump(rows, open(os.path.join(APPL, f"{a.out}.json"), "w"), indent=1, ensure_ascii=False)
        num = numbers(todo, results); json.dump(num, open(os.path.join(APPL, f"{a.out}-numbers.json"), "w"), indent=1, ensure_ascii=False)
        cands, atts = payload(todo, results)
        out = os.path.join(APPL, "registry-payload" if a.out == "145-3" else f"registry-payload-{a.out}"); os.makedirs(out, exist_ok=True)
        for old in glob.glob(os.path.join(out, "*.json")):
            os.remove(old)
        calls = []
        for key, items, path in (("candidates", cands, "/api/v1/perfume/research/candidates"), ("attempts", atts, "/api/v1/perfume/research/attempts")):
            for n, i in enumerate(range(0, len(items), BATCH), 1):
                json.dump({key: items[i:i + BATCH]}, open(os.path.join(out, f"{key}-{n:03d}.json"), "w"), ensure_ascii=False)
                calls.append({"file": f"{key}-{n:03d}.json", "method": "POST", "path": path, "rows": len(items[i:i + BATCH])})
        json.dump({"send_in_this_order": calls, "candidates": len(cands), "attempts": len(atts),
                   "attempts_by_method": dict(collections.Counter(x["method"] for x in atts)), "candidates_by_kind": dict(collections.Counter(x["kind"] for x in cands)),
                   "note": "registry_blocked counts for no research method: those companies stay not finished"}, open(os.path.join(out, "manifest.json"), "w"), indent=1)
        print(json.dumps({"rows": len(rows), **num, "payload_files": len(calls), "candidates": len(cands), "attempts": len(atts)}, indent=1, ensure_ascii=False)[:3000])
    return 0


if __name__ == "__main__":
    sys.exit(main())
