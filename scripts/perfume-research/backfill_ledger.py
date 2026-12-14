#!/usr/bin/env python3
"""backfill_ledger.py — load every research result file into the Contact Match Engine ledger (ROUND 133.3 / 137.3).

Reads, from the research folder (default ~/Downloads/_claude-work/applists):
  13x-*.checked.json        coder result rows that passed check_evidence.py   -> candidates + attempts
  13x-*.json (same round)   the raw rows, only for the "why" / note of a row   -> reason on rejected pages
  exa-hits.json, t3-hits-*  pages that print a company's exact email           -> social-link candidates + attempts
  apply-*.log.json          the applier's log: companies touched, conflict lines
  leaked-status-final.json  WHAT IS ON FILE NOW for each company (lead's live re-count)
  audit-view.json           the people on file for each company

THE DECISION ON EVERY CANDIDATE (ROUND 137.3 — the ledger must tell the truth):
  1. applied   ONLY when the found value equals the value on file now. Phones are compared on their last 10 digits,
               websites on the host, text without case, accents, punctuation or spaces
               (an address also counts when one of the two lines starts with the other). Being in an apply log is NOT
               enough: the applier only fills blanks, so a found value that met a different value was never written.
  2. queued    found value differs from the value on file      -> reason "found <value>; on file <value>"
  3. queued    field blank on file                             -> reason "found, not yet written"
  4. rejected  every page opened in a row that ended "none" (or not perfume) -> one website candidate per page,
               reason = the row's own why / note, source_type by host
  5. queued    every conflict line of an apply log ("<company>: app <x> / found <y>") -> reason "found <y>; on file <x>"
  6. --plan    prints the counts; rows_skipped_with_reason lists every row or value that could not be placed.

SAFE TO RUN TWICE. The server stores the same company + kind + value + source_url once, and the same
company + method + query + moment once; every attempt from this loader carries one fixed moment (BACKFILL_AT).

DEFAULT IS A DRY RUN. Sending needs --post plus --base-url and a session cookie in IH35_SESSION_COOKIE
(owner login; never printed or written). The lead runs the real backfill, after reading the plan.

Usage:
  python3 scripts/perfume-research/backfill_ledger.py --plan      # counts -> <dir>/backfill-plan.json, sends nothing
  python3 scripts/perfume-research/backfill_ledger.py --out /tmp/ledger-payload.json
  IH35_SESSION_COOKIE='...' python3 scripts/perfume-research/backfill_ledger.py --post --base-url https://<host>
"""
import argparse, glob, json, os, re, subprocess, sys, unicodedata, urllib.error, urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from runners.extract import DIRECTORY, PEOPLE_SEARCH, PRESS, REGISTRY  # noqa: E402  (one host list for runners and loader)

