#!/usr/bin/env python3
"""ROUND 170.2 (a) — an email address for each company that has none, from the owner's own mail and the saved own-site pages.

Sources, in order (every value is saved as one evidence line the judge re-reads; nothing is invented, nothing is guessed):
  S1  mail senders already tied to this company (151-1-senders.json companies[].emails)
  S2  the leaked list (153-1-leaked-mail.json: a company's address seen in the mail, not on file)
  S3  any mail sender at the company's own (non-free) domain — the domain from its website / domain on file
  S4  an address printed on a saved page of the company's OWN site (evidence/<id>/*.txt whose URL host is that site)
  S5  the business name (2+ distinctive words) equal to the display name of exactly one address the owner wrote to or got mail from
  S6  a person on file at the company (full name, 2+ words) equal to the display name of exactly one such address
Own domains, bulk / no-reply senders and free-mail S3 matches are refused. Mail SQL reads a /tmp COPY of Envelope Index only.
Writes 170-2-emails-bNN.json (100 companies a batch, judge format: rows with "email": [{value, evidence_file, ...}] or "none").

  python3 scripts/perfume-research/harvest_emails.py --mail-index /tmp/<copy>/'Envelope Index'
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
from card_mail_search import name_words  # noqa: E402
from mail_display_names import clean, open_read_only  # noqa: E402
from mail_senders import is_bulk_address  # noqa: E402
from verify_dead_sites import FREE_MAIL  # noqa: E402

EMAIL = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")
JUNK = re.compile(r"(example|sentry|wixpress|domain|email|yourname|name)\.(com|io)$|\.(png|jpg|jpeg|gif|webp|svg)$|\.mail$|"
                  r"^(no-?reply|donotreply|privacy|abuse|webmaster|postmaster|mdaemon|mailer-daemon|ticketdigital|offers|newsletter|news|marketing|promo|promociones|careers|jobs|empleo|kadry|press|publicrelations|pr|email)@|@(address|example|domain)\.com$", re.I)
# A page on a platform is never the company's own site: its senders are the platform's people, not the company's.
PLATFORM = re.compile(r"(^|\.)(facebook|fb|instagram|linkedin|twitter|x|tiktok|youtube|whatsapp|wa|google|goo|linktr|linktree|wixsite|wix|weebly|"
                      r"godaddysites|business|yelp|mercadolibre|amazon|ebay|etsy|myshopify|shopify|squarespace|blogspot|wordpress|tripadvisor|"
                      r"foursquare|maps|bit|tinyurl|beacons|taplink|canva|sites)\.[a-z.]+$", re.I)
# Social pages need a login; a hosted builder page (shop.myshopify.com, x.wixsite.com) is the company's own public page:
# it is read like an own site, but its shared domain never names a company's senders.
SOCIAL = re.compile(r"(^|\.)(facebook|fb|instagram|linkedin|twitter|x|tiktok|youtube|whatsapp|wa|google|goo|linktr|linktree|yelp|tripadvisor|"
                    r"foursquare|maps|bit|tinyurl|mercadolibre|amazon|ebay|etsy)\.[a-z.]+$", re.I)
SOURCES = ["151-1 senders tied to the company", "153-1 leaked list", "mail senders at the company's own domain", "addresses printed on its own site pages",
           "business name equal to a display name in the owner's mail (From and his Sent To)", "a person on file equal to a display name in the owner's mail",
           "own domains, bulk and no-reply refused"]


def host(url: str) -> str:
    return re.sub(r"^https?://(?:www\.)?", "", str(url or "").lower().strip()).split("/")[0].split(":")[0]


def usable(email: str, own: set) -> bool:
    e = (email or "").lower().strip()
    return bool(EMAIL.fullmatch(e)) and e.split("@")[1] not in own and not is_bulk_address(e) and not JUNK.search(e)


def site_emails(folder: str, site: str) -> list[tuple[str, str]]:
    """(email, evidence file) printed on pages whose URL line is the company's own site."""
    out = []
    if not site or not os.path.isdir(folder):
        return out
    for f in sorted(os.listdir(folder)):
        p = os.path.join(folder, f)
        if not f.endswith(".txt") or "-owner-mail-" in f:
            continue
        lines = open(p, errors="ignore").read().split("\n")
        if not lines or not lines[0].startswith("URL:") or host(lines[0][4:]) != site and not host(lines[0][4:]).endswith("." + site):
            continue
        for m in EMAIL.finditer("\n".join(lines[2:])):
            e = m.group(0).strip(".").lower()
            if e not in [x for x, _ in out]:
                out.append((e, f"{os.path.basename(folder)}/{f}"))
    return out


