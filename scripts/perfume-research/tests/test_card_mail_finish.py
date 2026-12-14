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


if __name__ == "__main__":
    unittest.main()
