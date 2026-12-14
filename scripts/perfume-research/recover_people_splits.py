#!/usr/bin/env python3
"""CONTACT MATCH ENGINE — recovery, part 2 (ROUND 138.2): split proposals and named people, from SAVED pages only. $0.

No page is fetched, no search is made, nothing is sent anywhere, and this script changes no record: it writes two files
for the lead to act on.

  python3 scripts/perfume-research/recover_people_splits.py --out-dir ~/Downloads/_claude-work/applists

  138-2-splits.json   one entry per company whose record holds two company domains: each domain, the emails under it,
                      what the domain's own saved page says the business is, and a proposal: split | keep together | unclear
  138-2.json          named people, in the coder research row format (people field), for check_evidence.py

A person is a candidate only when the page is the company's own site, own social page or a registry AND
  (A) the page prints the name next to an email that is on file for the company, or
  (B) it is a page on the company's own domain and prints the name with a wanted role beside it.
A name is never built from an email address, and a directory or people-search page is never read.
"""
from __future__ import annotations

import argparse
import collections
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import run_engine  # noqa: E402
from recover_saved import UUID, load_records  # noqa: E402
from runners.base import Page, Rules, host_of, read_page  # noqa: E402
from runners.extract import EMAIL, address_in, classify_page, emails_in, phones_in  # noqa: E402

PEOPLE_SOURCES = ("own_site", "own_social", "registry")
PART = r"[A-ZÀ-Ý][a-zà-ÿ'’]+(?:-[A-ZÀ-Ý][a-zà-ÿ'’]+)?"
LINK = r"(?:de la|de los|del|de|da|dos|van der|van|von|bin|al|y|[A-ZÀ-Ý]\.)"
NAME = re.compile(rf"(?<![\w@.])({PART}(?:[ \t]+(?:{LINK}[ \t]+)?{PART}){{1,3}})(?![\w@])")
# Roles wanted (owner order 138.2): owner, president, director, manager, sales, purchasing / buyer, export.
ROLE = re.compile(
    r"\b(co-?owner|owner|co-?founder|founder|president|vice[ -]president|ceo|chief executive(?: officer)?|managing director|general manager|"
    r"(?:sales|export|purchasing|commercial|operations|store)[ \t]+(?:manager|director)|director(?:a)?[ \t]+(?:general|comercial|de ventas|de compras|of sales|of purchasing)|"
    r"director(?:a)?|manager|buyer|head of (?:sales|purchasing|export)|"
    r"propietari[oa]|dueñ[oa]|presidente|gerente(?:[ \t]+(?:general|comercial|de ventas|de compras))?|fundador(?:a)?|comprador(?:a)?|"
    r"titolare|direttore[ \t]+(?:generale|commerciale)|g[ée]rant(?:e)?|directeur[ \t]+(?:g[ée]n[ée]ral|commercial)|gesch[aä]ftsf[uü]hrer(?:in)?|inhaber(?:in)?|"
    r"representante legal|legal representative|administrador(?:a)?(?:[ \t]+[uú]nic[oa])?|amministratore(?:[ \t]+(?:unico|delegato))?|legale rappresentante|"
    r"vertreten durch|vertretungsberechtigt\w*|directeur de (?:la )?publication|responsable l[ée]gal|contact person|persona de contacto|ansprechpartner(?:in)?|"
    r"dirigeant|pr[ée]sident(?:e)?|eigenaar|bestuurder|zaakvoerder)\b", re.I)
# A "manager" or "director" of something else is not a wanted role (marketing, art, editorial, brand, content, ...).
OTHER_ROLE = re.compile(r"\b(marketing|affiliate|art|editorial|brand|content|social|creative|account|product|project|transition|transformation|it|hr|finance|"
                        r"communications?|pr|digital|design|quality|logistics|warehouse|community|responsabile|testata)\b", re.I)
