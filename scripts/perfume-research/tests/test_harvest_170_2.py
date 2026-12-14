"""ROUND 170.2 — email harvest + person / business names; made-up names and example domains."""
import json
import os
import sys
import tempfile
import unittest

HERE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, HERE)
import check_evidence as judge  # noqa: E402
import harvest_emails as he  # noqa: E402
import harvest_names as hn  # noqa: E402


class Emails(unittest.TestCase):
    def test_a_platform_page_is_never_the_company_site(self):
        for h in ("facebook.com", "m.facebook.com", "instagram.com", "linktr.ee", "shop.myshopify.com"):
            self.assertTrue(he.PLATFORM.search(h), h)
        self.assertFalse(he.PLATFORM.search("examplebeauty.com"))

    def test_usable_refuses_own_bulk_and_daemons(self):
        own = {"owner.example"}
        self.assertTrue(he.usable("ana@shop.example", own))
        self.assertFalse(he.usable("ana@owner.example", own))
        self.assertFalse(he.usable("mdaemon@company.mail", own))
        self.assertFalse(he.usable("noreply@shop.example", own))
        self.assertFalse(he.usable("logo@2x.png", own))

    def test_own_domain_addresses_come_first_and_each_once(self):
        found = [{"value": "x@gmail.com", "rank": 1}, {"value": "info@shop.example", "rank": 4}, {"value": "x@gmail.com", "rank": 2}]
        self.assertEqual([x["value"] for x in he.pick(found, "shop.example")], ["info@shop.example", "x@gmail.com"])


class Names(unittest.TestCase):
    def test_display_name_then_local_part_never_a_box_or_a_business_word(self):
        self.assertEqual(hn.person_name("w@brand.example", "Jose, Will"), ("Will Jose", "display"))
        self.assertEqual(hn.person_name("ana.ruiz@gmail.com", ""), ("Ana Ruiz", "local part"))
        self.assertEqual(hn.person_name("info@shop.example", ""), ("", ""))
        self.assertEqual(hn.person_name("fragranza.company@gmail.com", ""), ("", ""))
        self.assertEqual(hn.person_name("grandlux.cancun@gmail.com", ""), ("", ""))
        self.assertEqual(hn.person_name("sc.lee@co.example", ""), ("", ""))          # 2-letter parts are initials, not a name
        self.assertEqual(hn.person_name("lakshmi@co.example", "Lakshmi"), ("Lakshmi", "first name only"))
        self.assertEqual(hn.person_name("ventas@co.example", "Ventas"), ("", ""))

    def test_business_name_from_the_signature_or_a_company_word_only(self):
        self.assertEqual(hn.business_name("Ana Ruiz", "Ruiz Trading LLC"), ("Ruiz Trading LLC", "signature company line"))
        self.assertEqual(hn.business_name("Ruiz Imports Inc", ""), ("Ruiz Imports Inc", "display name with a company word"))
        self.assertEqual(hn.business_name("Ana Ruiz", ""), ("", ""))
        self.assertEqual(hn.business_name("", "ruiz.example"), ("", ""))


class JudgeEmail(unittest.TestCase):
    def test_an_email_passes_only_when_it_is_in_its_evidence_file(self):
        with tempfile.TemporaryDirectory() as root:
            os.makedirs(os.path.join(root, "c1"))
            open(os.path.join(root, "c1", "01.txt"), "w").write("URL: owner-mail\nFETCHED: x\n\nFrom: Ana <ana@shop.example>\n")
            old = judge.ROOT
            judge.ROOT = root
            try:
                keep, fails = judge.check({"company_id": "c1", "email": [{"value": "ana@shop.example", "evidence_file": "c1/01.txt"},
                                                                          {"value": "bob@shop.example", "evidence_file": "c1/01.txt"}]})
            finally:
                judge.ROOT = old
        self.assertEqual([e["value"] for e in keep["email"]], ["ana@shop.example"])
        self.assertEqual(len(fails), 1)


if __name__ == "__main__":
    unittest.main()
