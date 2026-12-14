"""ROUND 166.2 — company_text / emails as the first two rules; made-up names and example domains."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import card_text_match as tm  # noqa: E402
from card_mail_search import name_words  # noqa: E402

BY_EMAIL = {"ana@gmail.com": "a"}
BY_DOMAIN = {"example-trading.example": "a"}


class Kind(unittest.TestCase):
    def test_own_prefixes_are_his_own_people_never_companies(self):
        self.assertEqual(tm.kind_of({"name": "Lety", "company_text": "Tpmx-Lety"}), "own")
        self.assertEqual(tm.kind_of({"name": "Miguele", "company_text": "Cannes-Miguele"}), "own")
        self.assertEqual(tm.kind_of({"name": "IH35-Dispatch Ana", "company_text": ""}), "own")

    def test_business_person_and_own_domain(self):
        self.assertEqual(tm.kind_of({"name": "Bob Roe", "company_text": "Roe Trading LLC", "emails": ["bob@roe.example"]}), "ct_own_domain")
        self.assertEqual(tm.kind_of({"name": "Bob Roe", "company_text": "Allfly SRL", "emails": ["x@gmail.com"]}), "ct_business")
        self.assertEqual(tm.kind_of({"name": "Bob Roe", "company_text": "Bob Roe"}), "ct_person")
        self.assertEqual(tm.kind_of({"name": "Bob Roe", "company_text": ""}), "no_company_text")


class Rules(unittest.TestCase):
    def test_rule_e_an_email_on_file_or_own_domain_names_one_company(self):
        self.assertEqual(tm.rule_e({"emails": ["Ana@gmail.com"]}, BY_EMAIL, BY_DOMAIN)[0], "a")
        self.assertEqual(tm.rule_e({"emails": ["new@example-trading.example"]}, BY_EMAIL, BY_DOMAIN)[0], "a")
        self.assertIsNone(tm.rule_e({"emails": ["zed@gmail.com"]}, BY_EMAIL, BY_DOMAIN))

    def test_rule_t_one_word_must_be_the_whole_name(self):
        names = {"p": "Perfume Price", "f": "Fraiche", "n": "Nandansons International, Inc."}
        by_name = {}
        for cid, n in names.items():
            by_name.setdefault(name_words(n), set()).add(cid)
        self.assertIsNone(tm.rule_t({"company_text": "Price"}, by_name, names))
        self.assertEqual(tm.rule_t({"company_text": "Fraiche"}, by_name, names)[0], "f")
        self.assertEqual(tm.rule_t({"company_text": "Nandansons International, Inc"}, by_name, names)[0], "n")


class Settle(unittest.TestCase):
    def test_a_sender_of_a_company_links_an_unknown_sender_creates_and_silence_is_no_trace(self):
        names_of = {name_words("Will Jose"): [("will@brand.example", "Will Jose")], name_words("Zed Roe"): [("zed@newco.example", "Zed Roe")]}
        dom = {"brand.example": "b"}
        own = {"owner.example"}
        self.assertEqual(tm.settle({"company_text": "Will Jose", "name": "Will Jose"}, "ct_person", names_of, {}, {}, dom, own)["how"], "link")
        self.assertEqual(tm.settle({"company_text": "Zed Roe", "name": "Zed Roe"}, "ct_person", names_of, {}, {}, dom, own)["how"], "create")
        self.assertEqual(tm.settle({"company_text": "Quiet Person", "name": "Quiet Person"}, "ct_person", names_of, {}, {}, dom, own)["how"], "none")

    def test_names_used_by_a_company_link_a_business_name(self):
        sc = {tm.full_words("Prestige Fragrances"): {"p"}}          # one distinctive word: keyed by the whole name, as main() builds it
        self.assertEqual(tm.settle({"company_text": "Prestige", "name": "Rao"}, "ct_business", {}, sc, {}, {}, set())["how"], "none")
        self.assertEqual(tm.settle({"company_text": "Prestige Fragrances", "name": "Rao"}, "ct_business", {}, sc, {}, {}, set())["company_id"], "p")


if __name__ == "__main__":
    unittest.main()