def pick(found: list[dict], site: str) -> list[dict]:
    """Own-domain addresses first, then by source order; at most 3, each address once."""
    seen, out = set(), []
    for x in sorted(found, key=lambda x: (not (site and x["value"].endswith("@" + site)), x["rank"])):
        if x["value"] not in seen:
            seen.add(x["value"])
            out.append({k: v for k, v in x.items() if k != "rank"})
    return out[:3]


def live_states(export: dict) -> dict:
    """company id -> a status row measured from a live engine export with final_status.profile_state (the Lead's definition)."""
    import final_status as fs
    pp = collections.defaultdict(list)
    for p in export["people"]:
        pp[p.get("company_id")].append(p)
    out = {}
    for c in export["companies"]:
        if c.get("merged_into_id") or c.get("archived_at"):
            continue
        ps = pp[c["id"]]
        ems = [e for p in ps for e in [p.get("email"), *(p.get("other_emails") or [])] if e] + list(c.get("emails") or [])
        names = [p.get("name") or "" for p in ps if len((p.get("name") or "").split()) >= 2]
        state, _ = fs.profile_state(c.get("name") or "", ems, names)
        out[c["id"]] = {"company_id": c["id"], "company": c.get("name") or "", "state": state, "domain": c.get("domain") or "", "first_email": ems[0] if ems else ""}
    return out


# The owner's PERFUME sending addresses (ROUND 172.2). Gmail keeps what he sends under "[Gmail]/All Mail", not a "Sent"
# folder, so a recipient counts when the message was SENT BY one of these, in any folder. The trucking side (ih35trucking.net)
# shares the mailbox and is never read as perfume correspondence. Also every co-recipient of a message a perfume address
# received (a counterpart's colleague on Cc): a message to or from that company.
PERFUME_OWN = re.compile(r"tioperfume|tioerfume|tiopmx|jorges-?perfumes|eurolux|grandlux|scentsx|linea-?jpm|jorgepablomunoz", re.I)
NOT_PERFUME_RECIPIENT = re.compile(r"ih35trucking|ih35|usmca", re.I)


def mail_addresses(con) -> dict:
    """address -> (display name, last date, messages, 'From' | 'To') for every address that wrote to the owner or that he wrote to."""
    last = {}   # address -> (display, last date, messages, "From" | "To")
    q_from = "SELECT a.address, a.comment, MAX(m.date_sent), COUNT(*) FROM messages m JOIN addresses a ON a.ROWID = m.sender GROUP BY a.ROWID"
    # the owner's own mail TO an address (his invoices, lists and replies): the address is in the To / Cc of his Sent folders
    own_ids = ",".join(str(rid) for rid, addr in con.execute("SELECT ROWID, address FROM addresses") if PERFUME_OWN.search(addr or "")) or "0"
    q_to = ("SELECT a.address, a.comment, MAX(m.date_sent), COUNT(*) FROM recipients r JOIN messages m ON m.ROWID = r.message JOIN mailboxes b ON b.ROWID = m.mailbox "
            f"JOIN addresses a ON a.ROWID = r.address WHERE b.url LIKE '%Sent%' OR m.sender IN ({own_ids}) "
            f"OR m.ROWID IN (SELECT r2.message FROM recipients r2 WHERE r2.address IN ({own_ids})) GROUP BY a.ROWID")
    for way, q in (("From", q_from), ("To", q_to)):
        for addr, comment, sent, n in con.execute(q):
            e = (addr or "").lower().strip()
            if "@" not in e or (way == "To" and (PERFUME_OWN.search(e) or NOT_PERFUME_RECIPIENT.search(e))):
                continue
            prev = last.get(e)
            if not prev or (sent or 0) > prev[1]:
                last[e] = (clean(comment or "") or (prev[0] if prev else ""), sent or 0, n + (prev[2] if prev else 0), way)
    return last