BACKFILL_AT = "2026-12-14T00:00:00Z"   # one fixed moment for every backfilled attempt: makes a re-run a no-op
BATCH = 500
ON_FILE = "leaked-status-final.json"
ON_FILE_EXTRA = "onfile-extra.json"   # optional, exported by the lead from the Owner tab: person titles and social links
REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SAME_CACHE: dict[tuple, bool] = {}    # (kind, found, on file) -> sameFieldValue() of contact-match.rules.ts, asked once per run
PENDING: set[tuple] = set()           # pairs that differ by the loader's own strict comparison: the shared rule decides them
PEOPLE_ON_FILE = "audit-view.json"
UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)
SOCIAL = (("facebook.com", "facebook"), ("instagram.com", "instagram"), ("linkedin.com", "linkedin"))
SEARCH_HOSTS = re.compile(r"(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com|search\.yahoo\.com|yandex\.[a-z]+|exa\.ai)$", re.I)
OLD_REGISTRY = ("uspto.gov", "sunbiz.org", "sos.", "opencorporates.com", "gov.uk", "rks-gov.net", "denue.inegi.org.mx")
COUNTRY = {"us": "US", "usa": "US", "unitedstates": "US", "unitedstatesofamerica": "US", "eeuu": "US", "estadosunidos": "US",
           "mexico": "MX", "canada": "CA", "unitedkingdom": "GB", "uk": "GB", "greatbritain": "GB", "england": "GB",
           "unitedarabemirates": "AE", "uae": "AE", "emiratosarabesunidos": "AE", "spain": "ES", "espana": "ES", "france": "FR",
           "germany": "DE", "deutschland": "DE", "italy": "IT", "italia": "IT", "netherlands": "NL", "belgium": "BE",
           "portugal": "PT", "poland": "PL", "polska": "PL", "czechrepublic": "CZ", "czechia": "CZ", "russia": "RU",
           "ukraine": "UA", "turkey": "TR", "turkiye": "TR", "india": "IN", "china": "CN", "hongkong": "HK", "japan": "JP",
           "panama": "PA", "colombia": "CO", "brazil": "BR", "brasil": "BR", "paraguay": "PY", "uruguay": "UY",
           "argentina": "AR", "chile": "CL", "peru": "PE", "venezuela": "VE", "ecuador": "EC", "guatemala": "GT",
           "honduras": "HN", "elsalvador": "SV", "costarica": "CR", "nicaragua": "NI", "dominicanrepublic": "DO",
           "republicadominicana": "DO", "puertorico": "PR", "aruba": "AW", "curacao": "CW", "israel": "IL",
           "saudiarabia": "SA", "kuwait": "KW", "qatar": "QA", "singapore": "SG", "australia": "AU", "switzerland": "CH",
           "austria": "AT", "greece": "GR", "sweden": "SE", "norway": "NO", "denmark": "DK", "finland": "FI",
           "ireland": "IE", "sanmarino": "SM", "mongolia": "MN", "kosovo": "XK", "georgia": "GE", "latvia": "LV",
           "lithuania": "LT", "estonia": "EE", "romania": "RO", "bulgaria": "BG", "hungary": "HU", "slovakia": "SK",
           "monaco": "MC", "malta": "MT", "cyprus": "CY", "lebanon": "LB", "egypt": "EG", "morocco": "MA", "southafrica": "ZA",
           "nigeria": "NG", "pakistan": "PK", "bangladesh": "BD", "thailand": "TH", "malaysia": "MY", "indonesia": "ID",
           "philippines": "PH", "vietnam": "VN", "southkorea": "KR", "korea": "KR", "taiwan": "TW", "newzealand": "NZ",
           "bolivia": "BO", "cuba": "CU", "jamaica": "JM", "bahamas": "BS", "trinidadandtobago": "TT", "haiti": "HT",
           "belize": "BZ", "luxembourg": "LU", "slovenia": "SI", "croatia": "HR", "serbia": "RS", "bahrain": "BH", "oman": "OM",
           "jordan": "JO", "iraq": "IQ", "iran": "IR", "kazakhstan": "KZ", "belarus": "BY", "armenia": "AM", "azerbaijan": "AZ"}
US_STATE = {squash_: ab for squash_, ab in (
    ("alabama", "AL"), ("alaska", "AK"), ("arizona", "AZ"), ("arkansas", "AR"), ("california", "CA"), ("colorado", "CO"),
    ("connecticut", "CT"), ("delaware", "DE"), ("florida", "FL"), ("georgia", "GA"), ("hawaii", "HI"), ("idaho", "ID"),
    ("illinois", "IL"), ("indiana", "IN"), ("iowa", "IA"), ("kansas", "KS"), ("kentucky", "KY"), ("louisiana", "LA"),
    ("maine", "ME"), ("maryland", "MD"), ("massachusetts", "MA"), ("michigan", "MI"), ("minnesota", "MN"),
    ("mississippi", "MS"), ("missouri", "MO"), ("montana", "MT"), ("nebraska", "NE"), ("nevada", "NV"),
    ("newhampshire", "NH"), ("newjersey", "NJ"), ("newmexico", "NM"), ("newyork", "NY"), ("northcarolina", "NC"),
    ("northdakota", "ND"), ("ohio", "OH"), ("oklahoma", "OK"), ("oregon", "OR"), ("pennsylvania", "PA"),
    ("rhodeisland", "RI"), ("southcarolina", "SC"), ("southdakota", "SD"), ("tennessee", "TN"), ("texas", "TX"),
    ("utah", "UT"), ("vermont", "VT"), ("virginia", "VA"), ("washington", "WA"), ("westvirginia", "WV"),
    ("wisconsin", "WI"), ("wyoming", "WY"), ("districtofcolumbia", "DC"), ("puertorico", "PR"))}


# ── comparison ("equal to the value on file") ──────────────────────────────────────────────────────────────────
def squash(s) -> str:
    """Text without case, accents, punctuation or spaces."""
    t = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]", "", t)


def last10(s) -> str:
    d = re.sub(r"\D", "", str(s or ""))
    return d[-10:] if len(d) >= 7 else ""


def host_of(url: str) -> str:
    return re.sub(r"^(https?://)?(www\.)?", "", (url or "").strip().lower()).split("/")[0].split("?")[0]


def country_code(s) -> str:
    q = squash(s)
    return COUNTRY.get(q, q.upper() if len(q) == 2 else q)


def state_code(s) -> str:
    q = squash(s)
    return US_STATE.get(q, q.upper() if len(q) == 2 else q)


