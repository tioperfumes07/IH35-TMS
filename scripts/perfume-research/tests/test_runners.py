"""Runner and engine tests (Contact Match Engine PR-C). Saved page fixtures only: no network, no paid search, no app.

Run:  python3 -m unittest discover -s scripts/perfume-research/tests -v     (pytest collects the same file)
The rules are the real ones, called through rules_bridge.ts, so these tests also prove the bridge.
"""
from __future__ import annotations

import os
import shutil
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import nightly  # noqa: E402
import run_engine  # noqa: E402
from runners import RUNNERS, linkedin  # noqa: E402
from runners.base import Context, EvidenceError, Lead, Page, RateLimited, Rules, candidate, finish, host_of, read_page  # noqa: E402

FIX = os.path.join(HERE, "fixtures")
RULES = Rules()

MALL = "https://www.sanduskymall.com/stores/perfume-hut"
SUNBIZ = "https://search.sunbiz.org/Inquiry/CorporationSearch/SearchResults?inquirytype=EntityName&searchTerm=Sunny%20Isles%20Fragrances"
PERFUME_HUT = {"company_id": "perfume-hut", "name": "Perfume Hut", "address": "1 Broadway", "city": "New York", "state": "NY",
               "people": [{"email": "perfumehut12@gmail.com"}], "missing": ["phone", "address"]}
AVADO = {"company_id": "avado", "name": "Avado", "country": None, "phone": "305-555-0110", "people": [{"email": "info@avado.com"}], "missing": ["address", "website"]}
ILE = {"company_id": "ile-de-beaute", "name": "Île de Beauté", "people": [{"email": "info@iledebeaute.net"}, {"email": "zakaz@iledebeaute.ru"}], "missing": ["phone", "address"]}
SUNNY_ISLES = {"company_id": "sunny-isles", "name": "Sunny Isles Fragrances", "state": "FL", "website": "https://sunnyislesfragrances.com",
               "people": [{"email": "sunnyislesfrag@gmail.com"}], "missing": ["phone", "address"]}


class FixtureFetcher:
    """Stands in for pagetext.py: 'fetches' a URL by copying its saved fixture into a temp evidence folder."""

    def __init__(self, root: str, pages: dict[str, str]):
        self.root, self.pages, self.calls = root, pages, []

    def fetch(self, company_id: str, url: str) -> Page | None:
        self.calls.append(url)
        if url not in self.pages:
            return None
        d = os.path.join(self.root, company_id)
        os.makedirs(d, exist_ok=True)
        path = os.path.join(d, f"{len(os.listdir(d)) + 1:02d}-{host_of(url)}.txt")
        shutil.copy(os.path.join(FIX, self.pages[url]), path)
        return read_page(path)


class FakeSearch:
    def __init__(self, answers: dict[str, list[Lead]] | None = None, refuse: bool = False):
        self.answers, self.refuse, self.calls = answers or {}, refuse, []

    def search(self, query: str, n: int = 6) -> list[Lead]:
        self.calls.append(query)
        if self.refuse:
            raise RateLimited("HTTP 429")
        return self.answers.get(query, [])


class EngineCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="research-engine-test-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.sleeps: list[int] = []

    def engine(self, companies, pages=None, search=None, max_usd=1.0, api=None, apply=False):
        self.fetcher = FixtureFetcher(os.path.join(self.tmp, "evidence"), pages or {})
        self.ctx = Context(fetcher=self.fetcher, search=search, rules=RULES, max_usd=max_usd)
        self.state = run_engine.State(os.path.join(self.tmp, "state"))
        self.summary = run_engine.run(companies, self.ctx, self.state, api=api, apply=apply, sleep=self.sleeps.append, log=lambda *_: None)
        return run_engine.State._read(self.state.candidates_path)

    def methods(self, company_id, outcome=None):
        return [a["method"] for a in self.state.attempts.get(company_id, []) if outcome in (None, a["outcome"])]


