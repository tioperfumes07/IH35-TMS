"""Shared parts of every source runner (Contact Match Engine, design sections 5 and 7).

The two rules that keep the engine honest live HERE, in one place, so no runner can skip them:
  1. candidate() refuses a fact without a saved evidence file, and refuses a source type that is never evidence
     (directories, people-search sites, press, search summaries: they may only suggest where to look next).
  2. finish() keeps a candidate only if valueInEvidence() — the rule in contact-match.rules.ts — says the value is
     literally in the saved page text.
"""
from __future__ import annotations

import datetime
import json
import html
import time
import os
import urllib.request
import urllib.error
import re
import subprocess
import urllib.parse
from dataclasses import dataclass, field

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
BRIDGE = os.path.join(REPO, "scripts", "perfume-research", "rules_bridge.ts")

NOT_EVIDENCE = frozenset({"search_summary", "directory", "people_search", "press"})
EVIDENCE_SOURCES = frozenset({"own_site", "own_social", "tenant_page", "registry", "owner_mail", "owner_phone_card", "linkedin"})
KINDS = frozenset({"phone", "address", "city", "state", "country", "website", "facebook", "instagram", "linkedin", "person_name", "person_title", "company_name"})
SEARCH_METHODS = frozenset({"exact_email_search", "name_place_search"})


class EvidenceError(ValueError):
    """A runner tried to emit a fact the engine may not store."""


class RateLimited(Exception):
    """The search provider refused the call (HTTP 429 / robot check). The attempt is NOT done."""


class NoProvider(RateLimited):
    """No search provider is configured (no key in the environment). Blocked at once: there is nothing to wait for."""


class SpendLimit(Exception):
    """The next paid call would pass --max-usd. The run stops; the attempt is NOT done."""


def now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def host_of(url: str) -> str:
    return urllib.parse.urlparse(url if "://" in url else "https://" + url).netloc.lower().removeprefix("www.")


@dataclass
class Page:
    url: str
    evidence_file: str  # absolute path of the saved page text
    text: str           # page text only (no URL: / FETCHED: header)
    redirected_from: str = ""  # ROUND 148.2: the company domain that answered with a redirect to this page's host (header line REDIRECTED-FROM:)

    @property
    def dead(self) -> bool:
        return len(self.text.strip()) < 200


@dataclass
class Lead:
    """A search result. It is a lead, never evidence: only a page saved by the fetcher is evidence."""
    url: str
    title: str = ""
    text: str = ""


def candidate(company_id: str, kind: str, value: str, source_type: str, page: Page, place: dict | None = None, page_name: str | None = None) -> dict:
    """The ONLY way a runner builds a candidate. Raises EvidenceError instead of emitting an unproven fact."""
    if source_type in NOT_EVIDENCE or source_type not in EVIDENCE_SOURCES:
        raise EvidenceError(f"source type '{source_type}' is not evidence")
    if kind not in KINDS:
        raise EvidenceError(f"unknown candidate kind '{kind}'")
    if not page or not page.evidence_file or not os.path.isfile(page.evidence_file):
        raise EvidenceError(f"candidate {kind}={value!r} has no saved evidence file")
    if not str(value or "").strip():
        raise EvidenceError("empty candidate value")
    from .extract import emails_in, phones_in
    return {
        "company_id": company_id, "kind": kind, "value": str(value).strip(), "source_type": source_type, "source_url": page.url,
        "evidence_file": page.evidence_file, "found_at": now(), "found_by": "engine",
        "page_emails": emails_in(page.text), "page_phones": phones_in(page.text), "page_name": page_name, "place": place,
        **({"redirected_from": page.redirected_from} if getattr(page, "redirected_from", "") else {}),
    }


def attempt(company_id: str, method: str, query: str, result_count: int, outcome: str = "done", note: str = "") -> dict:
    """One row per method run. outcome: done | blocked | error. Only 'done' counts as attempted."""
    if outcome not in ("done", "blocked", "error"):
        raise ValueError(f"unknown attempt outcome '{outcome}'")
    return {"company_id": company_id, "method": method, "query": query, "result_count": int(result_count), "at": now(), "outcome": outcome, "note": note}


class Rules:
    """Calls contact-match.rules.ts through rules_bridge.ts. One process per batch."""

    def __init__(self, repo: str = REPO):
        self.repo = repo
        local = os.path.join(repo, "node_modules", ".bin", "tsx")
        self.cmd = [local, BRIDGE] if os.path.exists(local) else ["npx", "--no-install", "tsx", BRIDGE]

    def many(self, ops: list[dict]) -> list:
        if not ops:
            return []
        r = subprocess.run(self.cmd, input=json.dumps(ops), capture_output=True, text=True, cwd=self.repo, timeout=120)
        if r.returncode != 0:
            raise RuntimeError(f"rules bridge failed: {r.stderr.strip()[-400:]}")
        return json.loads(r.stdout)

    def one(self, fn: str, *args):
        return self.many([{"fn": fn, "args": list(args)}])[0]

    def contact_page_words(self) -> list[str]:
        """CONTACT_PAGE_WORDS of the rules module (every language it has); read once."""
        if not hasattr(self, "_words"):
            self._words = self.one("CONTACT_PAGE_WORDS")
        return self._words


