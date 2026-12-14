#!/usr/bin/env python3
"""Tenant directories (ROUND 145.1) — source 5 of the Contact Match Engine, run from the directory side.

The tenant_pages runner only opens pages a paid search pointed at, so with the search budget closed it had 0 attempts.
This job costs nothing: it reads the official tenant directory of each mall, outlet centre and market listed in
tenant_directories.json (the centre's own site, never a business directory), saves the page text as evidence, and matches
the tenants to the companies on file that have no phone and sit in that city.

  read   — fetch every directory once (one page a second per host; 403/429 = blocked, no retry) and save the text
  match  — tenant line == company name (nameKey of the rules module) AND directory city == city on file -> match;
           the same name in another city -> rejected, kept with the reason; an email on file printed on the page -> match

It writes nothing to production and sends nothing. Facts are built by hand from the matched pages with candidate().

  python3 scripts/perfume-research/tenant_directories.py read  <export.json> <state.json> [workers]
  python3 scripts/perfume-research/tenant_directories.py match <export.json> <state.json> <report.json>
  python3 scripts/perfume-research/tenant_directories.py emit  <export.json> <state.json> <report.json> <rows.json> <payload dir>
"""
from __future__ import annotations

import collections
import json
import os
import re
import sys
import tempfile
import threading
import unicodedata
import urllib.parse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from runners.base import PagetextFetcher, Rules, host_of, read_page  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
US_STATES = {"TX", "AZ", "CA", "FL", "NY", "NJ"}
BLANK = {"", "not verified"}
TOP_CITIES = 40


def blank(v) -> bool:
    return str(v or "").strip().lower() in BLANK


def country_of(row: dict) -> str:
    c = str(row.get("country") or "").strip().upper().replace(".", "")
    return "US" if c in ("US", "USA", "UNITED STATES", "UNITED STATES OF AMERICA") else "MX" if c in ("MX", "MEX", "MEXICO", "MÉXICO") else ""


def fold(s: str) -> str:
    return "".join(ch for ch in unicodedata.normalize("NFD", s) if unicodedata.category(ch) != "Mn")


def city_of(row: dict) -> str:
    """City as one comparable word: 'Miami FL' / 'Miami Area' -> 'miami'; 'CDMX' -> 'ciudad de mexico'."""
    c = re.sub(r"\s+", " ", str(row.get("city") or "").strip())
    m = re.match(r"^(.*?)[, ]+([A-Za-z]{2})$", c)
    if m and m.group(2).upper() in US_STATES:
        c = m.group(1)
    c = fold(re.sub(r"\s+area$", "", c, flags=re.I)).lower()
    return "ciudad de mexico" if c == "cdmx" else c


def wanted(rows: list[dict]) -> dict[str, list[dict]]:
    """city|country -> live companies with no phone, a city in the US or Mexico and a business name; the 40 largest cities."""
    by = collections.defaultdict(list)
    for r in rows:
        if r.get("archived_at") or r.get("merged_into_id") or r.get("name_is_email") or blank(r.get("name")):
            continue
        if not blank(r.get("phone")) or r.get("other_phones") or blank(r.get("city")) or not country_of(r):
            continue
        by[f"{city_of(r)}|{country_of(r)}"].append(r)
    return dict(sorted(by.items(), key=lambda kv: (-len(kv[1]), kv[0]))[:TOP_CITIES])


def load_rows(path: str) -> list[dict]:
    with open(path) as fh:
        j = json.load(fh)
    return j if isinstance(j, list) else j.get("rows", [])


def directories() -> list[dict]:
    with open(os.path.join(HERE, "tenant_directories.json")) as fh:
        return json.load(fh)["directories"]


def slug(d: dict) -> str:
    return "tenant-dir-" + re.sub(r"[^a-z0-9]+", "-", fold(f"{d['city']} {d['name']}").lower()).strip("-")


