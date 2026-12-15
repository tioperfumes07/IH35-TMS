#!/usr/bin/env python3
"""ROUND 172.2a(2) — the owner's own correspondence matched against the companies that have NO email. Fill blank only.

Pool of addresses: (1) the recipients of his Mac mail export (CONTACT SOURCES/IH35-TRANSP-MAC-LEAKS.csv: date, sender, subject,
recipient, recipient_name), (2) every address of his mail index that wrote to a perfume address or that a perfume address
wrote to (harvest_emails.mail_addresses, read from a /tmp COPY). Never bulk-imported: an address is written only where it
matches a company that is already in his list and has no email, and the match is one of:
  D1  the address's domain IS the company's website domain
  D2  the domain's label IS the company's distinctive name words run together ("magnetfragrance" = Magnet Fragrance ...)
  D3  the domain's label IS one distinctive name word of 5+ letters that no other live company carries ("gifan" = Gifan Internacional)
  N1  the recipient / display name IS the company's full name (2+ distinctive words), and only one address carries it
Each kept address is saved as the line of his mail it came from. A company out of scope (freight, logistics, bank ...) is
never matched; an address already on another live company is logged as a conflict, never written.
Also writes the 1,285 split: perfume target / unknown / out of scope (172-2a-scope.json).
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
from body_name_email import WEAK_WORD, ordered_words  # noqa: E402
from card_mail_search import name_words  # noqa: E402
from harvest_emails import EMAIL, PERFUME_OWN, SOCIAL, host, live_states, mail_addresses, usable  # noqa: E402
from mail_display_names import open_read_only  # noqa: E402
from mail_senders import NOT_BUSINESS, PERFUME_NAME  # noqa: E402
from verify_dead_sites import FREE_MAIL  # noqa: E402

LEGAL = {"inc", "llc", "ltd", "corp", "co", "sa", "de", "cv", "srl", "sl", "gmbh", "the", "and", "y", "s", "a", "c", "v", "rl", "sas", "limited", "company"}
TRUCKING = re.compile(r"ih35|usmca|freight|logist|transport|trucking|carrier|cargo|dispatch|jbhunt|landstar|tql|coyote|uber|schneider|werner|swift|"
                      r"knight|xpo|chrobinson|echo|arrive|convoy|loadsmart|dat\.com|truckstop", re.I)


# businesses that sell the owner something else (his trucks, house, software): never a price-list prospect
OTHER_SECTOR = re.compile(r"\btruck|\bfrio\b|electric|energy|utility|alarm|security|software|netsuite|vivint|\baep\b|greyhound|"
                          r"dover services|insurance|seguros|bank|banco|telecom|telcel|at&t", re.I)
# a one-word domain that is a common word, place or surname is another firm, not this company (reviewed 172.2)
NAMESAKE_LABEL = {"vegas", "nationwide", "hinojosa", "lavin", "garcia", "martinez", "lopez", "texas", "america", "global"}


def scope_of(company: dict, export_role: str = "") -> tuple[str, str]:
    """('target' | 'unknown' | 'out', why) from the company's own name and website only."""
    text = f"{company.get('name') or ''} {host(company.get('website'))}"
    if PERFUME_NAME.search(text):
        return "target", "its name or site says perfume / fragrance / cosmetics / beauty"
    for kind, pat in NOT_BUSINESS:
        if pat.search(company.get("name") or "") or pat.search(host(company.get("website")).replace(".", " ")):
            return "out", kind
    if TRUCKING.search(text):
        return "out", "freight / logistics / trucking"
    if OTHER_SECTOR.search(company.get("name") or ""):
        return "out", "a vendor of another sector (trucks, utilities, security, software, insurance, bank)"
    return "unknown", "nothing in the name or site says what it sells"


MACHINE_LOCAL = re.compile(r"^(leave-|messages\.|bounce|reply\+|[0-9a-f]{16,})|[0-9a-f]{20,}", re.I)