def links_in(dom: str) -> list[tuple[str, str]]:
    """(link text, href) for every <a href> of a page's HTML."""
    out = []
    for href, inner in re.findall(r"""(?is)<a\b[^>]*?href=["']([^"']+)["'][^>]*>(.*?)</a>""", dom):
        text = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", inner))).strip()
        out.append((text[:80], html.unescape(href).strip()))
    return out


class PagetextFetcher:
    """Reads a page with the tools pagetext.py (real headless Chrome) and returns the saved evidence file."""

    def __init__(self, tool: str | None = None, evidence_root: str | None = None, profile_dir: str | None = None):
        tools = os.path.expanduser("~/Downloads/_claude-work/tools/pagetext.py")
        repo_tool = os.path.join(REPO, "scripts", "perfume-research", "pagetext.py")
        # profile_dir: this reader's own Chrome profile, needed when several readers run side by side. Only the repo copy of
        # pagetext.py takes it (same reader, same text; it adds the profile flag).
        self.profile_dir = profile_dir
        self.http_tool = repo_tool  # the repo copy reads plain http:// pages (ROUND 141.2); the tools copy may not yet
        self.tool = tool or os.environ.get("PERFUME_PAGETEXT") or (repo_tool if profile_dir else tools if os.path.exists(tools) else repo_tool)
        self.root = evidence_root or os.path.expanduser("~/Downloads/_claude-work/applists/evidence")

    CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    GAP_SECONDS = 1.0  # polite reading: at most one page a second from one host
    _last: dict = {}

    def _wait(self, url: str) -> None:
        host = host_of(url)
        gap = self.GAP_SECONDS - (time.time() - self._last.get(host, 0))
        if gap > 0:
            time.sleep(gap)
        self._last[host] = time.time()

    def status(self, url: str) -> int | None:
        """The HTTP status the server gives for the URL (None: no answer). Asked once, only after a page came back empty,
        to tell a refusal (403 / 429) from a dead site. The body is not kept. Asked with curl: this Mac's Python has no
        certificate store, so urllib answered None for every https URL and a refusal was read as a dead site (ROUND 148.2)."""
        self._wait(url)
        try:
            out = subprocess.run(["curl", "-s", "-m", "12", "-o", "/dev/null", "-w", "%{http_code}", url], capture_output=True, text=True, timeout=20).stdout.strip()
        except (subprocess.TimeoutExpired, OSError):
            return None
        return int(out) if out.isdigit() and out != "000" else None

    def redirect_of(self, url: str) -> str | None:
        """Where the server sends a reader of this URL: the final URL after its HTTP 3xx answers, or None when it does not
        redirect or does not answer. Asked once, only after the company's own home page came back empty. No body is kept."""
        self._wait(url)
        # curl, not urllib: this Mac's Python has no certificate store, so urllib fails every https request (found in ROUND 148.2).
        # Headers only (-I), the server's redirects followed (-L), no retry.
        try:
            out = subprocess.run(["curl", "-sIL", "--max-redirs", "6", "-m", "20", "-o", "/dev/null", "-w", "%{http_code} %{url_effective}", url],
                                 capture_output=True, text=True, timeout=30).stdout.strip()
        except (subprocess.TimeoutExpired, OSError):
            return None
        code, _, final = out.partition(" ")
        if not code.startswith(("2", "3")) or not final:
            return None
        return final if host_of(final) != host_of(url) else None

    def mark_redirect(self, page: Page, came_from: str) -> Page:
        """Writes the redirect into the evidence file's header (third line), so the file itself names both hosts."""
        with open(page.evidence_file, errors="ignore") as fh:
            lines = fh.read().split("\n")
        if len(lines) > 2 and lines[0].startswith("URL:") and not lines[2].startswith("REDIRECTED-FROM:"):
            lines.insert(2, f"REDIRECTED-FROM: {came_from} (this domain answers with a redirect to {host_of(page.url)})")
            with open(page.evidence_file, "w") as fh:
                fh.write("\n".join(lines))
        return read_page(page.evidence_file)

    def links(self, url: str) -> list[tuple[str, str]]:
        """(link text, href) of every link on the page, read with the same Chrome. Only tells the runner WHICH page to read
        next; a link is never evidence. An unreadable page gives no links."""
        self._wait(url)
        try:
            profile = [f"--user-data-dir={self.profile_dir}"] if self.profile_dir else []
            profile += ["--disable-features=HttpsUpgrades,HttpsFirstBalancedModeAutoEnable,HttpsFirstModeV2"] if url.lower().startswith("http://") else []
            dom = subprocess.run([self.CHROME, "--headless=new", "--disable-gpu", *profile, "--virtual-time-budget=10000", "--timeout=25000", "--dump-dom", url],
                                 capture_output=True, text=True, timeout=60).stdout or ""
        except (subprocess.TimeoutExpired, OSError):
            return []
        return links_in(dom)

    def tool_for(self, url: str) -> str:
        return self.http_tool if url.lower().startswith("http://") and os.path.exists(self.http_tool) else self.tool

    def fetch(self, company_id: str, url: str) -> Page | None:
        self._wait(url)
        try:
            env = {**os.environ, "PAGETEXT_PROFILE_DIR": self.profile_dir} if self.profile_dir else None
            out = subprocess.run(["python3", self.tool_for(url), company_id, url], capture_output=True, text=True, timeout=150, env=env).stdout
        except subprocess.TimeoutExpired:
            return None
        m = re.search(r"^(/.+\.txt)$", out, re.M)
        if not m or not os.path.isfile(m.group(1)):
            return None  # refused host, or nothing saved
        return read_page(m.group(1))


