"""Runner and engine tests (Contact Match Engine PR-C). Saved page fixtures only: no network, no paid search, no app.

Run:  python3 -m unittest discover -s scripts/perfume-research/tests -v     (pytest collects the same file)
The rules are the real ones, called through rules_bridge.ts, so these tests also prove the bridge.
"""
from __future__ import annotations

import json
import os
import shutil
import sys
import tempfile
import unittest
import unittest.mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import nightly  # noqa: E402
import classify_different as cd  # noqa: E402
import recover_people_splits as rps  # noqa: E402
import recover_saved  # noqa: E402
import run_engine  # noqa: E402
import mail_display_names as mdn  # noqa: E402
import set_aside_review as sar  # noqa: E402
import queue_questions as qq  # noqa: E402
import sort_by_hard_records as shr  # noqa: E402
import site_no_contact  # noqa: E402
import verify_dead_sites as vds  # noqa: E402
from runners import RUNNERS, linkedin, own_site  # noqa: E402
from runners.extract import address_in, classify, classify_page, facts, phones_in  # noqa: E402
from runners.base import Context, EvidenceError, Lead, Page, PagetextFetcher, RateLimited, Rules, candidate, finish, host_of, links_in, read_page  # noqa: E402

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
        # L11: the paid name search is stopped by the owner; these fixtures test its mechanics under a written order.
        order = os.path.join(self.tmp, "owner-order.md")
        with open(order, "w") as f:
            f.write("test order: name_place_search")
        env = unittest.mock.patch.dict(os.environ, {"OWNER_ORDER_FILE": order})
        env.start(); self.addCleanup(env.stop)

    def engine(self, companies, pages=None, search=None, max_usd=1.0, api=None, apply=False):
        self.fetcher = FixtureFetcher(os.path.join(self.tmp, "evidence"), pages or {})
        self.ctx = Context(fetcher=self.fetcher, search=search, rules=RULES, max_usd=max_usd)
        self.state = run_engine.State(os.path.join(self.tmp, "state"))
        self.summary = run_engine.run(companies, self.ctx, self.state, api=api, apply=apply, sleep=self.sleeps.append, log=lambda *_: None)
        return run_engine.State._read(self.state.candidates_path)

    def methods(self, company_id, outcome=None):
        return [a["method"] for a in self.state.attempts.get(company_id, []) if outcome in (None, a["outcome"])]


class StoppedLanes(EngineCase):
    def test_the_paid_name_search_is_blocked_without_an_owner_order(self):
        os.environ.pop("OWNER_ORDER_FILE", None)
        search = FakeSearch({})
        self.engine([PERFUME_HUT], {}, search)
        rows = [a for a in self.state.attempts["perfume-hut"] if a["method"] == "name_place_search"]
        self.assertEqual([r["outcome"] for r in rows], ["blocked"])
        self.assertIn("2 websites in 445", rows[0]["note"])
        self.assertFalse(any("perfume" in q and "contact phone" in q for q in search.calls))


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
        self.assertIn("different from the value on file: found '4314 Milan Road', on file '1 Broadway'", address["reason"])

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

    def test_website_marked_dead_on_the_record_is_not_read_and_is_not_own_site_evidence(self):
        # ROUND 144.3: the same company, but the record says the site is dead. Even a page that WOULD answer is not opened.
        marked = {**SUNNY_ISLES, "website_status": "dead"}
        self.engine([marked], {"https://sunnyislesfragrances.com": "sunbiz-sunny-isles.txt", SUNBIZ: "sunbiz-sunny-isles.txt"}, FakeSearch(refuse=True))
        self.assertFalse([u for u in self.fetcher.calls if "sunnyislesfragrances.com" in u], "a host marked dead must not be opened")
        own = next(a for a in self.state.attempts["sunny-isles"] if a["method"] == "own_site")
        self.assertEqual(own["query"], "website on file marked dead")
        self.assertTrue(own["note"].startswith("site dead: the website on file is marked dead"))
        order = self.methods("sunny-isles")
        self.assertEqual(order[:3], ["owner_data", "own_site", "registry"])
        prepared = run_engine.prepare(marked, RULES)
        self.assertEqual((prepared["_own_hosts"], prepared["_site_marked"], prepared["website"]), ([], "dead", SUNNY_ISLES["website"]))   # the website stays on file
        # parked is skipped the same way; "ok" and no status are read as before
        self.assertEqual(run_engine.prepare({**SUNNY_ISLES, "website_status": "parked"}, RULES)["_own_hosts"], [])
        for status in ("ok", None, ""):
            self.assertEqual(run_engine.prepare({**SUNNY_ISLES, "website_status": status}, RULES)["_own_hosts"], ["sunnyislesfragrances.com"])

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


def real(name: str) -> Page:
    """A fixture cut from a real saved page of ROUND 135.2 (the values the engine missed that a person found)."""
    return read_page(os.path.join(FIX, f"real-{name}.txt"))


def company(name: str, *emails: str) -> dict:
    return run_engine.prepare({"company_id": name, "name": name, "people": [{"email": e} for e in emails], "missing": ["phone", "address", "website"]}, RULES)


class RealPagePhones(unittest.TestCase):
    """ROUND 136.2 bucket (b): phone formats the first pattern did not read."""

    def phone(self, fixture):
        return phones_in(real(fixture).text)

    def test_turkish_phone_in_groups_of_two(self):
        self.assertEqual(self.phone("4akozmetik-iletisim"), ["+90 212 278 37 38"])

    def test_italian_phone_with_dots_and_country_code_in_brackets(self):
        self.assertEqual(self.phone("formaitaliana-home"), ["(+39) 02.900.77.11"])

    def test_dutch_phone_with_trunk_zero_in_brackets(self):
        self.assertEqual(self.phone("ndbrands-home"), ["+31 (0) 649990979"])  # the 8-digit company number on the next line is not a phone

    def test_korean_phone_after_a_tel_label(self):
        self.assertEqual(self.phone("ideacos-home"), ["02-6905-8905"])

    def test_georgian_local_phone_in_four_groups(self):
        self.assertEqual(self.phone("sauvage-home"), ["032 293 91 23"])

    def test_russian_phone_with_city_code_in_brackets(self):
        self.assertEqual(self.phone("ak-service-home"), ["+7 (812) 327-11-89"])

    def test_spanish_phone_after_telefono_label_on_a_site_builder_page(self):
        self.assertEqual(self.phone("perfumeriaselectiva-webnode"), ["(+34) 647959306"])

    def test_phone_is_never_read_across_a_line_break(self):
        # 135.2 proposed "10016\n212-682" here (zip code of the line above glued to half the phone).
        self.assertEqual(self.phone("deussenglobal-contact"), ["212-682-2293"])

    def test_phone_is_read_whole_not_one_digit_short(self):
        self.assertEqual(self.phone("iledebeaute-contact"), ["+378 0549 908913"])  # 135.2 proposed "+378 0549 90891"

    def test_numbers_that_are_not_phones_are_left_alone(self):
        text = "VAT: 801609872\nReg. Number: 160081703000\nOrder 2026-12-14 10:30\nEAN 8411061974667\nFax: +34 961 101 996\nOpen 09:30 - 17:30"
        self.assertEqual(phones_in(text), [])
        # found in the 137.2 recovery run: an IP address, a sample number, a 12-digit code after a "Tel" label
        self.assertEqual(phones_in("Server 189.156.115.109\nTel: +34 912 345 678\nTel 999904220148"), [])
        self.assertIsNone(address_in("Turn at 33 rd and go on\n39 bis avenue"))
        # found in the 139.2 classification: a company registration number and an "F." fax line
        self.assertEqual(phones_in("IDEACOS CO., LTD. · 사업자등록번호 211-88-71383\nT. +377 97 98 14 40 F. +377 97 98 14 39\nVAT 801-609-8720"), ["+377 97 98 14 40"])


class RealPageAddresses(unittest.TestCase):
    """ROUND 136.2 bucket (b): addresses the US-only street pattern did not read, and the place printed with them."""

    def test_address_after_a_store_location_label(self):
        self.assertEqual(address_in(real("rexdiscount-portal-contact").text), ("3690 NW 62nd St Miami", {"state": "FL", "zip": "33147"}))

    def test_spanish_street_word_first_and_country_on_the_line_above(self):
        street, place = address_in(real("kasamasaryk-contact").text)
        self.assertEqual(street, "Calle Pedro Antonio Bobea Edificio curvo No. 487 Bella vista Santo Domingo")
        self.assertEqual(place, {"country": "Dominican Republic", "city": "Santo Domingo"})

    def test_147_2_capital_that_closes_the_street_line_is_the_city(self):
        """Kasamasaryk city (1 of the 11): "... No. 487 Bella vista Santo Domingo" under the heading "Dominican Republic"."""
        self.assertEqual(address_in(real("kasamasaryk-contact").text)[1]["city"], "Santo Domingo")
        page = "Dominican Republic\nCalle Pedro Antonio Bobea No. 487 Bella vista Santo Domingo\n"
        self.assertEqual(address_in(page)[1], {"country": "Dominican Republic", "city": "Santo Domingo"})
        # No country printed with the address: the same words are not read as a city.
        self.assertEqual(address_in("Calle Pedro Antonio Bobea No. 487 Bella vista Santo Domingo\n")[1], {})
        # Another country's capital, or the capital as the street's own name, is not the city.
        self.assertNotIn("city", address_in("Mexico\nCalle Pedro Antonio Bobea No. 487 Bella vista Santo Domingo\n")[1])
        self.assertNotIn("city", address_in("Dominican Republic\nAvenida Santo Domingo 12\n")[1])

    def test_147_2_country_printed_alone_on_a_site_with_that_countrys_ending(self):
        """Mundoleparfum country (1 of the 11): the home page prints "México" on a line of its own; the site ends in .mx."""
        text = real("mundoleparfum-home-footer").text
        self.assertEqual(address_in(text, "mundoleparfum.com.mx"), ("Av. Insurgentes Nte. 259", {"zip": "06350", "city": "Ciudad de México", "country": "México"}))
        self.assertNotIn("country", address_in(text)[1])                          # no host known: not read
        self.assertNotIn("country", address_in(text, "mundoleparfum.com")[1])     # an ending that names no country: not read
        self.assertNotIn("country", address_in(text, "mundoleparfum.es")[1])      # another country's ending: not read
        menu = "Av. Insurgentes Nte. 259, Buenavista, 06350 Ciudad de México\nSaber más\nContacto\nMéxico\nEspaña\nColombia\n"
        self.assertNotIn("country", address_in(menu, "mundoleparfum.com.mx")[1])  # a country menu prints several: not read

    def test_147_2_the_two_values_reach_the_engine_as_candidates_from_the_own_site_only(self):
        mx = {"company_id": "c-mx", "name": "Mundoleparfum", "_emails": ["a@mundoleparfum.com.mx"], "_own_hosts": ["mundoleparfum.com.mx"], "missing": ["address"]}
        home = real("mundoleparfum-home-footer")
        home.url = "https://www.mundoleparfum.com.mx/"
        got = {c["kind"]: c["value"] for c in facts(mx, home, "own_site", ["address"])}
        self.assertEqual((got["country"], got["city"]), ("México", "Ciudad de México"))
        self.assertNotIn("country", {c["kind"] for c in facts(mx, home, "tenant_page", ["address"])})
        do = {"company_id": "c-do", "name": "Kasamasaryk", "_emails": ["a@kasamasaryk.com"], "_own_hosts": ["kasamasaryk.com"], "missing": ["address"]}
        got = {c["kind"]: c["value"] for c in facts(do, real("kasamasaryk-contact"), "own_site", ["address"])}
        self.assertEqual((got["city"], got["country"]), ("Santo Domingo", "Dominican Republic"))

    def test_house_number_with_a_letter_and_postcode_before_the_city(self):
        self.assertEqual(address_in(real("platinumtrading-home").text), ("602A Vouliagmenis Avenue", {"zip": "16452", "city": "Athens", "country": "Greece"}))

    def test_us_address_with_zip_before_the_state(self):
        self.assertEqual(address_in(real("jbjcommerce-home").text), ("325 Magnet street", {"state": "CA", "zip": "92618", "city": "Irvine", "country": "USA"}))

    def test_mexican_avenue_is_one_line_not_four(self):
        # 135.2 proposed "362 7500\nVer en mapa\nEDOMEX\nPlaza" on this site: a street never runs over a line break.
        self.assertEqual(address_in(real("mundoleparfum-home").text), ("Av. Insurgentes Nte. 259", {"zip": "06350", "city": "Ciudad de México"}))

    def test_address_after_an_address_label_on_its_own_line(self):
        self.assertEqual(address_in(real("bhpcfragrance-contact").text)[0], "1203 Opal Square")

    def test_city_state_zip_on_the_line_after_the_street(self):
        self.assertEqual(address_in(real("deussenglobal-contact").text), ("339 5th Avenue, Suite 501", {"city": "New York", "state": "NY", "zip": "10016"}))

    def test_country_is_a_candidate_only_when_the_page_prints_it(self):
        co = company("Jbjcommerce", "dace@jbjcommerce.com")
        kinds = {c["kind"]: c["value"] for c in facts(co, real("jbjcommerce-home"), "own_site", ["address"])}
        self.assertEqual(kinds, {"address": "325 Magnet street", "city": "Irvine", "state": "CA", "country": "USA"})
        kinds = {c["kind"] for c in facts(company("Deussenglobal", "cdeussen@deussenglobal.com"), real("deussenglobal-contact"), "own_site", ["address"])}
        self.assertNotIn("country", kinds)  # the page does not print the country: the engine does not compose one