ELSEWHERE = re.compile(r"\b(at|en|chez|presso|bei|of)[ \t]+[A-Z]|@")
TITLE = r"(?:(?:Mr|Mrs|Ms|Dr|Sr|Sra|Ing|Lic)\.?[ \t]+)?"
# Words that make a capitalised run a menu item, a place or a product line — not a person.
NOT_A_NAME = frozenset("""about account address all and angeles avenue beauty best blog boulevard brand brands business buyer call care cart center centre chief city click
collection collections company conditions contact cookie cookies copyright cosmetics customer customers day delivery department director discover distribution drive duty east
email executive export facebook fragrance fragrances free friday gift group head help here home hours house inc info information instagram international january february march
april may june july august september october november december learn legal limited llc location log login los ltd mail manager marketing men menu message monday more my
new news north office officer online open order orders our owner page parfum perfume perfumes phone policy president privacy product products purchasing quick read reserved
returns rights road sale sales san santa santo saturday search sellers service services sets shipping shop sign skin south states store street suite sunday support team terms
the thursday toilette trading one vision mission values story division department team digital associazione association asociación asociacion fundación fundacion foundation club society makers senior junior extrait oud rose noir intense edition power registro stampa tuesday united us view vice wednesday welcome west wholesale women world york your dear thank thanks best regards sincerely hello""".split())


def is_name(text: str, company: dict) -> bool:
    words = [w for w in re.split(r"[ \t\-]+", text) if w]
    core = [w for w in words if w[0].isupper() and not w.endswith(".")]
    if len(core) < 2 or len(words) > 5:
        return False
    low = [w.lower().strip("'’") for w in words]
    if any(w in NOT_A_NAME for w in low):
        return False
    taken = set(re.findall(r"[a-zà-ÿ]{3,}", (company.get("name") or "").lower())) | {h.split(".")[0] for h in company.get("_own_hosts", [])}
    return not any(w in taken for w in low)


def near_email(name: str, email: str) -> bool:
    """The printed name and the mailbox name agree (john.smith@, jsmith@, smith@) — the name itself always comes from the page."""
    local = re.sub(r"[^a-z]", "", email.split("@")[0].lower())
    parts = [re.sub(r"[^a-zà-ÿ]", "", p.lower()) for p in name.split()]
    parts = [p for p in parts if len(p) >= 3]
    if not parts or not local:
        return False
    first, last = parts[0], parts[-1]
    return first in local or last in local or (len(local) >= 4 and local == first[0] + last)


def role_beside(lines: list[str], i: int, name: str) -> str | None:
    """A wanted role printed WITH the name: "Name, Role" / "Role: Name" on one line, or a line that is only the name with a
    short role line right after or before it. A role somewhere else on the line, or at another firm, does not count."""
    line = lines[i].strip()
    if len(line) > 140 or name not in line:
        return None
    n = re.escape(name)
    m = re.search(rf"{n}[ \t]*[,|:(–—-][ \t]*((?:Senior|Joint|Group|Regional)?[ \t]*[^,|()–—\n]{{0,60}})", line)
    after = m.group(1) if m else ""
    m2 = re.search(rf"([^,|()\n]{{0,45}}?)[ \t]*[:,–—-]?[ \t]*{TITLE}{n}[ \t]*$", line)
    before = m2.group(1) if m2 else ""
    for chunk in (after, before):
        r = ROLE.search(chunk)
        of_something = re.search(r"\b(?:of|de|del|della|dell|du|des|der|van)\W{0,2}$", chunk.strip(), re.I)  # "President of the X Association": X is not a person
        if r and not OTHER_ROLE.search(chunk) and not ELSEWHERE.search(chunk) and not (chunk is before and of_something):
            return chunk.strip(" \t:,–—-")[:60]
    if re.fullmatch(rf"{TITLE}{n}", line):
        # An imprint block: the label line ends with ":" and the name is the line under it ("Geschäftsführer:" / "Representante legal:").
        if i > 0:
            above = lines[i - 1].strip()
            if 0 < len(above) <= 50 and above.endswith(":") and ROLE.search(above) and not OTHER_ROLE.search(above):
                return above.rstrip(": ")
        for j in (i + 1,):  # the role line FOLLOWS the name; a role line above belongs to the name above it
            if 0 <= j < len(lines):
                other = lines[j].strip()
                if 0 < len(other) <= 50 and ROLE.search(other) and not OTHER_ROLE.search(other) and not ELSEWHERE.search(other) and not NAME.search(ROLE.sub("", other)):
                    return other
    return None