def main(argv=None) -> int:
    home = os.path.expanduser("~/Downloads/_claude-work/applists")
    ap = argparse.ArgumentParser()
    ap.add_argument("--status", default=os.path.expanduser("~/Desktop/12-14-2026-TIO-Profiles-Status-By-Email.csv"))
    ap.add_argument("--export", default=os.path.join(home, "166-2-live-export.json"))
    ap.add_argument("--senders", default=os.path.join(home, "151-1-senders.json"))
    ap.add_argument("--leaked", default=os.path.join(home, "153-1-leaked-mail.json"))
    ap.add_argument("--evidence-root", default=os.path.join(home, "evidence"))
    ap.add_argument("--out-dir", default=home)
    ap.add_argument("--size", type=int, default=100)
    ap.add_argument("--prefix", default="172-2a")
    ap.add_argument("--mail-index", default="")
    a = ap.parse_args(argv)
    if not a.mail_index or "Library/Mail" in os.path.realpath(a.mail_index):
        print("refused: pass --mail-index <a copy of Envelope Index in /tmp>; the live index is never opened", file=sys.stderr)
        return 2
    rows = live_states(json.load(open(a.export, encoding="utf-8"))) if a.status == "live" else {r["company_id"]: r for r in csv.DictReader(open(a.status, encoding="utf-8"))}
    todo = [r for r in rows.values() if r["state"].startswith("NO EMAIL")]
    export = {c["id"]: c for c in json.load(open(a.export, encoding="utf-8"))["companies"]}
    senders = json.load(open(a.senders, encoding="utf-8"))
    tied = {c["company_id"]: c.get("emails") or [] for c in senders.get("companies", [])}
    leaked = collections.defaultdict(list)
    for r in json.load(open(a.leaked, encoding="utf-8")):
        leaked[r["company_id"]].append(r["email"])
    con = open_read_only(a.mail_index)
    try:
        import mail_letterheads as ml
        own = set(ml.own_domains(con))
        last = mail_addresses(con)
    finally:
        con.close()
    by_domain, by_display = collections.defaultdict(list), collections.defaultdict(set)
    for e, (d, _, _, _) in last.items():
        by_domain[e.split("@")[1]].append(e)
        w = name_words(d)
        if len(w) >= 2:
            by_display[w].add(e)
    people = collections.defaultdict(list)
    for p in json.load(open(a.export, encoding="utf-8"))["people"]:
        if p.get("company_id") and p.get("name"):
            people[p["company_id"]].append(p["name"])
    on_file = {}   # an address already on a live company: proposing it for another is a conflict, logged, never written
    for p in json.load(open(a.export, encoding="utf-8"))["people"]:
        for e in [p.get("email"), *(p.get("other_emails") or [])]:
            if e and p.get("company_id"):
                on_file.setdefault(e.lower(), p["company_id"])
    conflicts = []
    cache, rows, n = {}, [], collections.Counter()

    def mail_line(cid: str, e: str, how: str) -> dict | None:
        if e not in last:
            return None
        d, sent, k, way = last[e]
        date = ms.day(sent) if sent else "undated"
        ev = ms.save_evidence(a.evidence_root, cid, e, {"sig": [f"{way}: {d} <{e}>" if d else f"{way}: {e}"], "date": date}, cache,
                              note=f"the {'sender' if way == 'From' else 'recipient'} line of the mail index ({k} messages {'from' if way == 'From' else 'the owner sent to'} this address); no message body")
        return {"value": e, "evidence_file": ev, "source_type": "owner_mail", "how": how}

    for r in todo:
        cid, name = r["company_id"], r["company"]
        c = export.get(cid, {})
        site = host(c.get("website")) or (c.get("domain") or r.get("domain") or "").lower().strip()
        page_site = site if site and not FREE_MAIL.match(site) and not SOCIAL.search(site) else ""
        if site and (FREE_MAIL.match(site) or PLATFORM.search(site)):
            site = ""
        if not name_words(name) or len(name.strip()) <= 3:
            n["skipped_no_distinctive_name"] += 1
            rows.append({"company_id": cid, "name": name, "source_type": "owner_mail", "queries": SOURCES, "urls_opened": [], "notes": ["the record's name has no distinctive word: not looked up"], "none": True, "status": "none"})
            continue
        found = []
        for e in tied.get(cid, []):
            if usable(e, own) and (x := mail_line(cid, e.lower(), "a sender tied to this company in the owner's mail")):
                found.append({**x, "rank": 1})
        for e in leaked.get(cid, []):
            if usable(e, own) and (x := mail_line(cid, e.lower(), "the leaked list: this company's address in the owner's mail")):
                found.append({**x, "rank": 2})
        if site:
            for e in sorted(by_domain.get(site, []), key=lambda e: -last[e][2])[:5]:
                if usable(e, own) and (x := mail_line(cid, e, f"a sender at the company's own domain {site}")):
                    found.append({**x, "rank": 3})
        if page_site:
            for e, ev in site_emails(os.path.join(a.evidence_root, cid), page_site):
                d = e.split("@")[1]
                # on its own site: an address at that site's domain, or a free-mail box the small business prints; another firm's
                # domain on the page (a parent, a web agency, a partner) is not this company's address
                if usable(e, own) and (FREE_MAIL.match(d) or d == page_site or d.endswith("." + page_site) or page_site.endswith("." + d)):
                    found.append({"value": e, "evidence_file": ev, "source_type": "own_site", "how": f"printed on the company's own site {page_site}", "rank": 4})
        w = name_words(name)
        if len(w) >= 2 and len(by_display.get(w, ())) == 1:
            e = next(iter(by_display[w]))
            dom = e.split("@")[1]
            # a person-like name at someone else's business domain is a namesake ("Carolina Herrera" at a logistics firm)
            if (FREE_MAIL.match(dom) or any(x in dom.replace("-", "") for x in w if len(x) >= 3)) and usable(e, own) and (x := mail_line(cid, e, f'the address\'s display name "{last[e][0]}" is the company\'s name')):
                found.append({**x, "rank": 5})
        for person in people.get(cid, []):
            pw = name_words(person)
            if len(pw) >= 2 and len(by_display.get(pw, ())) == 1:
                e = next(iter(by_display[pw]))
                dom = e.split("@")[1]
                if (FREE_MAIL.match(dom) or any(x in dom.replace("-", "") for x in w if len(x) >= 3)) and usable(e, own) and (x := mail_line(cid, e, f'the address\'s display name "{last[e][0]}" is {person}, a person on file at this company')):
                    found.append({**x, "rank": 6})
        for x in [x for x in found if on_file.get(x["value"]) not in (None, cid)]:
            conflicts.append({"company_id": cid, "company": name, "email": x["value"], "already_on_company_id": on_file[x["value"]], "how": x["how"]})
        found = [x for x in found if on_file.get(x["value"]) in (None, cid)]
        emails = pick(found, site)
        row = {"company_id": cid, "name": name, "source_type": "owner_mail", "queries": SOURCES + ([f"own site {site}"] if site else []), "urls_opened": [], "notes": []}
        if emails:
            n["with_email"] += 1
            for x in emails:
                n[f"by_{x['source_type']}"] += 1
            rows.append({**row, "email": emails, "status": "data"})
        else:
            n["none"] += 1
            rows.append({**row, "none": True, "status": "none"})
    for i in range(0, len(rows), a.size):
        path = os.path.join(a.out_dir, f"{a.prefix}-emails-b{i // a.size + 1:02d}.json")
        json.dump(rows[i:i + a.size], open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    json.dump(conflicts, open(os.path.join(a.out_dir, f"{a.prefix}-conflicts.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    n["conflicts_logged"] = len(conflicts)
    n["companies"], n["batches"] = len(rows), (len(rows) + a.size - 1) // a.size
    print(json.dumps(dict(n)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