class RealPagesNeverRead(EngineCase):
    """ROUND 136.2 bucket (a): saved pages the engine never read."""

    def test_second_site_of_the_company_is_read_when_it_prints_a_company_mailbox(self):
        co = company("Bhpcworld", "ajay@bhpcworld.com")
        page = real("bhpcfragrance-contact")  # bhpcfragrance.in prints pt@bhpcworld.com
        self.assertEqual(classify(page.url, co, co["_own_hosts"]), "directory")
        self.assertEqual(classify_page(page, co, co["_own_hosts"]), "own_site")
        got = {c["kind"]: c["value"] for c in facts(co, page, "own_site", ["phone", "address", "website"])}
        self.assertEqual(got["phone"], "+91 9987854122")
        self.assertNotIn("website", got)  # the second site is not written as the company's website

    def test_site_builder_page_that_prints_the_record_email_is_read(self):
        co = company("Perfumerias Electiva", "ventas@perfumeriaselectiva.net")
        self.assertEqual(classify_page(real("perfumeriaselectiva-webnode"), co, co["_own_hosts"]), "own_site")
        other = company("Another Firm", "info@anotherfirm.com")
        self.assertEqual(classify_page(real("perfumeriaselectiva-webnode"), other, other["_own_hosts"]), "directory")

    def test_a_page_of_another_firm_and_a_known_directory_stay_not_evidence(self):
        co = company("Bhpcworld", "ajay@bhpcworld.com")
        self.assertEqual(classify_page(real("dutyfreegroup-about"), co, co["_own_hosts"]), "directory")  # prints another firm's mailbox
        dfg = company("Duty Free Group", "alejandro@dutyfreegroup.es")
        # wearedfgroup.com prints info@dutyfreegroup.es but its host shares no stem with the company domain: still not read (reported).
        self.assertEqual(classify_page(real("dutyfreegroup-about"), dfg, dfg["_own_hosts"]), "directory")
        for third_party in ("https://www.pissedconsumer.com/company/bhpc.html", "https://some-review-site.example/bhpcworld", "https://perfumedeals.example/contact"):
            other = Page(url=third_party, evidence_file=real("bhpcfragrance-contact").evidence_file, text=real("bhpcfragrance-contact").text)
            self.assertEqual(classify_page(other, co, co["_own_hosts"]), "directory", third_party)  # prints pt@bhpcworld.com, is still not the company's page
        listing = Page(url="https://www.europages.com/bhpc", evidence_file=real("bhpcfragrance-contact").evidence_file, text=real("bhpcfragrance-contact").text)
        self.assertEqual(classify_page(listing, co, co["_own_hosts"]), "directory")  # a known directory, whatever it prints

    def saved(self, cid, fixture, name):
        d = os.path.join(self.tmp, "evidence", cid)
        os.makedirs(d, exist_ok=True)
        shutil.copy(os.path.join(FIX, f"real-{fixture}.txt"), os.path.join(d, name))

    def test_portal_page_of_a_mailbox_only_record_is_read(self):
        # Rexdiscount: the only email is sales@ (a mailbox) and rexdiscount.com does not answer; the saved portal page was never read.
        self.saved("Rexdiscount", "rexdiscount-portal-contact", "02-rexdiscount.celeritech.biz.txt")
        cands = self.engine([{"company_id": "Rexdiscount", "name": "Rexdiscount", "people": [{"email": "sales@rexdiscount.com"}], "missing": ["phone", "address", "website"]}])
        got = {c["kind"]: (c["value"], c["decision"]) for c in cands}
        self.assertEqual(got["phone"], ("(305) 633-6650", "applied"))
        self.assertEqual(got["address"], ("3690 NW 62nd St Miami", "applied"))

    def test_facebook_page_that_prints_a_company_mailbox_is_read_and_left_to_the_rule(self):
        # Fragrantica: the page prints news@fragrantica.com, the record holds editor@fragrantica.com. Until 149.2 the rule gave it
        # no identity key. LEAD RULING 12-14-2026: a mailbox at the company's own domain printed on the page is the key
        # company_domain (55) + own social (25) = 80, apply.
        self.saved("Fragrantica", "fragrantica-facebook", "05-www.facebook.com.txt")
        cands = self.engine([{"company_id": "Fragrantica", "name": "Fragrantica", "people": [{"email": "editor@fragrantica.com"}], "missing": ["phone"]}],
                            {"https://fragrantica.com": "avado-home.txt"})
        phone = next(c for c in cands if c["value"] == "+1 858-876-2290")
        self.assertEqual((phone["source_type"], phone["decision"], phone["score"]), ("own_social", "applied", 80))
        self.assertIn("the page prints a mailbox at fragrantica.com", phone["reason"])

    def test_website_is_proved_by_the_url_line_of_the_saved_page(self):
        # Notino: the page text never prints "notino.com"; the saved file's own URL line is the proof of the host.
        self.saved("Bhpcworld", "bhpcfragrance-contact", "01-bhpcworld.com.txt")
        path = os.path.join(self.tmp, "evidence", "Bhpcworld", "01-bhpcworld.com.txt")
        body = open(path).read().replace("https://bhpcfragrance.in/pages/contact", "https://www.bhpcworld.com/contact").replace("pt@bhpcworld.com", "")
        with open(path, "w") as fh:
            fh.write(body)
        cands = self.engine([{"company_id": "Bhpcworld", "name": "Bhpcworld", "people": [{"email": "ajay@bhpcworld.com"}], "missing": ["website"]}])
        self.assertEqual([(c["kind"], c["value"], c["decision"]) for c in cands], [("website", "bhpcworld.com", "applied")])

    def test_contact_page_words_are_followed_in_every_language(self):
        words = RULES.contact_page_words()
        self.assertIn("контакты", words)
        es, de, ru = own_site.paths_for("mundoleparfum.com.mx", words), own_site.paths_for("example.de", words), own_site.paths_for("ak-service.ru", words)
        self.assertEqual(es[:3], ["", "/contacto", "/contactanos"])
        self.assertEqual(de[:3], ["", "/kontakt", "/impressum"])
        self.assertEqual(ru[:2], ["", "/контакты"])
        self.assertEqual(set(es), {""} | {"/" + w.replace(" ", "-") for w in words})  # every word of the list becomes a path
        self.assertTrue(own_site.is_contact_page("https://4akozmetik.com/kontakt", words))


class RecoveryRun(EngineCase):
    """ROUND 137.2: re-read saved pages only. One value per field goes to the apply file; the rest go to the owner's queue."""
    REX = "3ad8217f-aae8-43ee-b9ef-9464117481f4"
    KASA = "0d443b67-5661-4475-a598-ef69283f88eb"

    def folder(self, cid, files):
        d = os.path.join(self.tmp, "evidence", cid)
        os.makedirs(d)
        for name, fixture in files.items():
            shutil.copy(os.path.join(FIX, fixture), os.path.join(d, name))
        return os.path.join(self.tmp, "evidence")

    def test_recovery_reads_saved_pages_only_and_writes_judge_format_rows(self):
        root = self.folder(self.REX, {"02-rexdiscount.celeritech.biz.txt": "real-rexdiscount-portal-contact.txt"})
        records = {self.REX: {"company_id": self.REX, "name": "Rexdiscount", "phone": None, "address": None, "website": "https://rexdiscount.com",
                              "people": [{"email": "sales@rexdiscount.com"}], "_on_file_known": True}}
        res = recover_saved.recover(root, records, RULES, workers=1, log=lambda *_: None)
        self.assertEqual((res["folders"], res["pages"], len(res["rows"])), (1, 1, 1))
        row = res["rows"][0]
        self.assertEqual(row["phone"], [{"value": "(305) 633-6650", "evidence_file": f"{self.REX}/02-rexdiscount.celeritech.biz.txt"}])
        self.assertEqual((row["address"]["street"], row["address"]["state"], row["zip"]), ("3690 NW 62nd St Miami", "FL", "33147"))
        self.assertNotIn("website", row)  # a website is on file: fill-blank only
        self.assertEqual((row["status"], row["found_by"]), ("data", "engine"))

    def test_recovery_sends_a_second_value_and_an_unjudgeable_street_to_the_queue(self):
        root = self.folder(self.KASA, {"02-kasamasaryk.com.txt": "real-kasamasaryk-contact.txt"})
        records = {self.KASA: {"company_id": self.KASA, "name": "Kasamasaryk", "people": [{"email": "ariw@kasamasaryk.com"}], "_on_file_known": True}}
        res = recover_saved.recover(root, records, RULES, workers=1, log=lambda *_: None)
        row = res["rows"][0]
        self.assertEqual(len(row["phone"]), 1)  # two phones are printed; one is applied
        reasons = {q["field"]: q["reason"] for q in res["queue"]}
        self.assertIn("more than one phone found", reasons["phone"])
        self.assertEqual(row["address"]["street"], "Calle Pedro Antonio Bobea Edificio curvo No. 487 Bella vista Santo Domingo")
        self.assertEqual(row["website"], "https://kasamasaryk.com")

    def test_equal_value_on_file_is_a_confirmation_and_a_different_one_is_a_question(self):
        root = self.folder(self.REX, {"02-rexdiscount.celeritech.biz.txt": "real-rexdiscount-portal-contact.txt"})
        records = {self.REX: {"company_id": self.REX, "name": "Rexdiscount", "phone": "+1 305.633.6650", "address": "3691 NW 62nd Street", "website": "https://rexdiscount.com",
                              "people": [{"email": "sales@rexdiscount.com"}], "_on_file_known": True}}
        res = recover_saved.recover(root, records, RULES, workers=1, log=lambda *_: None)
        by = {c["field"]: c for c in res["candidates"]}
        self.assertEqual((by["phone"]["decision"], by["phone"]["confirms"]), ("applied", True))
        self.assertIn("confirms the value on file", by["phone"]["reason"])
        self.assertEqual(res["rows"], [])  # a confirmation fills nothing
        self.assertEqual([q["field"] for q in res["queue"]], ["address", "website"])  # the owner is asked about different values only
        self.assertIn("found '3690 NW 62nd St Miami', on file '3691 NW 62nd Street'", res["queue"][0]["reason"])
        self.assertNotIn("phone", [q["field"] for q in res["queue"]])

    def test_recovery_never_applies_when_what_is_on_file_is_not_known(self):
        root = self.folder(self.REX, {"02-rexdiscount.celeritech.biz.txt": "real-rexdiscount-portal-contact.txt"})
        records = {self.REX: {"company_id": self.REX, "name": "Rexdiscount", "people": [{"email": "sales@rexdiscount.com"}], "_on_file_known": False}}
        res = recover_saved.recover(root, records, RULES, workers=1, log=lambda *_: None)
        self.assertEqual(res["rows"], [])
        self.assertTrue(all("not known" in q["reason"] for q in res["queue"]))