def on_file_equal(kind: str, found: str, on_file) -> bool:
    """True only when the found value is the value on file. `on_file` is one value or a list (phones, people)."""
    for v in (on_file if isinstance(on_file, list) else [on_file]):
        if not v:
            continue
        if SAME_CACHE.get((kind, str(found), str(v))):     # the shared rule sameFieldValue() said: the same value
            return True
        if kind == "phone":
            if last10(found) and last10(found) == last10(v):
                return True
        elif kind == "website":
            if host_of(found) and host_of(found) == host_of(v):
                return True
        elif kind in ("facebook", "instagram", "linkedin"):   # a social link is the same only when host AND page match
            page = lambda u: host_of(u) + "/" + squash(re.sub(r"^(https?://)?[^/]+", "", str(u or "")).split("?")[0])
            if page(found) == page(v):
                return True
        elif kind == "country":
            if country_code(found) and country_code(found) == country_code(v):
                return True
        elif kind == "state":     # "New York" and "NY" are the same state
            if state_code(found) and state_code(found) == state_code(v):
                return True
        elif kind == "address":   # the on-file address is one full line: the found street must be that line or its street part
            f, o = squash(found), squash(v)
            short, long = sorted((f, o), key=len)      # either may carry the city after the street
            if f and (f == o or (len(short) >= 10 and re.search(r"\d", short) and long.startswith(short))):
                return True
        elif squash(found) and squash(found) == squash(v):
            return True
    return False


def decision_for(kind: str, found: str, on_file, compare: str = "") -> tuple[str, str | None]:
    """(decision, reason). The ONLY place a candidate can become applied, and only through on_file_equal()."""
    values = [v for v in (on_file if isinstance(on_file, list) else [on_file]) if v]
    if on_file_equal(kind, found, on_file) or (bool(compare) and on_file_equal(kind, compare, on_file)):
        return "applied", "confirms the value on file"
    if not values or kind == "person_name":      # another person on file is not a conflict: this person is not written yet
        return "queued", "found, not yet written"
    PENDING.update((kind, str(found), str(v)) for v in values)
    return "queued", f"found {found}; on file {'; '.join(str(v) for v in values[:3])}"[:1900]


# ── what is on file now ────────────────────────────────────────────────────────────────────────────────────────
def load_on_file(root: str) -> tuple[dict, dict, dict]:
    """(company_id -> record, company_id -> [person], squashed company name -> company_id or None when ambiguous)."""
    path = os.path.join(root, ON_FILE)
    if not os.path.exists(path):
        sys.exit(f"{ON_FILE} is not in {root}: without what is on file now, nothing can be marked truthfully")
    rows = json.load(open(path))
    recs = {str(r["id"]).lower(): r for r in rows if r.get("id")}
    for r in rows:                                   # a merged record is read through to the record it was merged into
        m = str(r.get("merged") or "").lower()
        if UUID.match(m) and m in recs:
            recs[str(r["id"]).lower()] = {**recs[m], "_merged_into": m}
    people: dict[str, list] = {}
    ppath = os.path.join(root, PEOPLE_ON_FILE)
    if os.path.exists(ppath):
        for p in json.load(open(ppath)):
            if p.get("kind") == "person" and p.get("company_id"):
                people.setdefault(str(p["company_id"]).lower(), []).append(p)
    names: dict[str, str | None] = {}
    for cid, r in recs.items():
        k = squash(r.get("name"))
        if k and not r.get("_merged_into"):
            names[k] = cid if names.get(k, cid) == cid else None
    return recs, people, names


def ask_shared_rule(pairs: set[tuple]) -> None:
    """One call to the rules bridge: sameFieldValue(kind, found, on file) for every pair the strict comparison left different."""
    todo = sorted(p for p in pairs if p not in SAME_CACHE)
    if not todo:
        return
    ops = [{"fn": "sameFieldValue", "args": list(p)} for p in todo]
    r = subprocess.run(["npx", "tsx", "scripts/perfume-research/rules_bridge.ts"], input=json.dumps(ops), capture_output=True, text=True, cwd=REPO)
    if r.returncode != 0:
        sys.exit(f"rules bridge failed (sameFieldValue): {r.stderr.strip()[-300:]}")
    for p, same in zip(todo, json.loads(r.stdout)):
        SAME_CACHE[p] = bool(same)


def load_extra(root: str) -> tuple[dict, dict]:
    """onfile-extra.json -> (company_id -> {facebook, instagram, linkedin}, company_id -> [{name, title}]). Both empty when absent."""
    path = os.path.join(root, ON_FILE_EXTRA)
    if not os.path.exists(path):
        return {}, {}
    d = json.load(open(path))
    cos = d.get("companies") or []
    cos = [{"id": k, **v} for k, v in cos.items()] if isinstance(cos, dict) else cos
    social = {str(c.get("id") or c.get("company_id")).lower(): c for c in cos}
    titled: dict[str, list] = {}
    for p in d.get("people") or []:
        if p.get("company_id"):
            titled.setdefault(str(p["company_id"]).lower(), []).append(p)
    return social, titled


