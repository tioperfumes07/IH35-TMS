#!/usr/bin/env python3
"""run_engine.py — Contact Match Engine, PR-C: runs the source runners for each company and scores what they find.

For each company:  pendingMethods() -> runner -> valueInEvidence() -> scoreCandidate() -> ledger.
Every rule is the one in apps/backend/src/perfume/contact-match.rules.ts (called through rules_bridge.ts).

  python3 scripts/perfume-research/run_engine.py --companies companies.json --max-usd 2            # dry run (default)
  python3 scripts/perfume-research/run_engine.py --companies companies.json --max-usd 2 --post     # write the ledger
  python3 scripts/perfume-research/run_engine.py --companies companies.json --max-usd 2 --post --apply

- DRY RUN IS THE DEFAULT. Nothing is sent to the app without --post; no profile field is written without --apply.
- A field is written ONLY at decision=apply (score >= 80), into a BLANK field, through the engine's own route
  POST /api/v1/perfume/research/engine/fill-blank; a missing person through /engine/add-person. 50-79 is queued, < 50 rejected.
- Resumable: every finished method is a row in <state-dir>/attempts.jsonl keyed by jobKey(company, method); a second
  run skips it. A refused search (rate limit, robot check) or a run stopped by the spend limit is never "done".
- --max-usd is a hard stop: spendGuard() refuses the search that would pass it and the run ends there.
- The search key is read from the environment (EXA_API_KEY) and nowhere else.
- The job never uses a person's session. With --post it logs in as ITSELF (engine_session.py): the app user with role
  ResearchEngine, whose password lives on the job host. Every row it writes carries found_by / decided_by = "engine".
"""
from __future__ import annotations

import argparse
import json
import re
import os
import sys
import time
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from runners import RUNNERS  # noqa: E402
from runners.base import (Context, EvidenceError, Lead, NoProvider, PagetextFetcher, RateLimited, Rules, SEARCH_METHODS, SpendLimit, attempt,  # noqa: E402
                          company_emails, finish, host_of)

FIELD_OF_KIND = {"phone": "phone", "address": "address", "city": "city", "state": "state", "country": "country", "website": "website",
                 "facebook": "facebook", "instagram": "instagram"}
DECISION = {"apply": "applied", "queue": "queued", "reject": "rejected"}
BACKOFF_SECONDS = (2, 8, 30)
ACTOR = "engine"  # found_by / decided_by on every row this job writes


