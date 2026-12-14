#!/usr/bin/env python3
"""mail_leaked.py — which leaked-list emails ever exchanged mail with the owner's perfume mailboxes (ROUND 153.1).

Reads applists/leaked-status-final.json (the live leaked companies and their emails) and the read-only COPY of the Mail
index that mail_senders.py uses. Subjects, addresses, display names and dates only; no message body. For every leaked
email with direct mail either way (it wrote to a perfume mailbox, or the owner / his staff wrote to it) one row:
company, email, messages in and out, first and last date, the names the sender used, the role signal from subjects.
A message where the address is only a co-recipient on a third party's mail is counted apart and is not "mail with the owner".

Output: applists/153-1-leaked-mail.json and the count line. Nothing is sent or written anywhere else.
"""
import argparse, collections, json, os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mail_senders as ms  # noqa: E402

APPL = ms.APPL
FIELDS = ("phone", "address", "website", "person")


def live(rows: list[dict]) -> list[dict]:
    return [r for r in rows if not r.get("merged") and not r.get("archived")]


def email_index(rows: list[dict]) -> dict:
    """email -> company id; an email held by two leaked companies stays with the first and is reported."""
    out, twice = {}, []
    for r in rows:
        for e in r.get("emails") or []:
            e = ms.clean_addr(e)
            if e in out and out[e] != r["id"]:
                twice.append(e)
            out.setdefault(e, r["id"])
    return {"by_email": out, "twice": sorted(set(twice))}


def exchange(db, accts: dict, own: set[str], domains: set[str], emails: set[str]) -> dict:
    """email -> {in: {message: (subject, date, name)}, out: {...}, copied: set}. One message once across folders and accounts."""
    own_ids = {str(r[0]) for r in db.execute("select ROWID, lower(address) from addresses") if ms.clean_addr(r[1]) in own or ms.domain_of(ms.clean_addr(r[1])) in domains}
    t: dict = collections.defaultdict(lambda: {"in": {}, "out": {}, "copied": set(), "by": set()})
    for a in accts.values():
        q = ",".join(str(i) for i in a["mailboxes"])
        for gid, prefix, subject, sender, comment, date in db.execute(
                f"select m.global_message_id, coalesce(m.subject_prefix,''), s.subject, lower(ad.address), ad.comment, m.date_received "
                f"from messages m join subjects s on s.ROWID = m.subject join addresses ad on ad.ROWID = m.sender where m.mailbox in ({q})"):
            e = ms.clean_addr(sender)
            if e in emails:
                t[e]["in"].setdefault(gid, (f"{prefix}{subject}".strip(), date, (comment or "").strip().strip("'\"")))
                t[e]["by"].add(a["address"])
        for gid, prefix, subject, to, date, sender_id in db.execute(
                f"select m.global_message_id, coalesce(m.subject_prefix,''), s.subject, lower(ra.address), m.date_received, m.sender from messages m "
                f"join subjects s on s.ROWID = m.subject join recipients r on r.message = m.ROWID join addresses ra on ra.ROWID = r.address where m.mailbox in ({q})"):
            e = ms.clean_addr(to)
            if e in emails:
                if str(sender_id) in own_ids:
                    t[e]["out"].setdefault(gid, (f"{prefix}{subject}".strip(), date, ""))
                    t[e]["by"].add(a["address"])
                else:
                    t[e]["copied"].add(gid)
    return t


