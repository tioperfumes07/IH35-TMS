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
import body_name_email as bn  # noqa: E402
import project_after as pa  # noqa: E402

EXPORT = {"companies": [{"id": "a", "name": "Ruiz Trading LLC"}, {"id": "b", "name": "ana@gmail.com"}, {"id": "c", "name": "Shop Uno"}, {"id": "d", "name": "Dos Co"}],
          "people": [{"company_id": "b", "email": "ana@gmail.com", "name": None}, {"company_id": "c", "email": "x@uno.example", "name": None},
                     {"company_id": "d", "email": "y@dos.example", "name": "Eva Paz"}]}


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
        # ROUND 174.2 L2: never a name read off the address
        self.assertEqual(hn.person_name("ana.ruiz@gmail.com", ""), ("", ""))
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


class LiveStates(unittest.TestCase):
    def test_states_follow_final_status_and_judged_values_move_them(self):
        st = {k: v["state"] for k, v in he.live_states(EXPORT).items()}
        self.assertEqual(st, {"a": "NO EMAIL", "b": "EMAIL ONLY", "c": "EMAIL, NO NAMED PERSON", "d": "READY"})
        after = pa.apply(EXPORT, [{"company_id": "a", "email": [{"value": "info@ruiz.example"}]},
                                  {"company_id": "c", "people": [{"name": "Luis Uno", "email": "x@uno.example", "confidence": "possible: local part"}]},
                                  {"company_id": "b", "company_name_found": "Ana Beauty Store"}])
        st2 = {k: v["state"] for k, v in he.live_states(after).items()}
        self.assertEqual(st2, {"a": "EMAIL, NO NAMED PERSON", "b": "EMAIL, NO NAMED PERSON", "c": "READY", "d": "READY"})
        st3 = {k: v["state"] for k, v in he.live_states(pa.apply(EXPORT, [{"company_id": "c", "people": [{"name": "Luis Uno", "email": "x@uno.example", "confidence": "possible"}]}], True)).items()}
        self.assertEqual(st3["c"], "EMAIL, NO NAMED PERSON")                                   # --certain-only leaves "possible" out
        self.assertEqual(len(EXPORT["people"]), 3)                                             # the export itself is never changed


class Body(unittest.TestCase):
    def test_company_line_and_owner_refusal(self):
        self.assertTrue(bn.COMPANY_LINE.search("Ruiz Perfumes S.A. de C.V."))
        self.assertFalse(bn.COMPANY_LINE.search("Ana Ruiz"))
        self.assertTrue(bn.OWNER.search("TIO PERFUMES MEXICO"))
        self.assertEqual(bn.key("Ruiz  Trading, LLC"), "ruiz trading llc")
        self.assertTrue(bn.OWNER.search("jorges-perfumes@hotmail.com"))
        self.assertTrue(bn.WEAK_WORD.match("laredo") and bn.WEAK_WORD.match("big"))
        self.assertTrue(bn.MARKETING_HOST.match("email.neimanmarcus.com"))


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
