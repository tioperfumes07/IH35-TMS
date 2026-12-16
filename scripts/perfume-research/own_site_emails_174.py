#!/usr/bin/env python3
"""ROUND 174.2 re-aim — an email for the no-email companies that HAVE a website, from that website only.

Reads the pages site_email_lane.py SAVED (guarded: no block page, no foreign host) for each company of the list, and keeps an
address only when
  - its domain IS the company's own site domain (or a subdomain of it) — a free-mail box or another firm printed on the page
    is not the company's own address;
  - it is not a privacy / dpo / gdpr / hr / jobs / legal / general-counsel / compliance / medical / press mailbox;
  - research_law.address_scope does not call it junk or out of scope (L9, per address).
Writes 174-2-own-site-emails-bNN.json (judge format, evidence = the saved page) and prints counts. Fill blank only: the list
holds companies with NO email, and an address already on another live company is logged as a conflict, never written.

  python3 scripts/perfume-research/own_site_emails_174.py --list applists/174-2-own-site-list.json --export <live export>
"""
from __future__ import annotations

import argparse
import collections
import glob
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import page_guard as pg  # noqa: E402
from research_law import address_scope, company_scope  # noqa: E402

# a business the owner sells to shows it on its own name, domain or saved page; the owner's out-of-scope classes (174.2)
IN_SIGNAL = re.compile(r"perfum|parfum|profum|fragranc|fragranz|cologne|colonia|eau de|cosmet|beauty|belleza|makeup|maquillaje|"
                       r"skin ?care|skincare|salon|spa\b|nail|u[ñn]as|hair|cabello|wig|duty ?free|wholesale|mayoreo|distribuidor", re.I)
OUT_CLASS = re.compile(r"\b(freight|logistic\w*|trucking|transport\w*|rescates|truck ?parts|tires?|llantas|neum[aá]ticos|pharma\w*|"
                       r"laboratorios?|food|foods|alimentos|restaurant\w*|tequila|beer|cerveza|wine|vinos|clothing|apparel|ropa|"
                       r"agency|agencia|advertising|publicidad|marketing agency|tattoo|ink cartridges?|toner|printer)\b", re.I)


def scope_of_site(name: str, site: str, pages: list[str]) -> tuple[str, str]:
    text = " ".join(p[:4000] for p in pages)
    head = f"{name} {site}"
    if company_scope(name, [])[0] == "out" or OUT_CLASS.search(head):
        return "out", "out-of-scope class in its name or domain"
    if IN_SIGNAL.search(head):
        return "in", "perfume / beauty word in its name or domain"
    if IN_SIGNAL.search(text):   # its own page shows perfume / beauty: a side word elsewhere on it never drops it
        return "in", "its own saved page sells perfume / beauty"
    if OUT_CLASS.search(text):
        return "out", "its own saved page shows only an out-of-scope business"
    return "unknown", "nothing on its own page says perfume / beauty"

EMAIL = re.compile(r"[a-z0-9._%+'\-]+@[a-z0-9.\-]+\.[a-z]{2,}", re.I)
NOT_A_PROSPECT_BOX = re.compile(r"^(privacy|privacidad|dpo|gdpr|dataprotection|data-protection|datos|hr|rrhh|recursoshumanos|jobs|careers|"
                                r"empleo|empleos|trabajo|vacantes|recruiting|legal|generalcounsel|general-counsel|counsel|compliance|"
                                r"medical|medico|clinic|press|prensa|media|pr|publicrelations|public-relations|relacionespublicas|investor|investors|ir|security|abuse|webmaster)([._\-]|$)", re.I)


def base(host: str) -> str:
    h = re.sub(r"^www\d?\.", "", (host or "").lower())
    parts = h.split(".")
    return ".".join(parts[-3:]) if len(parts) > 2 and parts[-2] in ("com", "co", "net", "org", "gob") else ".".join(parts[-2:])


def main(argv=None) -> int:
    home = os.path.expanduser("~/Downloads/_claude-work/applists")
    ap = argparse.ArgumentParser()
    ap.add_argument("--list", required=True)
    ap.add_argument("--export", required=True)
    ap.add_argument("--evidence-root", default=os.path.join(home, "evidence"))
    ap.add_argument("--out-dir", default=home)
    ap.add_argument("--size", type=int, default=100)
    a = ap.parse_args(argv)
    rows = json.load(open(a.list, encoding="utf-8"))
    export = json.load(open(a.export, encoding="utf-8"))
    on_file = {}
    for p in export["people"]:
        for e in [p.get("email"), *(p.get("other_emails") or [])]:
            if e and p.get("company_id"):
                on_file.setdefault(e.lower(), p["company_id"])
    out, conflicts, n = [], [], collections.Counter()
    for r in rows:
        cid, site = r["company_id"], base(pg.host_of(r["website"]))
        found, pages = {}, []
        for path in sorted(glob.glob(os.path.join(a.evidence_root, cid, "*.txt"))):
            text = open(path, encoding="utf-8", errors="ignore").read()
            first = text.split("\n", 1)[0]
            url = first[5:].strip() if first.startswith("URL:") else ""
            if not url.lower().startswith("http") or base(pg.host_of(url)) != site:
                continue
            pages.append(text.split("\n", 3)[-1])
            for e in EMAIL.findall(text.split("\n", 3)[-1]):
                e = e.lower().strip(".")
                dom = e.split("@")[1]
                if base(dom) != site:
                    n["refused_not_own_domain"] += 1
                    continue
                if NOT_A_PROSPECT_BOX.match(e.split("@")[0]):
                    n["refused_privacy_hr_legal_medical_box"] += 1
                    continue
                if address_scope(e) in ("junk", "out"):
                    n["refused_junk_or_out_of_scope"] += 1
                    continue
                found.setdefault(e, os.path.relpath(path, a.evidence_root))
        sc, why = scope_of_site(r["name"], site, pages)
        base_row = {"company_id": cid, "name": r["name"], "source_type": "own_site", "queries": [f"own site {site}"],
                    "urls_opened": [r["website"]], "scope": sc, "scope_why": why}
        if found and sc != "in":
            n[f"with_address_but_scope_{sc}"] += 1
            out.append({**base_row, "none": True, "status": "none", "notes": [f"not written: {why}", "addresses seen: " + ", ".join(sorted(found))]})
            continue
        emails = []
        for e, ev in found.items():
            if on_file.get(e) not in (None, cid):
                conflicts.append({"company_id": cid, "company": r["name"], "email": e, "already_on_company_id": on_file[e]})
                continue
            emails.append({"value": e, "evidence_file": ev, "source_type": "own_site", "how": f"printed on the company's own site {site}", "confidence": "certain"})
        if emails:
            n["companies_with_an_own_domain_address"] += 1
            out.append({**base_row, "email": emails[:3], "status": "data"})
        else:
            out.append({**base_row, "none": True, "status": "none"})
    for i in range(0, len(out), a.size):
        json.dump(out[i:i + a.size], open(os.path.join(a.out_dir, f"174-2-own-site-emails-b{i // a.size + 1:02d}.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    json.dump(conflicts, open(os.path.join(a.out_dir, "174-2-own-site-conflicts.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    n["companies"], n["conflicts_logged"] = len(rows), len(conflicts)
    print(json.dumps(dict(n)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