class ExaSearch:
    """Paid search. The key comes from the environment only; a 429 is RateLimited, never an empty result."""

    def __init__(self, key: str):
        self.key = key

    def search(self, query: str, n: int = 6) -> list[Lead]:
        body = json.dumps({"query": query, "numResults": n, "contents": {"text": {"maxCharacters": 900}}}).encode()
        req = urllib.request.Request("https://api.exa.ai/search", data=body, headers={"x-api-key": self.key, "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=45) as r:
                data = json.loads(r.read().decode("utf8", "ignore"))
        except urllib.error.HTTPError as e:
            if e.code in (402, 429):
                raise RateLimited(f"search provider refused the call (HTTP {e.code})") from None
            raise
        if data.get("error"):
            raise RateLimited(f"search provider error: {str(data['error'])[:120]}")
        return [Lead(url=x.get("url") or "", title=x.get("title") or "", text=x.get("text") or "") for x in data.get("results", []) if x.get("url")]


class State:
    """Local, append-only run state. It is also the dry-run output: attempts.jsonl and candidates.jsonl."""

    def __init__(self, directory: str):
        os.makedirs(directory, exist_ok=True)
        self.attempts_path = os.path.join(directory, "attempts.jsonl")
        self.candidates_path = os.path.join(directory, "candidates.jsonl")
        self.attempts: dict[str, list[dict]] = {}
        for row in self._read(self.attempts_path):
            self.attempts.setdefault(row["company_id"], []).append(row)
        self.candidate_keys = {self.key(c) for c in self._read(self.candidates_path)}

    @staticmethod
    def _read(path: str) -> list[dict]:
        if not os.path.exists(path):
            return []
        with open(path) as fh:
            return [json.loads(l) for l in fh if l.strip()]

    @staticmethod
    def key(c: dict) -> tuple:
        return (c["company_id"], c["kind"], c["value"], c["source_url"])

    def add_attempt(self, row: dict) -> None:
        self.attempts.setdefault(row["company_id"], []).append(row)
        with open(self.attempts_path, "a") as fh:
            fh.write(json.dumps(row, ensure_ascii=False) + "\n")

    def add_candidates(self, rows: list[dict]) -> list[dict]:
        """Same company + kind + value + source url is stored once, so a repeated run adds nothing."""
        fresh = [r for r in rows if self.key(r) not in self.candidate_keys]
        with open(self.candidates_path, "a") as fh:
            for r in fresh:
                self.candidate_keys.add(self.key(r))
                fh.write(json.dumps(r, ensure_ascii=False) + "\n")
        return fresh


class Api:
    """The app's research ledger and the engine's own two write routes, called on the ENGINE'S OWN session (engine_session.py).

    ROUND 152.3 (owner decision 12-14-2026): the engine is a user of the app with role ResearchEngine. It is never a person's
    session and there is no shared secret that acts as the owner. What it may write is held by the database: ledger rows marked
    "engine", a BLANK company field, a missing person (migration 202617840900).
    """

    def __init__(self, session):
        self.session = session

    def call(self, method: str, path: str, body: dict | None = None) -> dict:
        return self.session.call(method, path, body)

    def post_candidates(self, rows: list[dict]) -> None:
        for i in range(0, len(rows), 500):
            self.call("POST", "/api/v1/perfume/research/candidates", {"candidates": [posted_candidate(r) for r in rows[i:i + 500]]})

    def post_attempts(self, rows: list[dict]) -> None:
        done = [ledger_attempt(r) for r in rows if r["outcome"] == "done"]  # a blocked attempt is not an attempt row
        for i in range(0, len(done), 500):
            self.call("POST", "/api/v1/perfume/research/attempts", {"attempts": done[i:i + 500]})

    def queued(self, company_id: str) -> list[dict]:
        """The engine's own queued values for a company, with the ids the two write routes take."""
        return self.call("GET", f"/api/v1/perfume/research/engine/queued?company_id={company_id}").get("rows", [])

    def write(self, route: str, candidate_id: str) -> dict:
        """route: 'fill-blank' or 'add-person'. A refusal (409: not blank any more, already decided) is an answer, not a crash."""
        try:
            return self.call("POST", f"/api/v1/perfume/research/engine/{route}", {"candidate_id": candidate_id})
        except urllib.error.HTTPError as e:
            if e.code in (400, 404, 409):
                return {"wrote": False, "decision": "queued", "refused": e.code}
            raise


def posted_candidate(c: dict) -> dict:
    """What the engine sends to the ledger. A value it means to apply is sent QUEUED: only the fill-blank / add-person route marks
    a value applied, after the database let the write through. A confirmation of the value on file is sent queued too and the same
    route marks it (nothing is written)."""
    row = {k: c.get(k) for k in ("company_id", "kind", "value", "source_type", "source_url", "evidence_file", "found_at", "found_by", "score", "decision", "reason")}
    if row["decision"] == "applied":
        row["decision"] = "queued"
    return row


def apply_fresh(api: "Api", company_id: str, fresh: list[dict]) -> dict:
    """Score >= 80 and no hold -> fill the blank field / add the person, through the engine's routes. Returns counts by what happened."""
    out = {"filled": {}, "people": 0, "confirmed": 0, "left_queued": 0}
    want = {(c["kind"], c["value"].strip(), c.get("source_url") or ""): c for c in fresh
            if c["decision"] == "applied" and (c["kind"] in FIELD_OF_KIND or c["kind"] == "person_name")}
    if not want:
        return out
    for q in api.queued(company_id):
        c = want.get((q["kind"], q["value"].strip(), q.get("source_url") or ""))
        if not c:
            continue
        res = api.write("add-person" if q["kind"] == "person_name" else "fill-blank", q["id"])
        if res.get("wrote") and q["kind"] == "person_name":
            out["people"] += 1
        elif res.get("wrote"):
            out["filled"][res.get("field") or q["kind"]] = out["filled"].get(res.get("field") or q["kind"], 0) + 1
        elif res.get("decision") == "applied":
            out["confirmed"] += 1
        else:
            out["left_queued"] += 1
            c["decision"], c["reason"] = "queued", res.get("reason") or f"not written (answer {res.get('refused', 'queued')})"
    return out


def ledger_candidate(c: dict) -> dict:
    """The columns of perfume.research_candidates (design section 3)."""
    keys = ("company_id", "kind", "value", "source_type", "source_url", "evidence_file", "found_at", "found_by", "score", "decision", "reason", "decided_at", "decided_by")
    return {k: c.get(k) for k in keys}


def ledger_attempt(a: dict) -> dict:
    """The columns of perfume.research_attempts (design section 3)."""
    return {k: a.get(k) for k in ("company_id", "method", "query", "result_count", "at")}


def rule_record(company: dict) -> dict:
    phones = [p for p in [company.get("phone"), *(company.get("phones") or [])] if p]
    return {"id": company["company_id"], "name": company.get("name"), "address": company.get("address"), "city": company.get("city"), "state": company.get("state"),
            "country": company.get("country"), "phones": phones, "emails": company.get("_emails", []), "website": company.get("website")}


def rule_candidate(c: dict, company: dict) -> dict:
    field = FIELD_OF_KIND.get(c["kind"])
    on_file = company.get(field) if field else None
    return {"kind": c["kind"], "value": c["value"], "sourceType": c["source_type"], "sourceUrl": c["source_url"], "pageEmails": c.get("page_emails") or [],
            "pagePhones": c.get("page_phones") or [], "pageName": c.get("page_name"), "place": c.get("place") or None, "redirectedFrom": c.get("redirected_from") or None, "mailboxRowNamesCompany": bool(c.get("mailbox_row_names_company")),
            "onFile": {"value": on_file, "sourceType": "import"} if on_file else None}


def prepare(company: dict, rules: Rules) -> dict:
    """Adds the facts the runners need that only the rules can give (place, provider domains, split proposal)."""
    c = dict(company)
    c["_emails"] = company_emails(company)
    domains = list(dict.fromkeys([e.split("@")[1] for e in c["_emails"] if "@" in e] + ([host_of(c["website"])] if c.get("website") else [])))
    rec = rule_record(c)
    ops = [{"fn": "placeOfRecord", "args": [rec]}, {"fn": "proposeSplit", "args": [rec]}, {"fn": "isProviderName", "args": [c.get("name")]}]
    ops += [{"fn": "isProviderDomain", "args": [d]} for d in domains] + [{"fn": "mailboxOf", "args": [e]} for e in c["_emails"]]
    res = rules.many(ops)
    c["_place"], c["_split"], c["_provider_name"] = res[0], res[1], res[2]
    provider = dict(zip(domains, res[3:3 + len(domains)]))
    # ROUND 144.3: a website marked dead or parked on the company record (website_status) is not the company's own site while it
    # is so marked — not read, and no page on that host counts as own-site evidence. The website value itself stays on file.
    marked = (c.get("website_status") or "").strip().lower()
    c["_site_marked"] = marked if marked in ("dead", "parked") and c.get("website") else ""
    gone = host_of(c["website"]) if c["_site_marked"] else None
    c["_own_hosts"] = [d for d in domains if d and not provider[d] and d != gone]
    c["_mailbox"] = dict(zip(c["_emails"], res[3 + len(domains):]))
    return c


def decide(company: dict, kept: list[dict], rules: Rules, at: str) -> list[dict]:
    """Scores each kept candidate with scoreCandidate() and applies the engine's two holds: split first, fill-blank only."""
    rec = rule_record(company)
    scores = rules.many([{"fn": "scoreCandidate", "args": [rec, rule_candidate(c, company)]} for c in kept])
    on_file = {i: company.get(FIELD_OF_KIND.get(c["kind"]) or "") for i, c in enumerate(kept)}
    idx = [i for i, v in on_file.items() if v]
    same = dict(zip(idx, rules.many([{"fn": "sameFieldValue", "args": [kept[i]["kind"], kept[i]["value"], on_file[i]]} for i in idx])))
    for i, (c, sc) in enumerate(zip(kept, scores)):
        c["score"], c["decision"], c["reason"] = sc["score"], DECISION[sc["decision"]], sc["reason"]
        c["found_by"], c["decided_by"], c["decided_at"] = ACTOR, ACTOR, at  # told apart from the owner and from a coder
        field = FIELD_OF_KIND.get(c["kind"])
        if c["decision"] == "rejected":
            continue
        if same.get(i):
            # ROUND 138.2: an equal value is a confirmation for the ledger, never a question for the owner. Nothing is written.
            c["decision"], c["reason"], c["confirms"] = "applied", f"confirms the value on file ({sc['reason']})", True
        elif c["decision"] == "applied" and company["_split"]["split"]:
            c["decision"], c["reason"] = "queued", f"record must be split first: {company['_split']['reason']}"
        elif c["decision"] == "applied" and not field:
            c["decision"], c["reason"] = "queued", "no profile field for this kind"
        elif on_file[i]:
            c["decision"], c["reason"] = "queued", f"different from the value on file: found {c['value']!r}, on file {on_file[i]!r} ({sc['reason']})"
    kept.extend(derive_country(company, kept))
    return kept


US_STATES = frozenset("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split())
DERIVED_COUNTRY = "derived from the state and ZIP printed"


def derive_country(company: dict, kept: list[dict]) -> list[dict]:
    """Lead ruling 12-14-2026 (ROUND 153.2): a US state and a 5-digit ZIP printed with the address give the country "USA" as a
    DERIVED value. It fills a blank country only. It is not page evidence: it never goes through valueInEvidence() or
    scoreCandidate(), is never an identity key, and takes the decision and score of the state candidate it is derived from.
    Nothing is derived when the page prints a country, when the record has one, or for a territory (PR is its own entry)."""
    if company.get("country") or any(c["kind"] == "country" for c in kept):
        return []
    for c in kept:
        place = c.get("place") or {}
        if (c["kind"] == "state" and c.get("decision") in ("applied", "queued") and not c.get("confirms") and c["value"] in US_STATES
                and place.get("state") == c["value"] and re.fullmatch(r"\d{5}", str(place.get("zip") or "")) and not place.get("country")):
            return [{**c, "kind": "country", "value": "USA", "derived": True,
                     "reason": f"{DERIVED_COUNTRY} ({c['value']} {place['zip']}); the state: {c['reason']}"}]
    return []


def run(companies: list[dict], ctx: Context, state: State, api: Api | None = None, apply: bool = False, sleep=time.sleep, log=print) -> dict:
    """Runs every owed method for every company. Returns the one-line summary numbers."""
    s = {"companies": 0, "searched": 0, "applied": 0, "queued": 0, "rejected": 0, "blocked": 0, "cost": 0.0, "stopped": None}
    rules = ctx.rules
    for raw in companies:
        company = prepare(raw, rules)
        cid = company["company_id"]
        pending = rules.one("pendingMethods", state.attempts.get(cid, []))
        if not pending:
            continue
        s["companies"] += 1
        ran: list[str] = []
        while pending and not s["stopped"]:
            method = pending.pop(0)
            key = rules.one("jobKey", cid, method)
            cands: list[dict] = []
            try:
                for wait in (*BACKOFF_SECONDS, None):
                    try:
                        cands, att = RUNNERS[method](company, ctx)
                        break
                    except RateLimited as e:
                        if wait is None or isinstance(e, NoProvider):
                            att = attempt(cid, method, "", 0, outcome="blocked", note=f"blocked: {e}")
                            break
                        sleep(wait)  # backoff, then try the same method again
            except SpendLimit as e:
                s["stopped"] = str(e)  # nothing is recorded: the method stays owed
                break
            except EvidenceError as e:
                att = attempt(cid, method, "", 0, outcome="error", note=f"runner emitted a fact without evidence: {e}")
            att["job_key"], att["found_by"] = key, ACTOR
            kept = finish(cands, rules) if cands else []
            att["result_count"] = len(kept)
            decide(company, kept, rules, att["at"])
            fresh = state.add_candidates(kept)
            state.add_attempt(att)
            ran.append(method)
            for c in fresh:
                s[c["decision"]] += 1
            s["blocked"] += att["outcome"] == "blocked"
            if api:
                api.post_candidates(fresh)
                api.post_attempts([att])
                if apply:
                    done = apply_fresh(api, cid, fresh)
                    for field, n in done["filled"].items():
                        s.setdefault("filled", {})[field] = s.get("filled", {}).get(field, 0) + n
                    s["people"] = s.get("people", 0) + done["people"]
                    for c in fresh:  # a field the engine just filled is on file for the rest of this company's run
                        field = FIELD_OF_KIND.get(c["kind"])
                        if c["decision"] == "applied" and field and not company.get(field):
                            company[field] = c["value"]
            if method == "own_site" and cid in ctx.site_dead:
                first = [m for m in rules.one("nextSourcesAfter", "site_dead") if m in pending]
                pending = first + [m for m in pending if m not in first]  # dead site: registry and social sources go next
        log(f"{cid} {company.get('name')!r}: ran {', '.join(ran) or 'nothing'}")
        if s["stopped"]:
            break
    s["searched"], s["cost"] = ctx.searches, round(ctx.spent, 4)
    return s


def summary_line(s: dict) -> str:
    line = f"searched={s['searched']} applied={s['applied']} queued={s['queued']} rejected={s['rejected']} blocked={s['blocked']} cost=${s['cost']:.3f}"
    if "filled" in s or "people" in s:  # --apply: what the app let the engine write
        line += " written: " + (" ".join(f"{k}={v}" for k, v in sorted(s.get("filled", {}).items())) or "fields=0") + f" people={s.get('people', 0)}"
    return line + (f" STOPPED: {s['stopped']}" if s["stopped"] else "")


def engine_api(api_base: str, refuse) -> "Api":
    """The Api on the engine's own login. `refuse(message)` ends the run (argparse's error): no login, or the owner switched it off."""
    import engine_session  # the password comes from this host: environment or login keychain
    try:
        session = engine_session.from_host(api_base)
        who = session.whoami()
    except engine_session.EngineLoginError as e:
        refuse(f"--post: {e}")
        raise
    if not who.get("enabled"):
        refuse("--post: the owner has switched the research engine off; nothing was sent")
        raise SystemExit(2)
    return Api(session)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--companies", required=True, help="JSON list: company_id, name, phone, address, city, state, country, website, website_status, people[{email}], missing[]")
    ap.add_argument("--max-usd", type=float, required=True, help="hard spend limit for this run")
    ap.add_argument("--state-dir", default=os.path.expanduser("~/Downloads/_claude-work/research-engine"))
    ap.add_argument("--limit", type=int, default=0, help="stop after N companies (0 = all)")
    ap.add_argument("--post", action="store_true", help="send candidates and attempts to the app's research ledger on the engine's own login (default: dry run)")
    ap.add_argument("--apply", action="store_true", help="with --post: write applied values to blank profile fields")
    ap.add_argument("--api-base", default=os.environ.get("PERFUME_API_BASE", ""))
    a = ap.parse_args(argv)
    if a.apply and not a.post:
        ap.error("--apply needs --post")
    with open(os.path.expanduser(a.companies)) as fh:
        companies = json.load(fh)
    if a.limit:
        companies = companies[:a.limit]
    key = os.environ.get("EXA_API_KEY")
    ctx = Context(fetcher=PagetextFetcher(), search=ExaSearch(key) if key else None, rules=Rules(), max_usd=a.max_usd)
    api = engine_api(a.api_base, ap.error) if a.post else None
    s = run(companies, ctx, State(a.state_dir), api=api, apply=a.apply)
    print(("DRY RUN " if not a.post else "") + summary_line(s))
    return 0


if __name__ == "__main__":
    sys.exit(main())