def not_written_reason(rec: dict) -> str:
    """Why a found value is still not on the profile."""
    if rec.get("_merged_into"):
        return "found, not written: the company was merged and the field is blank on the record it was merged into"
    if rec.get("archived"):
        return "found, not written: the company is archived"
    return "found, not yet written: never applied"


def on_file_value(kind: str, rec: dict, people: list):
    """The on-file value(s) a found value of this kind is compared with; None = this kind has no on-file field here."""
    if kind == "phone":
        return [rec.get("phone")] + [ph for p in people for ph in (p.get("phones") or [])]
    if kind == "person_name":
        return [p.get("name") for p in people] + ([rec.get("name")] if rec.get("person") else [])
    if kind == "company_name":
        return rec.get("name") or ""
    if kind in ("address", "city", "state", "country", "website"):
        return rec.get(kind) or ""      # blank on file is a value ("nothing written yet"), not a missing field
    return None      # facebook / instagram / linkedin / person_title: the on-file sources carry no such field


# ── sources ────────────────────────────────────────────────────────────────────────────────────────────────────
def found_by_for(filename: str) -> str:
    """130-1 -> cc1, 131-2 -> cc2, 130-3b / 132-3 -> cc3; the lead's own hit files -> lead."""
    m = re.match(r"^\d{3}-([123])", os.path.basename(filename))
    return f"cc{m.group(1)}" if m else "lead"


def source_type_for(url: str, evidence_file: str, method: str = "") -> str:
    """Source type of the page a found value was read from."""
    ev = (evidence_file or "").lower()
    if method == "M8" or "applemail" in ev or (url or "").startswith("AppleMail:"):
        return "owner_mail"
    h = host_of(url) or re.sub(r"^\d+-", "", os.path.basename(ev)).removesuffix(".txt")
    if "linkedin.com" in h:
        return "linkedin"
    if "facebook.com" in h or "instagram.com" in h:
        return "own_social"
    if REGISTRY.search(h) or any(r in h for r in OLD_REGISTRY):
        return "registry"
    return "own_site"


def rejected_source_type(url: str, rec: dict | None = None) -> str:
    """Source type of a page that was opened and rejected: directory / press / people_search / search_summary / own_site.
    Same rule as runners.extract.classify: an unknown host is the business's own site only when the host carries the
    company name, its website host, or the name / domain of one of its emails; anything else is a directory."""
    h = host_of(url)
    if SEARCH_HOSTS.search(h):
        return "search_summary"
    if PEOPLE_SEARCH.search(h):
        return "people_search"
    if "facebook.com" in h or "instagram.com" in h:
        return "own_social"
    if REGISTRY.search(h) or any(r in h for r in OLD_REGISTRY):
        return "registry"
    if DIRECTORY.search(h):
        return "directory"
    if PRESS.search(h):
        return "press"
    rec = rec or {}
    label = squash(h.rsplit(".", 1)[0])
    keys = [squash(rec.get("name")), squash(host_of(str(rec.get("website") or "")).rsplit(".", 1)[0])]
    for e in rec.get("emails") or []:
        local, _, dom = str(e).partition("@")
        keys += [re.sub(r"[^a-z]", "", local.lower()), squash(dom.rsplit(".", 1)[0])]
    own = len(label) >= 5 and any(len(k) >= 5 and (k in label or label in k) for k in keys)
    return "own_site" if own else "directory"


def evidence_header(root: str, evidence_file: str) -> tuple[str, str | None]:
    """(source_url, fetched_at) from the two header lines pagetext.py writes; ('', None) when there is no such file."""
    if not evidence_file:
        return "", None
    p = evidence_file if os.path.isabs(evidence_file) else os.path.join(root, "evidence", evidence_file)
    try:
        with open(p, errors="ignore") as fh:
            l1, l2 = fh.readline().strip(), fh.readline().strip()
    except OSError:
        return "", None
    url = l1[5:].strip() if l1.startswith("URL:") else ""
    at = l2[9:].strip() if l2.startswith("FETCHED:") else None
    return url, (at if at and re.match(r"^\d{4}-\d{2}-\d{2}T", at) else None)


def method_for(query: str) -> str:
    q = query.strip()
    if q.startswith("M8 AppleContacts"):
        return "owner_contacts"
    if q.startswith("M8 AppleMail"):
        return "owner_mail"
    if q.lower().startswith("exasearch:"):
        return "exa_exact_email"
    if q.lower().startswith("pagetext:"):
        return "page_read"
    return "web_search"