def read_page(path: str) -> Page:
    with open(path, errors="ignore") as fh:
        lines = fh.read().split("\n")
    url = lines[0][5:].strip() if lines and lines[0].startswith("URL:") else ""
    came_from = lines[2][len("REDIRECTED-FROM:"):].strip().split(" ")[0] if url and len(lines) > 2 and lines[2].startswith("REDIRECTED-FROM:") else ""
    text = "\n".join(lines[3 if came_from else 2:]) if url else "\n".join(lines)
    return Page(url=url, evidence_file=path, text=text, redirected_from=came_from)


@dataclass
class Context:
    """Everything a runner may use. Tests pass a fixture fetcher and a fake search; nothing here calls the network itself."""
    fetcher: object
    search: object | None
    rules: Rules
    max_usd: float = 0.0
    cost_per_search: float = 0.007
    spent: float = 0.0
    searches: int = 0
    leads: dict = field(default_factory=dict)      # company_id -> [Lead]
    opened: dict = field(default_factory=dict)     # company_id -> {url}
    site_dead: set = field(default_factory=set)    # company ids whose own site returned no text
    site_state: dict = field(default_factory=dict)  # company_id -> {"state": ok | dead | parked | blocked | login wall, "pages": [url]}
    searched_ok: dict = field(default_factory=dict)  # company_id -> number of searches that returned

    def fetch(self, company_id: str, url: str) -> Page | None:
        seen = self.opened.setdefault(company_id, set())
        if url in seen:
            return None
        seen.add(url)
        return self.fetcher.fetch(company_id, url)

    def saved_pages(self, company_id: str) -> list[Page]:
        """Pages already saved for this company (earlier rounds, earlier runs). Free to read: no fetch, no search."""
        root = getattr(self.fetcher, "root", None)
        d = os.path.join(root, company_id) if root else ""
        if not d or not os.path.isdir(d):
            return []
        pages = [read_page(os.path.join(d, n)) for n in sorted(os.listdir(d)) if n.endswith(".txt") and not n.startswith(("mail-", "card-"))]
        return [p for p in pages if p.url and not p.dead]

    def paid_search(self, company_id: str, query: str, n: int = 6) -> list[Lead]:
        """One paid search. Raises SpendLimit BEFORE the call that would pass the limit; RateLimited comes from the provider."""
        if self.search is None:
            raise NoProvider("no search provider configured (EXA_API_KEY is not in the environment)")
        guard = self.rules.one("spendGuard", self.spent, self.max_usd, self.cost_per_search)
        if not guard["allowed"]:
            raise SpendLimit(guard["reason"])
        leads = self.search.search(query, n)  # may raise RateLimited: then nothing is charged or cached
        self.spent = round(self.spent + self.cost_per_search, 6)
        self.searches += 1
        self.leads.setdefault(company_id, []).extend(leads)
        self.searched_ok[company_id] = self.searched_ok.get(company_id, 0) + 1
        return leads


def finish(candidates: list[dict], rules: Rules) -> list[dict]:
    """Keep a candidate only if the value is literally in its saved page text (valueInEvidence in the rules module)."""
    pages = {c["evidence_file"]: read_page(c["evidence_file"]) for c in candidates}
    # A website is the host that served the page: its evidence is the "URL:" line the saved file opens with, plus the text.
    text_for = lambda c: (f"URL: {pages[c['evidence_file']].url}\n" if c["kind"] in ("website", "facebook", "instagram") else "") + pages[c["evidence_file"]].text
    verdicts = rules.many([{"fn": "valueInEvidence", "args": [c["kind"], c["value"], text_for(c)]} for c in candidates])
    kept, seen = [], set()
    for c, ok in zip(candidates, verdicts):
        key = (c["kind"], re.sub(r"\D", "", c["value"])[-10:] if c["kind"] == "phone" else c["value"].lower(), "" if c["kind"] == "website" else c["source_url"])
        if ok and key not in seen:
            seen.add(key)
            kept.append(c)
    return kept


def company_emails(company: dict) -> list[str]:
    out = [e for e in company.get("emails") or [] if e]
    out += [p.get("email") for p in company.get("people") or [] if p.get("email")]
    return list(dict.fromkeys(e.strip().lower() for e in out))
