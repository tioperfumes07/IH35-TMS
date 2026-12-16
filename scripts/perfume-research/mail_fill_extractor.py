#!/usr/bin/env python3
"""ROUND 178.4 — mail signature and invoice extractor. Owner 2026-11-28 16:40 CT: "scan email for invoices, address is there ...
get the most data you can directly from phone contacts and from emails ... extract the data". Owner data, read-only, $0.

Runs ON THIS MAC. For every live company with a gap (no phone, no address or no website) that has an email on file:
  1. finds that email's messages in a COPY of the Apple Mail index (copy_index(): APFS clone of Envelope Index + -wal + -shm into
     a temp folder; the live index is never opened, nothing is written under ~/Library/Mail);
  2. reads the sender's signature block (mail_signatures.signature / extract / accepted: printed in 2+ messages, or in one block that
     also prints the sender's own name and email) and the letterhead of the PDF / sheet they attached (mail_letterheads.run: the
     header must name the company; a value printed by two companies' headers is dropped);
  3. emits one MAIL-FILL RECORD per company email — the shape of POST /contacts/fill-from-mail:
       {emails, address, city, state, zip, country, phone, website, how, evidence, occurred_on}
     with ONLY the fields it read, and `evidence` = the printed lines the values came from (quoted, max 1000 chars). A field whose
     value is not literally in its evidence is dropped (quoted_record) — no inference, no "probably";
  4. delivers the records through the research engine's own write path (the fill-from-mail route is owner-only and the engine may
     not write contact_origins): each value is a ledger candidate (source owner_mail, the quote in `reason`), then fill-blank —
     blank fields only, the database trigger holds it again. Batches of 300.

Message bodies never leave the machine: only the extracted values and the quoted lines are sent. An email that belongs to people
of two companies is AMBIGUOUS and left alone.

  python3 -I scripts/perfume-research/mail_fill_extractor.py --export EXPORT.json --out-dir DIR [--send] [--limit N]
Without --send it writes DIR/178-4-records.json and the tally and sends nothing.
Guard: scripts/verify-mail-fill-evidence-quotes-source.mjs (runs --records on the records file).
"""
from __future__ import annotations

import argparse
import collections
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

LIVE_INDEX = os.path.expanduser("~/Library/Mail/V10/MailData/Envelope Index")
INDEX_FILES = ("Envelope Index", "Envelope Index-wal", "Envelope Index-shm")
FIELDS = ("phone", "address", "city", "state", "zip", "country", "website")
EVIDENCE_MAX = 1000
BATCH = 300
PER_SENDER, LOOK_AT = 6, 30
# ROUND 171.3 phone source law: a signature number is the PERSON's (direct / cell) unless the line says it is the office line.
PERSON_LINE = re.compile(r"\bdirect[oa]?\b|\bdir\b|\bcel+(?:ular|ulare)?\b|\bmob(?:ile)?\b|m[oó]vil|whats ?app|\bwa\b|\bfax\b|\bcell\b|\bhandy\b|(?<!\w)[mcd][.:)]", re.I)
OFFICE_LINE = re.compile(r"\b(?:office|oficina|main|tel(?:[eé]fono)?|t[eé]l|phone|ph|pbx|conmutador|switchboard|toll[- ]free)\b|(?<!\w)[tpo][.:)]", re.I)
IMAGE_LINK = re.compile(r"\.(?:png|jpe?g|gif|svg|webp|bmp)\b", re.I)


# ------------------------------------------------------------------------------------------------- the index copy
def copy_index(live_dir: str, dest_root: str | None = None) -> str:
    """Clone the index files into a new temp folder and return the copy's path. The live files are only read by cp."""
    dest = tempfile.mkdtemp(prefix="mail-index-copy-", dir=dest_root or "/tmp")
    if os.path.realpath(dest).startswith(os.path.realpath(os.path.expanduser("~/Library/Mail"))):
        raise SystemExit("the index copy must not be under ~/Library/Mail")
    for name in INDEX_FILES:
        src = os.path.join(live_dir, name)
        if os.path.exists(src):
            r = subprocess.run(["cp", "-c", src, os.path.join(dest, name)], capture_output=True)
            if r.returncode != 0:
                shutil.copyfile(src, os.path.join(dest, name))
    return os.path.join(dest, INDEX_FILES[0])