class NamedPeopleAndSplits(unittest.TestCase):
    """ROUND 138.2: people and split proposals from saved pages only."""

    def page(self, url, text):
        return Page(url=url, evidence_file=os.path.join(FIX, "avado-home.txt"), text=text)

    def people(self, co, url, text, source="own_site"):
        return [(p["name"], p["title"], p["rule"][0]) for p in rps.people_in(self.page(url, text), co, source, FIX)]

    def test_name_with_a_wanted_role_on_the_company_domain(self):
        co = company("Trbusiness", "editor@trbusiness.com")
        text = "About us\nJanice Hook, Co-Owner & Joint Chief Executive Officer\nCEO: Hiep Tran\nShibu Philip\nCHIEF EXECUTIVE OFFICER\n"
        self.assertEqual(self.people(co, "https://www.trbusiness.com/about-us", text),
                         [("Janice Hook", "Co-Owner & Joint Chief Executive Officer", "B"), ("Hiep Tran", "CEO", "B"), ("Shibu Philip", "CHIEF EXECUTIVE OFFICER", "B")])

    def test_name_next_to_an_email_on_file(self):
        co = company("Smartcom", "beat.neuhaus@smartcom.ch")
        self.assertEqual(self.people(co, "https://www.facebook.com/smartcom", "© 2026 SmartCom · Beat Neuhaus\nbeat.neuhaus@smartcom.ch", "own_social"), [("Beat Neuhaus", None, "A")])

    def test_a_name_is_never_taken_from_the_email_alone(self):
        co = company("Smartcom", "beat.neuhaus@smartcom.ch")
        self.assertEqual(self.people(co, "https://www.smartcom.ch/", "Write to beat.neuhaus@smartcom.ch for prices"), [])

    def test_products_slogans_other_roles_and_other_firms_are_not_people(self):
        co = company("Trbusiness", "editor@trbusiness.com")
        text = ("Oversized Scrunchie\nAffiliate Marketing Manager\nOne Team, One Vision\nCHIEF EXECUTIVE OFFICER\nSantal Volcanique\nArt Director\n"
                "Faye Bartle, Editorial Director\nNitesh Gandhi, Senior Manager at Avectris\nPrivacy Policy\nManager\n")
        self.assertEqual(self.people(co, "https://www.trbusiness.com/about-us", text), [])

    def test_imprint_label_line_above_the_name(self):
        co = company("H1 International", "info@h1-international.com")
        text = "Impressum\nGeschäftsführer:\nHiep Tran\nRepresentante legal: María José Fernández\nGérant : Jean Dupont\n"
        self.assertEqual(self.people(co, "https://h1-international.com/impressum", "Presidente dell’Associazione Nori Makers"), [])  # an organisation, not a person
        self.assertEqual(self.people(co, "https://h1-international.com/impressum", text),
                         [("Hiep Tran", "Geschäftsführer", "B"), ("María José Fernández", "Representante legal", "B"), ("Jean Dupont", "Gérant", "B")])

    def test_signature_block_name_title_email(self):
        co = company("Rex", "ana.lopez@rex.com")
        self.assertEqual(self.people(co, "https://rex.com/contact", "Ana Lopez — Export Coordinator — ana.lopez@rex.com"), [("Ana Lopez", "Export Coordinator", "A")])

    def test_a_role_on_another_site_is_not_enough(self):
        co = company("Trbusiness", "editor@trbusiness.com")
        self.assertEqual(self.people(co, "https://www.facebook.com/trbusiness", "Janice Hook, Co-Owner", "own_social"), [])  # rule B needs the company's own domain

    def card(self, domain, text, pages=1, phones=(), streets=()):
        return {"domain": domain, "pages_saved": pages, "says": {"country": None}, "_phones": list(phones), "_streets": list(streets), "_text": text}

    def test_split_proposals(self):
        keep = rps.propose([self.card("pacoperfumerias.com", "escribe a info@pacoperfumeria.es"), self.card("pacoperfumeria.es", "")], RULES)
        self.assertEqual(keep[0], "keep together")
        phone = rps.propose([self.card("a-firm.com", "", phones=["3055550100"]), self.card("b-firm.net", "", phones=["3055550100"])], RULES)
        self.assertEqual((phone[0], "same phone" in phone[1]), ("keep together", True))
        self.assertEqual(rps.propose([self.card("monarchsales.com", "", pages=0), self.card("monarch-sales.com", "")], RULES)[0], "unclear")
        self.assertEqual(rps.propose([self.card("alphaperfumes.com", "alpha"), self.card("zetatrading.net", "zeta")], RULES)[0], "split")
        # "pydusa.com" on a page is not a mention of "usa.com"; and a mail-service domain is not a second company
        self.assertEqual(rps.propose([self.card("bsfragrances.com", "visit pydusa.com"), self.card("usa.com", "", pages=0)], RULES)[0], "keep together")
        self.assertTrue(rps.not_a_real_page(Page(url="https://mbfrag.net", evidence_file="x", text="mbfrag.net | 522: Connection timed out\n" + "x" * 300), "mbfrag.net"))
        self.assertTrue(rps.not_a_real_page(Page(url="https://punyc.com", evidence_file="x", text="punyc.com\n" + "x" * 300), "punyc.com"))
        self.assertFalse(rps.not_a_real_page(Page(url="https://monarch-sales.com", evidence_file="x", text="Home - Monarch Sales\n" + "x" * 300), "monarch-sales.com"))
        self.assertIn("domain dead", rps.propose([self.card("live-firm.com", "live"), self.card("gone-firm.net", "", pages=0)], RULES)[1])
        same = [dict(self.card("stylesigma.com", "a"), says={"name": "Style Sigma Pte Ltd", "country": None}), dict(self.card("stylesigma.com.sg", "b"), says={"name": "Style Sigma Pte Ltd", "country": None})]
        self.assertEqual(rps.propose(same, RULES)[0], "keep together")
        self.assertIn("mail service", rps.propose([self.card("paris-fr.com", ""), self.card("paris-fr.ccsend.com", "", pages=0)], RULES)[1])


class DifferentValues(unittest.TestCase):
    """ROUND 139.2: every "different from the value on file" row gets exactly one class, A / B / C / D."""
    TEXT = ("Contact\nOffice\n(305) 633-6260\nWhatsApp Orders: +1 786-838-3479\nFax: 305-633-6261\n3690 NW 62nd St, Miami, FL 33147\n"
            "Website designed by Acme Web Studio — call 212-555-0199\n" + "x" * 200)

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="different-test-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        os.makedirs(os.path.join(self.tmp, "co"))
        self.file = os.path.join(self.tmp, "co", "01-rex.com.txt")
        with open(self.file, "w") as fh:
            fh.write("URL: https://rex.com/contact\nFETCHED: 2026-12-14T00:00:00Z\n" + self.TEXT)
        self.page = read_page(self.file)
        self.co = run_engine.prepare({"company_id": "co", "name": "Rex", "people": [{"email": "sales@rex.com"}]}, RULES)

    def cls(self, field, found, on_file, source="own_site", text=None):
        page = self.page
        if text is not None:
            with open(self.file, "w") as fh:
                fh.write("URL: https://rex.com/contact\nFETCHED: 2026-12-14T00:00:00Z\n" + text + "\n" + "x" * 200)
            page = read_page(self.file)
        row = {"company_id": "co", "name": "Rex", "field": field, "value": found, "value_on_file": on_file, "source_url": page.url, "source_type": source,
               "evidence_file": "co/01-rex.com.txt", "score": 85, "reason": f"different from the value on file: found {found!r}, on file {on_file!r} (company domain + own site)"}
        return cd.classify(row, self.co, [page], [page], RULES, self.tmp)

    def test_class_a_same_after_all(self):
        self.assertEqual(self.cls("phone", "+1 786-838-3479", "786 838 3479 ext 4")["class"], "A")

    def test_class_b_second_phone_goes_to_other_phones_with_its_printed_label(self):
        r = self.cls("phone", "+1 786-838-3479", "305-633-6260")
        self.assertEqual((r["class"], r["label"], r["label_as_printed"], r["propose"]), ("B", "whatsapp", "WhatsApp Orders", "other_phones"))
        rows = cd.other_phone_rows([r])
        self.assertEqual(rows[0]["other_phones"][0]["value"], "+1 786-838-3479")
        self.assertNotIn("phone", rows[0])  # never proposed as the main phone

    def test_class_b_fax_is_labelled_fax_and_never_proposed(self):
        r = self.cls("phone", "305-633-6261", "305-633-6260", text="Tel (305) 633-6260\nOur fax line 305-633-6261")
        self.assertEqual((r["class"], r["label"]), ("B", "fax"))
        self.assertEqual(cd.other_phone_rows([r]), [])

    def test_class_c_value_on_file_is_on_no_own_page(self):
        r = self.cls("phone", "+1 786-838-3479", "(954) 866-5944")
        self.assertEqual((r["class"], r["strong_key"]), ("C", True))

    def test_class_d_agency_footer_tenant_page_multi_branch_and_broken_read(self):
        self.assertIn("web-agency", self.cls("phone", "212-555-0199", "305-633-6260")["why"])
        self.assertIn("mall / tenant", self.cls("address", "3690 NW 62nd St", "1 Broadway", source="tenant_page")["why"])
        branches = "Stores\n100 Main St, Miami\n200 Ocean Dr, Tampa\n300 Park Ave, Orlando\nTel (305) 633-6260"
        self.assertIn("multi-branch", self.cls("address", "200 Ocean Dr", "1 Broadway", text=branches)["why"])
        self.assertIn("broken read", self.cls("address", "Line 2 (Optional)", "55 Water St", text="Address\nLine 2 (Optional)")["why"])


class LinkFetcher(FixtureFetcher):
    """A reader that also gives the links of a page and the server's status, as PagetextFetcher does."""

    def __init__(self, root, pages, links=None, statuses=None):
        super().__init__(root, pages)
        self._links, self._statuses, self.status_calls = links or {}, statuses or {}, []

    def links(self, url):
        return self._links.get(url, [])

    def status(self, url):
        self.status_calls.append(url)
        return self._statuses.get(url)


class RedirectFetcher(LinkFetcher):
    """A reader that can also say where a server redirects a URL, and writes the redirect into the evidence file."""

    def __init__(self, root, pages, redirects):
        super().__init__(root, pages)
        self.redirects, self.redirect_calls = redirects, []

    def redirect_of(self, url):
        self.redirect_calls.append(url)
        return self.redirects.get(url)

    mark_redirect = PagetextFetcher.mark_redirect


