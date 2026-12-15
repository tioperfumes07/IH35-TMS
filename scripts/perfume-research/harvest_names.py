#!/usr/bin/env python3
"""ROUND 170.2 (b) + (c) — real person names and real business names from the owner's own mail. Never invented.

(b) the 357 companies with an email but no named person: each person row that has an email and no name gets
    1. the display name that address carries in the owner's mail, when it reads as a person's name (2-4 words, no company word), or
    2. the email local part, only when it splits into 2+ name words ("juan.perez", "maria_lopez"); a generic box
       (info@, sales@, ventas@ ...) or a one-word local part never becomes a name.
    A one-word display name ("Lakshmi") is listed apart (170-2-first-names.json): real, but not a full name.
(c) the 458 records named after an email: a business name from the sender's signature company line (printed in 2+ of
    its messages, mail_signatures.accepted) or a display name that carries a company word; for the 442 on free mail the
    person's real name by the rules of (b).
Each value is saved as the evidence line it came from; the judge re-reads it. Mail SQL reads a /tmp COPY only.

  python3 scripts/perfume-research/harvest_names.py --mail-index /tmp/<copy>/'Envelope Index'
"""
from __future__ import annotations

import argparse
import collections
import csv
import glob
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import mail_signatures as ms  # noqa: E402
from harvest_emails import live_states, mail_addresses  # noqa: E402
from mail_display_names import open_read_only  # noqa: E402
from verify_dead_sites import FREE_MAIL  # noqa: E402

GENERIC_LOCAL = re.compile(r"^(info|sales|ventas|venta|admin|administracion|contact|contacto|office|oficina|compras|pedidos|facturacion|factura|facturas|"
                           r"support|soporte|hello|hola|orders?|purchasing|purchase|accounts?|accounting|ap|ar|billing|marketing|export|import|service|"
                           r"servicio|team|mail|email|perfumes?|store|shop|tienda|boutique|wholesale|mayoreo|cobranza|gerencia|direccion|recepcion|"
                           r"customerservice|cs|hr|rh|it|web|webmaster|noreply|no|reply|newsletter|news|enquiries|inquiries|general|operations|ops|"
                           r"logistics|logistica|trade|trading|import|imports|exports|distribution|distribucion)$", re.I)
# a local part word that is a trade, role, place or business word is never a person's name ("fragranza.company", "grandlux.cancun")
BUSINESS_PART = re.compile(r"(fragranc|fragranz|perfum|parfum|profum|beaut|cosmet|scent|import|export|trad|negoci|centro|studio|store|shop|connection|niche|bar$|"
                           r"llc|ltd|grup|group|company|^co$|corp|inc$|consum|relation|contab|factur|venta|compra|admin|dir$|^pro+$|ideal|trendy|majestic|"
                           r"allure|libra|agro|clasica|leconcept|cousins|italian|gdl|mty|mxli|cdmx|cancun|ldo|glyfada|^mx$|^usa$|^dr$|apto)", re.I)
SKIP_WORD = re.compile(r"^(info|sales|ventas|perfumes?|shop|store|tienda|the|and|y|official|oficial|mx|usa|us|inc|llc)$", re.I)


def tidy(name: str) -> str:
    name = re.sub(r"\s+", " ", name.strip().strip("'\""))
    if "," in name and len(name.split(",")) == 2:                       # "Jose, Will" -> "Will Jose"
        last, first = (x.strip() for x in name.split(","))
        name = f"{first} {last}"
    return name.title() if name.isupper() or name.islower() else name


def is_person(name: str) -> bool:
    n = tidy(name or "")
    return bool(n) and "@" not in n and bool(ms.PERSON.match(n)) and not ms.COMPANY.search(n) and not ms.LEGAL_FORM.search(n) \
        and not any(SKIP_WORD.match(w) for w in n.split())


