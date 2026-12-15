#!/usr/bin/env python3
"""final_status.py on a made-up work folder: the classes, the three states, what is missing, and the sources already tried."""
import csv, json, os, sys, tempfile, unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import final_status as fs  # noqa: E402

EXPORT = {"exported_at": "2026-01-01T00:00:00Z", "companies": [
    {"id": "c1", "name": "Vendor Fragrances Inc", "role": "vendor", "phone": "305 555 0100", "address": "1 Main St", "website": "https://vendor.example"},
    {"id": "c2", "name": "Shop Perfumes", "role": "customer", "phone": "", "address": "", "website": ""},
    {"id": "c3", "name": "Ana Lopez", "role": "customer", "phone": "956 555 0101"},
    {"id": "c4", "name": "Luis Perez", "role": None},
    {"id": "c5", "name": "zeta77", "role": None},
    {"id": "c6", "name": "Old Co", "merged_into_id": "c1"},
    {"id": "c7", "name": "Ana Staff", "role": None}],
    "people": [{"company_id": "c1", "name": "Mary Jones", "email": "mary@vendor.example"}, {"company_id": "c2", "name": "", "email": "shop@gmail.com"},
               {"company_id": "c3", "name": "Ana Lopez", "email": "ana@gmail.com"}, {"company_id": "c5", "name": "", "email": "zeta77@gmail.com"},
               {"company_id": "c7", "name": "Ana Staff", "email": "ana.staff@gmail.com", "phones": ["1"]}]}


def work(d):
    j = lambda n, v: json.dump(v, open(os.path.join(d, n), "w"))
    j("154-1-b01.json", [{"company_id": "c2", "queries": ['exasearch: "Shop Perfumes" perfume', "pagetext: https://shop.example"], "phone": [{"value": "x"}]},
                         {"company_id": "c4", "queries": ["not searched: person-style name"]}])
    j("154-1-b01.checked.json", [{"company_id": "c2", "phone": [{"value": "x"}]}])
    j("150-2.json", [{"company_id": "c2", "queries": ["owner mail: signature of shop@gmail.com"]}, {"company_id": "c2", "queries": ["owner mail: header of list.xlsx"]}])
    j("rg-attempts-001.json", {"attempts": [{"company_id": "c2", "method": "registry_blocked"}, {"company_id": "c5", "method": "exa_exact_email"}]})
    j("149-1p-attempts-001.json", {"attempts": [{"company_id": "c2", "method": "registry"}]})
    j("exa-done.json", ["c2"]); j("157-1-classes.json", [{"company_id": "c4", "queries": ["x"]}])
    os.makedirs(os.path.join(d, "evidence", "c4")); open(os.path.join(d, "evidence", "c4", "01-x.txt"), "w").write("URL: x\n")
    open(os.path.join(d, "li-c2.txt"), "w").write("x")
    j("151-1-senders.json", {"senders": [{"trade": True, "match": {"company_id": "c2"}}, {"trade": True, "match": {"company_id": "c1"}},
                                         {"trade": False, "match": {"company_id": "c5"}}, {"trade": True, "match": {"company_id": "c6"}},
                                         {"trade": True, "match": None}]})
    j("153-1-leaked-mail.json", [{"company_id": "c2", "email": "a@x"}, {"company_id": "c2", "email": "b@x"}, {"company_id": "c5", "email": "c@x"}])
    j("161-2-cards.json", [{"card_id": "k1", "company_id": "c5", "phone": "+1", "evidence": "c5/01-owner-mail.txt"},
                           {"card_id": "k2", "company_id": "c4", "phone": "+1"}])
    j("162-3-b01.json", [{"company_id": "c4", "queries": ["google place: Luis Perez"], "phone": [{"value": "y"}]},
                         {"company_id": "c5", "queries": ["google place: zeta77"], "phone": [{"value": "z"}]}])
    j("162-3-b01.checked.json", [{"company_id": "c5", "phone": [{"value": "z"}]}])


