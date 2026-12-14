#!/usr/bin/env python3
"""ROUND 145.3 — registry_lane.py: who is on the list, when a registry record is the company's, what is proposed."""
import json, os, sys, tempfile, unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import registry_lane as rl  # noqa: E402

A, B = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
REC = {"taxpayerId": "32051968447", "name": "NEOPEL LLC", "mailingAddressStreet": "13507 AUBURN OAKS", "mailingAddressCity": "SAN ANTONIO", "mailingAddressState": "TX",
       "mailingAddressZip": "78247", "rightToTransactTX": "ACTIVE", "sosRegistrationStatus": "ACTIVE", "effectiveSosRegistrationDate": "09/11/2013", "sosFileNumber": "0801850197",
       "registeredAgentName": "JOHN AGENT", "officerInfo": [{"AGNT_NM": "MARIA E REYNA", "AGNT_TITL_TX": "OWNER"}, {"AGNT_NM": "MARIA E REYNA", "AGNT_TITL_TX": "OWNER"}],
       "_evidence": f"{A}/02-comptroller.texas.gov.txt", "_url": "https://comptroller.texas.gov/data-search/franchise-tax/32051968447"}
CO = {"id": A, "name": "Neopel LLC", "city": "San Antonio", "state": "TX", "country": "US", "address": None, "named_people_count": 0, "_state": "TX"}
HIT = {"name": "NEOPEL LLC", "taxpayerId": "32051968447"}


def fake_rules(ops):
    out = []
    for op in ops:
        v = op["args"][0]
        out.append((v in ("Best", "The Store")) if op["fn"] == "isCommonWordName" else ({"country": "US", "region": "TX"} if str(v or "").startswith("(210)") else {}))
    return out