NOT_FOUND = re.compile(r"\b404\b|page not found|not found|no encontrad|no pudimos encontrar|error code 5\d\d|connection timed out", re.I)
ROBOT_CHECK = re.compile(r"access to this page has been denied|access denied|confirm you are a human|verify you are human|are you a robot|captcha", re.I)
PARKED = re.compile(r"is parked free|get this domain|domain is for sale", re.I)
DIRECTORY_LINK = re.compile(r"directori|tiendas|locatarios|stores|directory|shops?\b|comercios", re.I)


def not_found(text: str) -> bool:
    """A 'page not found' answer is text too; it is not a directory."""
    return bool(NOT_FOUND.search(text[:700]))


def directory_link(fetcher, url: str) -> str | None:
    """The centre's own link to its tenant list, taken from the home page of the same host. Used once, when the listed address gave no directory."""
    root = "https://" + urllib.parse.urlparse(url).netloc + "/"
    host = host_of(root)
    for text, href in fetcher.links(root):
        full = urllib.parse.urljoin(root, href)
        if host_of(full) == host and full.rstrip("/") not in (root.rstrip("/"), url.rstrip("/")) and (DIRECTORY_LINK.search(text or "") or DIRECTORY_LINK.search(urllib.parse.urlparse(full).path)):
            return full
    return None


