import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import mail_fill_extractor as X  # noqa: E402


class FakeApi:
    def __init__(self):
        self.calls = []

    def call(self, method, path, body=None):
        self.calls.append((method, path, body))
        if path.endswith("/research/candidates"):
            return {"inserted": len(body["candidates"]), "duplicates": 0}
        if "/engine/queued" in path:
            return {"rows": [{"id": "c1", "kind": "phone", "value": "+1 305 555 0100"}, {"id": "c2", "kind": "website", "value": "other.com"}]}
        return {"wrote": True, "decision": "applied"}


class ExtractorTest(unittest.TestCase):
    def test_a_value_not_printed_in_its_evidence_is_dropped(self):
        r = X.quoted_record({"emails": ["a@acme.com"], "company_id": "x", "how": "Email signature", "phone": "+1 305 555 0100",
                             "website": "acme.com", "evidence": 'a@acme.com signature: "Tel +1 305 555 0100"'})
        self.assertEqual(r.get("phone"), "+1 305 555 0100")
        self.assertNotIn("website", r)

    def test_an_address_block_rides_only_with_its_street(self):
        r = X.quoted_record({"emails": ["a@acme.com"], "company_id": "x", "how": "Email invoice", "address": "9 Elm St", "city": "Miami",
                             "evidence": 'letterhead: "Miami, FL"'})
        self.assertNotIn("address", r)
        self.assertNotIn("city", r)

    def test_a_signature_number_is_the_company_line_only_when_printed_as_one(self):
        self.assertTrue(X.office_line("Phone: +52 55 4164 6774 x7841", "+52 55 4164 6774"))
        self.assertTrue(X.office_line("Tel: 0552396055 | Mobile: +393351312073", "0552396055"))
        for line, p in (("Cel +5491132977852", "+5491132977852"), ("Direct: +1 (302) 607-2130", "+1 (302) 607-2130"), ("+852-6067-9440", "+852-6067-9440"),
                        ("WhatsApp: +1 305 555 0100", "+1 305 555 0100"), ("P. 248-480-9870 M. 248-480-9870", "248-480-9870"), ("Tel 81 1290 4594 cEL", "81 1290 4594")):
            self.assertFalse(X.office_line(line, p), line)

    def test_a_footer_link_is_not_the_company_site(self):
        self.assertFalse(X.own_site("search2.quickbooksonline.com", "vpborderfreight@gmail.com", "VP Border Freight"))
        self.assertTrue(X.own_site("lfedistributioninc.com", "info@lfedistributioninc.com", "x"))
        self.assertTrue(X.own_site("lovenmour.co.il", "jc9999jc@gmail.com", "Love N Mour"))
        self.assertFalse(X.own_site("acme.com", "a@other.com", "Acme"))

    def test_the_index_is_copied_and_the_copy_never_lands_under_library_mail(self):
        with tempfile.TemporaryDirectory() as live, tempfile.TemporaryDirectory() as dest:
            for n in X.INDEX_FILES:
                open(os.path.join(live, n), "w").write(n)
            copy = X.copy_index(live, dest)
            self.assertTrue(copy.startswith(os.path.realpath(dest)) or copy.startswith(dest))
            self.assertNotEqual(os.path.realpath(copy), os.path.realpath(os.path.join(live, X.INDEX_FILES[0])))
            self.assertEqual(open(copy).read(), X.INDEX_FILES[0])
        with self.assertRaises(SystemExit):
            X.copy_index("/nonexistent", os.path.expanduser("~/Library/Mail"))

    def test_targets_leave_an_email_of_two_companies_alone(self):
        ex = {"companies": [{"id": "1", "name": "A", "phone": None, "address": "x", "website": "a.com"}, {"id": "2", "name": "B", "phone": "1", "address": "y", "website": None}],
              "people": [{"company_id": "1", "email": "both@x.com"}, {"company_id": "2", "email": "both@x.com"}, {"company_id": "1", "email": "jpm@tioperfumes.com"}]}
        cos, owners = X.targets(ex, lambda e: "tioperfumes" in e)
        self.assertEqual(len(owners["both@x.com"]), 2)
        self.assertNotIn("jpm@tioperfumes.com", owners)
        self.assertEqual({c["id"]: c["missing"] for c in cos}, {"1": ["phone"], "2": ["website"]})

    def test_delivery_sends_candidates_then_fills_only_the_values_it_read(self):
        api = FakeApi()
        recs = [{"emails": ["a@acme.com"], "company_id": "co1", "how": "Email signature", "phone": "+1 305 555 0100", "evidence": '"Tel +1 305 555 0100"', "occurred_on": "2026-01-02"}]
        t = X.deliver(api, recs, "2026-12-16T00:00:00Z", log=lambda m: None)
        cands = api.calls[0][2]["candidates"]
        self.assertEqual([(c["kind"], c["source_type"], c["found_by"], c["decision"]) for c in cands], [("phone", "owner_mail", "engine", "queued")])
        self.assertIn("Tel +1 305 555 0100", cands[0]["reason"])
        fills = [b for m, p, b in api.calls if p.endswith("/fill-blank")]
        self.assertEqual(fills, [{"candidate_id": "c1"}])   # the website row of another source is not touched
        self.assertEqual((t["filled_phone"], t["companies_filled"]), (1, 1))