class OwnDomainRedirects(unittest.TestCase):
    """ROUND 148.2, lead ruling 12-14-2026: the company's own email domain answers with a redirect. The target is the company's
    own page (key company_domain) unless it is a parking / sale / hosting-default host, a marketplace or a social network home."""
    CO = {"company_id": "dfg", "name": "Duty Free Group", "people": [{"email": "alejandro@dutyfreegroup.es"}], "missing": ["phone", "address", "website"]}

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="own-domain-redirect-")
        self.addCleanup(shutil.rmtree, self.tmp, True)

    def engine(self, pages, target):
        self.fetcher = RedirectFetcher(os.path.join(self.tmp, "evidence"), pages, {"https://dutyfreegroup.es": target} if target else {})
        ctx = Context(fetcher=self.fetcher, search=None, rules=RULES)
        company = run_engine.prepare(self.CO, RULES)
        cands, att = own_site.run(company, ctx)
        return run_engine.decide(company, finish(cands, RULES), RULES, "2026-12-14T15:00:00Z"), att

    def test_148_2_case_1_redirect_to_another_host_is_the_companys_own_site(self):
        kept, att = self.engine({"https://wearedfgroup.com/": "real-wearedfgroup-home.txt"}, "https://wearedfgroup.com/")
        phone = next(c for c in kept if c["kind"] == "phone")
        self.assertEqual((phone["value"], phone["decision"], phone["score"], phone["source_type"]), ("+34 961 101 995", "applied", 85, "own_site"))
        self.assertIn("dutyfreegroup.es redirects to wearedfgroup.com", phone["reason"])
        self.assertEqual(next(c["value"] for c in kept if c["kind"] == "website"), "wearedfgroup.com")
        head = open(phone["evidence_file"]).read().split("\n")[:3]                     # the evidence file names both hosts
        self.assertEqual(head[0], "URL: https://wearedfgroup.com/")
        self.assertTrue(head[2].startswith("REDIRECTED-FROM: dutyfreegroup.es "))
        self.assertNotIn("REDIRECTED-FROM", read_page(phone["evidence_file"]).text)       # the header line is not page text
        self.assertIn("dutyfreegroup.es redirects to wearedfgroup.com", att["note"])
        self.assertEqual(self.fetcher.redirect_calls, ["https://dutyfreegroup.es"])       # asked once

    def test_149_2_redirect_is_followed_when_the_plain_http_try_returned_the_targets_landing_page(self):
        """Seen live 12-14: https://dutyfreegroup.es came back empty, http://dutyfreegroup.es came back with a thin landing page
        of the other host. Its links are on the other host and are never followed, so the phone was missed."""
        pages = {"http://dutyfreegroup.es": "avado-home.txt", "https://wearedfgroup.com/": "real-wearedfgroup-home.txt"}
        kept, att = self.engine(pages, "https://wearedfgroup.com/")
        phone = next(c for c in kept if c["value"] == "+34 961 101 995")
        self.assertEqual((phone["decision"], phone["score"]), ("applied", 85))
        self.assertIn("dutyfreegroup.es redirects to wearedfgroup.com", att["note"])
        # Second run: that landing page is now a SAVED page and is read again for free. The redirect is still asked about.
        body = "\n".join(open(os.path.join(FIX, "avado-home.txt")).read().split("\n")[2:])
        with open(os.path.join(self.tmp, "evidence", "dfg", "90-dutyfreegroup.es.txt"), "w") as fh:
            fh.write("URL: http://dutyfreegroup.es\nFETCHED: 2026-12-14T16:25:13Z\n" + body)
        kept, att = self.engine({"https://wearedfgroup.com/": "real-wearedfgroup-home.txt"}, "https://wearedfgroup.com/")
        self.assertIn("http://dutyfreegroup.es", [p.url for p in Context(fetcher=self.fetcher, search=None, rules=RULES).saved_pages("dfg")])
        self.assertNotIn("http://dutyfreegroup.es", self.fetcher.calls)                   # the saved home page was used, not fetched
        self.assertEqual(next(c for c in kept if c["value"] == "+34 961 101 995")["decision"], "applied")
        self.assertIn("dutyfreegroup.es redirects to wearedfgroup.com", att["note"])
        # With no redirect named by the server, the page that did come back is read as before.
        kept, att = self.engine({"http://dutyfreegroup.es": "avado-home.txt"}, None)
        self.assertTrue(att["note"].startswith("read 1 pages"), att["note"])

    def test_148_2_case_2_parking_sale_or_hosting_default_target_is_no_key(self):
        for target in ("https://www.hugedomains.com/domain_profile.cfm?d=dutyfreegroup.es", "https://sedo.com/search/details/?domain=dutyfreegroup.es",
                       "https://www.godaddy.com/forsale/dutyfreegroup.es", "https://www.ionos.es/"):
            self.assertIsNone(own_site.redirect_kind(target), target)
            kept, att = self.engine({target: "real-wearedfgroup-home.txt"}, target)
            self.assertEqual((kept, att["note"]), ([], "site dead: no page returned text"), target)
            self.assertNotIn(target, self.fetcher.calls)                                  # the target is not even read
        # A target on an unknown host whose page is a for-sale / coming-soon notice: read, found parked, nothing taken.
        kept, att = self.engine({"https://other-host.com/": "cozzolinogroup-in-costruzione.txt"}, "https://other-host.com/")
        self.assertEqual(kept, [])
        self.assertTrue(att["note"].startswith("parked"), att["note"])

    def test_148_2_case_3_marketplace_or_social_network_home_is_no_key(self):
        for target in ("https://www.amazon.es/", "https://www.amazon.com/stores/page/ABC", "https://www.ebay.com/str/dutyfree", "https://www.facebook.com/",
                       "https://www.instagram.com/", "https://www.facebook.com/login/?next=x", "https://www.linkedin.com/company/duty-free-group", "https://www.yelp.com/biz/x"):
            self.assertIsNone(own_site.redirect_kind(target), target)
            kept, _ = self.engine({target: "real-wearedfgroup-home.txt"}, target)
            self.assertEqual(kept, [], target)

    def test_148_2_case_4_the_companys_page_on_a_social_network_is_own_social(self):
        target = "https://www.facebook.com/fragrantica.perfumes"
        self.assertEqual(own_site.redirect_kind(target), "own_social")
        self.assertEqual(own_site.redirect_kind("https://instagram.com/dutyfreegroup"), "own_social")
        kept, att = self.engine({target: "real-fragrantica-facebook.txt"}, target)
        self.assertTrue(kept)
        self.assertEqual({c["source_type"] for c in kept}, {"own_social"})
        phone = next(c for c in kept if c["kind"] == "phone")
        self.assertEqual((phone["decision"], phone["score"]), ("applied", 80))            # company domain 55 + own social 25
        self.assertIn("dutyfreegroup.es redirects to facebook.com", phone["reason"])
        self.assertNotIn("website", {c["kind"] for c in kept})                            # a social page is never the website

    def test_148_2_no_redirect_and_a_redirect_from_a_domain_that_is_not_the_records_change_nothing(self):
        kept, att = self.engine({"https://wearedfgroup.com/": "real-wearedfgroup-home.txt"}, None)
        self.assertEqual((kept, att["note"]), ([], "site dead: no page returned text"))
        page = read_page(os.path.join(FIX, "real-wearedfgroup-home.txt"))
        page.redirected_from = "some-other-firm.com"                                      # not a domain of this record's emails
        company = run_engine.prepare(self.CO, RULES)
        kept = run_engine.decide(company, finish(facts(company, page, "own_site", ["phone"]), RULES), RULES, "2026-12-14T15:00:00Z")
        # The redirect gives nothing here. (The page prints a mailbox at the record's own domain, which is a key of its own
        # since 149.2; a record with no mailbox on the page gets no key at all.)
        self.assertTrue(kept and all("redirects" not in c["reason"] for c in kept))
        other = run_engine.prepare({**self.CO, "people": [{"email": "a@another-company.es"}]}, RULES)
        kept = run_engine.decide(other, finish(facts(other, page, "own_site", ["phone"]), RULES), RULES, "2026-12-14T15:00:00Z")
        self.assertTrue(kept and all(c["decision"] == "rejected" and "no identity key" in c["reason"] for c in kept))


class OwnDomainMailboxKey(unittest.TestCase):
    """ROUND 149.2, lead ruling 12-14-2026: a mailbox at the company's own email domain printed on a page is an identity key
    (company_domain, 55). Not on a list of many companies (3 or more email domains) unless its row prints the company name;
    never for a free-mail / provider domain."""
    TAIL = "\n" + "Opening hours Monday to Saturday 10 am to 9 pm. " * 6

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="own-mailbox-")
        self.addCleanup(shutil.rmtree, self.tmp, True)

    def score(self, text, emails=("owner@perfumehut.com",), source="tenant_page", url="https://www.sanduskymall.com/stores/perfume-hut"):
        path = os.path.join(self.tmp, f"{len(os.listdir(self.tmp)) + 1:02d}.txt")
        with open(path, "w") as fh:
            fh.write(f"URL: {url}\nFETCHED: 2026-12-14T16:00:00Z\n\n{text}{self.TAIL}\n")
        co = run_engine.prepare({"company_id": "hut", "name": "Perfume Hut", "people": [{"email": e} for e in emails], "missing": ["phone"]}, RULES)
        kept = run_engine.decide(co, finish(facts(co, read_page(path), source, ["phone"]), RULES), RULES, "2026-12-14T16:00:00Z")
        return next(c for c in kept if c["value"] == "(419) 555-0142")

    def test_149_2_own_domain_mailbox_on_a_mall_tenant_page_is_a_key(self):
        c = self.score("Sandusky Mall\nPerfume Hut\nSuite 210\nPhone (419) 555-0142\nEmail sales@perfumehut.com\nMall office: office@sanduskymall.com")
        self.assertEqual((c["score"], c["decision"]), (75, "queued"))                    # company domain 55 + tenant page 20: a key, to the queue
        self.assertIn("company domain + tenant page + the page prints a mailbox at perfumehut.com", c["reason"])
        own = self.score("Perfume Hut\nPhone (419) 555-0142\nsales@perfumehut.com", source="own_social", url="https://www.facebook.com/perfumehut")
        self.assertEqual((own["score"], own["decision"]), (80, "applied"))               # the same key on the company's own social page applies

    def test_149_2_same_mailbox_on_a_40_company_directory_page_without_the_name_on_the_row_is_no_key(self):
        rows = "\n".join(f"Exhibitor {i} | booth {100 + i} | contact{i}@exhibitor{i}.com" for i in range(39))
        listing = f"Exhibitor index\n{rows}\nBooth 311 | sales@perfumehut.com | (419) 555-0142"
        c = self.score(listing)
        self.assertEqual(c["decision"], "rejected")
        self.assertIn("no identity key", c["reason"])
        named = self.score(f"Exhibitor index\n{rows}\nPerfume Hut | booth 311 | sales@perfumehut.com | (419) 555-0142")
        self.assertEqual(named["score"], 75)                                             # the row itself prints the company name: a key
        self.assertIn("the page prints a mailbox at perfumehut.com", named["reason"])
        # Two other domains beside the company's own is already a list (3 different domains).
        three = self.score("Tenants\na@one.com\nb@two.com\nsales@perfumehut.com (419) 555-0142")
        self.assertIn("no identity key", three["reason"])

    def test_149_2_provider_domain_mailbox_is_no_key(self):
        c = self.score("Perfume Hut\nPhone (419) 555-0142\nEmail perfumehut.sales@gmail.com", emails=("perfumehut@gmail.com",))
        self.assertEqual(c["decision"], "rejected")
        self.assertIn("no identity key", c["reason"])
        # A mailbox at some other company's domain is no key either.
        c = self.score("Perfume Hut\nPhone (419) 555-0142\nEmail sales@some-other-firm.com")
        self.assertIn("no identity key", c["reason"])


