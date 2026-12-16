#!/usr/bin/env python3
"""ROUND 179.3 — run the 178.4 mail extractor over the WHOLE store, one account at a time (a chunk), and deliver after every chunk.

The store: ~/Library/Mail/V10, every account. The index is read from a COPY (mail_fill_extractor.copy_index); the live index is never
opened and nothing is written under ~/Library/Mail; only the values and their quoted lines leave the machine.

Who is read: every sender that belongs to exactly ONE live company with a gap —
  * its address is on a person of that company, or
  * it writes from that company's own (not free-mail) domain: the company's domain on file or the domain of its people's own
    mail, held by no other company (a colleague's signature prints the same office line and street).
An address or a domain of two companies is AMBIGUOUS and left alone; the owner's own staff addresses are never read.

Per chunk (one account): the sender's messages in that account (not Sent, not a mailing list), newest first, up to PER_ACCOUNT per
sender; signature blocks -> mail_fill_extractor.record_from_blocks (accepted rule, office line only, own site only, every value quoted);
then delivered through the engine (owner_mail candidates -> fill-blank, batches of 300) and the company's gaps updated, so a later
chunk only looks for what is still blank. After the accounts, one letterhead chunk (invoice PDFs / sheets of the same senders).

  python3 -I scripts/perfume-research/mail_fill_scale.py --export EXPORT.json --out-dir DIR [--index-copy PATH] [--send]
           [--accounts A,B] [--per-account 60] [--only IDS.json --tag 179-7]
Writes DIR/179-3-chunks.jsonl (one line per chunk: read + sent tally) and DIR/179-3-records.json (every record sent).
"""
from __future__ import annotations

import argparse
import collections
import datetime
import json
import os
import re
import sys
import unicodedata

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import mail_fill_extractor as X  # noqa: E402

PER_ACCOUNT = 60


def free(domain: str) -> bool:
    import mail_signatures as ms
    return bool(ms.FREE_MAIL.match(domain)) or bool(X.FREE.match(domain + "."))


SUFFIX = re.compile(r"\b(?:llc|l l c|inc|corp|corporation|co|company|ltd|sa de cv|s a de c v|sa|s a|de cv|s de rl de cv|s de rl|srl|sas|lic)\b")
SECOND = {"com", "net", "org", "co", "gob", "edu", "ac"}


def squash(s: str) -> str:
    s = unicodedata.normalize("NFD", s or "").encode("ascii", "ignore").decode().lower().replace("&", " ")
    return "".join(SUFFIX.sub(" ", " ".join(re.sub(r"[^a-z0-9 ]+", " ", s).split())).split())


def names_of(name: str) -> set[str]:
    """The company's name and its other written names ("Van Caem Klerks (Prestige Supply)", "A/B"), squashed, 6+ characters, and
    each of TWO words or more: a one-word name ("Perfume") is a common word, not a company."""
    parts = [name or "", *re.findall(r"\(([^)]*)\)", name or ""), *re.split(r"\s+y\s*/\s*o\s+|/", re.sub(r"\([^)]*\)", " ", name or ""), flags=re.I)]
    out = set()
    for p in parts:
        k = squash(p)
        words = SUFFIX.sub(" ", " ".join(re.sub(r"[^a-z0-9 ]+", " ", unicodedata.normalize("NFD", p).encode("ascii", "ignore").decode().lower().replace("&", " ")).split())).split()
        if len(k) >= 6 and len(words) >= 2:
            out.add(k)
    return out


def domain_label(d: str) -> str:
    p = d.lower().split(".")
    p = p[:-1] if len(p) > 1 else p
    if len(p) > 1 and p[-1] in SECOND:
        p = p[:-1]
    return re.sub(r"[^a-z0-9]", "", p[-1]) if p else ""


def has(v) -> bool:
    return bool(v) and (not isinstance(v, str) or bool(v.strip())) and (not isinstance(v, list) or any(str(x).strip() for x in v))