# ------------------------------------------------------------------------------------------------- quoting
def _has(text: str, value: str) -> bool:
    return bool(value) and value.strip().casefold() in text.casefold()


def quote_lines(lines: list[str], values: list[str]) -> list[str]:
    """The printed lines that hold one of the values, in printed order, each once."""
    out = []
    for line in lines:
        if any(_has(line, v) for v in values if v) and line not in out:
            out.append(line)
    return out


def quoted(evidence: str) -> str:
    """The printed lines inside the evidence's quotes — the only text a value may be found in (the prefix is not a source)."""
    return "\n".join(re.findall(r'"([^"]*)"', evidence or ""))


def quoted_record(rec: dict) -> dict:
    """Keep a field only when its value is printed in the quoted lines; an address keeps its block only with its street."""
    ev = quoted(rec.get("evidence") or "")
    out = {k: v for k, v in rec.items() if k not in FIELDS}
    for k in FIELDS:
        v = rec.get(k)
        if v and _has(ev, str(v)):
            out[k] = str(v).strip()
    if not out.get("address"):
        for k in ("city", "state", "zip", "country"):
            out.pop(k, None)
    return out


def written_fields(rec: dict) -> list[str]:
    return [k for k in FIELDS if rec.get(k)]


def office_line(line: str, phone: str) -> bool:
    """The number is the company's line: the words printed before it name an office / main / phone line and none names a person's."""
    parts = line.split(phone)
    befores = [parts[i][-30:] for i in range(len(parts) - 1)]
    # The same number printed again as a mobile / direct ("P. 248-480-9870 M. 248-480-9870") is the person's number.
    # A person label printed right AFTER the number ("Tel 81 1290 4594 cEL") makes it the person's too.
    afters = [parts[i + 1][:10] for i in range(len(parts) - 1)]   # no separator between: "| Mobile: ..." is another field
    return (bool(befores) and bool(OFFICE_LINE.search(befores[0])) and not any(PERSON_LINE.search(b) for b in befores)
            and not any(re.match(r"[ \t.]{0,2}(?:cel+|cell|mobile?|m[oó]vil|whats ?app|direct[oa]?)\b", x, re.I) for x in afters))


FREE = re.compile(r"^(?:gmail|googlemail|hotmail|outlook|live|yahoo|ymail|aol|icloud|me|msn|proton(?:mail)?|gmx|mail|zoho|yandex|qq|163|126)\.", re.I)


def own_site(host: str, email: str, company_name: str | None) -> bool:
    """A website is the company's own only when it is the sender's own mail domain (or a sub-domain of it), or — for a free-mail
    sender — when its name is the company's name (a QuickBooks or tracking link in a footer is neither)."""
    host = host.lower().removeprefix("www.")
    dom = email.split("@")[1].lower()
    if not FREE.match(dom):
        return host == dom or host.endswith("." + dom) or dom.endswith("." + host)
    label = re.sub(r"[^a-z0-9]", "", host.split(".")[0])
    name = re.sub(r"[^a-z0-9]", "", (company_name or "").lower())
    return len(label) >= 4 and len(name) >= 4 and (label in name or name in label)


# ------------------------------------------------------------------------------------------------- targets
def has(v) -> bool:
    return bool(v) and (not isinstance(v, str) or v.strip() != "") and (not isinstance(v, list) or any(str(x).strip() for x in v))


