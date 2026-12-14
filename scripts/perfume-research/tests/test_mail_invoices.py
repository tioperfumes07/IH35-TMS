"""ROUND 159.2 — vendor data from invoices in the mail. Made-up values only."""
import collections
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import mail_invoices as mi  # noqa: E402


class Clean(unittest.TestCase):
    def test_fax_bank_address_and_number_runs_are_not_letterhead_values(self):
        n = collections.Counter()
        row = {"fax": {"value": "713-555-0172"}, "phone": [{"value": "713-555-0173"}, {"value": "7 1 3 -5 5 5 -0 1 7 2"}, {"value": "12 27857 2321"}, {"value": "+52 55 12345 678"}],
               "address": {"street": "Bank Address: 2500 Example Ave", "full_line_as_printed": "Bank Address: 2500 Example Ave"}}
        mi.clean(row, n)
        self.assertEqual([p["value"] for p in row["phone"]], ["713-555-0173", "+52 55 12345 678"])
        self.assertNotIn("address", row)
        self.assertEqual((n["refused_phone_is_the_fax"], n["refused_number_run_not_a_phone"], n["refused_address_of_a_bank"]), (1, 1, 1))

    def test_a_row_left_with_no_phone_loses_the_key(self):
        row = {"phone": [{"value": "12 27857 2321"}]}
        mi.clean(row, collections.Counter())
        self.assertNotIn("phone", row)


class Lists(unittest.TestCase):
    def test_missing_is_read_from_the_record_and_only_trade_business_companies_are_kept(self):
        self.assertEqual(mi.missing_of({"phone": " ", "address": "1 Example St", "website": None}), ["phone", "website"])
        senders = {"companies": [{"company_id": "a", "company": "Example Trading", "emails": ["A@Example-Trading.com"], "trade_subject": True, "vendor_side": 5},
                                 {"company_id": "b", "company": "A Carrier", "emails": [], "trade_subject": True, "not_business": {"kind": "carrier"}},
                                 {"company_id": "c", "company": "Billing Only", "emails": [], "trade_subject": False}]}
        got = mi.companies_of(senders, [{"id": "a", "phone": "305 555 0142"}])
        self.assertEqual([(c["id"], c["emails"], c["missing"]) for c in got], [("a", ["a@example-trading.com"], ["address", "website"])])

    def test_extras_read_fax_and_legal_name_from_the_saved_header(self):
        with tempfile.TemporaryDirectory() as root:
            os.makedirs(os.path.join(root, "c"))
            open(os.path.join(root, "c", "1.txt"), "w").write("URL: owner-mail\nFETCHED: x\n\nEXAMPLE TRADING LLC\n1 Example St\nTel: (305) 555-0142 Fax: (305) 555-0143\nEIN: 12-3456789\n")
            row = {"phone": [{"value": "(305) 555-0142", "evidence_file": "c/1.txt"}]}
            mi.extras(root, row)
        self.assertEqual((row["fax"]["value"], row["legal_name_line"]["value"], row["tax_id_line"]["value"]), ("(305) 555-0143", "EXAMPLE TRADING LLC", "EIN: 12-3456789"))


if __name__ == "__main__":
    unittest.main()