def person_name(email: str, display: str) -> tuple[str, str]:
    """(name, how) — how is 'display' | 'local part' | 'first name only' | ''."""
    d = tidy(display or "")
    if is_person(d) and 2 <= len(d.split()) <= 4:
        return d, "display"
    local = (email or "").split("@")[0]
    parts = [p for p in re.split(r"[._\-]+", local) if p]
    if 2 <= len(parts) <= 3 and all(p.isalpha() and len(p) >= 3 for p in parts) and not any(GENERIC_LOCAL.match(p) or SKIP_WORD.match(p) or BUSINESS_PART.search(p) for p in parts):
        return " ".join(p.capitalize() for p in parts), "local part"
    if len(d.split()) == 1 and d.isalpha() and len(d) >= 3 and not SKIP_WORD.match(d) and not GENERIC_LOCAL.match(d):
        return d, "first name only"
    return "", ""


def business_name(display: str, signed: str) -> tuple[str, str]:
    if (signed or "").strip() and "@" not in signed and "." not in signed.strip().split()[-1]:
        return signed.strip(), "signature company line"
    d = (display or "").strip()
    if d and "@" not in d and (ms.COMPANY.search(d) or ms.LEGAL_FORM.search(d)):
        return d, "display name with a company word"
    return "", ""