def people_in(page: Page, company: dict, source: str, root: str) -> list[dict]:
    lines = page.text.split("\n")
    own_domain = host_of(page.url) in company.get("_own_hosts", [])
    on_file = set(company.get("_emails", []))
    out: list[dict] = []
    for i, line in enumerate(lines):
        if len(line) > 220:
            continue
        for m in NAME.finditer(line):
            name = m.group(1).strip()
            if not is_name(name, company):
                continue
            role = role_beside(lines, i, name)
            near = [e for j in (i, i + 1, i - 1) if 0 <= j < len(lines) for e in emails_in(lines[j]) if e in on_file]
            email = next((e for e in near if near_email(name, e)), None)
            if not role and near and name in line:
                sig = re.search(re.escape(name) + r"[ \t]*[—–|·,-][ \t]*([^—–|·@\n]{3,50}?)[ \t]*[—–|·,-][ \t]*\S+@", line)
                if sig and not OTHER_ROLE.search(sig.group(1)) and not ELSEWHERE.search(sig.group(1)) and not is_name(sig.group(1).strip(), company) and re.search(r"[a-zà-ÿ]{3}", sig.group(1)):
                    role = sig.group(1).strip()  # a signature block: Name — Title — email
            if not role and source == "own_social" and re.search(r"\bPage\b.{0,60}\bowner\b", " ".join(lines[max(0, i - 2):i + 3]), re.I):
                role = "owner (Facebook page)"
            rule = None
            if email or (near and role):
                rule, email = "A: name printed next to an email on file", email or near[0]
            elif own_domain and role:
                rule = "B: name and role on the company's own-domain page"
            elif source == "own_social" and role == "owner (Facebook page)" and set(emails_in(page.text)) & on_file:
                rule = "A: Facebook page that prints an email on file names its owner"
            if not rule:
                continue
            out.append({"name": name, "title": role, "email": email, "company": company.get("name"), "url": page.url, "source_type": source,
                        "evidence_file": os.path.relpath(page.evidence_file, root), "rule": rule, "line_as_printed": line.strip()[:200]})
    return out


def read_pages(folder: str) -> list[Page]:
    pages = [read_page(os.path.join(folder, n)) for n in sorted(os.listdir(folder)) if n.endswith(".txt") and not n.startswith(("mail-", "card-"))]
    return [p for p in pages if p.url.lower().startswith(("http://", "https://")) and not p.dead]


NOT_A_PAGE = re.compile(r"\b5\d\d\b[: ]|connection timed out|just a moment|attention required|access denied|reconnect your domain|domain (?:is )?for sale|buy this domain|"
                        r"parked|this site can.t be reached|page not found|\b404\b|account suspended|coming soon|default web site page|amazon\.com", re.I)


def not_a_real_page(page: Page, domain: str) -> bool:
    """An error page, a robot check, a parked domain or a redirect to a marketplace says nothing about the business."""
    title = next((l.strip() for l in page.text.split("\n") if l.strip()), "")
    return bool(NOT_A_PAGE.search(title)) or title.lower().strip("/ ") in (domain, "www." + domain)


def domain_card(domain: str, company: dict, pages: list[Page], root: str) -> dict:
    """What the domain's own saved pages say the business is."""
    mine = [p for p in pages if (host_of(p.url) == domain or host_of(p.url).endswith("." + domain)) and not not_a_real_page(p, domain)]
    card: dict = {"domain": domain, "emails": [e for e in company["_emails"] if e.endswith("@" + domain)], "pages_saved": len(mine), "says": None}
    phones, streets = [], []
    for p in mine:
        addr = address_in(p.text)
        title = next((l.strip() for l in p.text.split("\n") if l.strip()), "")[:120]
        if card["says"] is None or (addr and not card["says"].get("address")):
            place = addr[1] if addr else {}
            card["says"] = {"name": title, "address": addr[0] if addr else None, "city": place.get("city"), "country": place.get("country"),
                            "evidence_file": os.path.relpath(p.evidence_file, root)}
        phones += phones_in(p.text)[:3]
        if addr:
            streets.append(addr[0])
    card["_phones"] = list(dict.fromkeys(re.sub(r"\D", "", x)[-10:] for x in phones))
    card["_streets"] = list(dict.fromkeys(streets))
    card["_text"] = "\n".join(p.text for p in mine).lower()
    card["phones_printed"] = list(dict.fromkeys(phones))[:4]
    return card


