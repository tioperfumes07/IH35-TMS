#!/usr/bin/env python3
"""denue_lane.py — the Mexican list, the LADA table, the match rule, the evidence copy and the payload."""
import json, os, sys, tempfile, unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import denue_lane as dl  # noqa: E402

A, B = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"


class FakeRules:
    COMMON = {"perfume", "cosmetics"}

    def one(self, fn, *args):
        key = lambda v: dl.cheap_key(v)
        if fn == "nameKey":
            return key(args[0])
        if fn == "isCommonWordName":
            return key(args[0]) in self.COMMON
        if fn == "sameFieldValue":
            return bool(key(args[1])) and key(args[1]) == key(args[2])
        raise AssertionError(fn)


def rec(**over):
    r = {k: "" for k in dl.FIELDS}
    r.update({"ID": "1", "CLEE": "28027", "NOM_ESTAB": "PERFUMES DE PAULA", "RAZ_SOCIAL": "", "NOMBRE_ACT": "Comercio al por menor de artículos de perfumería y cosméticos",
              "TIPO_VIAL": "CALLE", "NOM_VIAL": "LAGO DE CHAPALA", "NUMERO_EXT": "120", "TIPO_ASENT": "COLONIA", "NOMB_ASENT": "FRANCISCO VILLA", "COD_POSTAL": "88284",
              "ENTIDAD": "Tamaulipas", "MUNICIPIO": "Nuevo Laredo", "LOCALIDAD": "Nuevo Laredo", "TELEFONO": "8677121234", "FECHA_ALTA": "2019-11"})
    r.update(over)
    return r


def hit(how, **over):
    return {"how": how, "rec": rec(**over), "state_file": "28"}


CO = {"id": A, "name": "Perfumes D' Paula", "city": "Nuevo Laredo", "state": "Tamps.", "phone": "867 712 1234", "other_phones": [], "emails": [], "address": None}