def targets(export: dict, is_own) -> tuple[list[dict], dict[str, set[str]]]:
    """Live companies with a gap and an email on file, and each email's companies (two = ambiguous)."""
    owners: dict[str, set[str]] = collections.defaultdict(set)
    emails: dict[str, list[str]] = collections.defaultdict(list)
    for p in export.get("people", []):
        for e in [p.get("email"), *(p.get("other_emails") or [])]:
            e = (e or "").strip().lower()
            if "@" in e and not is_own(e):
                owners[e].add(p["company_id"])
                if e not in emails[p["company_id"]]:
                    emails[p["company_id"]].append(e)
    out = []
    for c in export.get("companies", []):
        missing = [f for f, ok in (("phone", has(c.get("phone")) or has(c.get("other_phones"))), ("address", has(c.get("address"))), ("website", has(c.get("website")))) if not ok]
        if missing and emails.get(c["id"]) and "@" not in (c.get("name") or ""):
            out.append({"id": c["id"], "name": c.get("name"), "emails": emails[c["id"]], "missing": missing})
    return out, owners


# ------------------------------------------------------------------------------------------------- reading
def record_from_blocks(company: dict, e: str, blocks: list[dict], ms) -> dict | None:
    """One sender's signature blocks -> one record of the values the company still misses, each quoted (None when nothing passes)."""
    acc = ms.accepted(blocks)
    rec = {"emails": [e], "how": "Email signature", "company_id": company["id"]}
    lines, values, dates = [], [], []
    office = [(p, n) for p, n in acc.get("phone", []) if office_line(p["line"], p["value"])]
    if "phone" in company["missing"] and office:
        p, n = office[0]
        rec["phone"] = p["value"]; lines.append(p["line"]); values.append(p["value"]); dates.append(blocks[n]["date"])
    if "address" in company["missing"] and acc.get("address"):
        a, n = acc["address"][0]
        rec["address"] = a["street"]
        for k in ("city", "state", "zip", "country"):
            if a.get(k):
                rec[k] = a[k]
        lines += blocks[n]["sig"]; values += [rec.get(k) for k in ("address", "city", "state", "zip", "country")]; dates.append(blocks[n]["date"])
    if "website" in company["missing"] and acc.get("website"):
        w, n = acc["website"][0]
        # A logo or banner picture's address is not the company's site: the site must be printed on a line that is not an image link.
        if own_site(w, e, company.get("name")) and any(_has(x, w) and not IMAGE_LINK.search(x) for x in blocks[n]["sig"]):
            rec["website"] = w; lines += [x for x in blocks[n]["sig"] if not IMAGE_LINK.search(x)]; values.append(w); dates.append(blocks[n]["date"])
    if not values:
        return None
    q = quote_lines(lines, values)
    rec["occurred_on"] = max(dates)
    rec["evidence"] = (f'Email signature, sent {rec["occurred_on"]}: "' + '" | "'.join(x.replace('"', "'") for x in q) + '"')[:EVIDENCE_MAX]
    rec = quoted_record(rec)
    return rec if written_fields(rec) else None


def from_signatures(con, store, company: dict, sender_ids: dict[str, list[int]], names: dict[int, str], ms, seen: collections.Counter | None = None) -> list[dict]:
    recs = []
    seen = seen if seen is not None else collections.Counter()
    for e in company["emails"]:
        ids = sender_ids.get(e, [])
        if not ids:
            continue
        s = {"email": e, "ids": ids, "name": next((names[i] for i in ids if names.get(i)), "")}
        blocks = ms.blocks_of(con, store, s, per_sender=PER_SENDER, look_at=LOOK_AT)
        seen["messages_scanned"] += s.get("bodies_read", 0); seen["signature_blocks"] += len(blocks)
        if not blocks:
            continue
        rec = record_from_blocks(company, e, blocks, ms)
        if rec:
            recs.append(rec)
    return recs


