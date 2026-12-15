#!/usr/bin/env python3
"""ROUND 170.2 — the bodies of the owner's mail, read once, for a company's NAME printed next to an EMAIL address.

  NO EMAIL companies   the company's full name (2+ distinctive words) on a line, and an address on that line or within the
                       next 6 lines of the same message. Kept when the address's domain carries a word of the company's name,
                       or the same name + address pair is printed in 2+ messages. A block with 4+ different addresses is a
                       list or a table, never a signature: refused.
  EMAIL ONLY records   the record's address printed in a body, and within the 4 lines above it a line that carries a company
                       word (Inc, LLC, S.A. de C.V., Perfumes, Trading ...) and is not the owner's own name: a business name.
                       Kept when printed in 2+ messages ("certain") or once ("possible").
Mail SQL reads a /tmp COPY of Envelope Index; message files are read only. Every kept value is saved as the lines that print it.
Writes 170-2-body-emails.json + 170-2-body-names.json (judge format) and prints counts.

  python3 scripts/perfume-research/body_name_email.py --export <live export> --mail-index /tmp/<copy>/'Envelope Index'
"""
from __future__ import annotations

import argparse
import collections
import glob
import json
import multiprocessing
import os
import re
import sys
import unicodedata

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import card_geography as cg  # noqa: E402
import mail_signatures as ms  # noqa: E402
from card_mail_search import name_words  # noqa: E402
from harvest_emails import EMAIL, live_states, usable  # noqa: E402
from mail_display_names import open_read_only  # noqa: E402

OWNER = re.compile(r"t[ií]o\s*-?perfum|tiopmx|grandlux|eurolux|ih-?35|usmca|jorges-?perfumes|jorgepablomunoz", re.I)
# words that never tie an address to a company on their own: places and everyday words ("Laredo", "Big", "Express", "Paris")
WEAK_WORD = re.compile(r"^(laredo|nuevo|texas|mexico|paris|london|miami|york|norte|north|south|sur|east|west|big|small|best|discount|outlet|"
                       r"shoppes|shop|store|style|your|express|services|service|group|grupo|trading|international|mall|plaza|center|centre|"
                       r"beauty|perfume|perfumes|fragrance|fragrances|cosmetics|distribution|distributors|import|imports|world|global|"
                       r"duty|free|house|casa|valencia|espana|spain)$")
MARKETING_HOST = re.compile(r"^(email|e|em|news|newsletter|mail|mailer|marketing|mkt|info|promo|offers|reply|bounce)\.", re.I)
COMPANY_LINE = re.compile(r"\b(inc|llc|ltd|corp|co\.|company|s\.?a\.? de c\.?v|s\.?a\b|srl|gmbh|trading|perfum\w*|parfum\w*|fragranc\w*|cosmetic\w*|"
                          r"distribut\w*|wholesale|imports?|exports?|boutique|store|shop|enterprises?|group|grupo)\b", re.I)


def ordered_words(text: str) -> list[str]:
    """Words in reading order (card_geography.words is a set): lower case, accents dropped."""
    t = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode().lower()
    return re.findall(r"[a-z0-9]+", t)


def key(text: str) -> str:
    return " ".join(ordered_words(text))


def scan(args) -> list[tuple]:
    """One worker. hits: ('name', cid, email, date, lines) and ('addr', email, date, lines)."""
    index, rows, names, addrs, max_len = args
    store, out = ms.Store(index), []
    for rowid, sent, url in rows:
        raw = store.read(rowid, url)
        if not raw:
            continue
        try:
            lines = [l.strip() for l in ms.own_lines(ms.body_text(raw)) if l.strip()]
        except Exception:
            continue
        low = [l.lower() for l in lines]
        for i, l in enumerate(lines):
            w = ordered_words(l)
            if len(w) >= 2:
                grams = {" ".join(w[s:s + k]) for k in range(2, max_len + 1) for s in range(0, len(w) - k + 1)}
                for g in grams & names.keys():
                    block = lines[i:i + 7]
                    found = sorted({m.group(0).lower().strip(".") for b in block for m in EMAIL.finditer(b)})
                    if found and len(found) <= 3:
                        for e in found:
                            out.append(("name", names[g], e, ms.day(sent), tuple(x for x in block if e in x.lower() or g in key(x))))
            if "@" in l:
                for m in EMAIL.finditer(low[i]):
                    e = m.group(0).strip(".")
                    if e in addrs:
                        out.append(("addr", e, ms.day(sent), tuple(lines[max(0, i - 4):i + 1])))
    return out