def row_of(email: str, company: dict, tr: dict) -> dict:
    ins, outs = list(tr["in"].values()), list(tr["out"].values())
    counts = collections.Counter()
    for s, _, _ in ins:
        k = ms.classify(s)
        if k:
            counts[k] += 1
    for s, _, _ in outs:
        k = ms.classify(s)
        if k:
            counts[ms.OUT_NAME[k]] += 1
    vend, cust = sum(counts[k] for k in ms.VENDOR_SIDE), sum(counts[k] for k in ms.CUSTOMER_SIDE)
    dates = sorted(d for d in (ms.day(x[1]) for x in ins + outs) if d and d > "1990")
    return {"company_id": company["id"], "company": company["name"], "email": email, "msgs_in": len(ins), "msgs_out": len(outs),
            "first": dates[0] if dates else "", "last": dates[-1] if dates else "",
            "display_names": [n for n, _ in collections.Counter(x[2] for x in ins if x[2] and "@" not in x[2]).most_common(4)],
            "role_signal": "unclear" if not (vend or cust) else "vendor" if vend >= 2 * cust else "customer" if cust >= 2 * vend else "both",
            "by_class": dict(counts.most_common()), "vendor_side": vend, "customer_side": cust,
            "mailboxes": sorted(tr["by"]), "copied_on_others_mail": len(tr["copied"]),
            "sample_subjects": [s for s, _ in collections.Counter(x[0][:80] for x in ins + outs).most_common(3)],
            "missing": [f for f in FIELDS if not company.get(f)], "company_named_after_email": bool(company.get("emailname"))}


def count_line(rows: list[dict], companies: list[dict]) -> dict:
    with_mail = {r["company_id"] for r in rows}
    cs = [c for c in companies if c["id"] in with_mail]
    miss = {f: sum(1 for c in cs if not c.get(f)) for f in FIELDS}
    return {"leaked_live": len(companies), "leaked_with_mail": len(cs), "emails_with_mail": len(rows),
            "complete": sum(1 for c in cs if all(c.get(f) for f in FIELDS)), **{f"missing_{f}": n for f, n in miss.items()},
            "named_after_the_email": sum(1 for c in cs if c.get("emailname")),
            "role_signal_by_company": dict(collections.Counter(max((r for r in rows if r["company_id"] == c["id"]), key=lambda r: r["msgs_in"] + r["msgs_out"])["role_signal"] for c in cs).most_common()),
            "they_wrote_first_or_ever": sum(1 for c in cs if any(r["msgs_in"] for r in rows if r["company_id"] == c["id"])),
            "only_we_wrote": sum(1 for c in cs if not any(r["msgs_in"] for r in rows if r["company_id"] == c["id"]))}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--db", required=True); ap.add_argument("--leaked", default=os.path.join(APPL, "leaked-status-final.json")); ap.add_argument("--out", default=APPL)
    a = ap.parse_args(argv)
    companies = live(json.load(open(a.leaked)))
    ix = email_index(companies)
    by_id = {c["id"]: c for c in companies}
    db = ms.open_copy(a.db)
    accts = ms.accounts(db)
    domains = ms.perfume_domains(accts)
    own = {x for v in accts.values() for x in [v["address"], *v["others"]] if x}
    perfume = {k: v for k, v in accts.items() if v["address"] and ms.is_perfume_address(v["address"], domains)}
    tr = exchange(db, perfume, own, domains, set(ix["by_email"]))
    rows = sorted((row_of(e, by_id[ix["by_email"][e]], t) for e, t in tr.items() if t["in"] or t["out"]), key=lambda r: -(r["msgs_in"] + r["msgs_out"]))
    n = count_line(rows, companies)
    n.update({"mailboxes_read": len(perfume), "leaked_emails": len(ix["by_email"]), "emails_on_two_leaked_companies": len(ix["twice"]),
              "emails_only_copied_on_others_mail": sum(1 for t in tr.values() if not t["in"] and not t["out"] and t["copied"])})
    json.dump(rows, open(os.path.join(a.out, "153-1-leaked-mail.json"), "w"), indent=1, ensure_ascii=False)
    json.dump(n, open(os.path.join(a.out, "153-1-numbers.json"), "w"), indent=1, ensure_ascii=False)
    print(f"153.1: leaked with mail {n['leaked_with_mail']} of {n['leaked_live']:,} · complete {n['complete']} · missing phone {n['missing_phone']} / address {n['missing_address']} / "
          f"website {n['missing_website']} / person {n['missing_person']}")
    print(json.dumps(n, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
