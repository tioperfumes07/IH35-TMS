"""ROUND 161.2 — phone cards classed by the phone and linked. 555-01xx numbers and made-up names."""
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import card_geography as cg  # noqa: E402

STATE = {"305": "FL", "732": "NJ", "956": "TX", "212": "NY"}.get


class Place(unittest.TestCase):
    def test_class_comes_from_the_country_code_area_code_or_lada(self):
        cls = lambda p: cg.place_of(p, STATE)["class"]
        self.assertEqual([cls(p) for p in ("+86 150 5555 0100", "+971 4 555 0100", "+44 20 5555 0100", "+1 (416) 555-0100")], ["A", "A", "A", "A"])
        self.assertEqual([cls(p) for p in ("+1 (305) 555-0100", "732-555-0100", "(212) 555 0100")], ["B", "B", "B"])
        self.assertEqual([cls(p) for p in ("+52 33 5555 0100", "+52 1 81 5555 0100", "3355550100", "+525555550100")], ["C", "C", "C", "C"])
        self.assertEqual([cls(p) for p in ("+1 (956) 555-0100", "+52 867 555 0100", "+1 (867) 555-0100", "8675550100")], ["D", "D", "D", "D"])
        self.assertIsNone(cls("555-0100"))
        self.assertEqual(cg.place_of("+52 33 5555 0100", STATE)["where"], "+52 lada 33 (Guadalajara)")

    def test_agreement_needs_the_same_country_and_in_the_us_the_same_state(self):
        fl = cg.place_of("+1 305 555 0100", STATE)
        self.assertTrue(cg.agrees(fl, {"country": "US", "region": "FL"}))
        self.assertFalse(cg.agrees(fl, {"country": "US", "region": "NJ"}))
        self.assertFalse(cg.agrees(fl, {"country": "US", "region": None}))
        self.assertTrue(cg.agrees(cg.place_of("+52 33 5555 0100", STATE), {"country": "MX", "region": None}))
        self.assertFalse(cg.agrees(cg.place_of("555", STATE), {"country": None}))


class Excerpt(unittest.TestCase):
    def test_the_saved_line_always_holds_the_number_and_never_a_whole_long_line(self):
        line = "x" * 500 + " Tel 732 555 0103 " + "y" * 500
        got = cg.excerpt(line, 505, 517)
        self.assertIn("732 555 0103", got)
        self.assertLessEqual(len(got), 160)


class Run(unittest.TestCase):
    def setUp(self):
        self.companies = [{"id": "nj", "name": "Example Trading", "record": {}}, {"id": "mx", "name": "Otra Casa", "record": {}}, {"id": "fl", "name": "Third Co", "record": {}}]
        self.places = {"nj": {"country": "US", "region": "NJ"}, "mx": {"country": "MX", "region": None}, "fl": {"country": "US", "region": "FL"}}

    def ask(self, ops):
        return [({"country": "US", "region": STATE(o["args"][0][2:5])} if STATE(o["args"][0][2:5]) else None) if o["fn"] == "placeOfPhone" else self.places[self.companies[i - self.n]["id"]]
                for i, o in enumerate(ops)]

    def test_rules_1_to_4_in_order_and_class_d_is_never_linked(self):
        cards = [{"id": "1", "name": "Example-Ana", "phones": ["7325550101"]}, {"id": "2", "name": "Example taller", "phones": ["7325550102"]},
                 {"id": "3", "name": "Somebody", "phones": ["7325550103"]}, {"id": "4", "name": "Rita Example Ruiz casa", "phones": ["+52 33 5555 0104"]},
                 {"id": "5", "name": "Example-Ana", "phones": ["9565550105"]}, {"id": "6", "name": "Nobody Known", "phones": ["3055550106"]}]
        tier = [{"card_id": "1", "tier": 1, "company_id": "nj", "why": "word + person"}, {"card_id": "2", "tier": 2, "company_id": "nj", "why": "word only: queued"},
                {"card_id": "5", "tier": 1, "company_id": "nj", "why": "word + person"}]
        printed = {"7325550103": [("fl", "a@third.example", "2026-01-05", "Tel 732 555 0103")]}
        senders = {"companies": [{"company_id": "mx", "names_used": ["Rita Example Ruiz", "Rita"]}]}
        self.n = 4
        with tempfile.TemporaryDirectory() as ev:
            out = cg.run(cards, self.companies, senders, tier, printed, {frozenset(cg.words("Nobody Known"))}, ev, ask=self.ask)
        self.assertEqual([(r["card_id"], r["company_id"], r["rule"]) for r in out["linked"]], [("1", "nj", 1), ("2", "nj", 2), ("3", "fl", 3), ("4", "mx", 4)])
        self.assertTrue(out["linked"][2]["evidence"].endswith(".txt"))
        self.assertEqual([(r["card_id"], r["class"], r["name_in_mail"]) for r in out["unlinked"]], [("6", "B", True)])
        self.assertEqual(out["counts"]["D"], {"cards": 1})

    def test_tier_2_without_a_matching_place_and_a_number_two_companies_print_stay_unlinked(self):
        cards = [{"id": "2", "name": "Example taller", "phones": ["3055550102"]}, {"id": "3", "name": "Somebody", "phones": ["7325550103"]}]
        tier = [{"card_id": "2", "tier": 2, "company_id": "nj", "why": "word only: queued"}]
        printed = {"7325550103": [("fl", "a@x.example", "2026-01-05", "l"), ("mx", "b@y.example", "2026-01-06", "l")]}
        self.n = 2
        with tempfile.TemporaryDirectory() as ev:
            out = cg.run(cards, self.companies, {}, tier, printed, set(), ev, ask=self.ask)
        self.assertEqual((out["linked"], len(out["unlinked"]), out["counts"]["B"]["number_printed_by_two_companies"]), ([], 2, 1))


if __name__ == "__main__":
    unittest.main()