# Mail services and internet providers seen as a "second company domain" in this data. They are not in the rules' provider
# list (reported to the lead in 138.2); here they only shape the PROPOSAL, nothing is decided by them.
MAIL_SERVICE = re.compile(r"(^|\.)(ccsend\.com|foxmail\.com|usa\.com|tutanota\.com|tuta\.io|indo\.net\.id|rogers\.com|libero\.it|eim\.ae|rr\.com|hinet\.net|singnet\.com(\.sg)?|adinet\.com(\.uy)?|webnames\.ca)$", re.I)


DEAD: set = set()  # domains whose home page was requested and returned nothing (filled from --fetched)


def propose(cards: list[dict], rules: Rules) -> tuple[str, str]:
    services = [c["domain"] for c in cards if MAIL_SERVICE.search(c["domain"])]
    if services and len(cards) - len(services) <= 1:
        return "keep together", f"{', '.join(services)} is a mail service or internet provider address, not a second company"
    live = [c for c in cards if c["pages_saved"]]
    for a in cards:
        for b in cards:
            if a is b:
                continue
            shared = set(a["_phones"]) & set(b["_phones"])
            if shared:
                return "keep together", f"the pages of {a['domain']} and {b['domain']} print the same phone (…{sorted(shared)[0][-4:]})"
            if re.search(r"(?<![a-z0-9.\-])" + re.escape(b["domain"]) + r"(?![a-z0-9\-])", a["_text"]):
                return "keep together", f"a page of {a['domain']} prints {b['domain']}"
            pairs = [(x, y) for x in a["_streets"] for y in b["_streets"]]
            if pairs and any(rules.many([{"fn": "sameFieldValue", "args": ["address", x, y]} for x, y in pairs])):
                return "keep together", f"the pages of {a['domain']} and {b['domain']} print the same street address"
    if len(live) < len(cards):
        missing = [c["domain"] for c in cards if not c["pages_saved"]]
        return "unclear", f"domain dead: {', '.join(missing)} gave no real page (no answer, an error page, a robot check or a parked domain) — never guessed"
    texts = {c["_text"][:4000] for c in cards}
    if len(texts) == 1 and len(cards) > 1:
        return "keep together", "the domains serve the same page text"
    names = {re.sub(r"[^a-z0-9]", "", ((c["says"] or {}).get("name") or "").lower()) for c in cards}
    if len(names) == 1 and len(next(iter(names))) >= 6:
        return "keep together", f"each domain's page opens with the same business name ({(cards[0]['says'] or {}).get('name')!r})"
    countries = {(c["says"] or {}).get("country") for c in cards} - {None}
    endings = {c["domain"].rsplit(".", 1)[-1] for c in cards}
    stems = {c["domain"].split(".")[0] for c in cards}
    if len(countries) > 1:
        return "split", f"each domain's page prints a different country ({', '.join(sorted(countries))}) and they share no phone, address or mention"
    if len(stems) > 1 and not any(a != b and (a.startswith(b[:5]) or b.startswith(a[:5])) for a in stems for b in stems):
        return "split", "different domain names, and their pages share no phone, address or mention of each other"
    return "unclear", f"similar domain names ({', '.join(sorted(c['domain'] for c in cards))}; endings {', '.join(sorted(endings))}) but the pages share no phone, address or mention"


