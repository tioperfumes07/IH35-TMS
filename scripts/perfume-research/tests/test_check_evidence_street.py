#!/usr/bin/env python3
"""The judge's street rule: a street name first passes when its house number is printed too; nothing invented passes."""
import os, sys, tempfile, unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import check_evidence as ce  # noqa: E402

PAGE = """Contact us
Via Roma 12, 20121 Milano
Weegschaalstraat 4
5611 AB Eindhoven
Bulevar Clio #1207, Col. Paseos del Country
P.O Box 5551, Dubai - U.A.E
Olympic Residence, Limassol
60 Honeck Street, Englewood NJ
Calle Tlalpan 227
Francis Lundy St, Brampton, ON L6Y
Corporativo Torreon: (871) 749 3100
Brook House, Moss Grove, Kingswinford, West Midlands, DY6 9HS
"""


class Street(unittest.TestCase):
    def test_number_first_and_spanish_words_pass_as_before(self):
        for s in ("60 Honeck Street", "Calle Tlalpan 227"):
            self.assertTrue(ce.street_ok(s, PAGE), s)

    def test_street_name_first_passes_only_with_its_printed_number(self):
        for s in ("Via Roma 12", "Weegschaalstraat 4", "Bulevar Clio #1207"):
            self.assertTrue(ce.street_ok(s, PAGE), s)
        self.assertFalse(ce.street_ok("Via Roma 99", PAGE), "a number the page does not print")
        self.assertFalse(ce.street_ok("Via Roma", PAGE), "no house number")

    def test_not_a_street(self):
        for s in ("P.O Box 5551", "Olympic Residence, Limassol", "Dubai, UAE", "Via Garibaldi 8", "", "Francis Lundy St, Brampton, ON L6Y",
                  "Corporativo Torreon: (871) 749 3100", "Brook House, Moss Grove, Kingswinford, West Midlands, DY6 9HS"):
            self.assertFalse(ce.street_ok(s, PAGE), s)
        self.assertFalse(ce.street_ok("Via Roma 12", ""), "no evidence text")

    def test_check_keeps_and_refuses_through_the_row(self):
        with tempfile.TemporaryDirectory() as d:
            os.makedirs(os.path.join(d, "c1")); open(os.path.join(d, "c1", "01-x.txt"), "w").write("URL: https://x.example/\nFETCHED: now\n" + PAGE)
            old, ce.ROOT = ce.ROOT, d
            try:
                keep, fails = ce.check({"company_id": "c1", "address": {"street": "Via Roma 12", "evidence_file": "c1/01-x.txt"}})
                self.assertIn("address", keep); self.assertEqual(fails, [])
                keep, fails = ce.check({"company_id": "c1", "address": {"street": "Corso Italia 3", "evidence_file": "c1/01-x.txt"}})
                self.assertNotIn("address", keep); self.assertEqual(len(fails), 1)
            finally:
                ce.ROOT = old


if __name__ == "__main__":
    unittest.main()