def apply_logs(root: str) -> tuple[set[str], list[tuple[str, str]]]:
    """(company ids an apply log touched, [(log file, conflict line)])."""
    done: set[str] = set()
    conflicts: list[tuple[str, str]] = []
    for f in sorted(glob.glob(os.path.join(root, "apply-*.log.json"))):
        try:
            d = json.load(open(f))
        except (OSError, ValueError):
            continue
        if not isinstance(d, dict):
            continue
        if isinstance(d.get("done"), list):
            done |= {str(x).lower() for x in d["done"] if isinstance(x, str) and UUID.match(x)}
        conflicts += [(os.path.basename(f), str(c)) for c in d.get("conflicts") or []]
    return done, conflicts


def raw_reasons(checked_file: str) -> dict[str, str]:
    """company_id -> the row's own why / note, from the raw result file of the same round (130-1.checked.json -> 130-1.json)."""
    out: dict[str, str] = {}
    try:
        rows = json.load(open(checked_file.replace(".checked.json", ".json")))
    except (OSError, ValueError):
        return out
    for r in rows if isinstance(rows, list) else []:
        why = r.get("why") or r.get("note") or r.get("notes")
        if isinstance(why, list):      # notes may be a list of {field, value, why}: the reason is the "why" of each
            why = "; ".join(dict.fromkeys(str(x.get("why") or "") if isinstance(x, dict) else str(x) for x in why))
        elif isinstance(why, dict):
            why = why.get("why") or ""
        if why and r.get("company_id"):
            out[str(r["company_id"]).lower()] = re.sub(r"\s+", " ", str(why)).strip()
    return out


# ── build ──────────────────────────────────────────────────────────────────────────────────────────────────────
def build(root: str, shared_rule: bool = False) -> tuple[list[dict], list[dict], dict]:
    """shared_rule=True: values the strict comparison leaves different are put to sameFieldValue() and the build is done again."""
    PENDING.clear()
    out = _build(root)
    if shared_rule and PENDING:
        ask_shared_rule(set(PENDING))
        out = _build(root)
    return out


