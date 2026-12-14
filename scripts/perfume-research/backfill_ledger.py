#!/usr/bin/env python3
"""backfill_ledger.py — load every research result file into the Contact Match Engine ledger (ROUND 133.3, design §8.1).

Reads, from the research folder (default ~/Downloads/_claude-work/applists):
  13x-*.checked.json   coder result rows that passed check_evidence.py  -> candidates + attempts
  exa-hits.json        pages that print a company's exact email         -> social-link candidates + attempts
  t3-hits-*.json       same shape, from the T3 page reads               -> social-link candidates + attempts
  apply-*.log.json     which company_ids the lead already applied       -> decision "applied" (else "queued")

and POSTs them to /api/v1/perfume/research/candidates and /attempts in batches of at most 500.

SAFE TO RUN TWICE. The server stores the same company + kind + value + source_url once, and the same
company + method + query + moment once; every attempt from this loader carries one fixed moment (BACKFILL_AT),
so a second run inserts nothing and reports everything as duplicates.

DEFAULT IS A DRY RUN: it prints the counts and writes the exact payload to --out, and sends nothing.
Sending needs --post plus --base-url and a session cookie in the IH35_SESSION_COOKIE environment variable
(owner login; the cookie is never printed or written). Do not point --post at production before the lead's review.

Usage:
  python3 scripts/perfume-research/backfill_ledger.py                      # dry run, counts only
  python3 scripts/perfume-research/backfill_ledger.py --out /tmp/ledger-payload.json
  python3 scripts/perfume-research/backfill_ledger.py --plan                # counts only -> <dir>/backfill-plan.json, sends nothing
  IH35_SESSION_COOKIE='...' python3 scripts/perfume-research/backfill_ledger.py --post --base-url https://<host>
"""
import argparse, glob, json, os, re, sys, urllib.error, urllib.request

BACKFILL_AT = "2026-12-14T00:00:00Z"   # one fixed moment for every backfilled attempt: makes a re-run a no-op
BATCH = 500
UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)
SOCIAL = (("facebook.com", "facebook"), ("instagram.com", "instagram"), ("linkedin.com", "linkedin"))
REGISTRY_HOSTS = ("uspto.gov", "sunbiz.org", "sos.", "opencorporates.com", "gov.uk", "rks-gov.net", "denue.inegi.org.mx")


def found_by_for(filename: str) -> str:
    """130-1 -> cc1, 131-2 -> cc2, 130-3b / 132-3 -> cc3; the lead's own hit files -> lead."""
    m = re.match(r"^\d{3}-([123])", os.path.basename(filename))
    return f"cc{m.group(1)}" if m else "lead"


def host_of(url: str) -> str:
    return re.sub(r"^https?://(www\.)?", "", (url or "").strip().lower()).split("/")[0]


def source_type_for(url: str, evidence_file: str, method: str = "") -> str:
    ev = (evidence_file or "").lower()
    if method == "M8" or "applemail" in ev or (url or "").startswith("AppleMail:"):
        return "owner_mail"
    h = host_of(url) or re.sub(r"^\d+-", "", os.path.basename(ev)).removesuffix(".txt")
    if "linkedin.com" in h:
        return "linkedin"
    if "facebook.com" in h or "instagram.com" in h:
        return "own_social"
    if any(r in h for r in REGISTRY_HOSTS):
        return "registry"
    return "own_site"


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
    return "web_search"


def applied_ids(root: str) -> set[str]:
    done: set[str] = set()
    for f in sorted(glob.glob(os.path.join(root, "apply-*.log.json"))):
        try:
            d = json.load(open(f))
        except (OSError, ValueError):
            continue
        v = d.get("done") if isinstance(d, dict) else None
        if isinstance(v, list):
            done |= {str(x).lower() for x in v if isinstance(x, str) and UUID.match(x)}
    return done


