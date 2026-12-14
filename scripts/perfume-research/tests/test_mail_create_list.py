#!/usr/bin/env python3
"""mail_create_list.py — perfume / own / not perfume / undetermined from subjects and the mail domain, and the import record."""
import os, sys, unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import mail_create_list as mc  # noqa: E402


class CreateList(unittest.TestCase):
    def test_sides(self):
        for email, names, subjects, side in (
                ("sales@abcbeauty.example", ["ABC Beauty"], ["Special offer list"], "perfume"),
                ("ana@gmail.com", ["Ana"], ["Re: VERSACE OFFER"], "perfume"),
                ("x@vendor.example", [], ["Introducing GOOD Parfum - US"], "perfume"),
                ("perfumesplus@sbcglobal.net", ["Sam"], ["offer"], "perfume"),
                ("a@tioperfumes.com", ["Ana"], ["pedido"], "own"), ("euroluxvallejo@gmail.com", ["Eurolux Vallejo"], ["PEDIDO"], "own"),
                ("q@solo-trucking.example", ["Quotes"], ["Re: URGENTE COTIZAR PHYSICAL DAMAGE"], "not_perfume"),
                ("m@lender.example", ["Offers"], ["TIO PERFUMES - Approved Offers", "loan offer"], "not_perfume"),     # the owner's name in a lender's subject
                ("x@sat.gob.mx", [], ["presentación de tus declaraciones"], "not_perfume"),
                ("v@fair.example", ["World Exhibition"], ["Your Company Pre-registration"], "not_perfume"),
                ("m@carnes.example", ["Al"], ["RE: USA - PEDIDO: 110998    CAJA: 10636", "cotizacion embarques"], "not_perfume"),
                ("juan@hotmail.com", ["Juan"], ["pedido de juan", "favor de cotizar y apartar existencia"], "undetermined"),
                ("b@store.example", ["Bea"], ["RE: PRESENTACION", "Cotizacion Tio Perfumes 3"], "undetermined")):                 # only the owner's company name says perfume
            self.assertEqual(mc.verdict(email, names, subjects)["side"], side, email)
        self.assertEqual(mc.verdict("n@x.example", ["News"], ["hello"], bulk_list=True)["side"], "not_perfume")

    def test_named_staff_is_own_not_a_counterpart(self):
        subj = ["Cotizacion perfumes Dior"]
        self.assertNotEqual(mc.verdict("someone@gmail.example", ["Someone"], subj, named_staff=set())["side"], "own")
        self.assertEqual(mc.verdict("someone@gmail.example", ["Someone"], subj, named_staff={"someone@gmail.example"})["side"], "own")

    def test_names_and_record(self):
        self.assertEqual(mc.split_name(["Gonzalez, Fernando"], "f@mx.estee.com"), ("Gonzalez, Fernando", "Estee"))
        self.assertEqual(mc.split_name(["Climax Beauty Group"], "climaxbeautygroup@gmail.com"), (None, "Climax Beauty Group"))
        self.assertEqual(mc.split_name(["Sam"], "perfumesplus@sbcglobal.net"), ("Sam", "perfumesplus"))
        self.assertEqual(mc.split_name([], "ana@gmail.com"), (None, None))
        r = {"email": "sales@abcbeauty.example", "domain": "abcbeauty.example", "free_mail": False, "role_signal": "vendor", "messages": 3, "first": "2021-04-20", "last": "2022-01-02",
             "sample_subjects": ["Special Offer List"], "received_by": ["jpm@shop.example"]}
        rec = mc.record(r, None, "ABC Beauty")
        self.assertEqual((rec["company"]["name"], rec["company"]["domain"], rec["company"]["role"], rec["company"]["source"]), ("ABC Beauty", "abcbeauty.example", "vendor", "Mailbox subjects 151.1b"))
        self.assertEqual((rec["people"][0]["email"], rec["people"][0]["email_count"], rec["origins"][0]["how"]), ("sales@abcbeauty.example", 3, "email received"))
        self.assertIsNone(mc.record({**r, "role_signal": "unclear"}, "Ana", None)["company"]["role"])
        self.assertTrue(mc.probable_customer({"free_mail": True, "by_class": {"order_to_us": 2}}))
        self.assertFalse(mc.probable_customer({"free_mail": False, "by_class": {"order_to_us": 2}}))

    def test_it_sends_nothing(self):
        src = open(mc.__file__).read()
        for word in ("requests.", "urllib", "psycopg", "DATABASE_URL", "subprocess", "smtplib"):
            self.assertNotIn(word, src)


if __name__ == "__main__":
    unittest.main()