def from_letterheads(rows: list[dict], companies: dict[str, dict], evidence_root: str) -> list[dict]:
    recs = []
    for r in rows:
        c = companies.get(r["company_id"])
        if not c:
            continue
        rec, lines, values, docs = {"emails": list(c["emails"]), "how": "Email invoice", "company_id": c["id"]}, [], [], []
        def head_of(item):
            path = os.path.join(evidence_root, item["evidence_file"])
            text = open(path, encoding="utf-8").read().split("\n\n", 1)
            return [x for x in (text[1] if len(text) > 1 else "").split("\n") if x.strip()]
        if "phone" in c["missing"] and r.get("phone"):
            p = r["phone"][0]
            rec["phone"] = p["value"]; lines += head_of(p); values.append(p["value"]); docs.append(p.get("from_document", ""))
        if "address" in c["missing"] and r.get("address"):
            a = r["address"]
            rec["address"] = a["street"]
            for k in ("city", "state", "zip", "country"):
                if a.get(k):
                    rec[k] = a[k]
            lines += head_of(a); values += [rec.get(k) for k in ("address", "city", "state", "zip", "country")]; docs.append(a.get("from_document", ""))
        if "website" in c["missing"] and r.get("website_in_letterhead"):
            w = r["website_in_letterhead"]
            rec["website"] = w["value"]; lines += head_of(w); values.append(w["value"])
        if not values:
            continue
        q = quote_lines(lines, values)
        rec["occurred_on"] = next((x.split("sent ")[1].split(" ")[0] for x in r.get("queries", []) if "sent " in x), None)
        rec["evidence"] = (f'Invoice letterhead, sent {rec["occurred_on"] or "?"}: "' + '" | "'.join(x.replace('"', "'") for x in q) + '"')[:EVIDENCE_MAX]
        rec = quoted_record(rec)
        if written_fields(rec):
            recs.append(rec)
    return recs


def merge(sig: list[dict], head: list[dict]) -> list[dict]:
    """One record per company: signature values first, a letterhead fills only what the signatures left blank (its own quote)."""
    by: dict[str, list[dict]] = collections.defaultdict(list)
    for r in sig + head:
        by[r["company_id"]].append(r)
    out = []
    for cid, rs in by.items():
        taken: set[str] = set()
        for r in rs:
            keep = {k: v for k, v in r.items() if k not in FIELDS}
            for k in written_fields(r):
                group = "address" if k in ("address", "city", "state", "zip", "country") else k
                if group not in taken or (group == "address" and k != "address" and keep.get("address")):
                    keep[k] = r[k]
            if keep.get("address") is None:
                for k in ("city", "state", "zip", "country"):
                    keep.pop(k, None)
            if written_fields(keep):
                taken |= {"address" if k in ("address", "city", "state", "zip", "country") else k for k in written_fields(keep)}
                out.append(quoted_record(keep))
    return out


# ------------------------------------------------------------------------------------------------- delivery (engine)
def candidates_of(rec: dict, found_at: str) -> list[dict]:
    src = f"owner-mail:{rec['how']}:{rec['emails'][0]}:{rec.get('occurred_on') or ''}"[:2000]
    return [{"company_id": rec["company_id"], "kind": k, "value": rec[k], "source_type": "owner_mail", "source_url": src, "found_by": "engine",
             "decision": "queued", "reason": f"{rec['how']} — {rec['evidence']}"[:2000], "found_at": found_at, "score": 80} for k in written_fields(rec)]


def deliver(api, records: list[dict], found_at: str, log=print, on_fill=None) -> dict:
    t = collections.Counter(records=len(records))
    cands = [x for r in records for x in candidates_of(r, found_at)]
    for i in range(0, len(cands), BATCH):
        res = api.call("POST", "/api/v1/perfume/research/candidates", {"candidates": cands[i:i + BATCH]})
        t["candidates_inserted"] += res.get("inserted", 0); t["candidates_duplicate"] += res.get("duplicates", 0); t["candidates_confirmed"] += res.get("confirmed", 0) or 0
        log(f"candidates {min(i + BATCH, len(cands))}/{len(cands)}: {json.dumps(res)[:200]}")
    filled: set[str] = set()
    want = {(r["company_id"], k, str(r[k])) for r in records for k in written_fields(r)}
    for n, cid in enumerate(sorted({r["company_id"] for r in records})):
        q = api.call("GET", f"/api/v1/perfume/research/engine/queued?company_id={cid}")
        for row in q.get("rows", []):
            if (cid, row["kind"], row["value"]) not in want:
                continue
            try:
                w = api.call("POST", "/api/v1/perfume/research/engine/fill-blank", {"candidate_id": row["id"]})
            except Exception as e:  # noqa: BLE001 — a value the field does not accept is counted, never retried
                t["refused"] += 1; t[f"refused_{row['kind']}"] += 1
                log(f"refused {row['kind']}: {str(e)[:160]}")
                continue
            if w.get("wrote"):
                t[f"filled_{row['kind']}"] += 1; filled.add(cid)
                if on_fill:
                    on_fill(cid, row["kind"])
            else:
                t[f"not_written_{w.get('decision', '?')}"] += 1
        if (n + 1) % 25 == 0:
            log(f"{n + 1} companies delivered")
    t["companies_filled"] = len(filled)
    return dict(t)