def _build(root: str) -> tuple[list[dict], list[dict], dict]:
    recs, people_by_co, names = load_on_file(root)
    social, titled = load_extra(root)
    touched, conflict_lines = apply_logs(root)
    cands: dict[tuple, dict] = {}
    atts: dict[tuple, dict] = {}
    skipped: list[dict] = []
    stats = {"files_read": [os.path.basename(f) for f in sorted(glob.glob(os.path.join(root, "apply-*.log.json")))] + [ON_FILE, PEOPLE_ON_FILE]
                           + ([ON_FILE_EXTRA] if social or titled else []),
             "rows": 0, "rows_none": 0, "on_file_records": len(recs), "apply_log_companies": len(touched), "rows_skipped_with_reason": skipped}
    no_record: set[str] = set()

    def people_of(cid: str, rec: dict) -> list:
        return people_by_co.get(cid, []) + (people_by_co.get(rec["_merged_into"], []) if rec.get("_merged_into") else [])

    def put(row: dict):
        cands.setdefault((row["company_id"], row["kind"], row["value"], row["source_url"]), row)

    def cand(cid, kind, value, evidence_file, found_by, url="", method="", compare="", src_file=""):
        value = re.sub(r"\s+", " ", str(value or "")).strip()
        if not value:
            return
        ev_url, fetched = evidence_header(root, evidence_file)
        source_url = (ev_url or url or "").strip()
        rec = recs.get(cid)
        if rec is None:
            decision, reason = "queued", f"no record for this company in {ON_FILE}: cannot be compared with what is on file"
            if cid not in no_record:
                no_record.add(cid)
                skipped.append({"file": src_file, "company_id": cid, "reason": f"company not in {ON_FILE}; its found values are kept as queued, none marked as written"})
        else:
            tid = rec.get("_merged_into") or cid
            on_file = on_file_value(kind, rec, people_of(cid, rec))
            if kind == "person_title":                      # a. "Name — Title" against the people on file (onfile-extra.json)
                name, _, title = value.partition(" — ")
                known = titled.get(tid)
                person = next((p for p in known or [] if squash(p.get("name")) == squash(name)), None)
                if known is None and tid not in social:
                    decision, reason = "queued", f"title found for {name}; person titles on file not exported yet ({ON_FILE_EXTRA})"
                elif person is None:
                    decision, reason = "queued", "person not on file"
                elif not person.get("title"):
                    decision, reason = "queued", f"title found for {name}, blank on file"
                else:
                    decision, reason = decision_for(kind, title, person["title"])
                    reason = "confirms the title on file" if decision != "queued" else f"found title {title} for {name}; on file {person['title']}"
            elif on_file is None and tid not in social:     # b. social link, but the export with social links is not there yet
                decision, reason = "queued", f"found; {kind} on file not exported yet ({ON_FILE_EXTRA})"
            else:
                if on_file is None:
                    on_file = social[tid].get(kind) or ""
                decision, reason = decision_for(kind, value, on_file, compare)
                if reason == "found, not yet written":      # d. say why it is not written
                    reason = "person not on file: never applied" if kind == "person_name" and not rec.get("_merged_into") and not rec.get("archived") else \
                             "found, not yet written" if kind in ("facebook", "instagram", "linkedin") and not rec.get("_merged_into") and not rec.get("archived") else not_written_reason(rec)
        row = {"company_id": cid, "kind": kind, "value": value[:2000], "source_type": source_type_for(source_url, evidence_file, method),
               "source_url": source_url[:2000], "evidence_file": evidence_file or None, "found_by": found_by, "decision": decision}
        if reason:
            row["reason"] = reason
        if fetched:
            row["found_at"] = fetched
        put(row)

    def att(cid, method, query, result_count=None):
        query = re.sub(r"\s+", " ", str(query or "")).strip()[:2000]
        row = {"company_id": cid, "method": method, "query": query, "at": BACKFILL_AT}
        if result_count is not None:
            row["result_count"] = result_count
        atts.setdefault((cid, method, query), row)

    for f in sorted(glob.glob(os.path.join(root, "13[0-9]-*.checked.json"))):
        base = os.path.basename(f)
        stats["files_read"].append(base)
        who, why_by_co = found_by_for(f), raw_reasons(f)
        for i, r in enumerate(json.load(open(f))):
            cid = str(r.get("company_id") or "").lower()
            if not UUID.match(cid):
                skipped.append({"file": base, "row": i, "reason": "company_id missing or not a UUID"})
                continue
            stats["rows"] += 1
            method = str(r.get("method") or "")
            kw = {"found_by": who, "src_file": base}
            if r.get("company_name_found"):
                cand(cid, "company_name", r["company_name_found"], r.get("company_name_evidence", ""), method=method, **kw)
            for p in r.get("phone") or []:
                cand(cid, "phone", p.get("value"), p.get("evidence_file", ""), method=p.get("method") or method, **kw)
            a = r.get("address") or {}
            if a:
                ev, m = a.get("evidence_file", ""), a.get("method") or method
                full = ", ".join(str(a[k]).strip() for k in ("street", "city", "state", "zip", "country") if a.get(k))
                if a.get("street"):          # a city or country alone is not an address; those are their own candidates
                    cand(cid, "address", full, ev, method=m, compare=str(a["street"]), **kw)
                for k in ("city", "state", "country"):
                    if a.get(k):
                        cand(cid, k, a[k], ev, method=m, **kw)
            if r.get("website"):
                w = str(r["website"])
                cand(cid, "website", w, "", url=w, method=method, **kw)
            for pp in r.get("people") or []:
                cand(cid, "person_name", pp.get("name"), pp.get("evidence_file", ""), url=pp.get("url") or "", method=pp.get("method") or method, **kw)
                if pp.get("title"):
                    cand(cid, "person_title", f'{pp.get("name")} — {pp["title"]}', pp.get("evidence_file", ""), url=pp.get("url") or "", method=pp.get("method") or method, **kw)
            for q in r.get("queries") or []:
                att(cid, method_for(str(q)), q)
            for u in r.get("urls_opened") or []:
                att(cid, "page_read", u, 1)
            # Rule 4 — a row that ended "none" (or not perfume): every page it opened is a rejected candidate.
            if r.get("none") or r.get("not_perfume"):
                stats["rows_none"] += 1
                why = str(r.get("why") or why_by_co.get(cid) or "").strip() or "page opened and read; nothing on it could be tied to this company (row ended none)"
                for u in dict.fromkeys(str(x).strip() for x in r.get("urls_opened") or []):
                    if not re.match(r"^https?://", u, re.I):
                        skipped.append({"file": base, "row": i, "company_id": cid, "reason": f"opened item is not a web page, no rejected-page candidate written: {u[:80]}"})
                        continue
                    put({"company_id": cid, "kind": "website", "value": u[:2000], "source_type": rejected_source_type(u, recs.get(cid)), "source_url": u[:2000],
                         "evidence_file": None, "found_by": who, "decision": "rejected", "reason": why[:1900]})

    for f in sorted(glob.glob(os.path.join(root, "exa-hits.json")) + glob.glob(os.path.join(root, "t3-hits-*.json"))):
        base = os.path.basename(f)
        stats["files_read"].append(base)
        method = "exa_exact_email" if base.startswith("exa") else "t3_page_read"
        for i, h in enumerate(json.load(open(f))):
            cid = str(h.get("cid") or "").lower()
            if not UUID.match(cid):
                skipped.append({"file": base, "row": i, "reason": "cid missing or not a UUID"})
                continue
            stats["rows"] += 1
            url, email = str(h.get("url") or ""), str(h.get("email") or "")
            att(cid, method, f"{email} | {url}", 1)   # the page that prints the email is kept, whatever kind of page it is
            ev = f'{cid}/{h["file"]}' if h.get("file") else ""
            for needle, kind in SOCIAL:
                if needle in host_of(url):
                    cand(cid, kind, url, ev, "lead", url=url, src_file=base)

    # Rule 5 — the applier's conflict lines: "<company>: app <on file> / found <found>".
    for line, log in {line: log for log, line in conflict_lines}.items():   # the same line in two logs is one conflict
        m = re.match(r"^(.*?):\s*app\s+(.*?)\s*/\s*found\s+(.*)$", line)
        if not m:
            skipped.append({"file": log, "reason": f"conflict line not in the form '<company>: app <x> / found <y>': {line[:120]}"})
            continue
        name, app_value, found = (x.strip() for x in m.groups())
        cid = names.get(squash(name))
        if not cid:
            skipped.append({"file": log, "reason": f"conflict line: company '{name}' is not a single record in {ON_FILE} (found {found}; on file {app_value})"})
            continue
        kind = "phone" if last10(found) and not re.search(r"[a-z]{3}", found, re.I) else "address"
        decision, reason = decision_for(kind, found, on_file_value(kind, recs[cid], people_of(cid, recs[cid])))
        if decision == "queued":
            reason = f"found {found}; on file {app_value}"
        same = next((c for c in cands.values() if c["company_id"] == cid and c["kind"] == kind and on_file_equal(kind, found, c["value"])), None)
        if same:      # the same value is already a candidate from a result row: it carries the conflict reason, no second row
            if same["decision"] == "queued":
                same["reason"] = reason
            continue
        row = {"company_id": cid, "kind": kind, "value": found[:2000], "source_type": "import", "source_url": "", "evidence_file": None,
               "found_by": "lead", "decision": decision}
        if reason:
            row["reason"] = reason
        put(row)

    return list(cands.values()), list(atts.values()), stats