class ScaleTest(unittest.TestCase):
    def test_a_sender_maps_to_one_company_by_address_or_by_its_own_domain_only(self):
        import mail_fill_scale as S
        ex = {"companies": [{"id": "1", "name": "Acme", "domain": "acme.com", "phone": None, "address": None, "website": "acme.com"},
                            {"id": "2", "name": "Beta", "domain": None, "phone": None, "address": "x", "website": None},
                            {"id": "3", "name": "Gamma", "domain": "shared.com", "phone": None, "address": None, "website": None},
                            {"id": "4", "name": "Delta", "domain": "shared.com", "phone": None, "address": None, "website": None}],
              "people": [{"company_id": "1", "email": "ana@acme.com"}, {"company_id": "2", "email": "beta.owner@gmail.com"},
                         {"company_id": "3", "email": "g@shared.com"}, {"company_id": "4", "email": "d@shared.com"}]}
        by_email, by_domain, gap, n = S.sender_map(ex, lambda e: False)
        self.assertEqual(by_domain.get("acme.com"), "1")          # a colleague at acme.com writes for Acme
        self.assertNotIn("gmail.com", by_domain)                 # a free-mail domain is never a company
        self.assertNotIn("shared.com", by_domain)                # a domain of two companies is ambiguous: left alone
        self.assertEqual(by_email.get("beta.owner@gmail.com"), "2")
        self.assertGreaterEqual(n["ambiguous_domains"], 1)


    def test_a_name_only_company_is_reached_through_the_domain_that_prints_its_whole_name_and_only_alone(self):
        import mail_fill_scale as S
        ex = {"companies": [{"id": "h", "name": "H&A Foreign Trade Services LLC"}, {"id": "b", "name": "Brenda Hernandez"},
                            {"id": "v", "name": "Van Caem Klerks (Prestige Supply)"}, {"id": "g", "name": "Galaxy Connection LLC"},
                            {"id": "p1", "name": "Premier Fragance LLC"}, {"id": "p2", "name": "Premier Fragance S.A. de C.V."},
                            {"id": "i", "name": "ISA SOLUTIONS LLC"}, {"id": "f", "name": "Perfume"}],
              "people": []}
        doms = ["haforeigntradeservices.com", "mundi.io", "prestigesupply.net", "galaxy.com", "premierfragance.com", "gmail.com",
                "visasolutions.com", "elixirperfumery.com"]
        _, by_domain, gap, n = S.sender_map(ex, lambda e: False, doms)
        self.assertEqual(by_domain.get("haforeigntradeservices.com"), "h")
        self.assertEqual(by_domain.get("prestigesupply.net"), "v")       # the trade name in brackets is a name too
        self.assertNotIn("galaxy.com", by_domain)                         # the domain must print the WHOLE name, not a piece
        self.assertNotIn("premierfragance.com", by_domain)                # two companies fit: ambiguous, left alone
        self.assertNotIn("gmail.com", by_domain)
        self.assertNotIn("visasolutions.com", by_domain)                  # the name inside another word is not the company
        self.assertNotIn("elixirperfumery.com", by_domain)                # a one-word name is a common word
        self.assertEqual(set(gap), {"h", "b", "v", "g", "p1", "p2", "i", "f"})     # a name-only company is a gap company
        _, _, only_gap, _ = S.sender_map(ex, lambda e: False, doms, {"h"})
        self.assertEqual(set(only_gap), {"h"})


