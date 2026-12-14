#!/usr/bin/env python3
"""denue_cards.py — which numbers are tried, the phone-only match, the switchboard rule, the evidence copy, the company rows."""
import json, os, sys, tempfile, unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import denue_lane as dl  # noqa: E402
import denue_cards as dc  # noqa: E402

A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"


def rec(**over):
    r = {k: "" for k in dl.FIELDS}
    r.update({"ID": "1", "CLEE": "19039", "NOM_ESTAB": "TRACTO PARTES MARTINEZ", "RAZ_SOCIAL": "TRACTO PARTES MARTINEZ DEL NORTE SA DE CV",
              "NOMBRE_ACT": "Comercio al por mayor de partes y refacciones", "TIPO_VIAL": "CALLE", "NOM_VIAL": "PABLO A DE LA GARZA", "NUMERO_EXT": "1522",
              "TIPO_ASENT": "COLONIA", "NOMB_ASENT": "PABLO A DE LA GARZA", "COD_POSTAL": "64580", "ENTIDAD": "Nuevo León", "MUNICIPIO": "Monterrey",
              "LOCALIDAD": "Monterrey", "TELEFONO": "8183548477", "FECHA_ALTA": "2010-07"})
    r.update(over)
    return r


def hit(**over):
    return {"rec": rec(**over), "state_file": "19", "state": "19"}