def main(argv=None) -> int:
    home = os.path.expanduser("~/Downloads/_claude-work/applists")
    ap = argparse.ArgumentParser(description="Split proposals and named people from saved pages. No fetch, no search, nothing sent, nothing changed.")
    ap.add_argument("--evidence", default=os.path.join(home, "evidence"))
    ap.add_argument("--status-final", default=os.path.join(home, "leaked-status-final.json"))
    ap.add_argument("--status-old", default=os.path.join(home, "leaked-status-12-13.json"))
    ap.add_argument("--audit-view", default=os.path.join(home, "audit-view.json"))
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--prefix", default="138-2")
    ap.add_argument("--fetched", help="JSON list of {domain, pages:[{chars}]}: domains that were requested with pagetext.py; one with no page of 200+ characters is dead")
    ap.add_argument("--earlier-splits", help="an earlier splits file; a company in it that no longer has two domains on file is carried over, so the list stays whole")
    ap.add_argument("--known-people", help="an earlier people file; people already in it are left out of this one")
    a = ap.parse_args(argv)
    if a.fetched:
        DEAD.update(f["domain"] for f in json.load(open(a.fetched)) if not any(p["chars"] >= 200 for p in f["pages"]))
    known = {(r["company_id"], p["name"].lower()) for r in json.load(open(a.known_people)) for p in r["people"]} if a.known_people else set()
    rules = Rules()
    records, _ = load_records(a.status_final, a.status_old, a.audit_view)
    folders = sorted(d for d in os.listdir(a.evidence) if UUID.match(d) and d in records)
    splits, rows, n_pages = [], [], 0
    for cid in folders:
        company = run_engine.prepare(records[cid], rules)
        pages = read_pages(os.path.join(a.evidence, cid))
        if company["_split"]["split"] and len(company["_own_hosts"]) > 1:
            cards = [domain_card(d, company, pages, a.evidence) for d in company["_own_hosts"]]
            proposal, why = propose(cards, rules)
            splits.append({"company_id": cid, "name_on_file": records[cid].get("name"), "rule": company["_split"]["reason"], "proposal": proposal, "why": why,
                           "status_file": records[cid]["_status_file"], "domains": [{k: v for k, v in c.items() if not k.startswith("_")} for c in cards]})
        if records[cid].get("_on_file_known") and records[cid].get("_has_person") is False:
            people: dict = {}
            for page in pages:
                source = classify_page(page, company, company["_own_hosts"])
                if source not in PEOPLE_SOURCES:
                    continue
                n_pages += 1
                for p in people_in(page, company, source, a.evidence):
                    key = p["name"].lower()
                    if key not in people or (p["title"] and not people[key]["title"]):
                        people[key] = p
            people = {k: p for k, p in people.items() if (cid, k) not in known}
            if people:
                rows.append({"company_id": cid, "name": records[cid].get("name"), "status": "data", "found_by": "engine", "status_file": records[cid]["_status_file"],
                             "people": sorted(people.values(), key=lambda p: p["name"]), "queries": sorted({f"saved page: {p['url']}" for p in people.values()}),
                             "urls_opened": sorted({p["url"] for p in people.values()}), "notes": "ROUND 138.2: read from pages already saved; no new page opened, no search made."})
    os.makedirs(a.out_dir, exist_ok=True)
    if a.earlier_splits:
        have = {x["company_id"] for x in splits}
        for x in json.load(open(a.earlier_splits)):
            if x["company_id"] not in have:
                splits.append({**x, "proposal": "keep together", "why": "the record on file now has one company domain, so there is nothing left to split (earlier: " + x["why"] + ")"})
    for name, data in ((f"{a.prefix}-splits.json", splits), (f"{a.prefix}-people.json" if a.known_people else f"{a.prefix}.json", rows)):
        with open(os.path.join(a.out_dir, name), "w") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=1)
    numbers = {"splits_companies": len(splits), "splits_by_proposal": dict(collections.Counter(s["proposal"] for s in splits)),
               "people": sum(len(r["people"]) for r in rows), "people_companies": len(rows),
               "people_by_rule": dict(collections.Counter(p["rule"][0] for r in rows for p in r["people"])),
               "companies_without_a_named_person_read": sum(1 for c in folders if records[c].get("_on_file_known") and records[c].get("_has_person") is False), "pages_read_for_people": n_pages,
               "status_files": dict(collections.Counter(records[c]["_status_file"] for c in folders))}
    print(json.dumps(numbers, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