# ------------------------------------------------------------------------------------------------- main
def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--export", required=True)
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--index-copy", help="an index copy made earlier (default: make one now)")
    ap.add_argument("--limit", type=int)
    ap.add_argument("--send", action="store_true")
    a = ap.parse_args(argv)
    import mail_letterheads as ml
    import mail_signatures as ms
    import mail_senders
    os.makedirs(a.out_dir, exist_ok=True)
    copy = a.index_copy or copy_index(os.path.dirname(LIVE_INDEX))
    if os.path.realpath(copy) == os.path.realpath(LIVE_INDEX):
        raise SystemExit("refusing to open the live index: pass a copy")
    con = ms.open_read_only(copy)
    store = ms.Store(LIVE_INDEX)   # the live path only names the folder the .emlx files are read from; the index itself is never opened
    export = json.load(open(a.export, encoding="utf-8"))
    cos, owners = targets(export, lambda e: bool(mail_senders.STAFF.search(e)))   # the owner's own staff addresses are never a source
    ambiguous = {e for e, cs in owners.items() if len(cs) > 1}
    for c in cos:
        c["emails"] = [e for e in c["emails"] if e not in ambiguous]
    n = collections.Counter(companies_with_gap=len(cos), ambiguous_emails=len(ambiguous))
    cos = [c for c in cos if c["emails"]][: a.limit or None]
    n["companies_read"] = len(cos)
    sender_ids: dict[str, list[int]] = collections.defaultdict(list)
    names: dict[int, str] = {}
    wanted = {e for c in cos for e in c["emails"]}
    for rid, addr, comment in con.execute("SELECT ROWID, address, comment FROM addresses"):
        e = (addr or "").lower()
        if e in wanted:
            sender_ids[e].append(rid); names[rid] = ms.clean(comment or "")
    n["emails_with_mail"] = len(sender_ids)
    sig = []
    for k, c in enumerate(cos):
        sig += from_signatures(con, store, c, sender_ids, names, ms, n)
        if (k + 1) % 50 == 0:
            print(f"signatures {k + 1}/{len(cos)}: {len(sig)} records", flush=True)
    evidence_root = os.path.join(a.out_dir, "178-4-evidence")
    rows, held, ln = ml.run(con, store, [c for c in cos], evidence_root, log=lambda m: print("letterheads", m, flush=True))
    n.update({f"letterhead_{k}": v for k, v in ln.items() if isinstance(v, int)})
    head = from_letterheads(rows, {c["id"]: c for c in cos}, evidence_root)
    records = [{k: v for k, v in r.items() if not k.startswith("_")} for r in merge(sig, head)]
    n["records"] = len(records)
    for f in FIELDS:
        n[f"records_with_{f}"] = sum(1 for r in records if r.get(f))
    json.dump(records, open(os.path.join(a.out_dir, "178-4-records.json"), "w", encoding="utf-8"), indent=1, ensure_ascii=False)
    out = {"read": dict(n)}
    if a.send:
        from engine_session import EngineSession, password_from_host
        import datetime
        api = EngineSession(os.environ["PERFUME_API_BASE"], password_from_host(), os.environ.get("PERFUME_APP_ORIGIN", ""))
        api.login()
        out["sent"] = deliver(api, records, datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), log=lambda m: print(m, flush=True))
    json.dump(out, open(os.path.join(a.out_dir, "178-4-tally.json"), "w"), indent=1)
    print(json.dumps(out))
    return 0


if __name__ == "__main__":
    sys.exit(main())