class DenueCards(unittest.TestCase):
    def test_only_mexican_numbers_are_tried(self):
        self.assertEqual(dc.mx_number("+52 81 8354 8477"), {"last10": "8183548477", "no_country_code": False})
        self.assertEqual(dc.mx_number("+52 1 867 712 1234")["last10"], "8677121234")
        self.assertEqual(dc.mx_number("818-354-8477"), {"last10": "8183548477", "no_country_code": True})   # bare: flagged, the digits can be a US number
        for other in ("+1 (559) 636-0429", "+1 818 354 8477", "+34 600 000 000", "0044 20 7946 0000", "123-456-7890", "55 1234", "", None):
            self.assertIsNone(dc.mx_number(other), other)

    def test_cards_are_the_unassigned_phone_cards(self):
        view = [{"kind": "phone_card", "id": "1", "name": "Uno", "phones": ["+52 81 8354 8477", "+52 (81) 8354-8477", "+1 956 555 0100"], "company_id": None},
                {"kind": "phone_card", "id": "2", "name": "Dos", "phones": ["+52 55 5555 0000"], "company_id": A},      # assigned
                {"kind": "phone_card", "id": "3", "name": "Tres", "phones": ["+1 956 555 0100"], "company_id": None},     # no Mexican number
                {"kind": "person", "id": "4", "name": "Cuatro", "phones": ["+52 55 5555 0000"], "company_id": None}]
        got = dc.cards_of(view)
        self.assertEqual([(c["id"], [n["last10"] for n in c["numbers"]]) for c in got], [("1", ["8183548477"])])

    def test_one_several_none(self):
        self.assertEqual(dc.proposal("Quien sea", [])["outcome"], "none")
        p = dc.proposal("Sr Kaliman", [hit()])
        self.assertEqual((p["outcome"], p["pick"]), ("one", "1"))
        self.assertIn("card belongs to TRACTO PARTES MARTINEZ / TRACTO PARTES MARTINEZ DEL NORTE SA DE CV", p["proposal"])
        # a switchboard: the one that shares a word with the card name; else the lead decides
        many = [hit(ID="1", NOM_ESTAB="LIVERPOOL POLANCO", RAZ_SOCIAL="GRUPO X SA"), hit(ID="2", NOM_ESTAB="SUBURBIA CENTRO", RAZ_SOCIAL="GRUPO X SA")]
        p = dc.proposal("Compras Suburbia", many)
        self.assertEqual((p["outcome"], p["pick"]), ("several", "2"))
        p = dc.proposal("Juan", many)
        self.assertEqual((p["outcome"], p["pick"]), ("several", None))
        self.assertTrue(p["proposal"].startswith("several — lead decides (2 establishments print this number — all under the legal name GRUPO X SA"))
        # a word shared with two of them picks none
        self.assertIsNone(dc.proposal("Grupo", many)["pick"])
        # the same record twice is one establishment
        self.assertEqual(len(dc.establishments([hit(), hit()])), 1)

    def test_scan_matches_on_the_last_ten_digits_only(self):
        files = {"19": [rec(), rec(ID="2", TELEFONO="81 8354 8477 EXT 2"[:13]), rec(ID="3", TELEFONO="8112345678", NOM_ESTAB="TRACTO PARTES MARTINEZ"), rec(ID="4", TELEFONO="")]}
        log = []
        got = dc.scan({"8183548477"}, ["19"], reader=lambda code: iter(files[code]), log=log.append)
        self.assertEqual(sorted(h["rec"]["ID"] for h in got["hits"]["8183548477"]), ["1", "2"])   # the same name on another number is not a match
        self.assertEqual((got["records"], got["phones"]), (4, 2))
        self.assertEqual(list(got["hits"]), ["8183548477"])

    def test_card_rows_and_evidence(self):
        cards = dc.cards_of([{"kind": "phone_card", "id": "c1", "name": "Tracto Partes Martinez", "phones": ["+52 81 8354 8477", "+52 81 1111 2222"], "company_id": None}])
        with tempfile.TemporaryDirectory() as tmp:
            old, dl.EVID = dl.EVID, tmp
            try:
                rows = dc.card_rows(cards, {"8183548477": [hit()]}, save=lambda cid, d: dl.save_evidence(cid, d, tmp))
                first = rows[0]
                text = open(os.path.join(tmp, first["denue"][0]["evidence_file"])).read()
            finally:
                dl.EVID = old
        self.assertEqual([r["outcome"] for r in rows], ["one", "none"])
        self.assertTrue(first["denue"][0]["evidence_file"].startswith("card-c1/"))
        self.assertIn("TELEFONO: 8183548477", text)
        d = first["denue"][0]
        self.assertEqual((d["trade_name"], d["street"], d["colonia"], d["municipality"], d["state"], d["postal_code"], d["activity_group"]),
                         ("TRACTO PARTES MARTINEZ", "CALLE PABLO A DE LA GARZA 1522", "COLONIA PABLO A DE LA GARZA", "Monterrey", "Nuevo León", "64580", "wholesale"))
        self.assertTrue(first["card_name_shares_a_word"]); self.assertFalse(rows[1]["card_name_shares_a_word"]); self.assertEqual(rows[1]["denue"], [])

    def test_activity_groups(self):
        for text, g in (("Comercio al por menor de artículos de perfumería y cosméticos", "perfume / cosmetics"), ("Agencias aduanales", "customs broker / forwarding"),
                        ("Autotransporte foráneo de carga general", "transport"), ("Farmacias sin minisúper", "pharmacy"), ("Comercio al por menor de juguetes", "other retail"),
                        ("Estacionamientos y pensiones para vehículos automotores", "other services")):
            self.assertEqual(dc.group_of(text), g, text)

    def test_people_phones_of_mexican_companies_with_no_address(self):
        cos = [{"id": A, "name": "Tracto Partes Martinez", "country": "MX", "city": "Monterrey", "state": "N.L.", "address": None},
               {"id": "b", "name": "Con Direccion", "country": "MX", "address": "Calle 1"}, {"id": "c", "name": "Gringo", "country": "US", "address": None}]
        view = [{"kind": "person", "id": "p1", "name": "Ana", "phones": ["+52 81 8354 8477", "+1 956 555 0100"], "company_id": A},
                {"kind": "person", "id": "p2", "name": "Luis", "phones": ["+52 55 5555 0000"], "company_id": "b"}, {"kind": "person", "id": "p3", "name": "Bob", "phones": ["+52 55 5555 0000"], "company_id": "c"}]
        got = dc.people_of(view, cos)
        self.assertEqual([(c["id"], [p["last10"] for p in c["_people_phones"]]) for c in got], [(A, ["8183548477"])])

        class R:
            def one(self, fn, *a):
                return dl.cheap_key(a[0]) if fn == "nameKey" else False
        with tempfile.TemporaryDirectory() as tmp:
            old, dl.EVID = dl.EVID, tmp
            try:
                rows, cands = dc.company_rows(got, {"8183548477": [hit()]}, R())
                two, none = dc.company_rows(got, {"8183548477": [hit(ID="1", NOM_ESTAB="OTRO", RAZ_SOCIAL=""), hit(ID="2", NOM_ESTAB="OTRO MAS", RAZ_SOCIAL="")]}, R())
            finally:
                dl.EVID = old
        self.assertEqual((rows[0]["status"], rows[0]["key"], rows[0]["address"]["street"]), ("data", f"{A}:denue-people-phone", "CALLE PABLO A DE LA GARZA 1522"))
        self.assertIn("address", [c["kind"] for c in cands]); self.assertTrue(all(c["source_type"] == "registry" for c in cands))
        self.assertEqual((two[0]["status"], none), ("ambiguous", []))     # several records and none under the company's name: nothing proposed

    def test_the_job_sends_nothing_and_never_matches_on_a_name(self):
        src = open(dc.__file__).read()
        for word in ("requests.", "urllib", "psycopg", "DATABASE_URL", "subprocess"):
            self.assertNotIn(word, src)
        self.assertNotIn("nameKey", src)


if __name__ == "__main__":
    unittest.main()