def sender_map(export: dict, is_own, mail_domains=(), only: set | None = None) -> tuple[dict, dict, dict, collections.Counter]:
    """email -> company id, domain -> company id (unique only), the gap companies by id, and counts.

    ROUND 179.7: a company with no email and no domain on file (the paying customers created from the purchase history arrive
    with a name only) is reached through the mail domain that PRINTS its whole name ("haforeigntradeservices.com" for H&A Foreign
    Trade Services LLC) — and only when no other company's name fits that domain. A person's name is never matched to a sender's
    display name: two customers called Brenda Hernandez are not one. `only` limits the gap companies to one set (a chunk scope)."""
    cos, owners = X.targets(export, is_own)
    gap = {c["id"]: c for c in cos}
    for c in export.get("companies", []):
        missing = [f for f, ok in (("phone", has(c.get("phone")) or has(c.get("other_phones"))), ("address", has(c.get("address"))), ("website", has(c.get("website")))) if not ok]
        if c["id"] not in gap and missing and "@" not in (c.get("name") or ""):
            gap[c["id"]] = {"id": c["id"], "name": c.get("name"), "emails": [], "missing": missing}
    if only is not None:
        gap = {i: c for i, c in gap.items() if i in only}
    n = collections.Counter(companies_with_gap=len(gap))
    by_email = {}
    for e, cs in owners.items():
        if len(cs) > 1:
            n["ambiguous_emails"] += 1
        elif next(iter(cs)) in gap:
            by_email[e] = next(iter(cs))
    doms: dict[str, set] = collections.defaultdict(set)
    for c in export.get("companies", []):
        d = (c.get("domain") or "").strip().lower().removeprefix("www.")
        if d and "." in d and not free(d):
            doms[d].add(c["id"])
    for e, cs in owners.items():
        d = e.split("@")[1]
        if not free(d):
            doms[d] |= cs
    no_domain = [(c["id"], names_of(c.get("name") or "")) for c in export.get("companies", []) if not (c.get("domain") or "").strip()]
    for d in {x.strip().lower() for x in mail_domains}:
        if d in doms or "." not in d or free(d):
            continue
        label = domain_label(d)
        # The domain STARTS with the whole name: "visasolutions" is not ISA Solutions, "elixirperfumery" is not "Perfume".
        cs = {i for i, ks in no_domain if any(label.startswith(k) for k in ks)} if len(label) >= 6 else set()
        if cs:
            doms[d] |= cs
            n["domains_by_name"] += 1
    by_domain = {}
    for d, cs in doms.items():
        if len(cs) > 1:
            n["ambiguous_domains"] += 1
        elif next(iter(cs)) in gap:
            by_domain[d] = next(iter(cs))
    return by_email, by_domain, gap, n


def accounts(con) -> list[str]:
    rows = con.execute("SELECT b.url, COUNT(*) FROM messages m JOIN mailboxes b ON b.ROWID = m.mailbox GROUP BY b.url").fetchall()
    tot: collections.Counter = collections.Counter()
    for url, k in rows:
        tot[url.split("://", 1)[0] + "://" + url.split("://", 1)[1].split("/", 1)[0]] += k
    return [a for a, _ in tot.most_common()]