def read(export: str, state_path: str, workers: int = 6) -> int:
    cities = set(wanted(load_rows(export)))
    todo = [d for d in directories() if f"{fold(d['city']).lower()}|{d['country']}" in cities]
    state = json.load(open(state_path)) if os.path.exists(state_path) else {}
    by_host = collections.defaultdict(list)
    for d in todo:
        if d["url"] not in state or (state[d["url"]]["outcome"] == "error" and not state[d["url"]].get("via_home_page")):
            by_host[host_of(d["url"])].append(d)
    hosts, lock = list(by_host), threading.Lock()

    def work(n: int) -> None:
        fetcher = PagetextFetcher(profile_dir=tempfile.mkdtemp(prefix=f"tenant-dir-{n}-"))
        while True:
            with lock:
                if not hosts:
                    return
                host = hosts.pop()
            for d in by_host[host]:  # one host is read by one worker, one page a second
                page, row = fetcher.fetch(slug(d), d["url"]), {"city": d["city"], "country": d["country"], "name": d["name"]}
                code = fetcher.status(d["url"]) if not page or page.dead or not_found(page.text) else 200
                text = page.text if page else ""
                if code in (403, 429) or ROBOT_CHECK.search(text[:700]):
                    row.update(outcome="blocked", note=f"blocked: HTTP {code}" if code in (403, 429) else "blocked: the site asks for a robot check")  # refused: no second try
                elif code != 200 or not_found(text) or PARKED.search(text[:700]):
                    row.update(outcome="error", note="the domain is parked" if PARKED.search(text[:700]) else f"no directory at the listed address (HTTP {code})", via_home_page=True)
                    link = None if PARKED.search(text[:700]) else directory_link(fetcher, d["url"])  # a host that does not answer gives no links
                    if link:
                        page = fetcher.fetch(slug(d), link)
                        if page and ROBOT_CHECK.search(page.text[:700]):
                            row.update(outcome="blocked", note="blocked: the site asks for a robot check")
                        elif page and not page.dead and not not_found(page.text):
                            row.update(outcome="done", note=f"directory found from the home page: {link}", read_url=link)
                else:
                    row["outcome"] = "done"
                row.update(evidence_file=page.evidence_file if page else None, chars=len(page.text) if page else 0)
                with lock:
                    state[d["url"]] = row
                    with open(state_path, "w") as fh:
                        json.dump(state, fh, indent=1, ensure_ascii=False)

    threads = [threading.Thread(target=work, args=(i,)) for i in range(workers)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    print(json.dumps(collections.Counter(r["outcome"] for r in state.values())))
    return 0


# Category and menu headings a directory prints between its tenants. They are not tenants, and some equal a company name on file
# ("Perfume", "The Store") once the rules module reduces both to a key.
HEADINGS = frozenset("stores store shops shop shopping perfume perfumes fragrance fragrances beauty cosmetics directory directorio tiendas dining services".split())


def is_read(st: dict) -> bool:
    """A directory counts as read when its page came back AND the reviewer did not mark it as showing no tenant list
    (state field tenant_list = false: a menu, an error text, a cookie notice, a list that did not load)."""
    return st["outcome"] == "done" and st.get("tenant_list") is not False


def tenant_lines(text: str) -> list[str]:
    """Lines short enough to be a shop name, without the category headings. Menus and footers are lines too; they simply match no company."""
    return list(dict.fromkeys(l.strip() for l in text.split("\n") if 2 <= len(l.strip()) <= 70 and re.search(r"[A-Za-z]", l) and l.strip().lower() not in HEADINGS))


def match(export: str, state_path: str, report_path: str) -> int:
    rows, state, rules = load_rows(export), json.load(open(state_path)), Rules()
    want = wanted(rows)
    live = [r for r in rows if not r.get("archived_at") and not r.get("merged_into_id") and not blank(r.get("name")) and not r.get("name_is_email")]
    keys = rules.many([{"fn": "nameKey", "args": [r["name"]]} for r in live])
    common = rules.many([{"fn": "isCommonWordName", "args": [r["name"]]} for r in live])
    by_key = collections.defaultdict(list)
    for r, k, cw in zip(live, keys, common):
        if k:
            by_key[k].append({**r, "_common": bool(cw)})
    matched, rejected, dirs, tenants = [], [], [], 0
    for url, st in state.items():
        if not is_read(st):
            dirs.append({"url": url, **st, "tenants": 0})
            continue
        page = read_page(st["evidence_file"])
        lines = tenant_lines(page.text)
        lkeys = rules.many([{"fn": "nameKey", "args": [l]} for l in lines])
        tenants += len(lines)
        dirs.append({"url": url, **st, "tenants": len(lines)})
        ckey = f"{fold(st['city']).lower()}|{st['country']}"
        in_city = {r["id"] for r in want.get(ckey, [])}
        low = page.text.lower()
        for r in want.get(ckey, []):
            for e in r.get("emails") or []:
                if e and e.lower() in low:
                    matched.append({"by": "email", "company_id": r["id"], "company": r["name"], "printed": e, "directory": st["name"], "city": st["city"], "url": url, "evidence_file": st["evidence_file"]})
        for line, k in zip(lines, lkeys):
            for r in by_key.get(k or "", []):
                base = {"company_id": r["id"], "company": r["name"], "printed": line, "directory": st["name"], "city": st["city"], "url": url, "evidence_file": st["evidence_file"], "city_on_file": r.get("city"), "common_word_name": r["_common"]}
                if r["id"] in in_city:
                    matched.append({"by": "name+city", **base})
                elif blank(r.get("phone")) and not r.get("other_phones"):
                    rejected.append({**base, "reason": f"name only: tenant of {st['name']} in {st['city']}; the company on file is in {r.get('city') or 'no city'}" + (" (common-word name)" if r["_common"] else "")})
    report = {"cities": len(want), "companies": sum(len(v) for v in want.values()), "directories_listed": len(state), "directories_read": sum(1 for d in dirs if is_read(d)), "directories_no_tenant_list": sum(1 for d in dirs if d["outcome"] == "done" and not is_read(d)),
              "directories_blocked": sum(1 for d in dirs if d["outcome"] == "blocked"), "directories_error": sum(1 for d in dirs if d["outcome"] == "error"),
              "tenant_lines_read": tenants, "matched": matched, "rejected": rejected, "directories": dirs}
    with open(report_path, "w") as fh:
        json.dump(report, fh, indent=1, ensure_ascii=False)
    print(json.dumps({k: (len(v) if isinstance(v, list) else v) for k, v in report.items() if k != "directories"}))
    return 0


def emit(export: str, state_path: str, report_path: str, out_rows: str, payload_dir: str) -> int:
    """The round file (one row per company looked for) and the ledger payload: attempts and the rejected name-only finds."""
    from runners.base import attempt, candidate
    rows, state = load_rows(export), json.load(open(state_path))
    report, want = json.load(open(report_path)), wanted(rows)
    root = os.path.expanduser("~/Downloads/_claude-work/applists/evidence") + os.sep
    rel = lambda p: p[len(root):] if p and p.startswith(root) else p
    read_by_city = collections.defaultdict(list)
    for url, st in state.items():
        if is_read(st):
            read_by_city[f"{fold(st['city']).lower()}|{st['country']}"].append((st["name"], st.get("read_url") or url))
    hits = collections.defaultdict(list)
    for m in report["matched"]:
        hits[m["company_id"]].append(m)
    out, attempts, candidates = [], [], []
    for ckey, companies in want.items():
        dirs = read_by_city.get(ckey, [])
        for r in companies:
            if not dirs:
                continue  # no directory of this city could be read: nothing was tried for this company
            mine = hits.get(r["id"], [])
            query = f"tenant directories of {r.get('city')}: " + "; ".join(n for n, _ in dirs)
            attempts.append({k: v for k, v in attempt(r["id"], "tenant_pages", query, len(mine)).items() if k in ("company_id", "method", "query", "result_count", "at")})
            out.append({"key": f"{r['id']}:tenant_pages", "company_id": r["id"], "name": r["name"], "status": "matched_needs_tenant_page" if mine else "no_match", "city_on_file": r.get("city"),
                        "matched": mine, "queries": [f"pagetext: {u}" for _, u in dirs], "urls_opened": [u for _, u in dirs]})
    for x in report["rejected"]:
        c = candidate(x["company_id"], "company_name", x["printed"], "tenant_page", read_page(x["evidence_file"]), page_name=x["printed"])
        candidates.append({"company_id": c["company_id"], "kind": c["kind"], "value": c["value"], "source_type": c["source_type"], "source_url": c["source_url"],
                           "evidence_file": rel(c["evidence_file"]), "found_at": c["found_at"], "found_by": "cc1", "decision": "rejected", "reason": x["reason"]})
        out.append({"key": f"{x['company_id']}:tenant_pages:{x['directory']}", "company_id": x["company_id"], "name": x["company"], "status": "rejected", "city_on_file": x.get("city_on_file"),
                    "notes": [{"field": "other", "value": x["printed"], "evidence_file": rel(x["evidence_file"]), "why": x["reason"]}], "queries": [f"pagetext: {x['url']}"], "urls_opened": [x["url"]]})
    os.makedirs(payload_dir, exist_ok=True)
    manifest = []
    for name, key, body, path in (("candidates", "candidates", candidates, "/api/v1/perfume/research/candidates"), ("attempts", "attempts", attempts, "/api/v1/perfume/research/attempts")):
        for i in range(0, len(body), 500):
            f = f"{name}-{i // 500 + 1:03d}.json"
            with open(os.path.join(payload_dir, f), "w") as fh:
                json.dump({key: body[i:i + 500]}, fh, indent=1, ensure_ascii=False)
            manifest.append({"file": f, "method": "POST", "path": path, "rows": len(body[i:i + 500])})
    with open(os.path.join(payload_dir, "manifest.json"), "w") as fh:
        json.dump({"round": "145.1", "send_in_this_order": manifest}, fh, indent=1)
    with open(out_rows, "w") as fh:
        json.dump(out, fh, indent=1, ensure_ascii=False)
    print(json.dumps({"rows": len(out), "attempts": len(attempts), "candidates_rejected": len(candidates), "cities_with_a_directory_read": len([c for c in want if read_by_city.get(c)]), "payload_files": len(manifest)}))
    return 0


if __name__ == "__main__":
    if len(sys.argv) == 7 and sys.argv[1] == "emit":
        sys.exit(emit(*sys.argv[2:7]))
    if len(sys.argv) >= 4 and sys.argv[1] == "read":
        sys.exit(read(sys.argv[2], sys.argv[3], int(sys.argv[4]) if len(sys.argv) > 4 else 6))
    if len(sys.argv) == 5 and sys.argv[1] == "match":
        sys.exit(match(sys.argv[2], sys.argv[3], sys.argv[4]))
    print(__doc__)
    sys.exit(2)
