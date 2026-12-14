"""ROUND 164.2 — unlinked cards searched in all the mail. 555-01xx numbers and made-up names."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import card_mail_search as cs  # noqa: E402

CARD = lambda i, name, phone: {"card_id": i, "card": name, "phone": phone, "all_phones": [phone], "class": "B", "where": "US area 732 (NJ)"}


class Index(unittest.TestCase):
    def test_an_address_on_file_or_a_domain_of_exactly_one_live_company_names_the_company(self):
        records = [{"id": "a", "name": "Example Trading", "website": "https://www.example-trading.com/"}, {"id": "b", "name": "B One", "website": "shared.example"},
                   {"id": "c", "name": "B Two", "website": "shared.example"}, {"id": "x", "name": "Gone", "archived_at": "2026-01-01", "website": "gone.example"}]
        by_email, by_domain = cs.company_index(records, [{"email": "Rita@gmail.com", "company_id": "a"}], {"companies": [{"company_id": "x", "emails": ["old@gone.example"]}]})
        self.assertEqual(cs.company_of("rita@gmail.com", by_email, by_domain), "a")
        self.assertEqual(cs.company_of("new.person@example-trading.com", by_email, by_domain), "a")
        self.assertIsNone(cs.company_of("other@gmail.com", by_email, by_domain))          # a free-mail domain is never a company's
        self.assertIsNone(cs.company_of("z@shared.example", by_email, by_domain))         # two companies share it
        self.assertIsNone(cs.company_of("old@gone.example", by_email, by_domain))         # archived


class Decide(unittest.TestCase):
    def run_it(self, cards, found=None, names=None):
        return cs.decide(cards, found or {}, {1: "ana@example-trading.com", 2: "bob@new-vendor.example", 3: "x@owner.example", 4: "noreply@mailer.example", 5: "c@third.example"},
                         names or {}, {"ana@example-trading.com": "a", "c@third.example": "t"}, {}, {"a": "Example Trading", "t": "Third Co"}, {"owner.example"},
                         signs_as=lambda e: "New Vendor LLC" if e.startswith("bob") else "")

    def test_number_in_mail_of_a_company_in_the_app_is_rule_5_and_of_an_unknown_sender_is_a_create_row(self):
        out = self.run_it([CARD("1", "Ana", "7325550101"), CARD("2", "Bob taller", "7325550102"), CARD("3", "Nobody", "7325550103")],
                          {"7325550101": [(1, "2026-01-05", "Cell 732 555 0101")], "7325550102": [(2, "2026-01-06", "Tel 732-555-0102")]})
        self.assertEqual([(r["card_id"], r["company_id"], r["rule"], r["by"]) for r in out["linked"]], [("1", "a", 5, "number")])
        row = out["create"][0]
        self.assertEqual((row["card_id"], row["company"], row["company_from"], row["email"], row["phone"], row["found_by"]), ("2", "New Vendor LLC", "their signature", "bob@new-vendor.example", "7325550102", "number"))
        self.assertEqual([r["card_id"] for r in out["nothing"]], ["3"])

    def test_full_name_equal_to_a_senders_display_name_links_and_the_owners_or_bulk_senders_never_count(self):
        names = {cs.name_words("Ana Example"): [("ana@example-trading.com", "Ana Example")]}
        out = self.run_it([CARD("1", "Ana Example", "7325550101"), CARD("2", "Ana", "7325550102"), CARD("3", "X", "7325550103"), CARD("4", "Y", "7325550104")],
                          {"7325550103": [(3, "2026-01-05", "732 555 0103")], "7325550104": [(4, "2026-01-05", "732 555 0104")]}, names)
        self.assertEqual([(r["card_id"], r["by"]) for r in out["linked"]], [("1", "name")])
        self.assertEqual((out["create"], out["numbers"]["not_in_mail"]), ([], 3))

    def test_senders_of_two_companies_link_to_neither(self):
        out = self.run_it([CARD("1", "Z", "7325550101")], {"7325550101": [(1, "2026-01-05", "l"), (5, "2026-01-06", "l")]})
        self.assertEqual((out["linked"], out["numbers"]["senders_of_two_companies"]), ([], 1))
        self.assertIn("two different companies", out["nothing"][0]["note"])


class Rule2(unittest.TestCase):
    def test_a_surname_word_or_a_person_named_record_is_dropped(self):
        rows = [{"company_id": "p", "why": 'card name carries "example", a word'}, {"company_id": "q", "why": 'card name carries "ruizco", a word'}, {"company_id": "r", "why": 'card name carries "acme", a word'}]
        kept, dropped = cs.rule2_kept(rows, {"example", "rita", "ruiz"}, {"p": {"example", "trading"}, "q": {"rita", "ruiz"}, "r": {"acme", "lux"}})
        self.assertEqual(([r["company_id"] for r in kept], [r["company_id"] for r in dropped]), (["r"], ["p", "q"]))


class Shared(unittest.TestCase):
    def test_a_number_two_companies_print_is_listed_with_what_they_share_on_file(self):
        rec = {"a": {"name": "A Co", "address": "1 Example St", "phone": "7325550199"}, "t": {"name": "T Co", "address": "1 example st", "phone": "7325550199"}}
        out = cs.shared_numbers([CARD("1", "Z", "7325550101")], {"7325550101": [(1, "2026-01-05", "l"), (5, "2026-01-06", "l")]},
                                {1: "ana@example-trading.com", 5: "c@third.example"}, {"ana@example-trading.com": "a", "c@third.example": "t"}, {}, rec,
                                {"companies": [{"company_id": "a", "names_used": ["Hari Example"]}, {"company_id": "t", "names_used": ["Hari Example", "Other One"]}]}, set())
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["shared_on_file"], ["same street address on file", "same phone on file", "a sender with the same full name writes for each of them"])


if __name__ == "__main__":
    unittest.main()