class OwnSiteFollowsLinks(unittest.TestCase):
    """ROUND 140.2: the own-site runner reads the home page, then the pages the home page links to."""
    CO = {"company_id": "avado", "name": "Avado", "website": "https://avado.com", "people": [{"email": "info@avado.com"}]}
    LINKS = [("Shop", "/collections/all"), ("Contáctanos", "/pages/contactanos"), ("Aviso legal", "https://avado.com/aviso-legal"), ("Catalog", "/catalog.pdf"),
             ("", "https://www.facebook.com/avadofragrances/?ref=site"), ("Share", "https://www.facebook.com/sharer/sharer.php?u=x"), ("Partner", "https://other-firm.com/contact"),
             ("Call us", "tel:+13055550110"), ("Instagram", "https://instagram.com/avado.fragrances")]

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="own-site-links-")
        self.addCleanup(shutil.rmtree, self.tmp, True)

    def run_site(self, pages, links=None, statuses=None, company=None):
        self.fetcher = LinkFetcher(os.path.join(self.tmp, "evidence"), pages, links, statuses)
        self.ctx = Context(fetcher=self.fetcher, search=None, rules=RULES)
        return own_site.run(run_engine.prepare(company or self.CO, RULES), self.ctx)

    def test_links_in_reads_text_and_href(self):
        self.assertEqual(links_in('<a class="x" href="/contact-us"><span>Contact&nbsp;us</span></a> <a href=\'https://a.com/b?x=1&amp;y=2\'>B</a>'),
                         [("Contact us", "/contact-us"), ("B", "https://a.com/b?x=1&y=2")])

    def test_targets_are_contact_then_legal_then_the_linked_social_page(self):
        words = RULES.contact_page_words()
        self.assertEqual(own_site.link_targets("https://avado.com", self.LINKS, words, "avado.com"),
                         [("https://avado.com/pages/contactanos", "own_site"), ("https://avado.com/aviso-legal", "own_site"),
                          ("https://www.facebook.com/avadofragrances", "own_social"), ("https://instagram.com/avado.fragrances", "own_social")])

    def test_home_then_linked_pages_are_read_and_another_site_is_never_opened(self):
        pages = {"https://avado.com": "avado-home.txt", "https://avado.com/pages/contactanos": "real-kasamasaryk-contact.txt"}
        cands, att = self.run_site(pages, {"https://avado.com": self.LINKS})
        self.assertEqual(self.fetcher.calls[:2], ["https://avado.com", "https://avado.com/pages/contactanos"])
        self.assertFalse([u for u in self.fetcher.calls if "other-firm" in u or "sharer" in u or u.endswith(".pdf")])
        self.assertLessEqual(len(self.fetcher.calls), own_site.MAX_FETCHES)
        self.assertEqual(att["outcome"], "done")
        self.assertEqual(self.ctx.site_state["avado"]["state"], "ok")
        self.assertIn("8300 NW 53rd Street Suite 350", [c["value"] for c in cands if c["kind"] == "address"])

    def test_robot_check_page_is_blocked_and_not_tried_again(self):
        cands, att = self.run_site({"https://avado.com": "wholesale55-robot-check.txt"})
        self.assertEqual((cands, att["outcome"], self.fetcher.calls), ([], "blocked", ["https://avado.com"]))
        self.assertIn("blocked", att["note"])

    def test_store_unavailable_page_is_parked_not_a_site(self):
        cands, att = self.run_site({"https://avado.com": "arperfume-store-unavailable.txt"})
        self.assertEqual((cands, self.ctx.site_state["avado"]["state"], self.fetcher.calls), ([], "parked", ["https://avado.com"]))
        self.assertIn("parked domain", att["note"])

    def test_hosting_refusal_and_default_pages_are_not_the_company_site(self):
        self.assertEqual(own_site.page_state(read_page(os.path.join(FIX, "real-corpofragancias-default-page.txt"))), "blocked")  # the host's long "403 - FORBIDDEN" page
        self.assertEqual(own_site.page_state(read_page(os.path.join(FIX, "real-clovergroup-plesk-default.txt"))), "parked")  # "Domain Default page"

    def test_a_legal_clause_is_not_a_street(self):
        self.assertIsNone(address_in(read_page(os.path.join(FIX, "real-h1-terms-jurisdiction.txt")).text))
        self.assertIsNone(address_in("15.2 The place of jurisdiction for demands is Hannover.\nThe Court of appeal sits at 3 pm"))
        self.assertEqual(address_in("Visit us: 80 Mosley Road, Manchester")[0], "80 Mosley Road")
        self.assertEqual(address_in("7619 King Arthurs Ct\nLaredo, TX 78041")[0], "7619 King Arthurs Ct")

    def test_a_polish_tax_number_is_not_a_phone(self):
        self.assertEqual(phones_in(read_page(os.path.join(FIX, "real-polish-nip-lines.txt")).text), [])
        self.assertEqual(phones_in("NIP: 725-191-32-33\nREGON 100 234 567 89\nTel. +48 503 886 251"), ["+48 503 886 251"])

    def test_website_of_a_mail_service_is_not_read(self):
        r = site_no_contact.one_company({"company_id": "t", "name": "Tutanota", "website": "https://tutanota.com", "people": [{"email": "ywsc@tutanota.com"}]}, RULES, self.tmp)
        self.assertEqual((r["state"], r["row"]), ("not read", None))
        self.assertIn("mail service", r["attempt"]["note"])

    def test_http_only_site_is_read_on_the_http_fallback(self):
        co = {"company_id": "zak", "name": "Zakintl", "website": "http://www.zakintl.ca/", "people": [{"email": "info@zakintl.ca"}]}
        cands, att = self.run_site({"http://zakintl.ca": "real-zakintl-http-home.txt"}, company=co)
        self.assertEqual(self.fetcher.calls[:3], ["https://zakintl.ca", "https://www.zakintl.ca", "http://zakintl.ca"])
        self.assertEqual(self.ctx.site_state["zak"]["state"], "ok")
        self.assertEqual(att["outcome"], "done")
        self.assertNotIn("site dead", att["note"])

    def test_bot_verification_and_server_default_pages_are_not_company_pages(self):
        self.assertEqual(own_site.page_state(read_page(os.path.join(FIX, "real-cosmetobellezaim-bot-verification.txt"))), "blocked")
        self.assertEqual(own_site.page_state(read_page(os.path.join(FIX, "real-headwaygroup-default-page.txt"))), "parked")
        self.assertEqual(own_site.page_state(read_page(os.path.join(FIX, "real-grupophx-iis-default.txt"))), "parked")

    def test_a_division_is_not_a_person(self):
        co = run_engine.prepare({"company_id": "eu", "name": "Europarfum", "website": "www.europarfum.com", "people": [{"email": "pr@europarfum.com"}]}, RULES)
        page = read_page(os.path.join(FIX, "real-europarfum-team-lines.txt"))
        got = [(p["name"], p["title"]) for p in rps.people_in(page, co, "own_site", FIX)]
        self.assertNotIn("Digital Division", [n for n, _ in got])

    def test_site_under_construction_in_italian_is_parked(self):
        self.assertEqual(own_site.page_state(read_page(os.path.join(FIX, "cozzolinogroup-in-costruzione.txt"))), "parked")

    def test_empty_page_with_status_403_is_blocked_and_never_retried(self):
        cands, att = self.run_site({}, statuses={"https://avado.com": 403})
        self.assertEqual((att["outcome"], self.fetcher.calls, self.fetcher.status_calls), ("blocked", ["https://avado.com"], ["https://avado.com"]))

    def test_dead_site_tries_www_and_http_then_says_dead(self):
        cands, att = self.run_site({})
        self.assertEqual(self.fetcher.calls, ["https://avado.com", "https://www.avado.com", "http://avado.com"])
        self.assertEqual((cands, att["outcome"], self.ctx.site_state["avado"]["state"]), ([], "done", "dead"))
        self.assertIn("site dead", att["note"])

    def test_login_wall_is_named(self):
        with open(os.path.join(FIX, "login-wall.txt"), "w") as fh:
            fh.write("URL: https://avado.com\nFETCHED: 2026-12-14T00:00:00Z\n\nAvado wholesale portal\nThis store is password protected. Enter the store password to continue.\n" + "Members only area. " * 12)
        self.addCleanup(os.remove, os.path.join(FIX, "login-wall.txt"))
        cands, att = self.run_site({"https://avado.com": "login-wall.txt"})
        self.assertEqual((cands, self.ctx.site_state["avado"]["state"]), ([], "login wall"))

    def test_box_list_is_live_companies_with_a_website_and_no_phone_or_address(self):
        rows = [{"id": "a", "name": "A", "website": "a.com", "phone": "Not verified", "address": "", "emails": []},
                {"id": "b", "name": "B", "website": "b.com", "phone": "305-555-0110", "address": "", "emails": []},
                {"id": "c", "name": "C", "website": "", "phone": "", "address": "", "emails": []},
                {"id": "d", "name": "D", "website": "d.com", "phone": "", "address": None, "emails": [], "archived": True},
                {"id": "e", "name": "E", "website": "e.com", "phone": None, "address": "Not verified", "emails": [], "merged": True}]
        path = os.path.join(self.tmp, "status.json")
        with open(path, "w") as fh:
            json.dump(rows, fh)
        self.assertEqual([r["company_id"] for r in site_no_contact.build_list(path)], ["a"])


class DeadSitesSecondMethod(unittest.TestCase):
    """ROUND 141.2: a "dead" site is proved with plain dig + curl and gets exactly one class; MX says whether mail can arrive."""
    OK = {"status": "NOERROR", "has_a": True, "has_mx": True, "mx_status": "NOERROR"}
    NONE = {"code": None, "url": None, "headers": "", "body": ""}

    def test_dig_reply_is_read(self):
        nx = ";; ->>HEADER<<- opcode: QUERY, status: NXDOMAIN, id: 1\n;; QUESTION SECTION:\n;gone.example.\tIN\tA\n"
        mx = ";; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 2\n;; ANSWER SECTION:\nrex.com.\t300\tIN\tMX\t10 mail.rex.com.\n"
        self.assertEqual(vds.parse_dig(nx), {"status": "NXDOMAIN", "answers": []})
        self.assertEqual(vds.parse_dig(mx), {"status": "NOERROR", "answers": ["mail.rex.com."]})
        self.assertEqual(vds.parse_dig("")["status"], "NO REPLY")

    def test_curl_head_reply_gives_the_last_code_after_redirects(self):
        out = "HTTP/1.1 301 Moved Permanently\r\nLocation: https://www.rex.com/\r\n\r\nHTTP/2 403 \r\nserver: cloudflare\r\ncf-ray: 8f\r\n\r\n"
        head = vds.parse_head(out)
        self.assertEqual((head["code"], head["hops"]), (403, 2))
        self.assertEqual(vds.product_of(head["headers"]), "cloudflare")
        self.assertIsNone(vds.parse_head("")["code"])
        self.assertIsNone(vds.product_of("server: unknown-thing"))  # a product is named only when the response names it

    def test_each_dead_site_gets_exactly_one_class(self):
        self.assertEqual(vds.classify({**self.OK, "status": "NXDOMAIN", "has_a": False}, self.NONE)[0], "nxdomain")
        self.assertEqual(vds.classify(self.OK, self.NONE)[0], "no web server")
        self.assertEqual(vds.classify({**self.OK, "has_a": False}, self.NONE)[0], "no web server")
        parked = {"code": 200, "url": "u", "headers": "", "body": "<html><body><h1>rex.com</h1><p>This domain is for sale. Buy this domain today.</p></body></html>"}
        cls, detail = vds.classify(self.OK, parked)
        self.assertEqual(cls, "parked")
        self.assertIn("for sale", detail.lower())  # the parking text is named
        self.assertEqual(vds.classify(self.OK, {"code": 503, "url": "u", "headers": "", "body": ""}), ("http error", "HTTP 503"))
        self.assertEqual(vds.classify(self.OK, {"code": 200, "url": "u", "headers": "", "body": "<p>" + "Rex sells perfume wholesale. " * 20 + "</p>"})[0], "alive")
        self.assertIn("script-built", vds.classify(self.OK, {"code": 200, "url": "u", "headers": "", "body": "<div id=app></div><script>" + "x" * 900 + "</script>"})[1])

    def test_mail_reason_never_claims_what_dns_did_not_say(self):
        self.assertIsNone(vds.mx_reason(self.OK))
        self.assertIn("NXDOMAIN", vds.mx_reason({**self.OK, "status": "NXDOMAIN", "has_mx": False}))
        self.assertEqual(vds.mx_reason({**self.OK, "has_mx": False, "has_a": False}), "no MX record and no address")
        self.assertIn("may still try", vds.mx_reason({**self.OK, "has_mx": False}))
        self.assertIsNone(vds.mx_reason({"status": "SERVFAIL", "has_a": False, "has_mx": False, "mx_status": "SERVFAIL"}))  # DNS failed: unknown, not undeliverable
        self.assertIsNone(vds.mx_reason({"status": "NO REPLY", "has_a": False, "has_mx": False, "mx_status": "NO REPLY"}))

    def test_alive_site_is_reclassified_by_what_the_browser_saw(self):
        site = {"class": "alive", "detail": "HTTP 200"}
        self.assertEqual(vds.after_reread(site, {"state": "ok", "pages_read": ["a", "b"]}, None)["class"], "alive (our reader failed)")
        self.assertEqual(vds.after_reread(site, {"state": "dead", "pages_read": []}, "parked")["class"], "parked")
        self.assertIn("robot check", vds.after_reread(site, {"state": "blocked", "pages_read": []}, None)["detail"])
        self.assertEqual(vds.after_reread(site, {"state": "dead", "pages_read": []}, "dead")["class"], "alive, nothing to read")
        self.assertEqual(vds.after_reread({"class": "nxdomain", "detail": ""}, {"state": "ok", "pages_read": []}, None)["class"], "nxdomain")

    def test_plain_http_page_is_read_with_the_https_upgrade_off(self):
        import pagetext
        self.assertEqual(pagetext.plain_http_flags("https://zakintl.ca"), [])
        self.assertIn("HttpsUpgrades", pagetext.plain_http_flags("http://zakintl.ca")[0])
        from runners.base import PagetextFetcher
        f = PagetextFetcher(tool="/somewhere/tools/pagetext.py")
        self.assertEqual(f.tool_for("https://zakintl.ca"), "/somewhere/tools/pagetext.py")
        self.assertTrue(f.tool_for("http://zakintl.ca").endswith("scripts/perfume-research/pagetext.py"))  # the copy that can read http

    def test_free_mail_domains_are_skipped(self):
        for d in ("gmail.com", "yahoo.com.mx", "hotmail.es", "aol.com", "outlook.com"):
            self.assertTrue(vds.FREE_MAIL.match(d), d)
        self.assertFalse(vds.FREE_MAIL.match("gmailperfumes.com"))