class RunnerFixtures(EngineCase):
    def test_perfume_hut_tenant_page_wins_over_the_address_on_file(self):
        search = FakeSearch({'"perfumehut12@gmail.com"': [Lead(MALL, "Perfume Hut | Sandusky Mall", "perfumehut12@gmail.com")]})
        cands = self.engine([PERFUME_HUT], {MALL: "perfume-hut-sandusky-mall.txt"}, search)
        phone = next(c for c in cands if c["kind"] == "phone")
        self.assertEqual((phone["value"], phone["source_type"], phone["decision"], phone["score"]), ("(419) 555-0120", "tenant_page", "applied", 80))
        self.assertTrue(os.path.isfile(phone["evidence_file"]))
        address = next(c for c in cands if c["kind"] == "address")
        self.assertEqual(address["value"], "4314 Milan Road")
        self.assertEqual(address["decision"], "queued")  # NY address is on file: fill-blank only, never overwritten
        self.assertIn("fill-blank", address["reason"])

    def test_avado_blank_country_is_not_a_refusal(self):
        cands = self.engine([AVADO], {"https://avado.com": "avado-home.txt"})
        by_kind = {c["kind"]: c for c in cands}
        self.assertEqual(by_kind["address"]["value"], "8300 NW 53rd Street Suite 350")
        self.assertEqual((by_kind["address"]["decision"], by_kind["address"]["score"], by_kind["address"]["source_type"]), ("applied", 90, "own_site"))  # its own site prints its own email: 60 + 30
        self.assertEqual((by_kind["city"]["value"], by_kind["state"]["value"]), ("Doral", "FL"))
        self.assertEqual(by_kind["website"]["value"], "avado.com")
        self.assertNotIn("phone", by_kind)  # a phone is on file: the engine only looks for what is missing

    def test_ile_de_beaute_two_countries_is_queued_for_a_split_not_applied(self):
        cands = self.engine([ILE], {"https://iledebeaute.net": "iledebeaute-net.txt"})
        phone = next(c for c in cands if c["kind"] == "phone")
        self.assertEqual((phone["value"], phone["decision"]), ("+378 0549 555 001", "queued"))
        self.assertIn("two company domains", phone["reason"])
        self.assertEqual(self.summary["applied"], 0)

    def test_dead_site_goes_to_the_registry_next(self):
        cands = self.engine([SUNNY_ISLES], {"https://sunnyislesfragrances.com": "dead-site.txt", SUNBIZ: "sunbiz-sunny-isles.txt"}, FakeSearch(refuse=True))
        order = self.methods("sunny-isles")
        self.assertEqual(order[:3], ["owner_data", "own_site", "registry"])
        self.assertLess(order.index("registry"), order.index("exact_email_search"))
        own = next(a for a in self.state.attempts["sunny-isles"] if a["method"] == "own_site")
        self.assertIn("site dead", own["note"])
        address = next(c for c in cands if c["kind"] == "address")
        self.assertEqual((address["value"], address["source_type"], address["decision"]), ("17100 Collins Avenue Suite 210", "registry", "queued"))

    def test_rate_limited_search_is_not_marked_done(self):
        search = FakeSearch(refuse=True)
        self.engine([PERFUME_HUT], {}, search)
        blocked = {a["method"]: a for a in self.state.attempts["perfume-hut"] if a["outcome"] == "blocked"}
        self.assertIn("exact_email_search", blocked)
        self.assertIn("name_place_search", blocked)
        self.assertIn("tenant_pages", blocked)  # it had no search leads to read
        self.assertNotIn("exact_email_search", self.methods("perfume-hut", "done"))
        self.assertEqual(self.sleeps[:3], [2, 8, 30])  # backoff before giving up
        self.assertEqual((self.ctx.spent, self.summary["cost"]), (0.0, 0.0))  # a refused search is not charged
        owed = RULES.one("pendingMethods", self.state.attempts["perfume-hut"])
        self.assertIn("exact_email_search", owed)
        self.assertEqual(RULES.one("researchStatus", self.state.attempts["perfume-hut"], 0)["status"], "not_finished")

    def test_no_search_key_is_blocked_at_once_without_waiting(self):
        self.engine([PERFUME_HUT], {}, None)
        self.assertEqual(self.sleeps, [])
        self.assertNotIn("exact_email_search", self.methods("perfume-hut", "done"))
        self.assertIn("exact_email_search", self.methods("perfume-hut", "blocked"))

    def test_spend_limit_stops_the_run(self):
        search = FakeSearch()
        self.engine([PERFUME_HUT, SUNNY_ISLES], {}, search, max_usd=0.007)
        self.assertEqual(len(search.calls), 1)  # the second search would pass the limit and is never sent
        self.assertIn("stopped before the credit ends", self.summary["stopped"])
        self.assertEqual(self.summary["cost"], 0.007)
        self.assertNotIn("name_place_search", self.methods("perfume-hut"))  # stopped, so not recorded as attempted
        self.assertNotIn("sunny-isles", self.state.attempts)
        self.assertIn("STOPPED", run_engine.summary_line(self.summary))