def post(base_url: str, path: str, key: str, rows: list[dict], cookie: str) -> dict:
    tot = {"received": 0, "inserted": 0, "duplicates": 0, "unknown_company": set()}
    for i in range(0, len(rows), BATCH):
        req = urllib.request.Request(base_url.rstrip("/") + path, data=json.dumps({key: rows[i:i + BATCH]}).encode(),
                                     headers={"Content-Type": "application/json", "Cookie": cookie}, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=120) as resp:
                r = json.load(resp)
        except urllib.error.HTTPError as e:
            sys.exit(f"STOPPED at batch {i // BATCH + 1} of {path}: HTTP {e.code} {e.read().decode('utf8', 'ignore')[:300]}")
        for k in ("received", "inserted", "duplicates"):
            tot[k] += int(r.get(k, 0))
        tot["unknown_company"] |= set(r.get("unknown_company") or [])
    tot["unknown_company"] = len(tot["unknown_company"])
    return tot


def make_plan(cands: list[dict], atts: list[dict], stats: dict) -> dict:
    by = lambda rows, k: {v: sum(1 for r in rows if r[k] == v) for v in sorted({r[k] for r in rows})}
    by_decision = {"applied": 0, "queued": 0, "rejected": 0, **by(cands, "decision")}
    reasons: dict[str, int] = {}
    for c in cands:
        if c["decision"] == "queued":
            r = c.get("reason") or ""
            k = ("found title <x> for <name>; on file <y>" if r.startswith("found title ") and "; on file " in r else
                 "found <value>; on file <value>" if r.startswith("found ") and "; on file " in r else
                 re.sub(r"^title found for .*?(, blank on file|; person titles)", r"title found for <name>\1", re.sub(r" in leaked-status.*", "", r)))
            reasons[k] = reasons.get(k, 0) + 1
    written = [c for c in cands if c["decision"] == "applied"]   # counting only: decisions are made in decision_for()
    return {"candidates_total": len(cands), "by_decision": by_decision, "queued_by_reason": reasons, "by_found_by": by(cands, "found_by"),
            "by_kind": by(cands, "kind"), "by_source_type": by(cands, "source_type"), "applied_by_kind": by(written, "kind"),
            "attempts_total": len(atts), "by_method": by(atts, "method"), "on_file_records": stats["on_file_records"],
            "files_read": stats["files_read"], "rows_skipped_total": len(stats["rows_skipped_with_reason"]),
            "rows_skipped_with_reason": stats["rows_skipped_with_reason"]}