class RegistryLane(unittest.TestCase):
    def test_legal_name_key(self):
        self.assertEqual(rl.legal_key("Neopel, L.L.C."), rl.legal_key("NEOPEL LLC"))
        self.assertEqual(rl.legal_key("Caswell Massey Co. Ltd. (8th avenue)"), "CASWELL MASSEY CO")
        self.assertEqual(rl.legal_key("Rosa Perfumes Inc."), "ROSA PERFUMES")
        self.assertNotEqual(rl.legal_key("Rosa Perfumes"), rl.legal_key("Rosa Perfumes Outlet"))
        self.assertEqual(rl.search_name("Angie's Gifts & Perfumes, LLC (Laredo)"), "angie's gifts & perfumes")
        self.assertEqual(rl.search_name("Neopel L.L.C."), "neopel")

    def test_the_list(self):
        base = {"country": "US", "state": "TX", "address": None, "named_people_count": 0}
        cos = [{**base, "id": "1", "name": "Rosa Perfumes"}, {**base, "id": "2", "name": "info@rosa.test", "name_is_email": True}, {**base, "id": "3", "name": "Best"},
               {**base, "id": "4", "name": "Done Co", "address": "1 Main St", "named_people_count": 2}, {**base, "id": "5", "name": "No Person Co", "address": "1 Main St"},
               {"id": "6", "name": "Area Code Co", "country": None, "state": None, "phone": "(210) 555-0100", "address": None, "named_people_count": 0},
               {**base, "id": "7", "name": "Mexico Co", "country": "MX"}, {**base, "id": "8", "name": "Florida Co", "state": "Florida"}]
        todo, left = rl.select(cos, rules=fake_rules)
        self.assertEqual({c["id"]: (c["_state"], c["_state_from"]) for c in todo},
                         {"1": ("TX", "state on file"), "5": ("TX", "state on file"), "6": ("TX", "phone area code"), "8": ("FL", "state on file")})
        self.assertEqual(left, {"name is an email": 1, "common-word name": 1, "has an address and a named person": 1})

    def test_a_record_is_the_companys_only_with_the_name_and_a_key(self):
        d = {HIT["taxpayerId"]: REC}
        self.assertEqual(rl.decide_tx(CO, [HIT], d, [])["outcome"], "matched")
        self.assertEqual(rl.decide_tx({**CO, "city": "Dallas"}, [HIT], d, [])["outcome"], "name_only")
        self.assertEqual(rl.decide_tx({**CO, "city": "Dallas"}, [HIT], d, ["Maria E Reyna"]), {"outcome": "matched", "key": "officer MARIA E REYNA is a person on file", "record": REC})
        other = {"name": "NEOPEL LLC", "taxpayerId": "999"}
        two = {**d, "999": {**REC, "taxpayerId": "999", "mailingAddressCity": "HOUSTON"}}
        self.assertEqual(rl.decide_tx({**CO, "city": "Dallas"}, [HIT, other], two, [])["outcome"], "ambiguous")
        self.assertEqual(rl.decide_tx(CO, [HIT, other], two, [])["outcome"], "matched")          # two names, one agrees on the city
        self.assertEqual(rl.decide_tx(CO, [HIT, other], {**d, "999": {**REC, "taxpayerId": "999"}}, [])["outcome"], "ambiguous")
        self.assertEqual(rl.decide_tx(CO, [], {}, [])["outcome"], "not_found")
        self.assertEqual(rl.decide_tx(CO, [HIT], {HIT["taxpayerId"]: {**REC, "rightToTransactTX": "FRANCHISE TAX ENDED"}}, [])["outcome"], "inactive")

    def test_blocked_pages(self):
        self.assertIn("robot check", rl.blocked_reason("FL", "Just a moment...\nPerforming security verification\n" + "x" * 300))
        self.assertIn("robot check", rl.blocked_reason("CA", '{"description" : "This request was blocked by our security service"}'))
        self.assertIn("empty", rl.blocked_reason("NY", ""))
        self.assertIn("form", rl.blocked_reason("NJ", "Business Name Search " * 40))
        self.assertIsNone(rl.blocked_reason("TX", '{"success":true,"data":[],"count":0}'))
        self.assertIsNotNone(rl.blocked_reason("TX", "Service unavailable"))

    def run_with(self, pages):
        calls = []
        def reader(cid, url):
            calls.append(url)
            return (f"{cid}/{len(calls):02d}.txt", pages(url))
        with tempfile.TemporaryDirectory() as tmp:
            old, rl.STATE_DIR = rl.STATE_DIR, tmp
            try:
                todo = [CO, {**CO, "id": B, "name": "Other Perfumes Inc", "city": "Laredo"}]
                state = todo[0]["_state"]
                rl.run_state(state, todo, {}, reader=reader, sleep=lambda s: None, log=lambda *_: None)
                return todo, json.load(open(os.path.join(tmp, f"{state}.json"))), calls
            finally:
                rl.STATE_DIR = old

    def test_run_texas_then_rows_and_payload(self):
        def pages(url):
            if "name=neopel" in url:
                return json.dumps({"success": True, "data": [HIT], "count": 1})
            if url.endswith("/32051968447"):
                return json.dumps({"success": True, "data": {k: v for k, v in REC.items() if not k.startswith("_")}})
            return json.dumps({"success": True, "data": [], "count": 0})
        todo, res, calls = self.run_with(pages)
        self.assertEqual([res[A]["outcome"], res[B]["outcome"]], ["matched", "not_found"])
        self.assertEqual(len(calls), 3)   # search, detail, search
        row = rl.row_of(todo[0], res[A])
        self.assertEqual(row["address"], {"street": "13507 AUBURN OAKS", "city": "SAN ANTONIO", "state": "TX", "zip": "78247", "evidence_file": f"{A}/02.txt", "looks_residential": False, "kind": "mailing address"})
        self.assertEqual([(p["name"], p["title"]) for p in row["people"]], [("MARIA E REYNA", "OWNER")])   # once; the registered agent (JOHN AGENT) is not a contact
        self.assertNotIn("JOHN AGENT", json.dumps(row.get("people")))
        self.assertIsNone(rl.row_of(todo[1], res[B]))
        cands, atts = rl.payload(todo, res)
        self.assertEqual(sorted((c["kind"], c["value"]) for c in cands), [("address", "13507 AUBURN OAKS, SAN ANTONIO, TX 78247"), ("person_name", "MARIA E REYNA"), ("person_title", "MARIA E REYNA — OWNER")])
        self.assertTrue(all(c["decision"] == "queued" and c["source_type"] == "registry" and c["evidence_file"] for c in cands))   # city and state are on file: not proposed
        self.assertEqual([(a["method"], a["result_count"]) for a in atts], [("registry", 3), ("registry", 0)])
        other = rl.payload([{**todo[0], "address": "8534 Little Port St, San Antonio"}, todo[1]], res)[0]   # a different address on file: queued with both
        self.assertIn("on file 8534 Little Port St", next(c["reason"] for c in other if c["kind"] == "address"))
        self.assertEqual([c["kind"] for c in rl.payload([{**todo[0], "address": "13507 Auburn Oaks Dr"}, todo[1]], res)[0]], ["person_name", "person_title"])
        num = rl.numbers(todo, res)
        self.assertEqual((num["per_state"]["TX"], num["addresses_proposed"], num["people_proposed"]), ({"tried": 2, "matched": 1, "not_found": 1}, 1, 1))

    def test_an_inactive_record_is_a_fact_and_proposes_nothing(self):
        def pages(url):
            if "name=" in url:
                return json.dumps({"success": True, "data": [HIT] if "neopel" in url else []})
            return json.dumps({"success": True, "data": {**{k: v for k, v in REC.items() if not k.startswith("_")}, "sosRegistrationStatus": "FORFEITED EXISTENCE"}})
        todo, res, _ = self.run_with(pages)
        row = rl.row_of(todo[0], res[A])
        self.assertEqual((row["status"], "address" in row, "people" in row), ("registry_inactive", False, False))
        self.assertEqual(rl.payload(todo, res)[0], [])
        self.assertEqual(rl.numbers(todo, res)["inactive"][0]["status"], "ACTIVE / FORFEITED EXISTENCE")

    def test_a_blocked_registry_is_asked_once_and_counts_for_no_method(self):
        todo, res, calls = self.run_with(lambda url: "Just a moment...\nPerforming security verification")
        self.assertEqual(len(calls), 1)
        self.assertEqual([res[A]["outcome"], res[B]["outcome"], res[B]["asked"]], ["blocked", "blocked", False])
        self.assertEqual({a["method"] for a in rl.payload(todo, res)[1]}, {"registry_blocked"})

    # ROUND 146.1 — Arizona and the small states.
    def test_open_data_registry_matches_on_name_and_city_and_keeps_the_agent_out(self):
        ct = json.dumps([{"name": "VILLAGE COIFFURES, LLC", "status": "Active", "accountnumber": "1002825", "billingstreet": "3 KLARIDES VILLAGE DR", "billingcity": "SEYMOUR",
                          "billingstate": "CT", "billingpostalcode": "06483", "business_email_address": "x@example.com"},
                         {"name": "VILLAGE COIFFURES OF DERBY LLC", "status": "Active", "billingstreet": "1 MAIN ST", "billingcity": "DERBY"}])
        company = {"id": A, "name": "Village Coiffures, LLC", "city": "Seymour", "state": "CT", "emails": [], "_state": "CT"}
        with tempfile.TemporaryDirectory() as tmp:
            old, rl.STATE_DIR = rl.STATE_DIR, tmp
            try:
                rl.run_state("CT", [company], {}, reader=lambda cid, url: (f"{cid}/01.txt", ct), sleep=lambda s: None, log=lambda *_: None)
                r = json.load(open(os.path.join(tmp, "CT.json")))[A]
            finally:
                rl.STATE_DIR = old
        self.assertEqual((r["outcome"], r["listed"], r["key"]), ("matched", 2, "the registry city is the city on file"))
        self.assertIn("VILLAGE%20COIFFURES%25", r["query"])
        row = rl.row_of(company, r)
        self.assertEqual(row["address"], {"street": "3 KLARIDES VILLAGE DR", "city": "SEYMOUR", "state": "CT", "zip": "06483", "evidence_file": f"{A}/01.txt", "looks_residential": True, "kind": "mailing address"})
        self.assertNotIn("people", row)   # an open-data record carries only its registered agent, and an agent is never a contact
        co = rl.open_record("CO", {"entityname": "MOD Consulting LLC", "entitystatus": "Good Standing", "principaladdress1": "1227 E 30th Ave", "principalcity": "Denver",
                                   "agentfirstname": "AMANDA", "agentlastname": "POND"}, "e.txt", "u")
        self.assertEqual(co["officerInfo"], [])
        self.assertEqual(rl.decide_open({"city": "Boulder", "emails": []}, [co])["outcome"], "name_only")
        self.assertEqual(rl.decide_open({"city": "Denver", "emails": []}, [co, co])["outcome"], "ambiguous")
        self.assertEqual(rl.decide_open({"city": "Denver", "emails": []}, [{**co, "rightToTransactTX": "DELINQUENT"}])["outcome"], "inactive")
        self.assertEqual(rl.decide_open({"city": "Denver", "emails": []}, [])["outcome"], "not_found")
        self.assertIsNone(rl.blocked_reason("CT", "[]"))

    def test_a_search_form_and_a_refusal_are_blocked(self):
        self.assertIn("form", rl.blocked_reason("AZ", "Business Search Business Name Starts With Contains Exact Match " * 8))
        self.assertIn("robot check", rl.blocked_reason("MA", "Request unsuccessful. Incapsula incident ID: 1"))
        self.assertIn("robot check", rl.blocked_reason("NM", "403 Forbidden Microsoft-Azure-Application-Gateway/v2"))
        self.assertIn("empty", rl.blocked_reason("MD", ""))
        self.assertIsNotNone(rl.blocked_reason("CT", "Service unavailable " * 20))

    def test_residential_flag_is_a_flag_not_a_refusal(self):
        self.assertTrue(rl.looks_residential("31774 N Shire Ct"))
        self.assertTrue(rl.looks_residential("3 Cobblewood Dr"))
        self.assertFalse(rl.looks_residential("930 W Southern Ave Ste 3"))
        self.assertFalse(rl.looks_residential("1090 S Gilbert Rd # 106-174"))
        self.assertFalse(rl.looks_residential("5870 E Broadway Blvd"))

    def test_new_york_open_data_record(self):
        ny = {"dos_id": "1", "current_entity_name": "ROSA PERFUMES INC.", "initial_dos_filing_date": "2008-10-22T00:00:00.000", "dos_process_name": "ROSA PERFUMES INC.",
              "dos_process_address_1": "10 SUNNY HILL COURT", "dos_process_city": "BROOKLYN", "dos_process_state": "NY", "dos_process_zip": "11201",
              "chairman_name": "ANA ROSA", "registered_agent_name": "C T CORPORATION SYSTEM", "registered_agent_address_1": "28 LIBERTY ST.",
              "location_address_1": "28 LIBERTY ST.", "location_city": "NEW YORK", "location_state": "NY", "location_zip": "10005"}
        d = rl.open_record("NY", ny, "e.txt", "u")     # the location is the agent service's office: the company's own process address is used
        self.assertEqual((d["mailingAddressStreet"], d["mailingAddressCity"], d["_address_kind"]), ("10 SUNNY HILL COURT", "BROOKLYN", "address for service of process, in the company's name"))
        self.assertEqual(d["officerInfo"], [{"AGNT_NM": "ANA ROSA", "AGNT_TITL_TX": "Chairman"}])
        co = {"id": A, "name": "Rosa Perfumes", "city": "Brooklyn", "emails": []}
        self.assertEqual(rl.decide_open(co, [d])["outcome"], "matched")
        self.assertEqual(rl.decide_open({**co, "city": "New York"}, [d])["outcome"], "name_only")    # the agent's city is not a key
        held = rl.open_record("NY", {**ny, "dos_process_name": "C T CORPORATION SYSTEM", "chairman_name": "C T CORPORATION SYSTEM"}, "e.txt", "u")
        self.assertEqual((held["mailingAddressStreet"], held["officerInfo"]), ("", []))               # an agent service: no address, no contact
        own = rl.open_record("NY", {**ny, "registered_agent_name": None, "registered_agent_address_1": None}, "e.txt", "u")
        self.assertEqual((own["mailingAddressStreet"], own["_address_kind"]), ("28 LIBERTY ST.", "location"))
        row = rl.row_of(co, {"outcome": "matched", "key": "k", "record": d, "query": "q", "urls": ["u"], "registry": "r", "at": "t"})
        self.assertEqual((row["address"]["kind"], row["people"][0]["title"]), ("address for service of process, in the company's name", "Chairman"))

    def test_new_york_reads_the_open_data_set_only_when_asked(self):
        before, was_open = rl.REGISTRIES["NY"], "NY" in rl.OPEN_DATA
        try:
            self.assertIn("apps.dos.ny.gov", before[1]); self.assertFalse(was_open)
            rl.use_open_data("NY")
            self.assertIn("data.ny.gov/resource/n9v6-gdp6.json", rl.REGISTRIES["NY"][1]); self.assertIn("NY", rl.OPEN_DATA)
            self.assertIsNone(rl.blocked_reason("NY", "[]"))
        finally:
            rl.REGISTRIES["NY"] = before; rl.OPEN_DATA.discard("NY")

    def test_the_lane_sends_nothing(self):
        src = open(rl.__file__).read()
        for word in ("urllib.request", "import requests", "http.client", "Coo" + "kie", "Authorization", "captcha_solve"):
            self.assertNotIn(word, src)


if __name__ == "__main__":
    unittest.main()