class DenueLane(unittest.TestCase):
    def test_lada_table_and_state_names(self):
        for phone, code in (("+52 867 712 1234", "28"), ("52 (33) 3613-0000", "14"), ("+52 55 5555 0000", "09"), ("+52 81 8340 0000", "19"),
                            ("664 685 0000", "02"), ("+52 631 312 0000", "26"), ("+52 998 884 0000", "23"), ("+52 656 611 0000", "08")):
            self.assertEqual(dl.state_of_phone(phone), code, phone)
        self.assertIsNone(dl.state_of_phone("+52 123 456 7890"))
        self.assertIsNone(dl.state_of_phone("12345"))
        for text, code in (("Tamps.", "28"), ("Tamaulipas", "28"), ("CDMX", "09"), ("B.C.", "02"), ("Jal.", "14"), ("Méx.", "15"), ("N.L.", "19"), ("Q.R.", "23"), ("Estado de Mexico", "15")):
            self.assertEqual(dl.state_of_text(text), code, text)
        self.assertIsNone(dl.state_of_text("CO"))
        self.assertTrue(all(v in dl.STATES for v in dl.LADA.values()))
        self.assertTrue(all(k.isdigit() and len(k) in (2, 3) for k in dl.LADA))

    def test_the_list_is_mexico_by_country_phone_or_mx_mail(self):
        rows = [{"id": "1", "name": "Uno", "country": "MX", "state": "Tamps."}, {"id": "2", "name": "Dos", "country": "US", "phone": "+52 33 3613 0000"},
                {"id": "3", "name": "Tres", "country": None, "emails": ["a@tres.com.mx"]}, {"id": "4", "name": "Cuatro", "country": "US", "phone": "(956) 555-0100"},
                {"id": "5", "name": "x@y.mx", "country": "MX"}, {"id": "6", "name": "Seis", "country": "Mexico", "archived_at": "2026-01-01"}]
        got = {c["id"]: (c["_state"], c["_state_from"], c["_why"]) for c in dl.select(rows)}
        self.assertEqual(got, {"1": ("28", "state on file", ["country"]), "2": ("14", "phone area code", ["phone"]), "3": (None, "unknown", ["email"])})

    def test_phone_email_or_name_and_municipality(self):
        r = FakeRules()
        self.assertEqual(dl.decide(CO, [hit("phone")], r)["key"], "phone")
        self.assertEqual(dl.decide({**CO, "phone": None}, [hit("email", TELEFONO="")], r)["key"], "email")
        self.assertEqual(dl.decide({**CO, "phone": None}, [hit("name", NOM_ESTAB="PERFUMES D PAULA")], r)["key"], "name+municipality")
        # the same name in another town, or in a class that sells no perfume, is not a match
        self.assertEqual(dl.decide({**CO, "city": "Reynosa"}, [hit("name", NOM_ESTAB="PERFUMES D PAULA")], r)["outcome"], "not_found")
        self.assertEqual(dl.decide(CO, [hit("name", NOM_ESTAB="PERFUMES D PAULA", NOMBRE_ACT="Consultorios dentales")], r)["outcome"], "not_found")
        # a common-word name never matches on the name
        self.assertEqual(dl.decide({**CO, "name": "Perfume"}, [hit("name", NOM_ESTAB="PERFUME")], r)["outcome"], "not_found")
        # a phone match is accepted in any class
        self.assertEqual(dl.decide(CO, [hit("phone", NOMBRE_ACT="Consultorios dentales")], r)["outcome"], "matched")

    def test_several_records_and_no_single_one_is_ambiguous(self):
        r = FakeRules()
        two = [hit("name", ID="1", NOM_ESTAB="PERFUMES D PAULA"), hit("name", ID="2", NOM_ESTAB="PERFUMES D PAULA", NOM_VIAL="OTRA")]
        d = dl.decide(CO, two, r)
        self.assertEqual((d["outcome"], d["ids"]), ("ambiguous", ["1", "2"]))
        # two records share the phone, one carries the name: that one
        d = dl.decide(CO, [hit("phone", ID="1", NOM_ESTAB="OTRO NEGOCIO"), hit("phone", ID="2", NOM_ESTAB="PERFUMES D PAULA")], r)
        self.assertEqual((d["outcome"], d["record"]["ID"], d["name_same"]), ("matched", "2", True))
        # the same record found twice is one record
        self.assertEqual(dl.decide(CO, [hit("phone"), hit("name")], r)["outcome"], "matched")

    def test_row_evidence_and_payload(self):
        r = FakeRules()
        d = dl.decide(CO, [hit("phone", RAZ_SOCIAL="PAULA PERFUMES SA DE CV", WWW="www.paula.mx")], r)
        with tempfile.TemporaryDirectory() as tmp:
            old, dl.EVID = dl.EVID, tmp
            try:
                ev = dl.save_evidence(A, d, tmp)
                text = open(ev).read()
                self.assertTrue(text.startswith("URL: https://www.inegi.org.mx/contenidos/masiva/denue/denue_28_csv.zip\nFETCHED: "))
                self.assertIn("CALLE LAGO DE CHAPALA", text); self.assertIn("TELEFONO: 8677121234", text)
                self.assertEqual(dl.save_evidence(A, d, tmp), ev)   # the same record is saved once
                row = dl.row_of(CO, d, os.path.relpath(ev, tmp))
                self.assertEqual(row["key"], f"{A}:denue")
                self.assertEqual(row["address"]["street"], "CALLE LAGO DE CHAPALA 120")
                self.assertEqual((row["address"]["city"], row["address"]["postal_code"]), ("Nuevo Laredo", "88284"))
                self.assertEqual(row["phone"], [{"value": "8677121234", "evidence_file": os.path.relpath(ev, tmp)}])
                self.assertEqual(row["company_name_found"], "PAULA PERFUMES SA DE CV")
                cands = dl.payload_of(CO, d, row, ev, r)
            finally:
                dl.EVID = old
        kinds = {c["kind"]: c for c in cands}
        self.assertEqual(sorted(kinds), ["address", "company_name", "website"])      # city and state are on file; the phone is the phone on file
        self.assertTrue(all(c["source_type"] == "registry" and c["decision"] == "queued" and c["found_by"] == "cc1" for c in cands))
        self.assertIn("never a rename", kinds["company_name"]["reason"])
        self.assertEqual(kinds["address"]["value"], "CALLE LAGO DE CHAPALA 120, COLONIA FRANCISCO VILLA, 88284 Nuevo Laredo, Tamaulipas")

    def test_a_phone_match_under_another_name_is_held_and_a_boulevard_is_a_note(self):
        r = FakeRules()
        d = dl.decide({**CO, "name": "Bye bye vello"}, [hit("phone", NOM_ESTAB="CONSULTORIOS DENTALES", TIPO_VIAL="BOULEVARD", NOM_VIAL="LUIS DONALDO COLOSIO")], r)
        self.assertFalse(d["name_same"])
        with tempfile.TemporaryDirectory() as tmp:
            old, dl.EVID = dl.EVID, tmp
            try:
                ev = dl.save_evidence(B, d, tmp)
                row = dl.row_of({**CO, "id": B, "name": "Bye bye vello"}, d, os.path.relpath(ev, tmp))
                cands = dl.payload_of({**CO, "id": B, "name": "Bye bye vello"}, d, row, ev, r)
            finally:
                dl.EVID = old
        self.assertTrue(row["name_differs"]); self.assertNotIn("address", row); self.assertNotIn("company_name_found", row)
        self.assertTrue(any(n["field"] == "address" and n["value"].startswith("BOULEVARD LUIS") for n in row["notes"]))
        self.assertTrue(cands and all(c["reason"].startswith("HOLD — ") for c in cands))
        self.assertNotIn("company_name", [c["kind"] for c in cands])

    def test_an_address_already_on_file_is_not_proposed_again(self):
        self.assertTrue(dl.same_address("Lago de Chapala 120, Francisco Villa, 88284 Nuevo Laredo", rec()))
        self.assertFalse(dl.same_address("Av. Reforma 3934, Nuevo Laredo", rec()))
        self.assertFalse(dl.same_address(None, rec()))

    def test_a_download_that_is_not_a_zip_is_blocked_once(self):
        src = open(dl.__file__).read()
        self.assertIn("zipfile.is_zipfile(path)", src)
        self.assertIn('if code in blocked or', src)
        for word in ("requests.post", "psycopg", "DATABASE_URL", "captcha_solver"):
            self.assertNotIn(word, src)


if __name__ == "__main__":
    unittest.main()