def build(root: str) -> tuple[list[dict], list[dict], dict]:
    applied = applied_ids(root)
    cands: dict[tuple, dict] = {}
    atts: dict[tuple, dict] = {}
    stats = {"files": 0, "rows": 0, "rows_none": 0, "skipped_bad_company_id": 0, "applied_companies": len(applied),
             "files_read": [], "rows_skipped_with_reason": []}
    for f in sorted(glob.glob(os.path.join(root, "apply-*.log.json"))):
        stats["files_read"].append(os.path.basename(f))

    def skip(f, index, reason):
        stats["skipped_bad_company_id"] += 1
        stats["rows_skipped_with_reason"].append({"file": os.path.basename(f), "row": index, "reason": reason})

    def cand(cid, kind, value, evidence_file, found_by, url="", method=""):
        value = re.sub(r"\s+", " ", str(value or "")).strip()
        if not value:
            return
        ev_url, fetched = evidence_header(root, evidence_file)
        source_url = (ev_url or url or "").strip()
        row = {"company_id": cid, "kind": kind, "value": value[:2000], "source_type": source_type_for(source_url, evidence_file, method),
               "source_url": source_url[:2000], "evidence_file": evidence_file or None, "found_by": found_by,
               "decision": "applied" if cid in applied else "queued"}
        if fetched:
            row["found_at"] = fetched
        cands.setdefault((cid, kind, row["value"], row["source_url"]), row)

    def att(cid, method, query, result_count=None):
        query = re.sub(r"\s+", " ", str(query or "")).strip()[:2000]
        row = {"company_id": cid, "method": method, "query": query, "at": BACKFILL_AT}
        if result_count is not None:
            row["result_count"] = result_count
        atts.setdefault((cid, method, query), row)

    for f in sorted(glob.glob(os.path.join(root, "13[0-9]-*.checked.json"))):
        stats["files"] += 1
        stats["files_read"].append(os.path.basename(f))
        who = found_by_for(f)
        for i, r in enumerate(json.load(open(f))):
            cid = str(r.get("company_id") or "").lower()
            if not UUID.match(cid):
                skip(f, i, "company_id missing or not a UUID")
                continue
            stats["rows"] += 1
            if r.get("none"):
                stats["rows_none"] += 1
            method = str(r.get("method") or "")
            if r.get("company_name_found"):
                cand(cid, "company_name", r["company_name_found"], r.get("company_name_evidence", ""), who, method=method)
            for p in r.get("phone") or []:
                cand(cid, "phone", p.get("value"), p.get("evidence_file", ""), who, method=p.get("method") or method)
            a = r.get("address") or {}
            if a:
                ev, m = a.get("evidence_file", ""), a.get("method") or method
                cand(cid, "address", ", ".join(str(a[k]).strip() for k in ("street", "city", "state", "zip", "country") if a.get(k)), ev, who, method=m)
                for k in ("city", "state", "country"):
                    if a.get(k):
                        cand(cid, k, a[k], ev, who, method=m)
            if r.get("website"):
                w = str(r["website"])
                cand(cid, "website", w, "", who, url=w, method=method)
            for pp in r.get("people") or []:
                cand(cid, "person_name", pp.get("name"), pp.get("evidence_file", ""), who, url=pp.get("url") or "", method=pp.get("method") or method)
                if pp.get("title"):
                    cand(cid, "person_title", f'{pp.get("name")} — {pp["title"]}', pp.get("evidence_file", ""), who, url=pp.get("url") or "", method=pp.get("method") or method)
            for q in r.get("queries") or []:
                att(cid, method_for(str(q)), q)
            for u in r.get("urls_opened") or []:
                att(cid, "page_read", u, 1)

    for f in sorted(glob.glob(os.path.join(root, "exa-hits.json")) + glob.glob(os.path.join(root, "t3-hits-*.json"))):
        stats["files"] += 1
        stats["files_read"].append(os.path.basename(f))
        method = "exa_exact_email" if os.path.basename(f).startswith("exa") else "t3_page_read"
        for i, h in enumerate(json.load(open(f))):
            cid = str(h.get("cid") or "").lower()
            if not UUID.match(cid):
                skip(f, i, "cid missing or not a UUID")
                continue
            stats["rows"] += 1
            url, email = str(h.get("url") or ""), str(h.get("email") or "")
            att(cid, method, f"{email} | {url}", 1)   # the page that prints the email is kept, whatever kind of page it is
            ev = f'{cid}/{h["file"]}' if h.get("file") else ""
            for needle, kind in SOCIAL:
                if needle in host_of(url):
                    cand(cid, kind, url, ev, "lead", url=url)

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


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--dir", default=os.path.expanduser("~/Downloads/_claude-work/applists"))
    ap.add_argument("--out", help="write the payload (candidates + attempts) to this JSON file")
    ap.add_argument("--plan", nargs="?", const="", metavar="FILE",
                    help="write the counts to FILE (default <dir>/backfill-plan.json) and send nothing")
    ap.add_argument("--post", action="store_true", help="send to the app (default: dry run)")
    ap.add_argument("--base-url", help="app origin, e.g. https://<host> (required with --post)")
    a = ap.parse_args()

    if a.plan is not None and a.post:
        sys.exit("--plan sends nothing; it cannot be combined with --post")
    cands, atts, stats = build(a.dir)
    by = lambda rows, k: {v: sum(1 for r in rows if r[k] == v) for v in sorted({r[k] for r in rows})}
    if a.plan is not None:
        plan = {"candidates_total": len(cands), "by_decision": by(cands, "decision"), "by_found_by": by(cands, "found_by"),
                "by_kind": by(cands, "kind"), "attempts_total": len(atts), "files_read": stats["files_read"],
                "rows_skipped_with_reason": stats["rows_skipped_with_reason"]}
        out = a.plan or os.path.join(a.dir, "backfill-plan.json")
        json.dump(plan, open(out, "w"), indent=1)
        print(f"PLAN ONLY — nothing sent. candidates={len(cands)} attempts={len(atts)} files_read={len(plan['files_read'])} "
              f"rows_skipped={len(plan['rows_skipped_with_reason'])} -> {out}")
        return 0
    stats = {k: (len(v) if isinstance(v, list) else v) for k, v in stats.items()}
    print(json.dumps({"files": stats, "candidates": len(cands), "by_kind": by(cands, "kind"), "by_found_by": by(cands, "found_by"),
                      "by_decision": by(cands, "decision"), "by_source_type": by(cands, "source_type"),
                      "attempts": len(atts), "by_method": by(atts, "method")}, indent=1))
    if a.out:
        json.dump({"candidates": cands, "attempts": atts}, open(a.out, "w"), indent=1)
        print(f"payload written to {a.out}")
    if not a.post:
        print("DRY RUN — nothing sent. Add --post --base-url <origin> (and IH35_SESSION_COOKIE) to load the ledger.")
        return 0
    cookie = os.environ.get("IH35_SESSION_COOKIE", "")
    if not a.base_url or not cookie:
        sys.exit("--post needs --base-url and the IH35_SESSION_COOKIE environment variable")
    print("candidates:", json.dumps(post(a.base_url, "/api/v1/perfume/research/candidates", "candidates", cands, cookie)))
    print("attempts:  ", json.dumps(post(a.base_url, "/api/v1/perfume/research/attempts", "attempts", atts, cookie)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