class EvidenceOnly(EngineCase):
    def test_candidate_refuses_a_fact_without_evidence_or_from_a_directory(self):
        page = read_page(os.path.join(FIX, "perfume-hut-sandusky-mall.txt"))
        for source in ("directory", "search_summary", "people_search", "press", "made_up"):
            with self.assertRaises(EvidenceError):
                candidate("perfume-hut", "phone", "(419) 555-0120", source, page)
        with self.assertRaises(EvidenceError):
            candidate("perfume-hut", "phone", "(419) 555-0120", "tenant_page", Page(MALL, os.path.join(self.tmp, "missing.txt"), page.text))
        with self.assertRaises(EvidenceError):
            candidate("perfume-hut", "phone", " ", "tenant_page", page)
        self.assertEqual(candidate("perfume-hut", "phone", "(419) 555-0120", "tenant_page", page)["evidence_file"], page.evidence_file)

    def test_finish_drops_a_value_that_is_not_in_the_saved_page(self):
        page = read_page(os.path.join(FIX, "perfume-hut-sandusky-mall.txt"))
        real = candidate("perfume-hut", "phone", "(419) 555-0120", "tenant_page", page)
        invented = candidate("perfume-hut", "phone", "(419) 555-0121", "tenant_page", page)
        composed = candidate("perfume-hut", "address", "4314 Milan Rd", "tenant_page", page)
        self.assertEqual([c["value"] for c in finish([real, invented, composed, dict(real)], RULES)], ["(419) 555-0120"])

    def test_directory_lead_is_never_opened(self):
        yelp = "https://www.yelp.com/biz/perfume-hut-new-york"
        search = FakeSearch({'"perfumehut12@gmail.com"': [Lead(yelp, "Perfume Hut - Yelp", "perfumehut12@gmail.com (212) 555-0199")]})
        cands = self.engine([PERFUME_HUT], {yelp: "yelp-listing.txt"}, search)
        self.assertEqual(cands, [])
        self.assertNotIn(yelp, self.fetcher.calls)

    def test_linkedin_runner_is_an_interface_only(self):
        cands, att = linkedin.run({"company_id": "avado"}, None)
        self.assertEqual(cands, [])
        self.assertEqual((att["outcome"], att["note"]), ("blocked", "blocked: needs the owner's signed-in browser"))
        self.assertEqual(list(RUNNERS), ["owner_data", "own_site", "exact_email_search", "name_place_search", "tenant_pages", "registry", "linkedin"])