class MailDisplayNames(unittest.TestCase):
    """ROUND 142.2: display names a correspondent's own mail client sent, from a mail index opened read-only.
    The fixture database is built here; no real mail data is in the repo."""

    def setUp(self):
        import sqlite3
        self.tmp = tempfile.mkdtemp(prefix="mail-index-test-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.db = os.path.join(self.tmp, "Envelope Index")
        con = sqlite3.connect(self.db)
        con.executescript("CREATE TABLE addresses (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, address TEXT COLLATE NOCASE NOT NULL, comment TEXT NOT NULL, UNIQUE(address, comment));"
                          "CREATE TABLE messages (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, sender INTEGER, date_sent INTEGER);"
                          "CREATE TABLE recipients (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, message INTEGER, address INTEGER);")
        addr = [("ana@rex-trading.com", "Ana Lopez"), ("Ana@Rex-Trading.com", "LOPEZ, ANA"), ("ana@rex-trading.com", "Rex Trading Inc"), ("info@rex-trading.com", "Info"),
                ("two@firm.com", "John Smith"), ("two@firm.com", "Mary Jones"), ("only-recipient@quiet.com", "Typed By Someone Else"), ("biz@gmail.com", "Broadway Fragrance LLC"),
                ("x@once.com", "Once Perfumes")]
        con.executemany("INSERT INTO addresses (address, comment) VALUES (?, ?)", addr)
        sent = [(1, 1700000000), (1, 1750000000), (2, 1760000000), (3, 1700000001), (3, 1700000002), (4, 1700000003), (5, 1700000004), (6, 1700000005), (8, 1700000006), (8, 1700000007), (9, 1700000008)]
        con.executemany("INSERT INTO messages (sender, date_sent) VALUES (?, ?)", sent)
        con.execute("INSERT INTO recipients (message, address) VALUES (1, 7)")  # address 7 only ever RECEIVED mail
        con.commit()
        con.close()
        self.contacts = {e: {"company_id": cid, "name_on_file": name, "has_person": False, "person_on_file": person} for e, cid, name, person in (
            ("ana@rex-trading.com", "c1", "ana@rex-trading.com", None), ("info@rex-trading.com", "c1", "ana@rex-trading.com", None), ("two@firm.com", "c2", "Firm", None),
            ("only-recipient@quiet.com", "c3", "only-recipient@quiet.com", None), ("biz@gmail.com", "c4", "biz@gmail.com", None), ("x@once.com", "c5", "Once", "Someone Else"))}

    def rows(self):
        con = mdn.open_read_only(self.db)
        self.addCleanup(con.close)
        rows, numbers = mdn.build(con, self.contacts)
        return {r["email"]: r for r in rows}, numbers

    def test_the_index_is_opened_read_only(self):
        import sqlite3
        con = mdn.open_read_only(self.db)
        self.addCleanup(con.close)
        with self.assertRaises(sqlite3.OperationalError):
            con.execute("INSERT INTO addresses (address, comment) VALUES ('a@b.com', 'x')")
        with self.assertRaises(sqlite3.OperationalError):
            con.execute("DELETE FROM messages")

    def test_class_person(self):
        for name in ("Ana Lopez", "LOPEZ, ANA", "Jean-Luc O'Neil", "María José Fernández Ruiz"):
            self.assertEqual(mdn.classify(name, "ana@rex-trading.com"), "PERSON", name)

    def test_class_business(self):
        for name in ("Rex Trading Inc", "Broadway Fragrance LLC", "Duty Free Americas", "Elegance Distributors", "rex-trading", "S.A. de C.V. Zaki", "NICHE BRANDS"):
            self.assertEqual(mdn.classify(name, "ana@rex-trading.com"), "BUSINESS", name)

    def test_class_mailbox(self):
        for name in ("Info", "Customer Service", "ventas", "No-Reply"):
            self.assertEqual(mdn.classify(name, "info@rex-trading.com"), "MAILBOX", name)

    def test_class_unusable(self):
        for name in ("", "ana@rex-trading.com", "+1 (305) 555-0110", "ana rex-trading.com", '"ana@rex-trading.com"'):
            self.assertEqual(mdn.classify(name, "ana@rex-trading.com"), "UNUSABLE", name)

    def test_no_rule_fits_is_other_and_never_a_person(self):
        for name in ("ana", "MONICA", "Maria Reynalda Mirey Serrano Urias", "王婧", "Ana 2"):
            self.assertEqual(mdn.classify(name, "ana@rex-trading.com"), "OTHER", name)

    def test_only_sender_names_are_read_never_a_recipient_name(self):
        rows, _ = self.rows()
        self.assertEqual(rows["only-recipient@quiet.com"]["display_names"], [])
        self.assertEqual(rows["only-recipient@quiet.com"]["proposal"], "none")

    def test_one_proposal_per_email_person_first_with_counts_and_dates(self):
        rows, _ = self.rows()
        r = rows["ana@rex-trading.com"]
        self.assertEqual((r["proposal"], r["also_business_name"], r["against_file"]), ("person name → Ana Lopez", "Rex Trading Inc", "nothing on file"))
        ana = next(d for d in r["display_names"] if d["name"] == "Ana Lopez")
        self.assertEqual((ana["messages"], ana["first_seen"], ana["last_seen"]), (2, "2023-11-14", "2025-06-15"))

    def test_two_different_person_names_is_a_conflict_and_proposes_nothing(self):
        rows, numbers = self.rows()
        self.assertEqual((rows["two@firm.com"]["proposal"], sorted(rows["two@firm.com"]["conflict"])), ("none", ["John Smith", "Mary Jones"]))
        self.assertEqual(numbers["conflicts"], 1)

    def test_business_name_needs_two_messages_or_the_domain_label(self):
        rows, _ = self.rows()
        self.assertEqual(rows["biz@gmail.com"]["proposal"], "company name → Broadway Fragrance LLC")  # 2 messages
        self.assertEqual(rows["x@once.com"]["proposal"], "none")  # 1 message, and not the domain label
        self.assertEqual(rows["info@rex-trading.com"]["proposal"], "none")  # a mailbox word is no name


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
        """ROUND 152.3: values the engine means to apply are sent QUEUED; only its fill-blank route marks one applied."""
        calls: list[tuple] = []

        class FakeApi(run_engine.Api):
            def __init__(self):
                self.posted: list[dict] = []

            def call(self, method, path, body=None):
                calls.append((method, path, body))
                if path.endswith("/research/candidates"):
                    self.posted += body["candidates"]
                if "/engine/queued" in path:  # the app answers with the engine's own queued rows and their ids
                    return {"rows": [{"id": f"id-{i}", "kind": c["kind"], "value": c["value"], "source_url": c["source_url"], "score": c["score"]}
                                     for i, c in enumerate(self.posted) if c["decision"] == "queued"]}
                if path.endswith("/engine/fill-blank"):
                    c = self.posted[int(body["candidate_id"].split("-")[1])]
                    return {"wrote": True, "decision": "applied", "field": c["kind"]}
                return {}

        self.engine([AVADO], {"https://avado.com": "avado-home.txt"}, FakeSearch(), api=FakeApi(), apply=True)
        self.assertFalse([c for c in calls if c[0] == "PATCH"])  # the engine never calls the owner's details route
        fills = [b for m, p, b in calls if p.endswith("/research/engine/fill-blank")]
        self.assertTrue(fills and all(set(b) == {"candidate_id"} for b in fills))
        posted = [a for m, p, b in calls if p.endswith("/research/attempts") for a in b["attempts"]]
        self.assertNotIn("linkedin", [a["method"] for a in posted])  # blocked: stays owed, is not an attempt row
        self.assertEqual(set(posted[0]), {"company_id", "method", "query", "result_count", "at"})
        sent = [c for m, p, b in calls if p.endswith("/research/candidates") for c in b["candidates"]]
        self.assertTrue(all(c["evidence_file"] and c["decision"] in ("queued", "rejected") for c in sent))  # never "applied" at insert

    def test_apply_writes_only_what_the_engine_decided_and_keeps_a_refusal_queued(self):
        class FakeApi(run_engine.Api):
            def __init__(self):
                self.writes: list[tuple] = []

            def queued(self, company_id):
                return [{"id": "c1", "kind": "phone", "value": "+1 305 555 0100", "source_url": "https://a.example/"},
                        {"id": "c2", "kind": "address", "value": "1 Main St", "source_url": "https://a.example/"},
                        {"id": "c3", "kind": "person_name", "value": "Luis Mora", "source_url": "https://a.example/"},
                        {"id": "c4", "kind": "website", "value": "https://held.example", "source_url": "https://a.example/"}]

            def write(self, route, candidate_id):
                self.writes.append((route, candidate_id))
                return {"c1": {"wrote": True, "decision": "applied", "field": "phone"}, "c2": {"wrote": False, "decision": "queued", "reason": "the field already has a value"},
                        "c3": {"wrote": True, "decision": "applied"}}[candidate_id]

        api = FakeApi()
        fresh = [{"kind": "phone", "value": "+1 305 555 0100", "source_url": "https://a.example/", "decision": "applied"},
                 {"kind": "address", "value": "1 Main St", "source_url": "https://a.example/", "decision": "applied"},
                 {"kind": "person_name", "value": "Luis Mora", "source_url": "https://a.example/", "decision": "applied"},
                 {"kind": "website", "value": "https://held.example", "source_url": "https://a.example/", "decision": "queued"}]  # a hold: never sent to a write route
        out = run_engine.apply_fresh(api, "co", fresh)
        self.assertEqual(api.writes, [("fill-blank", "c1"), ("fill-blank", "c2"), ("add-person", "c3")])
        self.assertEqual(out, {"filled": {"phone": 1}, "people": 1, "confirmed": 0, "left_queued": 1})
        self.assertEqual((fresh[1]["decision"], fresh[1]["reason"]), ("queued", "the field already has a value"))

    def test_engine_rows_carry_found_by_engine(self):
        """engine rows carry found_by=engine — and decided_by=engine; what it posts is its own rows."""
        calls: list[tuple] = []

        class FakeApi(run_engine.Api):
            def __init__(self):
                pass

            def call(self, method, path, body=None):
                calls.append((method, path, body))
                return {}

        cands = self.engine([AVADO, PERFUME_HUT], {"https://avado.com": "avado-home.txt"}, FakeSearch(), api=FakeApi())
        self.assertTrue(cands)
        self.assertEqual({(c["found_by"], c["decided_by"]) for c in cands}, {("engine", "engine")})
        self.assertTrue(all(c["decided_at"] for c in cands))
        posted = [c for m, p, b in calls if p.endswith("/research/candidates") for c in b["candidates"]]
        self.assertEqual({c["found_by"] for c in posted}, {"engine"})
        self.assertTrue(all("decided_by" not in c for c in posted))  # the app writes decided_by itself: "engine"
        self.assertTrue(all(a["found_by"] == "engine" for rows in self.state.attempts.values() for a in rows))


class EngineLogin(unittest.TestCase):
    """ROUND 152.3 — the engine logs in as itself, with a password that lives on the job host."""

    class Answer:
        def __init__(self, body=b"{}", cookies=()):
            self._body, self.headers = body, self
            self._cookies = list(cookies)

        def get_all(self, name):
            return self._cookies if name == "Set-Cookie" else []

        def read(self):
            return self._body

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    def session(self, answers, **kw):
        import engine_session
        seen: list = []

        def opener(req, timeout):
            seen.append(req)
            a = answers.pop(0)
            if isinstance(a, Exception):
                raise a
            return a

        return engine_session.EngineSession("https://api.invalid", "pw-on-host", origin="https://app.invalid", opener=opener, sleep=lambda s: None, **kw), seen

    def test_logs_in_with_its_own_password_and_sends_its_own_session(self):
        s, seen = self.session([self.Answer(cookies=["ih35_session=abc123; Path=/; HttpOnly; Secure"]), self.Answer(b'{"role": "ResearchEngine", "enabled": true}')])
        self.assertEqual(s.whoami(), {"role": "ResearchEngine", "enabled": True})
        login, call = seen
        self.assertEqual((login.get_method(), login.full_url), ("POST", "https://api.invalid/api/v1/auth/office/email-login"))
        self.assertEqual(json.loads(login.data), {"email": "research-engine@perfume-desk.invalid", "password": "pw-on-host"})
        self.assertIsNone(login.get_header("Cookie"))
        self.assertEqual(call.get_header("Cookie"), "ih35_session=abc123")
        self.assertEqual(call.get_header("Origin"), "https://app.invalid")

    def test_a_refused_login_stops_the_run_without_showing_the_password(self):
        import engine_session
        import urllib.error
        s, _ = self.session([urllib.error.HTTPError("u", 401, "no", None, None)])
        with self.assertRaises(engine_session.EngineLoginError) as e:
            s.whoami()
        self.assertNotIn("pw-on-host", str(e.exception))

    def test_a_session_that_ended_logs_in_once_more(self):
        import urllib.error
        s, seen = self.session([self.Answer(cookies=["ih35_session=one"]), urllib.error.HTTPError("u", 401, "no", None, None),
                                self.Answer(cookies=["ih35_session=two"]), self.Answer(b'{"ok": 1}')])
        self.assertEqual(s.call("GET", "/api/v1/perfume/research/engine/whoami"), {"ok": 1})
        self.assertEqual(seen[-1].get_header("Cookie"), "ih35_session=two")

    def test_a_network_failure_is_waited_out_then_raised(self):
        import urllib.error
        s, seen = self.session([self.Answer(cookies=["ih35_session=one"]), urllib.error.URLError(TimeoutError("handshake timed out")),
                                TimeoutError("read timed out"), self.Answer(b'{"ok": 1}')])
        self.assertEqual(s.call("POST", "/api/v1/perfume/research/engine/fill-blank", {"candidate_id": "x"}), {"ok": 1})
        self.assertEqual(len(seen), 4)  # login + two failures + the answer: one login, never a second
        s2, _ = self.session([self.Answer(cookies=["ih35_session=one"])] + [urllib.error.URLError("down")] * 4)
        with self.assertRaises(urllib.error.URLError):
            s2.call("GET", "/api/v1/perfume/research/engine/whoami")

    def test_the_password_comes_from_the_host_and_a_host_without_one_is_refused(self):
        import engine_session
        self.assertEqual(engine_session.password_from_host({"PERFUME_ENGINE_PASSWORD": "from-env"}), "from-env")

        class R:
            returncode, stdout = 0, "from-keychain\n"
        self.assertEqual(engine_session.password_from_host({}, run=lambda *a, **k: R), "from-keychain")
        R.returncode = 44
        with self.assertRaises(engine_session.EngineLoginError):
            engine_session.password_from_host({}, run=lambda *a, **k: R)
        src = open(os.path.join(os.path.dirname(engine_session.__file__), "engine_session.py")).read()
        self.assertNotIn("print(", src)  # the module prints nothing: neither the password nor the session


class EngineBehaviourMore(EngineCase):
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


class SetAsideReview(unittest.TestCase):
    """ROUND 144.2: which "not relevant" companies look real. Fixture rows and a fixture mail index built here; no owner data."""

    def setUp(self):
        import sqlite3
        self.tmp = tempfile.mkdtemp(prefix="set-aside-test-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.db = os.path.join(self.tmp, "Envelope Index")
        con = sqlite3.connect(self.db)
        con.executescript("CREATE TABLE addresses (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, address TEXT COLLATE NOCASE NOT NULL, comment TEXT NOT NULL);"
                          "CREATE TABLE messages (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, sender INTEGER, date_sent INTEGER);"
                          "CREATE TABLE recipients (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, message INTEGER, address INTEGER);")
        con.executemany("INSERT INTO addresses (address, comment) VALUES (?, ?)", [("Buyer@Rex-Trading.com", "A"), ("buyer@rex-trading.com", "B"), ("once@quiet.com", ""), ("me@owner.com", "")])
        con.executemany("INSERT INTO messages (sender, date_sent) VALUES (?, 1700000000)", [(1,), (2,), (4,), (3,)])
        con.executemany("INSERT INTO recipients (message, address) VALUES (?, ?)", [(3, 1), (3, 3)])
        con.commit()
        con.close()
        self.rows = [
            {"company_id": "c1", "name": "Rex Trading", "emails": ["buyer@rex-trading.com"], "people": ["Ana"], "phone": "+1 305 555 0100", "source_kind": "Leaked email",
             "archived_at": "2026-12-13T20:00:00Z", "in_leaked_list": True, "has_quote": True},
            {"company_id": "c2", "name": "quiet", "emails": ["once@quiet.com"], "people": [], "phone": None, "source_kind": None, "archived_at": "2026-12-12T20:00:00Z"},
            {"company_id": "c3", "name": "someone@gmail.com", "emails": ["someone@gmail.com"], "people": [], "phone": "Not verified", "source_kind": "Leaked email",
             "archived_at": "2026-12-13T21:00:00Z", "in_leaked_list": True},
            {"company_id": "c4", "name": "Card Co", "emails": [], "people": ["Bo"], "phone": "956 555 0101", "source_kind": "Phone", "archived_at": "2026-12-13T21:00:00Z",
             "from_owner_phone_contact": True, "research_applied_last_36h": True}]

    def mail(self):
        con = mdn.open_read_only(self.db)
        self.addCleanup(con.close)
        return sar.mail_counts(con, {"buyer@rex-trading.com", "once@quiet.com", "someone@gmail.com"})

    def test_mail_counts_add_both_ways_across_address_rows_and_letter_case(self):
        m = self.mail()
        self.assertEqual(m["buyer@rex-trading.com"], {"from": 2, "to": 1})
        self.assertEqual(m["once@quiet.com"], {"from": 1, "to": 1})
        self.assertNotIn("someone@gmail.com", m)

    def test_each_reason_is_given_only_where_the_row_shows_it(self):
        got = {r["company_id"]: r for r in sar.review_rows(self.rows, self.mail())}
        self.assertEqual(got["c1"]["reasons"], ["a", "b", "d"])      # quote; 3 messages; leaked + own-domain email
        self.assertEqual(got["c4"]["reasons"], ["b", "c"])           # owner's phone contact; research applied
        self.assertNotIn("c2", got)                                  # 2 messages is under the bar, nothing else
        self.assertNotIn("c3", got)                                  # leaked, but only a free-mail address
        self.assertEqual(list(got)[0], "c1")                         # most reasons first

    def test_numbers_count_what_the_rows_say(self):
        review = sar.review_rows(self.rows, self.mail())
        n = sar.archived_numbers(self.rows, review)
        self.assertEqual((n["companies"], n["has_phone"], n["has_email"], n["has_orders_or_quotes"]), (4, 2, 3, 1))
        self.assertEqual(n["by_source_kind"], {"Leaked email": 2, "(none)": 1, "Phone": 1})
        self.assertEqual(n["by_day"], {"2026-12-13": 3, "2026-12-12": 1})
        self.assertEqual((n["review_rows"], n["review_a"], n["review_b"], n["review_c"], n["review_d"]), (2, 1, 2, 1, 1))

    def test_to_sort_split_and_the_files(self):
        view = [{"status": "pending", "kind": "person", "sources": ["Leaked"]}, {"status": "lead", "kind": "person", "sources": ["Leaked", "TIO email"]},
                {"status": "pending", "kind": "phone_card", "sources": ["Phone"]}, {"status": "lead", "kind": "person", "sources": ["Leaked", "Research"]},
                {"status": "lead", "kind": "person", "sources": []}, {"status": "approved", "kind": "person", "sources": ["Leaked"]}]
        self.assertEqual(sar.to_sort_split(view), {"to_sort": 5, "leaked_only": 1, "owner": 2, "leaked_and_research": 1, "research_only": 0, "no_origin_on_file": 1,
                                                    "owner_phone_cards": 1})
        a, v = os.path.join(self.tmp, "a.json"), os.path.join(self.tmp, "v.json")
        json.dump(self.rows, open(a, "w")); json.dump(view, open(v, "w"))
        before = os.path.getmtime(self.db)
        self.assertEqual(sar.main(["--archived", a, "--view", v, "--mail-index", self.db, "--out-dir", self.tmp]), 0)
        self.assertEqual(os.path.getmtime(self.db), before)          # the index is not written
        out = json.load(open(os.path.join(self.tmp, "144-2-set-aside-to-review.json")))
        self.assertEqual([r["company_id"] for r in out], ["c1", "c4"])
        lines = open(os.path.join(self.tmp, "144-2-set-aside-to-review.csv"), encoding="utf-8").read().splitlines()
        self.assertEqual(len(lines), 3)
        self.assertIn("Rex Trading", lines[1])


class QueueOnlyQuestions(unittest.TestCase):
    """ROUND 145.2: the owner's queue decided by rule. Made-up rows; the rules are the real ones through the bridge."""

    def row(self, i, kind, value, **more):
        return {"id": f"id-{i}", "company_id": more.pop("company_id", "c1"), "company": more.pop("company", "Rex Trading"), "kind": kind, "value": value,
                "source_type": more.pop("source_type", "own_site"), "source_url": "", "reason": more.pop("reason", "person not on file: never applied"),
                "on_file": more.pop("on_file", None), "found_at": f"2026-12-14T00:00:{i:02d}Z", **more}

    def run_rows(self, rows, companies=None):
        decided = qq.decide(rows, companies or {}, {}, os.path.join(FIX, "no-such-evidence"), RULES)
        return {r["id"]: (r["verdict"] or {}) for r in decided}, decided

    def test_names_people_and_titles_follow_the_rules(self):
        rows = [self.row(1, "company_name", "rex-trading.com", reason="found rex-trading.com; on file Rex Trading"),
                self.row(2, "company_name", "Rex Trading International S.A.", reason="found ..."),
                self.row(3, "person_name", "Ana Lopez"), self.row(4, "person_title", "Ana Lopez — Buyer", reason="person not on file"),
                self.row(5, "person_name", "Bo Chen"),
                self.row(6, "person_name", "Cy Diaz", source_type="linkedin"),
                self.row(7, "person_title", "Di Evans — CEO", reason="title found for Di Evans, blank on file", source_type="linkedin"),
                self.row(8, "person_title", "Ed Fox — Export Dept", reason="found title Export Dept for Ed Fox; on file Export Assistant", source_type="linkedin")]
        v, _ = self.run_rows(rows)
        self.assertEqual((v["id-1"]["decision"], v["id-1"]["reason"]), ("rejected", "name on file is more specific"))
        self.assertEqual((v["id-2"]["decision"], v["id-2"]["rule"]), ("queued", "name:fuller"))
        self.assertEqual(v["id-3"]["reason"], "add this person? Ana Lopez — Buyer")              # the role comes from the title row
        self.assertEqual(v["id-4"]["rule"], "once:title-of-person-row")                          # one question, one row
        self.assertEqual((v["id-5"]["decision"], v["id-5"]["reason"]), ("rejected", "name printed with no role"))
        self.assertEqual(v["id-6"]["rule"], "person:linkedin")
        self.assertEqual(v["id-7"]["reason"], "title for Di Evans: CEO")                         # on file: the source does not matter
        self.assertEqual(v["id-8"]["reason"], "found title Export Dept for Ed Fox; on file Export Assistant")

    def test_fields_confirm_store_or_stay(self):
        rows = [self.row(1, "phone", "+1 (305) 555-0100", on_file="305-555-0100", reason="found, not yet written: never applied"),
                self.row(2, "phone", "305 555 0177", on_file="305-555-0100", reason="found 305 555 0177; on file 305-555-0100"),
                self.row(3, "phone", "305 555 0188", on_file="305-555-0100", reason="found 305 555 0188; on file 305-555-0100"),
                self.row(4, "city", "Miami", on_file=None, reason="found, not yet written: never applied"),
                self.row(5, "country", "USA", on_file="Not verified", reason="found USA; on file Not verified"),
                self.row(6, "phone", "(305) 555 0188", on_file="305-555-0100", reason="found (305) 555 0188; on file 305-555-0100"),
                self.row(7, "website", "https://old.test", company_id="gone", on_file=None, reason="found, not written: the company is archived")]
        v, decided = self.run_rows(rows, {"c1": {"id": "c1", "other_phones": ["+1 305-555-0177"]}})
        self.assertEqual((v["id-1"]["decision"], v["id-1"]["reason"]), ("applied", "confirms the value on file"))
        self.assertEqual((v["id-2"]["decision"], v["id-2"]["reason"]), ("applied", "additional value; stored in other_phones"))
        self.assertEqual(v["id-3"], {})                                                          # no saved page: it stays the question it was
        self.assertEqual(v["id-4"], {})                                                          # blank on file: unchanged
        self.assertEqual(v["id-5"], {})                                                          # "Not verified" is blank
        self.assertEqual(v["id-6"]["rule"], "once:same-value")                                   # the same number, asked a second time
        self.assertEqual(v["id-7"]["rule"], "once:archived-company")
        body = qq.decide_file(decided)
        self.assertEqual([b["id"] for b in body], ["id-1", "id-2", "id-6", "id-7"])               # unchanged rows are not in the file
        self.assertEqual(body[0], {"id": "id-1", "decision": "applied", "reason": "confirms the value on file", "ledger_only": True})
        self.assertNotIn("ledger_only", body[2])                                                 # a rejection never writes: no flag needed
        self.assertTrue(all(set(b) <= {"id", "decision", "reason", "ledger_only"} for b in body))
        n = qq.numbers(decided, body)
        self.assertEqual((n["before"], n["queued_after"], n["rejected"], n["confirmed"], n["decide_file_rows"]), (7, 3, 2, 2, 4))

    def test_a_queued_row_whose_reason_does_not_change_is_left_out(self):
        rows = [self.row(1, "company_name", "Prime Wholesale", company="Prime Corner", reason="found Prime Wholesale; on file Prime Corner")]
        _, decided = self.run_rows(rows)
        self.assertEqual(qq.decide_file(decided), [])


class SortByHardRecords(unittest.TestCase):
    """ROUND 146.2: which side of the business a to-sort record is on. Fixture view rows and a fixture mail index built here."""

    def setUp(self):
        import sqlite3
        self.tmp = tempfile.mkdtemp(prefix="sort-hard-test-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.db = os.path.join(self.tmp, "Envelope Index")
        con = sqlite3.connect(self.db)
        con.executescript("CREATE TABLE addresses (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, address TEXT COLLATE NOCASE NOT NULL, comment TEXT NOT NULL);"
                          "CREATE TABLE subjects (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, subject TEXT);"
                          "CREATE TABLE mailboxes (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, url TEXT);"
                          "CREATE TABLE messages (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, sender INTEGER, subject INTEGER, subject_prefix TEXT, mailbox INTEGER);"
                          "CREATE TABLE recipients (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, message INTEGER, address INTEGER);")
        con.executemany("INSERT INTO addresses (address, comment) VALUES (?, '')", [("me@owner.test",), ("Seller@Vendor.test",), ("buyer@customer.test",), ("chat@friend.test",), ("stranger@other.test",)])
        con.executemany("INSERT INTO subjects (subject) VALUES (?)", [("New price list December",), ("Purchase order 1042",), ("Lunch on Friday",), ("Your order has shipped",), ("Invoice 77",)])
        con.executemany("INSERT INTO mailboxes (url) VALUES (?)", [("imap://x/INBOX",), ("imap://x/Sent%20Mail",)])
        msgs = [(2, 1, "", 1), (2, 1, "", 1), (2, 4, "", 1),           # the vendor: two price lists and an order confirmation
                (2, 1, "RE: ", 1),                                    # a reply repeats the subject: not counted as a signal
                (1, 1, "", 2), (1, 5, "", 2), (1, 1, "", 2),           # we sent the customer two price lists and an invoice
                (3, 2, "", 1),                                        # the customer sent one order
                (4, 3, "", 1), (4, 3, "", 1), (4, 3, "", 1), (4, 3, "", 1),   # a friend: traffic, no business subject
                (5, 1, "", 1)]                                        # a stranger sent one price list to somebody else
        con.executemany("INSERT INTO messages (sender, subject, subject_prefix, mailbox) VALUES (?, ?, ?, ?)", msgs)
        con.executemany("INSERT INTO recipients (message, address) VALUES (?, ?)", [(5, 3), (6, 3), (7, 3), (13, 3)])
        con.commit()
        con.close()
        row = lambda i, email, sources, **m: {"id": f"p{i}", "kind": "person", "name": f"Person {i}", "email": email, "company_id": m.pop("company_id", None), "status": m.pop("status", "lead"),
                                              "sources": sources, **m}
        self.view = [row(1, "seller@vendor.test", ["TIO email"]), row(2, "buyer@customer.test", ["TIO email"]), row(3, "chat@friend.test", ["TIO email"]),
                     row(4, "nobody@leak.test", ["Leaked"]), row(5, "quiet@leak.test", ["Leaked"], company_id="c5"), row(6, None, ["Phone"], kind="phone_card"),
                     row(7, "done@x.test", ["Leaked"], status="approved")]

    def signals(self):
        con = shr.open_read_only(self.db)
        self.addCleanup(con.close)
        return shr.mail_signals(con, {r["email"] for r in self.view if r["email"]})

    def test_subject_classes(self):
        self.assertEqual(shr.subject_class("New price list December"), "offer")
        self.assertEqual(shr.subject_class("Factura 1001"), "offer")
        self.assertEqual(shr.subject_class("Purchase order 1042"), "order")
        self.assertEqual(shr.subject_class("Pedido de perfumes"), "order")
        self.assertEqual(shr.subject_class("Your order has shipped"), "confirm")
        self.assertIsNone(shr.subject_class("Lunch on Friday"))
        self.assertIsNone(shr.subject_class(None))

    def test_mail_signals_count_direction_and_only_first_messages(self):
        m = self.signals()
        self.assertEqual(m["seller@vendor.test"], {"received": 4, "sent": 0, "they_sent_offer": 2, "they_sent_order": 0, "they_sent_confirm": 1, "we_sent_offer": 0, "we_sent_order": 0, "we_sent_confirm": 0})
        self.assertEqual((m["buyer@customer.test"]["sent"], m["buyer@customer.test"]["we_sent_offer"], m["buyer@customer.test"]["they_sent_order"]), (3, 3, 1))   # the stranger's message is not ours
        self.assertEqual(m["chat@friend.test"]["received"], 4)
        self.assertNotIn("me@owner.test", m)
        self.assertNotIn("nobody@leak.test", m)

    def test_classes_follow_the_rules(self):
        rows = {r["id"]: r for r in shr.build(self.view, {"c5": {"id": "c5", "purchase_orders": 2, "quotes": 0}}, self.signals())}
        self.assertEqual(len(rows), 6)                                         # an approved record is not in the sort queue
        self.assertEqual(rows["p1"]["class"], "VENDOR")                        # 2 price lists + 1 order confirmation received = 3
        self.assertEqual(rows["p2"]["class"], "CUSTOMER")                      # 3 sent + 1 order received
        self.assertEqual(rows["p3"]["class"], "UNCLEAR")                       # traffic, but no deciding subject
        self.assertEqual(rows["p4"]["class"], "NOT A BUSINESS CONTACT")        # leaked only, no record, no mail
        self.assertEqual((rows["p5"]["class"], rows["p5"]["decided_by"]), ("VENDOR", ["2 purchase order(s) in the app"]))   # an app record decides alone
        self.assertEqual(rows["p6"]["class"], "UNCLEAR")                       # the owner's phone card with no email is never "not a contact"
        n = shr.numbers(list(rows.values()), True, True)
        self.assertEqual((n["CUSTOMER"], n["VENDOR"], n["BOTH"], n["NOT A BUSINESS CONTACT"], n["UNCLEAR"]), (1, 2, 0, 1, 2))
        self.assertEqual((n["decided_by_app_record"], n["decided_by_mail"]), (1, 2))

    def test_two_deciding_messages_are_not_enough_and_both_sides_make_both(self):
        self.assertEqual(shr.classify("owner", None, {"received": 2, "sent": 0, "they_sent_offer": 2})[0], "UNCLEAR")
        self.assertEqual(shr.classify("owner", {"sales_orders": 1}, {"received": 5, "sent": 0, "they_sent_offer": 3})[0], "BOTH")
        self.assertEqual(shr.classify("leaked_only", None, {"received": 1, "sent": 0})[0], "UNCLEAR")   # one message: not "0 either way"

    def test_the_run_writes_three_files_and_never_the_index(self):
        v = os.path.join(self.tmp, "view.json")
        json.dump(self.view, open(v, "w"))
        before = os.path.getmtime(self.db)
        self.assertEqual(shr.main(["--view", v, "--mail-index", self.db, "--out-dir", self.tmp]), 0)
        self.assertEqual(os.path.getmtime(self.db), before)
        text = open(os.path.join(self.tmp, "146-2-summary.md"), encoding="utf-8").read()
        self.assertLessEqual(len(text.splitlines()), 40)
        self.assertIn("Nothing is built until you answer.", text)
        self.assertNotIn("price list December", open(os.path.join(self.tmp, "146-2-sort-proposal.json"), encoding="utf-8").read())   # no subject text leaves the index



class DerivedCountry(unittest.TestCase):
    """ROUND 153.2, lead ruling: US state + ZIP printed with the address -> country "USA" as a derived value."""

    def state(self, **over):
        c = {"company_id": "c1", "kind": "state", "value": "NJ", "source_type": "own_site", "source_url": "https://example.com/contact", "evidence_file": "/tmp/x.txt",
             "score": 85, "decision": "applied", "reason": "the page is on the company's own domain", "place": {"city": "Somerset", "state": "NJ", "zip": "08873"}}
        return {**c, **over}

    def test_153_2_state_and_zip_give_usa_with_the_decision_of_the_state(self):
        got = run_engine.derive_country({"company_id": "c1"}, [self.state()])
        self.assertEqual([(c["kind"], c["value"], c["decision"], c["score"], c["derived"]) for c in got], [("country", "USA", "applied", 85, True)])
        self.assertTrue(got[0]["reason"].startswith("derived from the state and ZIP printed (NJ 08873)"))
        self.assertEqual(run_engine.derive_country({"company_id": "c1"}, [self.state(decision="queued", score=75)])[0]["decision"], "queued")

    def test_153_2_fills_a_blank_country_only(self):
        self.assertEqual(run_engine.derive_country({"company_id": "c1", "country": "Mexico"}, [self.state()]), [])
        printed = self.state(kind="country", value="United States")
        self.assertEqual(run_engine.derive_country({"company_id": "c1"}, [self.state(), printed]), [])          # the page prints a country: copied, not derived

    def test_153_2_nothing_is_derived_without_both_or_from_a_rejected_or_confirming_state(self):
        for bad in (self.state(place={"state": "NJ"}), self.state(place={"state": "NJ", "zip": "0887"}), self.state(decision="rejected"), self.state(confirms=True),
                    self.state(value="PR", place={"state": "PR", "zip": "00901"}), self.state(value="ON", place={"state": "ON", "zip": "12345"}),
                    self.state(kind="city", value="NJ")):
            self.assertEqual(run_engine.derive_country({"company_id": "c1"}, [bad]), [], bad)


if __name__ == "__main__":
    unittest.main()