def read_chunk(con, store, account: str, senders: dict[int, tuple[str, str]], ms, per_account: int, n: collections.Counter) -> dict[str, list[dict]]:
    """Signature blocks per sender email, read from this account's messages."""
    ids = list(senders)
    blocks: dict[str, list[dict]] = collections.defaultdict(list)
    taken: collections.Counter = collections.Counter()
    for i in range(0, len(ids), 900):
        part = ids[i:i + 900]
        marks = ",".join("?" * len(part))
        rows = con.execute(f"SELECT m.ROWID, m.date_sent, b.url, m.sender FROM messages m JOIN mailboxes b ON b.ROWID = m.mailbox "
                           f"WHERE m.sender IN ({marks}) AND b.url LIKE ? AND b.url NOT LIKE '%Sent%' "
                           f"AND COALESCE(m.list_id_hash, 0) = 0 AND COALESCE(m.unsubscribe_type, 0) = 0 ORDER BY m.date_sent DESC",
                           [*part, account + "/%"]).fetchall()
        n["messages_listed"] += len(rows)
        for rowid, sent, url, sender in rows:
            email, name = senders[sender]
            if taken[email] >= per_account:
                continue
            taken[email] += 1
            raw = store.read(rowid, url)
            if not raw:
                n["bodies_not_on_disk"] += 1
                continue
            n["messages_scanned"] += 1
            try:
                sig = ms.signature(ms.body_text(raw), name)
            except Exception:  # noqa: BLE001 — an unreadable message is counted, never guessed
                n["unreadable"] += 1
                continue
            if not sig:
                continue
            b = ms.extract(sig, name, email)
            b["sig"], b["date"] = sig, ms.day(sent)
            blocks[email].append(b)
            n["signature_blocks"] += 1
    return blocks


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--export", required=True)
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--index-copy")
    ap.add_argument("--accounts", help="comma list of account url prefixes (default: every account)")
    ap.add_argument("--per-account", type=int, default=PER_ACCOUNT)
    ap.add_argument("--only", help="JSON list of company ids: the gap companies of this run (ROUND 179.7: the purchase-history customers first)")
    ap.add_argument("--tag", default="179-3", help="prefix of the output files")
    ap.add_argument("--send", action="store_true")
    a = ap.parse_args(argv)
    import mail_letterheads as ml
    import mail_senders
    import mail_signatures as ms
    os.makedirs(a.out_dir, exist_ok=True)
    copy = a.index_copy or X.copy_index(os.path.dirname(X.LIVE_INDEX))
    if os.path.realpath(copy) == os.path.realpath(X.LIVE_INDEX):
        raise SystemExit("refusing to open the live index: pass a copy")
    con = ms.open_read_only(copy)
    store = ms.Store(X.LIVE_INDEX)   # names the folder the .emlx files are read from; the live index itself is never opened
    export = json.load(open(a.export, encoding="utf-8"))
    is_staff = lambda e: bool(mail_senders.STAFF.search(e))
    mail_domains = {a.split("@", 1)[1] for (a,) in con.execute("SELECT lower(address) FROM addresses WHERE address LIKE '%@%'") if a and not is_staff(a)}
    only = set(json.load(open(a.only, encoding="utf-8"))) if a.only else None
    by_email, by_domain, gap, base = sender_map(export, is_staff, mail_domains, only)
    senders: dict[int, tuple[str, str]] = {}
    company_of: dict[str, str] = {}
    for rid, addr, comment in con.execute("SELECT ROWID, address, comment FROM addresses"):
        e = (addr or "").strip().lower()
        if "@" not in e or mail_senders.STAFF.search(e):
            continue
        cid = by_email.get(e) or by_domain.get(e.split("@")[1])
        if cid:
            senders[rid] = (e, ms.clean(comment or ""))
            company_of[e] = cid
    base["senders_mapped"] = len({e for e, _ in senders.values()})
    base["senders_by_email_on_file"] = len({e for e, _ in senders.values() if e in by_email})
    print(json.dumps({"plan": dict(base)}), flush=True)
    api = None
    if a.send:
        from engine_session import EngineSession, password_from_host
        api = EngineSession(os.environ["PERFUME_API_BASE"], password_from_host(), os.environ.get("PERFUME_APP_ORIGIN", ""))
        api.login()
    found_at = lambda: datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    group = lambda k: "address" if k in ("address", "city", "state", "zip", "country") else k

    def filled(cid: str, kind: str) -> None:
        c = gap.get(cid)
        if c and group(kind) in c["missing"]:
            c["missing"].remove(group(kind))

    log = open(os.path.join(a.out_dir, f"{a.tag}-chunks.jsonl"), "a", encoding="utf-8")
    all_records: list[dict] = []
    total = collections.Counter()
    chunks = [x for x in accounts(con) if not a.accounts or x in a.accounts.split(",")]
    for k, acct in enumerate(chunks, 1):
        n = collections.Counter()
        on_disk = bool(store.box_dirs(acct + "/INBOX")) or os.path.isdir(os.path.join(store.root, acct.split("://", 1)[1]))
        blocks = read_chunk(con, store, acct, senders, ms, a.per_account, n) if on_disk else {}
        n["account_on_disk"] = int(on_disk)
        recs = []
        for email, bs in blocks.items():
            c = gap[company_of[email]]
            if c["missing"]:
                r = X.record_from_blocks(c, email, bs, ms)
                if r:
                    recs.append(r)
        recs = X.merge(recs, [])
        recs = [r for r in recs if X.written_fields(r)]
        n["records"] = len(recs)
        sent = X.deliver(api, recs, found_at(), log=lambda m: None, on_fill=filled) if (api and recs) else {}
        all_records += recs
        line = {"chunk": k, "of": len(chunks) + 1, "account": acct, "read": dict(n), "sent": sent}
        log.write(json.dumps(line) + "\n"); log.flush()
        print(json.dumps(line), flush=True)
        total.update(n); total.update({f"sent_{x}": v for x, v in sent.items() if isinstance(v, int)})
        total["accounts_scanned"] += int(on_disk)
    # The letterhead chunk: documents the same senders attached, for the gaps still open.
    open_cos = [{**c, "emails": sorted({e for e, cid in company_of.items() if cid == c["id"]} | set(c["emails"]))} for c in gap.values() if c["missing"]]
    ev_root = os.path.join(a.out_dir, f"{a.tag}-evidence")
    rows, _, ln = ml.run(con, store, open_cos, ev_root, log=lambda m: None)
    head = X.from_letterheads(rows, {c["id"]: c for c in open_cos}, ev_root)
    sent = X.deliver(api, head, found_at(), log=lambda m: None, on_fill=filled) if (api and head) else {}
    all_records += head
    line = {"chunk": len(chunks) + 1, "of": len(chunks) + 1, "account": "letterheads (every account)",
            "read": {"documents_opened": ln.get("documents_opened", 0), "documents_not_saved_on_disk": ln.get("documents_not_saved_on_disk", 0), "records": len(head)}, "sent": sent}
    log.write(json.dumps(line) + "\n"); log.close()
    print(json.dumps(line), flush=True)
    total.update({f"sent_{x}": v for x, v in sent.items() if isinstance(v, int)})
    json.dump([{k: v for k, v in r.items()} for r in all_records], open(os.path.join(a.out_dir, f"{a.tag}-records.json"), "w", encoding="utf-8"), indent=1, ensure_ascii=False)
    print(json.dumps({"total": dict(total), "plan": dict(base)}), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