class EngineBehaviour(EngineCase):
    def test_second_run_repeats_nothing_that_is_done(self):
        pages = {"https://avado.com": "avado-home.txt"}
        first = self.engine([AVADO], pages, FakeSearch())
        done_first = self.methods("avado", "done")
        fetcher = FixtureFetcher(os.path.join(self.tmp, "evidence"), pages)
        ctx = Context(fetcher=fetcher, search=FakeSearch(), rules=RULES, max_usd=1.0)
        state = run_engine.State(os.path.join(self.tmp, "state"))
        run_engine.run([AVADO], ctx, state, sleep=self.sleeps.append, log=lambda *_: None)
        self.assertEqual(run_engine.State._read(state.candidates_path), first)  # no duplicate candidate
        self.assertNotIn("https://avado.com", fetcher.calls)  # own_site was done: not fetched again
        self.assertEqual(ctx.search.calls, [])  # the searches were done: not paid for again
        again = [a["method"] for a in state.attempts["avado"]][len(self.state.attempts["avado"]):]
        self.assertTrue(set(again).isdisjoint(done_first))

    def test_post_sends_done_attempts_only_and_fills_blank_fields_only_on_apply(self):
        calls: list[tuple] = []

        class FakeApi(run_engine.Api):
            def call(self, method, path, body):
                calls.append((method, path, body))
                return {}

        self.engine([AVADO], {"https://avado.com": "avado-home.txt"}, FakeSearch(), api=FakeApi("https://app.invalid", "test-service-token"), apply=True)
        patches = [(p, b) for m, p, b in calls if m == "PATCH"]
        self.assertEqual({k for _, b in patches for k in b}, {"address", "city", "state", "website"})
        self.assertTrue(all(p == "/api/v1/perfume/companies/avado/details" for p, _ in patches))
        posted = [a for m, p, b in calls if p.endswith("/research/attempts") for a in b["attempts"]]
        self.assertNotIn("linkedin", [a["method"] for a in posted])  # blocked: stays owed, is not an attempt row
        self.assertEqual(set(posted[0]), {"company_id", "method", "query", "result_count", "at"})
        cand = next(c for m, p, b in calls if p.endswith("/research/candidates") for c in b["candidates"])
        self.assertTrue(cand["evidence_file"] and cand["decision"] in ("applied", "queued", "rejected"))

    def test_engine_rows_carry_found_by_engine(self):
        """engine rows carry found_by=engine — and decided_by=engine, and the job never sends a person's session."""
        calls: list[tuple] = []

        class FakeApi(run_engine.Api):
            def call(self, method, path, body):
                calls.append((method, path, body))
                return {}

        api = FakeApi("https://app.invalid", "test-service-token")
        cands = self.engine([AVADO, PERFUME_HUT], {"https://avado.com": "avado-home.txt"}, FakeSearch(), api=api)
        self.assertTrue(cands)
        self.assertEqual({(c["found_by"], c["decided_by"]) for c in cands}, {("engine", "engine")})
        self.assertTrue(all(c["decided_at"] for c in cands))
        posted = [c for m, p, b in calls if p.endswith("/research/candidates") for c in b["candidates"]]
        self.assertEqual({(c["found_by"], c["decided_by"]) for c in posted}, {("engine", "engine")})
        self.assertTrue(all(a["found_by"] == "engine" for rows in self.state.attempts.values() for a in rows))
        self.assertEqual(api.headers(), {"Content-Type": "application/json", "Authorization": "Bearer test-service-token"})
        self.assertNotIn("Cookie", api.headers())
        with self.assertRaises(ValueError):
            run_engine.Api("https://app.invalid", "")  # no service token: the engine does not fall back to a session

    def test_saved_pages_are_read_before_any_fetch_or_paid_search(self):
        d = os.path.join(self.tmp, "evidence", "perfume-hut")
        os.makedirs(d)
        shutil.copy(os.path.join(FIX, "perfume-hut-sandusky-mall.txt"), os.path.join(d, "01-www.sanduskymall.com.txt"))
        search = FakeSearch()
        cands = self.engine([PERFUME_HUT], {}, search)
        phone = next(c for c in cands if c["kind"] == "phone")
        self.assertEqual((phone["value"], phone["decision"], phone["source_type"]), ("(419) 555-0120", "applied", "tenant_page"))
        self.assertNotIn('"perfumehut12@gmail.com"', search.calls)  # the saved page printed the email: no paid search for it
        self.assertEqual(self.fetcher.calls, [])

    def test_dry_run_is_the_default_and_apply_needs_post(self):
        with self.assertRaises(SystemExit):
            run_engine.main(["--companies", "x.json", "--max-usd", "1", "--apply"])
        with self.assertRaises(SystemExit):
            run_engine.main(["--companies", "x.json"])  # --max-usd is required: there is no unlimited run
        with self.assertRaises(SystemExit):
            nightly.main(["--companies", "x.json", "--max-usd", "5"])  # a night never spends more than $2

    def test_nightly_takes_only_companies_that_are_not_finished(self):
        self.engine([AVADO], {"https://avado.com": "avado-home.txt"}, FakeSearch())
        todo = nightly.not_finished([AVADO, PERFUME_HUT], self.state, RULES)
        self.assertEqual([c["company_id"] for c in todo], ["perfume-hut"])  # Avado has applied values: it is "found"
        line = run_engine.summary_line(self.summary)
        for word in ("searched=", "applied=", "queued=", "rejected=", "blocked=", "cost=$"):
            self.assertIn(word, line)


if __name__ == "__main__":
    unittest.main()