class AddressStateTest(unittest.TestCase):
    """ROUND 179.10: a state printed "Ca", "ca" or "California" lost the city, the state and the ZIP in every lane."""

    def test_the_real_l_and_d_signature_keeps_its_city_state_and_zip(self):
        sig = ["Jane Roe", "L&D Distributors Inc/ A&P Company Inc.", "998 Wall St.", "Los Angeles, Ca 90015", "Cell: (213) 555-0100"]
        import mail_signatures as ms
        b = ms.extract(sig, "Jane Roe", "buyer@example.com"); b["sig"], b["date"] = sig, "2021-07-19"
        rec = X.record_from_blocks({"id": "c", "name": "L & D Distributors INC", "missing": ["phone", "address", "website"]}, "buyer@example.com", [b, {**b, "date": "2021-07-12"}], ms)   # printed in more than one message
        self.assertEqual({k: rec.get(k) for k in ("address", "city", "state", "zip", "phone")},
                         {"address": "998 Wall St.", "city": "Los Angeles", "state": "CA", "zip": "90015", "phone": None})
        self.assertIn('"Los Angeles, Ca 90015"', rec["evidence"])

    def test_the_shared_reader_takes_any_case_and_the_full_name(self):
        import us_address as U
        for text, want in (("Los Angeles, Ca 90015", ("Los Angeles", "CA", "90015")),
                           ("los angeles, ca 90015", ("los angeles", "CA", "90015")),
                           ("Los Angeles, California 90015", ("Los Angeles", "California", "90015")),
                           ("BROOKLYN, NEW YORK 11201-1234", ("BROOKLYN", "New York", "11201")),
                           ("Charleston, West Virginia 25301", ("Charleston", "West Virginia", "25301")),
                           ("Irvine, CA 92618", ("Irvine", "CA", "92618")), ("Roma, RM 00184", ("Roma", "RM", "00184"))):
            self.assertEqual(U.city_state_zip(text), want, text)
        # Two ordinary small words before a foreign postal code are not a state: the ZIP must be that state's.
        for text in ("Centro, de 06350", "Centro, la 45050", "Milano, Mi 20121", "Hello there, in 46", "Los Angeles, Cal 90015"):
            self.assertIsNone(U.city_state_zip(text), text)
        self.assertEqual((U.state_zip("fl 33147"), U.state_zip("20121 MI"), U.state_zip("06350 de")), (("FL", "33147"), ("MI", "20121"), None))
        self.assertEqual((U.state_code("california"), U.state_code("Ca."), U.state_code("Jalisco")), ("CA", "CA", ""))

    def test_the_page_reader_and_the_own_site_crawler_read_through_it(self):
        from runners.extract import address_in
        import own_site_crawler_178 as C
        self.assertEqual(address_in("998 Wall St., Los Angeles, California 90015"), ("998 Wall St.", {"city": "Los Angeles", "state": "California", "zip": "90015"}))
        self.assertEqual(address_in("10 Peachtree St, Atlanta, Georgia, 30301")[1], {"city": "Atlanta", "state": "Georgia", "zip": "30301"})   # the state, not the country
        self.assertEqual(address_in("12 Main Street\nTbilisi, Georgia")[1], {"country": "Georgia"})
        a = C.addresses("998 Wall Street\nLos Angeles, Ca 90015")[0]
        self.assertEqual((a["city"], a["state"], a["zip"], a["country"]), ("Los Angeles", "CA", "90015", "United States"))
        self.assertEqual(C.norm_val("state", "California"), C.norm_val("state", "CA"))
        self.assertEqual(C.addresses("12 Main Street\nSan Juan, PR 00901")[0]["state"], "PR")


if __name__ == "__main__":
    unittest.main()
