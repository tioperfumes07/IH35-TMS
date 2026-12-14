#!/usr/bin/env python3
"""reconcile_ledger.py — a queued candidate that is already written is marked applied; a merged or archived company's is rejected."""
import os, re, sys, unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import reconcile_ledger as rl  # noqa: E402

C1, C2, C3, C4, C5 = (f"{n}0000000-0000-4000-8000-000000000000" for n in "12345")
SURVIVOR = "90000000-0000-4000-8000-000000000000"


class FakeRules:
    """Stands in for the rules bridge: text is equal when its letters and digits are (a phone: its last 10 digits)."""
    def many(self, ops):
        out = []
        for op in ops:
            fn, args = op["fn"], op["args"]
            key = lambda v: re.sub(r"[^a-z0-9]+", "", str(v or "").lower())
            if fn == "nameKey":
                out.append(key(args[0]))
            else:
                kind, a, b = args
                out.append(bool(key(a)) and (key(a)[-10:] == key(b)[-10:] if kind == "phone" else key(a) == key(b)))
        return out


def q(i, company, kind, value, decision="queued"):
    return {"id": f"row-{i}", "company_id": company, "company": "X", "kind": kind, "value": value, "decision": decision}


COMPANIES = {
    C1: {"id": C1, "name": "Acme Perfumes", "phone": "(956) 555-0100", "other_phones": ["956-555-0199"], "address": "1 Main St", "city": "Laredo", "named_people_count": 1, "people_count": 1},
    C2: {"id": C2, "name": "Gone Inc", "merged_into_id": SURVIVOR},
    C3: {"id": C3, "name": "Shut LLC", "archived_at": "2026-12-01T00:00:00Z"},
    C4: {"id": C4, "name": "New People Co", "named_people_count": 2, "people_count": 2},
    C5: {"id": C5, "name": "Nobody Co", "named_people_count": 0, "people_count": 0},
}
PEOPLE = {C1: {"people": [{"name": "Ana Ruiz", "title": "Owner"}], "linkedin": "https://www.linkedin.com/company/acme"},
          C4: {"people": [{"name": "Old Hand", "title": None}]}}


def run(queue):
    return rl.reconcile(queue, COMPANIES, PEOPLE, FakeRules(), "2026-12-14")


class ReconcileLedger(unittest.TestCase):
    def test_a_field_that_is_now_on_file_is_applied_ledger_only(self):
        r = run([q(1, C1, "phone", "956.555.0100"), q(2, C1, "phone", "+1 956 555 0199"), q(3, C1, "city", "LAREDO"), q(4, C1, "address", "9 Other Rd"),
                 q(5, C1, "company_name", "ACME PERFUMES"), q(6, C1, "linkedin", "https://www.linkedin.com/company/acme")])
        self.assertEqual([d["id"] for d in r["decide"]], ["row-1", "row-2", "row-3", "row-5", "row-6"])
        self.assertTrue(all(d == {"id": d["id"], "decision": "applied", "reason": "written by the lead 2026-12-14; ledger reconciled", "ledger_only": True} for d in r["decide"]))
        self.assertEqual((r["numbers"]["queue_before"], r["numbers"]["queue_after"], r["numbers"]["applied"], r["numbers"]["rejected"]), (6, 1, 5, 0))

    def test_a_person_needs_the_name_and_a_title_needs_the_same_title(self):
        r = run([q(1, C1, "person_name", "ANA RUIZ"), q(2, C1, "person_name", "Luis Paz"), q(3, C1, "person_title", "Ana Ruiz — owner"),
                 q(4, C1, "person_title", "Ana Ruiz — Manager"), q(5, C5, "person_name", "Ana Ruiz")])
        self.assertEqual([d["id"] for d in r["decide"]], ["row-1", "row-3"])
        self.assertEqual(r["people_needed"], [])

    def test_merged_and_archived_companies_are_rejected_with_the_survivor_named(self):
        r = run([q(1, C2, "phone", "956 555 0100"), q(2, C3, "person_name", "Ana Ruiz")])
        self.assertEqual(r["decide"], [{"id": "row-1", "decision": "rejected", "reason": f"company merged into {SURVIVOR}"},
                                       {"id": "row-2", "decision": "rejected", "reason": "company archived"}])
        self.assertNotIn("ledger_only", r["decide"][0])

    def test_stale_people_are_asked_for_and_never_guessed(self):
        r = run([q(1, C4, "person_name", "Old Hand"), q(2, C4, "person_name", "New Hire"), q(3, "70000000-0000-4000-8000-000000000000", "phone", "1")])
        self.assertEqual(r["decide"], [])     # the profile counts 2 named people and the people file knows 1: not judged
        self.assertEqual(r["people_needed"], [{"company_id": C4, "company": "X"}])
        self.assertEqual(r["numbers"]["person_rows_not_judged"], 2)
        self.assertEqual(len(r["company_missing"]), 1)

    def test_only_queued_rows_are_read_and_blank_never_matches(self):
        r = run([q(1, C1, "phone", "956 555 0100", decision="rejected"), q(2, C1, "state", ""), q(3, C1, "website", "acme.com")])
        self.assertEqual(r["decide"], [])
        self.assertEqual(r["numbers"]["queue_before"], 2)

    def test_the_job_sends_nothing(self):
        src = open(rl.__file__).read()
        for word in ("urllib", "requests", "http.client", "socket", "psycopg", "DATABASE_URL"):
            self.assertNotIn(word, src)


if __name__ == "__main__":
    unittest.main()