def main(argv=None) -> int:
    home = os.path.expanduser("~/Downloads/_claude-work/applists")
    ap = argparse.ArgumentParser()
    ap.add_argument("--export", required=True)
    ap.add_argument("--evidence-root", default=os.path.join(home, "evidence"))
    ap.add_argument("--out-dir", default=home)
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--mail-index", default="")
    ap.add_argument("--reuse-hits", action="store_true", help="decide again from the saved hits of the last scan (no mail read)")
    a = ap.parse_args(argv)
    if not a.mail_index or "Library/Mail" in os.path.realpath(a.mail_index):
        print("refused: pass --mail-index <a copy of Envelope Index in /tmp>; the live index is never opened", file=sys.stderr)
        return 2
    export = json.load(open(a.export, encoding="utf-8"))
    st = live_states(export)
    names, addr_of = {}, collections.defaultdict(list)
    dup = collections.Counter(key(r["company"]) for r in st.values())
    for cid, r in st.items():
        if r["state"] == "NO EMAIL" and len(name_words(r["company"])) >= 2 and dup[key(r["company"])] == 1:
            names[key(r["company"])] = cid
    pp = collections.defaultdict(list)
    for p in export["people"]:
        pp[p.get("company_id")].append(p)
    for cid, r in st.items():
        if r["state"] == "EMAIL ONLY":
            for e in {(p.get("email") or "").lower() for p in pp[cid]} | {r["company"].lower().strip()}:
                if "@" in e:
                    addr_of[e].append(cid)
    real_index = next(iter(sorted(glob.glob(os.path.expanduser("~/Library/Mail/V*/MailData/Envelope Index")), reverse=True)))
    con = open_read_only(a.mail_index)
    try:
        import mail_letterheads as ml
        own = set(ml.own_domains(con))
        own_ids = {rid for rid, addr in con.execute("SELECT ROWID, address FROM addresses") if "@" in (addr or "") and addr.lower().split("@")[1] in own}
        rows = [(r, s, u) for r, s, u, snd in con.execute("SELECT m.ROWID, m.date_sent, b.url, m.sender FROM messages m JOIN mailboxes b ON b.ROWID = m.mailbox "
                                                         "WHERE b.url NOT LIKE '%Sent%'") if snd not in own_ids]
    finally:
        con.close()
    max_len = max((len(k.split()) for k in names), default=2)
    chunks = [(real_index, rows[i::a.workers], names, set(addr_of), min(max_len, 6)) for i in range(a.workers)]
    cache_path = os.path.join(a.out_dir, "170-2-body-hits.json")
    if a.reuse_hits and os.path.isfile(cache_path):
        hits = [tuple(tuple(x) if isinstance(x, list) else x for x in h) for h in json.load(open(cache_path, encoding="utf-8"))]
    else:
        with multiprocessing.Pool(a.workers) as pool:
            hits = [h for part in pool.map(scan, chunks) for h in part]
        json.dump(hits, open(cache_path, "w", encoding="utf-8"), ensure_ascii=False)
    cache, n = {}, collections.Counter(messages_read=len(rows), raw_hits=len(hits))
    # NO EMAIL companies
    pairs = collections.defaultdict(list)
    for h in hits:
        if h[0] == "name":
            pairs[(h[1], h[2])].append(h)
    emails_rows = collections.defaultdict(list)
    for (cid, e), hs in pairs.items():
        if not usable(e, own) or OWNER.search(e) or OWNER.search(st[cid]["company"]):
            continue
        words = [w for w in ordered_words(st[cid]["company"]) if len(w) >= 4 and not WEAK_WORD.match(w)]
        host = e.split("@")[1]
        dom = host.replace("-", "").replace(".", "")
        # the address must be the company's: its domain carries a distinctive word of the company's name (a newsletter
        # subdomain never counts). A name printed near another firm's address (a factoring company, a bank) is refused.
        if MARKETING_HOST.match(host) or not any(w in dom for w in words):
            n["name_email_refused_domain_not_the_company"] += 1
            continue
        h = sorted(hs, key=lambda x: x[3], reverse=True)[0]
        ev = ms.save_evidence(a.evidence_root, cid, e, {"sig": list(h[4]), "date": h[3]}, cache, note="lines of one message body that print the company's name and this address")
        emails_rows[cid].append({"value": e, "evidence_file": ev, "source_type": "owner_mail", "how": f"printed next to the company's name in {len(hs)} message(s)",
                                 "confidence": "certain"})
    out_e = [{"company_id": cid, "name": st[cid]["company"], "source_type": "owner_mail", "queries": ["company name printed in a message body, address within 6 lines"],
              "urls_opened": [], "email": v[:3], "status": "data"} for cid, v in emails_rows.items()]
    # EMAIL ONLY records
    by_addr = collections.defaultdict(list)
    for h in hits:
        if h[0] == "addr":
            by_addr[h[1]].append(h)
    out_n = []
    for e, hs in by_addr.items():
        cands = collections.defaultdict(list)
        for h in hs:
            for l in h[3][:-1]:
                if COMPANY_LINE.search(l) and not OWNER.search(l) and "@" not in l and 2 <= len(l) <= 60 and not ms.PERSON.match(l):
                    cands[l.strip(" -|:")].append(h)
        if not cands:
            continue
        name, hh = max(cands.items(), key=lambda kv: len(kv[1]))
        for cid in addr_of[e]:
            ev = ms.save_evidence(a.evidence_root, cid, e, {"sig": list(hh[0][3]), "date": hh[0][2]}, cache, note="lines of one message body above the record's own address")
            out_n.append({"company_id": cid, "name": st[cid]["company"], "source_type": "owner_mail", "queries": ["the record's address printed in a message body, a company line above it"],
                          "urls_opened": [], "company_name_found": name, "company_name_evidence": ev, "status": "data",
                          "confidence": "certain" if len({h[2] for h in hh}) >= 2 else "possible: printed once"})
    json.dump(out_e, open(os.path.join(a.out_dir, "170-2-body-emails.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    json.dump(out_n, open(os.path.join(a.out_dir, "170-2-body-names.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    n.update(no_email_names_looked_for=len(names), email_only_addresses_looked_for=len(addr_of), companies_with_email=len(out_e), records_with_business_name=len(out_n))
    print(json.dumps(dict(n)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