class FinalStatus(unittest.TestCase):
    def setUp(self):
        self.t = tempfile.TemporaryDirectory(); work(self.t.name)
        self.r = fs.build(EXPORT, self.t.name, staff={"ana.staff@gmail.com"}); self.by = {r["id"]: r for r in self.r["rows"]}

    def tearDown(self):
        self.t.cleanup()

    def test_classes_states_and_missing(self):
        got = {i: (r["class"], r["state"], r["missing"]) for i, r in self.by.items()}
        self.assertEqual(got["c1"], ("business own domain", "COMPLETE", []))
        self.assertEqual(got["c2"], ("business free mail", "INCOMPLETE", ["phone", "address", "website", "named person"]))
        self.assertEqual(got["c3"], ("individual", "COMPLETE AS A PERSON", []))
        self.assertEqual(got["c4"], ("individual", "INCOMPLETE", ["email", "phone"]))
        self.assertEqual(got["c5"][:2], ("undetermined", "INCOMPLETE"))
        self.assertEqual(got["c7"], ("own staff", "COMPLETE AS A PERSON", []))
        self.assertNotIn("c6", self.by, "a merged record is not live")
        s = self.r["summary"]
        self.assertEqual((s["live_records"], s["by_state"]), (6, {"COMPLETE": 1, "INCOMPLETE": 3, "COMPLETE AS A PERSON": 2}))

    def test_sources_tried_with_result_and_proof_file(self):
        t = self.by["c2"]["sources_tried"]
        for piece in ("own mail signatures: nothing [150-2.json]", "invoices / price lists: nothing [150-2.json]", "Exa name: found phone [154-1-b01.json]",
                      "Exa email: nothing [exa-done.json]", "LinkedIn: nothing [li-c2.txt]", "registry TX-NY-CT-CO: blocked by a robot check [rg-attempts-001.json]",
                      "DENUE: nothing [149-1p-attempts-001.json]", "own site saved pages: nothing [154-1-b01.json]"):
            self.assertIn(piece, t)
        self.assertEqual(self.by["c2"]["sources_not_tried"], "phone cards, Google listing")
        self.assertIn("own site saved pages: nothing [evidence/c4/ (1 pages)]", self.by["c4"]["sources_tried"])
        self.assertNotIn("Exa", self.by["c4"]["sources_tried"], "a row that says not searched is not a search; a classes file is not a result file")
        self.assertEqual(self.by["c1"]["sources_tried"], "", "sources are listed for incomplete records only")

    def test_trade_and_leaked_subsets(self):
        s = self.r["summary"]
        self.assertEqual(s["trade"].pop("by_profile_state"), {"READY": 1, "EMAIL, NO NAMED PERSON": 1, "EMAIL ONLY": 0, "NO EMAIL": 0})
        self.assertEqual(s["trade"], {"listed": 3, "live": 2, "not_live": 1, "by_state": {"COMPLETE": 1, "INCOMPLETE": 1},
                                      "by_class": {"business own domain": 1, "business free mail": 1}})
        self.assertEqual((s["leaked with mail"]["listed"], s["leaked with mail"]["live"]), (2, 2), "two mails of one company count once")
        self.assertEqual(s["leaked with mail"]["by_state"], {"INCOMPLETE": 2})
        self.assertTrue(self.by["c2"]["trade"] and self.by["c2"]["leaked_with_mail"]); self.assertFalse(self.by["c5"]["trade"])
        self.assertEqual(s["incomplete_by_class"], {"business free mail": 1, "individual": 1, "undetermined": 1})

    def test_cards_and_google_listing_count_only_with_proof(self):
        self.assertIn("phone cards: found phone [161-2-cards.json]", self.by["c5"]["sources_tried"], "a card whose number is printed in saved mail")
        self.assertIn("phone cards: nothing [161-2-cards.json]", self.by["c4"]["sources_tried"], "a card with no proof file is not a find")
        self.assertIn("Google listing: found phone [162-3-b01.json]", self.by["c5"]["sources_tried"])
        self.assertIn("Google listing: nothing [162-3-b01.json]", self.by["c4"]["sources_tried"], "a listing the checker did not accept is not a find")

    def test_csv_has_the_summary_on_top_and_one_row_per_record(self):
        p = os.path.join(self.t.name, "out.csv"); fs.write_csv(self.r, p)
        rows = list(csv.reader(open(p, encoding="utf-8-sig")))
        trade = next(r for r in rows if r[0].startswith("TRADE COMPANIES ("))
        self.assertEqual(trade[1:], ["listed 3", "live 2", "not in the live export 1", "COMPLETE: 1", "COMPLETE AS A PERSON: 0", "INCOMPLETE: 1"])
        self.assertTrue(any(r[0].startswith("LEAKED WITH MAIL") for r in rows))
        self.assertEqual(rows[1][1:], ["READY: 3", "EMAIL, NO NAMED PERSON: 2", "EMAIL ONLY: 0", "NO EMAIL: 1"])
        self.assertTrue(rows[1][0].startswith("BY PROFILE STATE"))
        by = next(r for r in rows if r[0].startswith("BY STATE"))
        self.assertEqual(by[1:], ["COMPLETE: 1", "COMPLETE AS A PERSON: 2", "INCOMPLETE: 3"])
        head = next(i for i, r in enumerate(rows) if r[:2] == ["id", "name"])
        self.assertEqual(len(rows) - head - 1, 6); self.assertEqual(rows[head + 1][2], "READY")

    def test_profile_states_owner_definition(self):
        self.assertEqual(fs.profile_state("Acme Inc", ["a@acme.test"], ["Mary Jones"]), ("READY", []))
        self.assertEqual(fs.profile_state("Acme Inc", ["a@acme.test"], ["", "x@acme.test"])[0], "EMAIL, NO NAMED PERSON")
        self.assertEqual(fs.profile_state("ana@gmail.com", ["ana@gmail.com"], ["Ana"])[0], "EMAIL ONLY")
        self.assertEqual(fs.profile_state("Acme Inc", [], ["Mary Jones"]), ("NO EMAIL", ["an email"]))
        got = {r["id"]: r["profile_state"] for r in self.r["rows"]}
        self.assertEqual(got, {"c1": "READY", "c2": "EMAIL, NO NAMED PERSON", "c3": "READY", "c4": "NO EMAIL", "c5": "EMAIL, NO NAMED PERSON", "c7": "READY"})
        self.assertEqual(self.r["summary"]["trade"]["by_profile_state"]["READY"], 1)

    def test_it_reads_only(self):
        src = open(fs.__file__).read()
        for word in ("requests", "urllib", "http.client", "subprocess", "socket", "psycopg"):
            self.assertNotIn("import " + word, src)


if __name__ == "__main__":
    unittest.main()
