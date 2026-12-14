"""ROUND 164.2 finish — output shapes and the perfume/trade filter. 555-01xx numbers and made-up names."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import card_mail_finish as cf  # noqa: E402

LINK = lambda i, company, sender: {"card_id": i, "card": "Ana Ruiz", "phone": "+1 732-555-0101", "class": "B", "where": "US area 732 (NJ)",
                                   "company_id": "c" + i, "company": company, "rule": 5, "by": "number", "sender": sender, "evidence": "line"}
CREATE = lambda i, company, email, person="Bob Stone", where="+52 (MX)": {"card_id": i, "card": person, "phone": "+52 55 5555 0102", "class": "C", "where": where,
                                                                          "company": company, "person": person, "email": email, "found_by": "number",
                                                                          "evidence_line": "Tel 55 5555 0102", "company_from": "their signature"}


class Side(unittest.TestCase):
    def test_trucking_bank_lawyer_and_own_staff_are_left_out_and_a_perfume_name_is_never_flagged(self):
        self.assertEqual(cf.side("Transportes del Norte", "a@tdn.example")[0], "not_perfume")
        self.assertEqual(cf.side("", "a@banorte.com")[0], "not_perfume")
        self.assertEqual(cf.side("Ruiz Abogados", "a@gmail.com")[0], "not_perfume")
        self.assertEqual(cf.side("Example Co", "x@gmail.com", "Ernesto Santillana")[0], "own")
        self.assertEqual(cf.side("Perfume Logistics Inc", "a@pl.example")[0], "perfume")
        self.assertEqual(cf.side("TIO PERFUMES MÉXICO S.A DE C.V", "x@gmail.com")[0], "own")
        self.assertEqual(cf.side("", "eric@allianz-trade.com")[0], "not_perfume")
        self.assertEqual(cf.side("Example Trading", "a@example-trading.example")[0], "perfume")


class Finish(unittest.TestCase):
    def test_links_keep_the_board_shape_and_non_trade_links_are_listed_not_linked(self):
        out = cf.finish([LINK("1", "Example Trading", "ana@example-trading.example"), LINK("2", "Freight Express", "ana@freightx.example")], [], [])
        self.assertEqual([c["card_id"] for c in out["cards"]], ["1"])
        self.assertEqual(set(out["cards"][0]) >= {"card_id", "card", "phone", "class", "company_id", "company", "rule", "evidence"}, True)
        self.assertEqual(out["not_perfume"][0]["card_id"], "2")

    def test_creates_group_by_signed_name_in_import_shape_with_cards_to_assign_and_free_mail_without_a_name_is_held(self):
        out = cf.finish([], [CREATE("1", "New Vendor LLC", "bob@nv.example"), CREATE("2", "new vendor llc", "eva@nv.example", "Eva Paz"),
                             CREATE("3", "", "zed@gmail.com", "Zed Roe"), CREATE("4", "Banco Ejemplo", "q@be.example")], [])
        recs = out["create"]["records"]
        self.assertEqual(len(recs), 1)
        self.assertEqual(recs[0]["company"], {"name": "New Vendor LLC", "source": "Master Database", "country": "MX"})
        self.assertEqual(recs[0]["people"], [{"name": "Bob Stone", "email": "bob@nv.example"}, {"name": "Eva Paz", "email": "eva@nv.example"}])
        self.assertEqual(out["create"]["assign_after_create"][0]["card_ids"], ["1", "2"])
        self.assertEqual([r["card_id"] for r in out["no_company"]], ["3"])
        self.assertEqual([r["card_id"] for r in out["not_perfume"]], ["4"])

    def test_with_subjects_a_create_needs_a_perfume_signal_and_a_trucker_is_left_out_and_silence_is_held(self):
        rows = [CREATE("1", "Intertrade Europe", "laura@intertrade.example"), CREATE("2", "Exo", "a@exo.example"), CREATE("3", "Quiet Co", "q@quiet.example")]
        subs = {"laura@intertrade.example": ["Offer: Versace EDT testers"], "a@exo.example": ["Carta porte caja seca 53"], "q@quiet.example": ["hello"]}
        out = cf.finish([], rows, [], subs)
        self.assertEqual([r["company"]["name"] for r in out["create"]["records"]], ["Intertrade Europe"])
        self.assertEqual([r["card_id"] for r in out["not_perfume"]], ["2"])
        self.assertEqual([r["card_id"] for r in out["held"]], ["3"])

    def test_country_is_read_from_the_phone(self):
        self.assertEqual(cf.country_of({"where": "+52 lada 81 (Monterrey)"}), "MX")
        self.assertEqual(cf.country_of({"where": "US area 516 (NY)"}), "US")
        self.assertEqual(cf.country_of({"where": "+54 (AR)"}), "AR")
        self.assertEqual(cf.country_of({"country": "+39 (IT)"}), "IT")

    def test_the_owner_known_group_is_marked_on_a_shared_number(self):
        shared = [{"card_id": "9", "companies": [{"company": "RS Trading"}, {"company": "Liberty Perfumes Inc."}, {"company": "Seven Star Dist Inc."}]}, {"card_id": "8", "companies": [{"company": "A"}, {"company": "B"}]}]
        out = cf.finish([], [], shared)
        self.assertIn("Harish Rajwani", out["shared"][0]["owner_known_group"])
        self.assertIsNone(out["shared"][1]["owner_known_group"])

    def test_initials_of_another_company_are_read_as_one_company(self):
        out = cf.finish([], [], [{"card_id": "7", "companies": [{"company_id": "p", "company": "PBG LLC"}, {"company_id": "q", "company": "Prestige Beauty Group"}]}])
        self.assertTrue(any("initials" in n for n in out["shared"][0]["readings"]))


class Rebuild(unittest.TestCase):
    EXPORT = {"companies": [{"id": "d1", "name": "Danhera", "domain": "danhera.example", "website": "danhera.example"}], "people": [{"company_id": "d1", "email": "x@danhera.example"}]}

    def test_never_a_domain_name_and_nothing_created_twice(self):
        raw = [CREATE("1", "danhera.example", "x@danhera.example", "Ana Staff", "+39 (IT)") | {"card": "Ana Staff"},
               CREATE("2", "uermi.example", "p@uermi.example", "Uermi Pp", "+39 (IT)") | {"card": "Uermi Pp", "company_from": "their own mail domain"},
               CREATE("3", "nocard.example", "z@nocard.example", "Zed Roe", "+39 (IT)") | {"card": "Zed Roe", "company_from": "their own mail domain"}]
        cards = {"1": {"name": "Ana Staff", "company_text": "Danhera"}, "2": {"name": "Uermi Pp", "company_text": "Uermi"}, "3": {"name": "Zed Roe", "company_text": ""}}
        out = cf.rebuild_create(raw, {"1", "2", "3"}, cards, self.EXPORT)
        self.assertEqual([r["company"]["name"] for r in out["records"]], ["Uermi"])
        self.assertEqual(out["records"][0]["company"]["domain"], "uermi.example")
        self.assertEqual(out["records"][0]["company"]["website"], "uermi.example")
        self.assertEqual([x["company_id"] for x in out["already_in_app"]], ["d1"])
        self.assertEqual([x["card_id"] for x in out["held"]], ["3"])       # a person's display name and a domain are never a company name

    def test_name_order_card_text_then_display_then_signature(self):
        self.assertEqual(cf.company_name_for({"company_text": "Lord Milano"}, "Lord", "Lord Srl")[1], "card company_text")
        self.assertEqual(cf.company_name_for({}, "Lord Distribution", "")[1], "sender display name")
        self.assertEqual(cf.company_name_for({}, "Sabrina Vincent", "JBZ Cosmetics Inc")[0], "JBZ Cosmetics Inc")
        self.assertEqual(cf.company_name_for({}, "Sabrina Vincent", "jbz.example")[1], "none")


class SisterPairs(unittest.TestCase):
    def test_pairs_carry_evidence_and_a_verdict(self):
        rows = [{"card_id": "9", "card": "Harish", "number": "+1 201-555-0101", "shared_on_file": [], "readings": [],
                 "owner_known_group": "owner said: RS Trading and Liberty Perfumes share Harish Rajwani",
                 "companies": [{"company_id": "a", "company": "RS Trading", "printed_in": [{"sender": "h@rs.example", "date": "2025-01-01", "line": "201-555-0101"}]},
                               {"company_id": "b", "company": "Liberty Perfumes Inc.", "printed_in": []}, {"company_id": "c", "company": "Seven Star Dist Inc.", "printed_in": []}]},
                {"card_id": "8", "number": "+1 516-555-0102", "shared_on_file": ["same phone on file"], "readings": [], "owner_known_group": None,
                 "companies": [{"company_id": "x", "company": "X Co"}, {"company_id": "y", "company": "Y Co"}]}]
        out = cf.sister_pairs(rows)
        self.assertEqual(len(out), 4)                                     # 3 companies -> 3 pairs, plus 1
        looks = {(p["a_name"], p["b_name"]): p["looks_like"] for p in out}
        self.assertEqual(looks[("RS Trading", "Liberty Perfumes Inc.")], "same_owner")
        self.assertEqual(looks[("RS Trading", "Seven Star Dist Inc.")], "unclear")
        self.assertEqual(looks[("X Co", "Y Co")], "same_group")
        self.assertIn("RS Trading: h@rs.example", out[0]["evidence"])


if __name__ == "__main__":
    unittest.main()