def emit(out_dir: str, cands: list[dict], atts: list[dict], plan: dict) -> dict:
    """Numbered request bodies, one file per call (at most 500 rows), and manifest.json: the order to send them and the summary to expect."""
    os.makedirs(out_dir, exist_ok=True)
    for old in glob.glob(os.path.join(out_dir, "candidates-*.json")) + glob.glob(os.path.join(out_dir, "attempts-*.json")):
        os.remove(old)
    calls = []
    for key, rows, path in (("candidates", cands, "/api/v1/perfume/research/candidates"), ("attempts", atts, "/api/v1/perfume/research/attempts")):
        for n, i in enumerate(range(0, len(rows), BATCH), 1):
            name = f"{key}-{n:03d}.json"
            json.dump({key: rows[i:i + BATCH]}, open(os.path.join(out_dir, name), "w"), ensure_ascii=False)
            calls.append({"file": name, "method": "POST", "path": path, "rows": len(rows[i:i + BATCH])})
    d = plan["by_decision"]
    manifest = {"send_in_this_order": calls,
                "headers": {"Content-Type": "application/json"},
                "each_answer": "{received, inserted, duplicates, unknown_company, unknown_person} — unknown_company must be []",
                "expected_summary_after_all": {"path": "GET /api/v1/perfume/research/summary", "candidates": len(cands), "by_decision": d,
                                               "by_found_by": plan["by_found_by"], "by_kind": plan["by_kind"], "attempts": len(atts), "by_method": plan["by_method"]},
                "second_send_of_the_same_files": "every answer must say inserted 0 and duplicates = rows",
                "queue_by_reason": plan["queued_by_reason"]}
    json.dump(manifest, open(os.path.join(out_dir, "manifest.json"), "w"), indent=1, ensure_ascii=False)
    return manifest


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--dir", default=os.path.expanduser("~/Downloads/_claude-work/applists"))
    ap.add_argument("--out", help="write the payload (candidates + attempts) to this JSON file")
    ap.add_argument("--plan", nargs="?", const="", metavar="FILE",
                    help="write the counts to FILE (default <dir>/backfill-plan.json) and send nothing")
    ap.add_argument("--emit", metavar="DIR", help="write one request-body file per call and manifest.json into DIR; sends nothing")
    ap.add_argument("--no-shared-rule", action="store_true", help="skip sameFieldValue() (contact-match.rules.ts) on values the strict comparison leaves different")
    ap.add_argument("--post", action="store_true", help="send to the app (default: dry run)")
    ap.add_argument("--base-url", help="app origin, e.g. https://<host> (required with --post)")
    a = ap.parse_args()

    if (a.plan is not None or a.emit) and a.post:
        sys.exit("--plan and --emit send nothing; they cannot be combined with --post")
    cands, atts, stats = build(a.dir, shared_rule=not a.no_shared_rule)
    plan = make_plan(cands, atts, stats)
    if a.emit:
        m = emit(os.path.expanduser(a.emit), cands, atts, plan)
        files = m["send_in_this_order"]
        print(f"EMIT ONLY — nothing sent. {sum(1 for f in files if f['file'].startswith('candidates'))} candidate files ({len(cands)} rows) + "
              f"{sum(1 for f in files if f['file'].startswith('attempts'))} attempt files ({len(atts)} rows), manifest.json -> {a.emit}")
    if a.out:
        json.dump({"candidates": cands, "attempts": atts}, open(a.out, "w"), indent=1)
        print(f"payload written to {a.out}")
    d = plan["by_decision"]
    line = " ".join(f"{k}={v}" for k, v in (("candidates", len(cands)), *d.items(), ("attempts", len(atts)),
                                             ("skipped", plan["rows_skipped_total"]), ("on_file_records", plan["on_file_records"])))
    if a.plan is not None:
        out = a.plan or os.path.join(a.dir, "backfill-plan.json")
        json.dump(plan, open(out, "w"), indent=1, ensure_ascii=False)
        print(f"PLAN ONLY — nothing sent. {line} -> {out}")
        return 0
    print(json.dumps({k: v for k, v in plan.items() if k != "rows_skipped_with_reason"}, indent=1, ensure_ascii=False))
    if not a.post:
        print(f"DRY RUN — nothing sent. {line}. Add --post --base-url <origin> (and IH35_SESSION_COOKIE) to load the ledger.")
        return 0
    cookie = os.environ.get("IH35_SESSION_COOKIE", "")
    if not a.base_url or not cookie:
        sys.exit("--post needs --base-url and the IH35_SESSION_COOKIE environment variable")
    print("candidates:", json.dumps(post(a.base_url, "/api/v1/perfume/research/candidates", "candidates", cands, cookie)))
    print("attempts:  ", json.dumps(post(a.base_url, "/api/v1/perfume/research/attempts", "attempts", atts, cookie)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
