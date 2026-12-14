#!/usr/bin/env python3
"""mail_leaked.py — leaked emails with direct mail either way, the per-email row, and the count line."""
import os, sys, tempfile, unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import mail_senders as ms  # noqa: E402
import mail_leaked as ml  # noqa: E402
from test_mail_senders import index  # noqa: E402  (the same made-up index)

LEAKED = [{"id": "v", "name": "Vendor Inc", "phone": "1", "address": "a", "website": "w", "person": True, "emails": ["sales@vendor.example", "nobody@vendor.example"]},
          {"id": "b", "name": "buyer@gmail.com", "emailname": True, "phone": None, "address": None, "website": None, "person": False, "emails": ["buyer@gmail.com"]},
          {"id": "t", "name": "Third", "phone": "1", "address": None, "website": None, "person": True, "emails": ["third@other.example"]},
          {"id": "n", "name": "Never Wrote", "emails": ["x@never.example"]},
          {"id": "m", "name": "Merged", "merged": "v", "archived": True, "emails": ["sales@vendor.example"]}]


class MailLeaked(unittest.TestCase):
    def test_rows_and_count_line(self):
        companies = ml.live(LEAKED)
        self.assertEqual([c["id"] for c in companies], ["v", "b", "t", "n"])
        ix = ml.email_index(companies)
        with tempfile.TemporaryDirectory() as tmp:
            p = os.path.join(tmp, "copy.db"); index(p)
            db = ms.open_copy(p)
            accts = ms.accounts(db)
            domains = ms.perfume_domains(accts)
            perfume = {k: v for k, v in accts.items() if ms.is_perfume_address(v["address"], domains)}
            tr = ml.exchange(db, perfume, {"jpm@shop.example", "truck@haul.example"}, domains, set(ix["by_email"]))
        by_id = {c["id"]: c for c in companies}
        rows = {e: ml.row_of(e, by_id[ix["by_email"][e]], t) for e, t in tr.items() if t["in"] or t["out"]}
        self.assertEqual(sorted(rows), ["buyer@gmail.com", "sales@vendor.example", "third@other.example"])   # x@never has no mail; nobody@vendor neither
        self.assertEqual((rows["third@other.example"]["msgs_in"], rows["third@other.example"]["role_signal"]), (1, "unclear"))
        v = rows["sales@vendor.example"]
        self.assertEqual((v["msgs_in"], v["msgs_out"], v["role_signal"], v["missing"], v["display_names"]), (2, 2, "vendor", [], ["Vendor Sales"]))
        b = rows["buyer@gmail.com"]
        self.assertEqual((b["msgs_in"], b["msgs_out"], b["copied_on_others_mail"], b["missing"], b["company_named_after_email"]), (2, 1, 1, ["phone", "address", "website", "person"], True))
        n = ml.count_line(list(rows.values()), companies)
        self.assertEqual((n["leaked_live"], n["leaked_with_mail"], n["complete"], n["missing_phone"], n["missing_address"], n["missing_website"], n["missing_person"]), (4, 3, 1, 1, 2, 2, 1))

    def test_it_sends_nothing(self):
        src = open(ml.__file__).read()
        for word in ("requests.", "urllib", "psycopg", "DATABASE_URL", "subprocess", "smtplib"):
            self.assertNotIn(word, src)


if __name__ == "__main__":
    unittest.main()
