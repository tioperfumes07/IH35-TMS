import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import email_directory_lane as L  # noqa: E402


class LaneTest(unittest.TestCase):
    def test_a_name_read_off_the_address_is_never_taken(self):
        self.assertTrue(L.from_the_address("Contabilidad Perfumeria", "contabilidad.perfumeria@gmail.com"))
        self.assertTrue(L.from_the_address("Administracion", "administracion@hotmail.com"))
        self.assertFalse(L.from_the_address("Fragancias del Norte S.A. de C.V.", "contabilidad.perfumeria@gmail.com"))
        text = "Listado\nContabilidad Perfumeria\ncontabilidad.perfumeria@gmail.com"
        self.assertIsNone(L.judge(text, "contabilidad.perfumeria@gmail.com")["company_name"])

    def test_names_only_from_a_page_holding_the_exact_address(self):
        text = "Members\nFragancias del Norte S.A. de C.V.\nContacto: Maria Lopez\nEmail: fdn.ventas@gmail.com\nTel 81 1234 5678"
        v = L.judge(text, "fdn.ventas@gmail.com")
        self.assertEqual((v["company_name"], v["person_name"]), ("Fragancias del Norte S.A. de C.V.", "Maria Lopez"))
        self.assertIn("fdn.ventas@gmail.com", v["matched_text"])
        self.assertFalse(L.judge(text.replace("fdn.ventas", "fdn.venta"), "fdn.ventas@gmail.com")["has_address"])

    def test_targets_are_free_mail_names_with_no_signal(self):
        ex = {"companies": [{"id": "1", "name": "a.b@gmail.com"}, {"id": "2", "name": "x@acme.com"},
                            {"id": "3", "name": "c@yahoo.com", "website": "c.com"}, {"id": "4", "name": "Acme"}]}
        self.assertEqual([t["company_id"] for t in L.targets(ex, 0)], ["1"])

    def test_people_search_and_email_finders_are_refused(self):
        self.assertTrue(L.refused("https://www.spokeo.com/x"))
        self.assertTrue(L.refused("https://www.signalhire.com/companies/x"))
        self.assertFalse(L.refused("https://www.tradeindia.com/x"))

    def test_one_address_end_to_end_without_network(self):
        class R:
            def __init__(self, out): self.returncode, self.stdout, self.stderr = 0, out, ""
        runner = lambda *a, **k: R("URL: https://dir.example/a\nTITLE: t\nTEXT: x\n---\nURL: https://www.spokeo.com/b\n---\n")
        reader = lambda u, addr: "Perfumes Laredo LLC\nEmail: pl123@gmail.com"
        r = L.one({"company_id": "c", "address": "pl123@gmail.com"}, 5, runner, reader)
        self.assertEqual((r["searches"], r["pages_read"], r["company_name"], r["verified_hit"]), (2, 1, "Perfumes Laredo LLC", True))


if __name__ == "__main__":
    unittest.main()