def main(argv=None) -> int:
    home = os.path.expanduser("~/Downloads/_claude-work/applists")
    ap = argparse.ArgumentParser()
    ap.add_argument("--status", default=os.path.expanduser("~/Desktop/12-14-2026-TIO-Profiles-Status-By-Email.csv"))
    ap.add_argument("--export", default=os.path.join(home, "166-2-live-export.json"))
    ap.add_argument("--evidence-root", default=os.path.join(home, "evidence"))
    ap.add_argument("--out-dir", default=home)
    ap.add_argument("--size", type=int, default=100)
    ap.add_argument("--mail-index", default="")
    a = ap.parse_args(argv)
    if not a.mail_index or "Library/Mail" in os.path.realpath(a.mail_index):
        print("refused: pass --mail-index <a copy of Envelope Index in /tmp>; the live index is never opened", file=sys.stderr)
        return 2
    export = json.load(open(a.export, encoding="utf-8"))
    status = live_states(export) if a.status == "live" else {r["company_id"]: r for r in csv.DictReader(open(a.status, encoding="utf-8"))}
    people = collections.defaultdict(list)
    for p in export["people"]:
        people[p.get("company_id")].append(p)
    b_ids = [k for k, r in status.items() if r["state"] == "EMAIL, NO NAMED PERSON"]
    c_ids = [k for k, r in status.items() if r["state"].startswith("EMAIL ONLY")]
    real_index = next(iter(sorted(glob.glob(os.path.expanduser("~/Library/Mail/V*/MailData/Envelope Index")), reverse=True)))
    con = open_read_only(a.mail_index)
    store, cache, n = ms.Store(real_index), {}, collections.Counter()
    first_names = []
    try:
        last = mail_addresses(con)
        ids_of = collections.defaultdict(list)
        for rid, addr in con.execute("SELECT ROWID, address FROM addresses"):
            ids_of[(addr or "").lower().strip()].append(rid)

        def line_ev(cid: str, e: str) -> str:
            if e not in last:
                # not in the owner's mail: the only source is the address already on file; the file says exactly that
                d = os.path.join(a.evidence_root, cid)
                os.makedirs(d, exist_ok=True)
                for f in sorted(os.listdir(d)):
                    if f.endswith("-app-email-on-file.txt") and open(os.path.join(d, f), encoding="utf-8").read().split("\n")[3:4] == [e]:
                        return f"{cid}/{f}"
                name = f"{len([f for f in os.listdir(d) if f.endswith('.txt')]) + 1:02d}-app-email-on-file.txt"
                with open(os.path.join(d, name), "w", encoding="utf-8") as fh:
                    fh.write(f"URL: app-export\nFETCHED: {export.get('exported_at', '')} (the address on file in the app's engine export; it is NOT in the owner's mail)\n\n{e}\n")
                return f"{cid}/{name}"
            d, sent, k, way = last[e]
            return ms.save_evidence(a.evidence_root, cid, e, {"sig": [f"{way}: {d} <{e}>" if d else f"{way}: {e}"], "date": ms.day(sent) if sent else "undated"}, cache,
                                    note=f"the {'sender' if way == 'From' else 'recipient'} line of the mail index ({k} messages); no message body")

        def named(cid: str, e: str) -> dict | None:
            name, how = person_name(e, last.get(e, ("",))[0])
            if not name:
                return None
            if how == "first name only":
                first_names.append({"company_id": cid, "email": e, "first_name": name, "evidence_file": line_ev(cid, e)})
                n["first_name_only"] += 1
                return None
            n[f"person_by_{how.replace(' ', '_')}" + ("" if e in last else "_not_in_mail")] += 1
            return {"name": name, "email": e, "evidence_file": line_ev(cid, e), "how": f"the {how} of {e} in the owner's mail" if how == "display" else f"the email local part of {e}",
                    "confidence": ("certain: the name the sender writes on their own mail" if last.get(e, ("", 0, 0, "From"))[3] == "From"
                                   else "possible: the name the owner's mail gives this address on the To line, not the person's own")
                                  if how == "display" else "possible: read from the address only, check before applying"}

        def signed_company(cid: str, e: str) -> tuple[str, str]:
            s = {"email": e, "ids": ids_of.get(e, []), "name": ""}
            if not s["ids"]:
                return "", ""
            blocks = ms.blocks_of(con, store, s, per_sender=8, look_at=40)
            got = ms.accepted(blocks).get("company", [])
            if not got:
                return "", ""
            value, idx = got[0]
            return value, ms.save_evidence(a.evidence_root, cid, e, blocks[idx], cache)

        b_rows, c_rows = [], []
        for cid in b_ids:
            found = [x for p in people[cid] if p.get("email") and not (p.get("name") or "").strip() for x in [named(cid, p["email"].lower())] if x]
            row = {"company_id": cid, "name": status[cid]["company"], "source_type": "owner_mail", "queries": ["display name in the owner's mail", "email local part"], "urls_opened": []}
            b_rows.append({**row, "people": found, "status": "data"} if found else {**row, "status": "none", "notes": ["no person's name in the mail display names or the local parts"]})
            n["b_named" if found else "b_none"] += 1
        for cid in c_ids:
            emails = sorted({(p.get("email") or "").lower() for p in people[cid] if p.get("email")} | {status[cid]["first_email"].lower()} - {""})
            row = {"company_id": cid, "name": status[cid]["company"], "source_type": "owner_mail", "queries": ["signature company line", "display name", "email local part"], "urls_opened": []}
            out = dict(row)
            free = all(FREE_MAIL.match(e.split("@")[1]) for e in emails if "@" in e)
            for e in emails:
                signed, ev = signed_company(cid, e)
                bn, how = business_name(last.get(e, ("",))[0], signed)
                if bn:
                    out.update(company_name_found=bn, company_name_evidence=ev if how.startswith("signature") else line_ev(cid, e), company_name_how=f"{how} of {e}")
                    n["c_business_name"] += 1
                    break
            ppl = [x for e in emails for x in [named(cid, e)] if x] if free or "company_name_found" not in out else []
            if ppl:
                out["people"] = ppl[:2]
                n["c_person_named"] += 1
            out["status"] = "data" if ("company_name_found" in out or ppl) else "none"
            n["c_" + ("free_mail" if free else "business_domain")] += 1
            c_rows.append(out)
    finally:
        con.close()
    for prefix, rows in (("170-2-people", b_rows), ("170-2-names", c_rows)):
        for i in range(0, len(rows), a.size):
            json.dump(rows[i:i + a.size], open(os.path.join(a.out_dir, f"{prefix}-b{i // a.size + 1:02d}.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    json.dump(first_names, open(os.path.join(a.out_dir, "170-2-first-names.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    n["b_companies"], n["c_companies"] = len(b_rows), len(c_rows)
    print(json.dumps(dict(n)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