def label_of(domain: str) -> str:
    parts = domain.lower().split(".")
    while len(parts) > 2 and parts[-2] in ("com", "co", "net", "org", "gob", "edu") or (len(parts) > 2 and len(parts[-1]) == 2 and parts[-2] in ("com", "co", "net", "org")):
        parts = parts[:-1]
    return re.sub(r"[^a-z0-9]", "", parts[-2] if len(parts) >= 2 else parts[0])


def main(argv=None) -> int:
    home = os.path.expanduser("~/Downloads/_claude-work/applists")
    ap = argparse.ArgumentParser()
    ap.add_argument("--export", required=True)
    ap.add_argument("--raw", default=os.path.expanduser("~/Desktop/CONTACT SOURCES - RAW EXPORTS AND RESEARCH/IH35-TRANSP-MAC-LEAKS.csv"))
    ap.add_argument("--evidence-root", default=os.path.join(home, "evidence"))
    ap.add_argument("--out-dir", default=home)
    ap.add_argument("--size", type=int, default=100)
    ap.add_argument("--mail-index", default="")
    a = ap.parse_args(argv)
    if not a.mail_index or "Library/Mail" in os.path.realpath(a.mail_index):
        print("refused: pass --mail-index <a copy of Envelope Index in /tmp>", file=sys.stderr)
        return 2
    export = json.load(open(a.export, encoding="utf-8"))
    st = live_states(export)
    comp = {c["id"]: c for c in export["companies"]}
    on_file = {}
    for p in export["people"]:
        for e in [p.get("email"), *(p.get("other_emails") or [])]:
            if e and p.get("company_id"):
                on_file.setdefault(e.lower(), p["company_id"])
    todo = [k for k, v in st.items() if v["state"] == "NO EMAIL"]
    scope = {k: scope_of(comp[k]) for k in todo}

    # the pool: address -> [(source, display name, date, evidence line)]
    pool = collections.defaultdict(list)
    for r in csv.DictReader(open(a.raw, encoding="utf-8", errors="ignore")):
        for e in EMAIL.findall((r.get("recipient") or "").lower()):
            pool[e].append(("mac-export", (r.get("recipient_name") or "").strip(), (r.get("date_utc") or "")[:10],
                            f"{r.get('date_utc')} | from {r.get('sender')} | subject: {(r.get('subject') or '')[:90]} | to {r.get('recipient_name') or ''} <{e}>"))
    raw_n = len(pool)
    con = open_read_only(a.mail_index)
    try:
        import mail_letterheads as ml
        own = set(ml.own_domains(con))
        last = mail_addresses(con)
    finally:
        con.close()
    for e, (d, sent, k, way) in last.items():
        pool[e].append(("mail-index", d, ms.day(sent) if sent else "undated", f"{way}: {d} <{e}>" if d else f"{way}: {e}"))
    pool = {e: v for e, v in pool.items() if usable(e, own) and not PERFUME_OWN.search(e) and not TRUCKING.search(e.split("@")[1])
            and not MACHINE_LOCAL.search(e.split("@")[0]) and not SOCIAL.search(e.split("@")[1]) and not TRUCKING.search(e.split("@")[0])}

    by_dom, by_label, by_display = collections.defaultdict(set), collections.defaultdict(set), collections.defaultdict(set)
    for e, hits in pool.items():
        dom = e.split("@")[1]
        if not FREE_MAIL.match(dom):
            by_dom[dom].add(e)
            by_label[label_of(dom)].add(e)
        for _, d, _, _ in hits:
            w = name_words(d)
            if len(w) >= 2:
                by_display[w].add(e)
    word_count = collections.Counter(w for c in export["companies"] for w in set(ordered_words(c.get("name") or "")))

    cache, rows, conflicts, n = {}, [], [], collections.Counter(pool_raw_csv=raw_n, pool_usable=len(pool))
    for cid in todo:
        c, (sc, why) = comp[cid], scope[cid]
        n[f"scope_{sc}"] += 1
        row = {"company_id": cid, "name": c["name"], "source_type": "owner_mail", "scope": sc, "scope_why": why,
               "queries": ["website domain", "name words as domain", "unique name word as domain", "full name as display name"], "urls_opened": []}
        if sc == "out" or not name_words(c["name"]):
            rows.append({**row, "none": True, "status": "none", "notes": ["out of scope or no distinctive name: not matched"]})
            continue
        words = [w for w in ordered_words(c["name"]) if w not in LEGAL]
        cands = []
        site = host(c.get("website"))
        if site and not FREE_MAIL.match(site) and not SOCIAL.search(site):
            cands += [(e, "D1", f"the address is at the company's own website domain {site}") for e in by_dom.get(site, ())]
        if len(words) >= 2:
            joined = "".join(words)
            if len(joined) >= 6:
                cands += [(e, "D2", f"the domain {e.split('@')[1]} is the company's name words run together") for e in by_label.get(joined, ())]
            joined2 = "".join(words[:2])
            if joined2 != joined and len(joined2) >= 6:
                cands += [(e, "D2", f"the domain {e.split('@')[1]} is the company's first two name words run together") for e in by_label.get(joined2, ())]
        for w in words:
            if sc == "target" and len(w) >= 5 and word_count[w] == 1 and not WEAK_WORD.match(w) and w not in NAMESAKE_LABEL:
                cands += [(e, "D3", f'the domain {e.split("@")[1]} is "{w}", a word of this company\'s name and of no other company') for e in by_label.get(w, ())]
        nw = name_words(c["name"])
        if len(nw) >= 2 and len(by_display.get(nw, ())) == 1:
            e1 = next(iter(by_display[nw]))
            d1 = e1.split("@")[1].replace("-", "").replace(".", "")
            if FREE_MAIL.match(e1.split("@")[1]) or any(w in d1 for w in words if len(w) >= 4):   # a namesake at another firm is refused
                cands += [(e1, "N1", "the recipient / display name is the company's full name")]
        seen, emails = set(), []
        for e, rule, how in sorted(cands, key=lambda x: (x[1], x[0])):
            if e in seen:
                continue
            seen.add(e)
            if on_file.get(e) not in (None, cid):
                conflicts.append({"company_id": cid, "company": c["name"], "email": e, "already_on_company_id": on_file[e], "rule": rule})
                continue
            src, d, date, line = sorted(pool[e], key=lambda h: h[2], reverse=True)[0]
            ev = ms.save_evidence(a.evidence_root, cid, e, {"sig": [line], "date": date}, cache,
                                  note="one line of the owner's own mail (" + ("his Mac mail export, recipient row" if src == "mac-export" else "mail index") + "); no message body")
            emails.append({"value": e, "evidence_file": ev, "source_type": "owner_mail", "rule": rule, "how": how, "pool": src,
                           "confidence": "certain" if rule in ("D1", "D2") else "possible: one name word or a display name"})
        if emails:
            n["with_email"] += 1
            n.update(f"rule_{x['rule']}" for x in emails[:3])
            rows.append({**row, "email": emails[:3], "status": "data"})
        else:
            rows.append({**row, "none": True, "status": "none"})
    for i in range(0, len(rows), a.size):
        json.dump(rows[i:i + a.size], open(os.path.join(a.out_dir, f"172-2a-corr-b{i // a.size + 1:02d}.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    json.dump(conflicts, open(os.path.join(a.out_dir, "172-2a-corr-conflicts.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    json.dump([{"company_id": k, "company": comp[k]["name"], "scope": v[0], "why": v[1]} for k, v in scope.items()],
              open(os.path.join(a.out_dir, "172-2a-scope.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    n["conflicts_logged"] = len(conflicts)
    print(json.dumps(dict(n)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
