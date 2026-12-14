"""backfill_ledger.py — the six ROUND 137.3 rules, one fixture row each. No network, no app: a temp folder of small files.

Run:  python3 -m unittest discover -s scripts/perfume-research/tests -v
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import backfill_ledger as bl  # noqa: E402

A, B, C, D, E_, F = (f"{c * 8}-{c * 4}-4{c * 3}-8{c * 3}-{c * 12}" for c in "abcdef")
GONE = "99999999-9999-4999-8999-999999999999"


def folder(tmp: str) -> str:
    w = lambda name, data: json.dump(data, open(os.path.join(tmp, name), "w"))
    blank = {"merged": None, "archived": False, "phone": None, "address": None, "city": None, "state": None, "country": None,
             "website": None, "person": False, "emails": [], "emailname": False}
    w("leaked-status-final.json", [
        {**blank, "id": A, "name": "Fragancias Élite", "phone": "+1 (714) 827-6186", "website": "https://www.elite-fragancias.com/", "city": "Anaheim"},
        {**blank, "id": B, "name": "Fragrance Center", "phone": "(714) 827-6186"},
        {**blank, "id": C, "name": "Blank Perfumes"},
        {**blank, "id": D, "name": "Nothing Found Co", "emails": ["sales@nothingfound.example"]},
        {**blank, "id": E_, "name": "Al Mazej Perfumes", "phone": "+971 4 449 6307"},
        {**blank, "id": F, "name": "Old Name", "merged": A},
    ])
    w("audit-view.json", [{"kind": "person", "id": "p1", "name": "José Pérez", "phones": ["+52 55 5359 1212"], "company_id": A}])
    w("apply-130-all.log.json", {"tot": {}, "log": [], "done": [A, B], "conflicts": ["Al Mazej Perfumes: app +971 4 449 6307 / found +971 55 8353 643",
                                                                                      "Unknown Shop: app 111 / found (305) 555-0100"]})
    w("130-1.checked.json", [
        # rule 1 — every value equals what is on file (different formatting)
        {"company_id": A, "company_name_found": "FRAGANCIAS ELITE", "phone": [{"value": "714.827.6186", "evidence_file": ""}],
         "website": "http://elite-fragancias.com/contacto", "address": {"street": "", "city": "anaheim"},
         "people": [{"name": "Jose Perez", "evidence_file": ""}], "queries": ["q1"], "urls_opened": ["https://elite-fragancias.com"]},
        # rule 2 — company is in the apply log, but the found phone differs from the phone on file
        {"company_id": B, "phone": [{"value": "714-827-6168", "evidence_file": ""}], "queries": ["q2"], "urls_opened": []},
        # rule 3 — field blank on file, company not in an apply log
        {"company_id": C, "phone": [{"value": "(305) 555-0199", "evidence_file": ""}], "queries": ["q3"], "urls_opened": []},
        # rule 4 — a none row: each opened page is a rejected candidate carrying the row's why
        {"company_id": D, "none": True, "queries": ["q4"],
         "urls_opened": ["https://www.yelp.com/biz/nothing-found", "https://www.spokeo.com/x", "https://www.google.com/search?q=x",
                         "https://dailynews.example/story", "https://nothingfound.example/", "https://someoneelse.example/x", "AppleMail:someone <a@b.c>"]},
        # rule 6 — a row that cannot be placed
        {"company_id": "not-a-uuid", "phone": [{"value": "1"}]},
        {"company_id": GONE, "phone": [{"value": "(212) 555-0142", "evidence_file": ""}], "queries": [], "urls_opened": []},
        # a merged record is compared with the record it was merged into
        {"company_id": F, "phone": [{"value": "7148276186", "evidence_file": ""}], "queries": [], "urls_opened": []},
    ])
    w("130-1.json", [{"company_id": D, "none": True, "notes": [{"field": "other", "value": "none", "why": "listing is a different business in another state"}]}])
    return tmp


class BackfillRules(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.dir = folder(cls.tmp.name)
        cls.cands, cls.atts, cls.stats = bl.build(cls.dir)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def of(self, cid, kind=None):
        return [c for c in self.cands if c["company_id"] == cid and (kind is None or c["kind"] == kind)]

    def test_rule_1_applied_only_when_equal_to_the_value_on_file(self):
        got = {c["kind"]: c["decision"] for c in self.of(A)}
        self.assertEqual(got, {"company_name": "applied", "phone": "applied", "website": "applied", "city": "applied", "person_name": "applied"})
        self.assertEqual({c["reason"] for c in self.of(A)}, {"confirms the value on file"})
        self.assertTrue(bl.on_file_equal("phone", "+52 (55) 5359-1212", ["5553591212"]))      # last 10 digits
        self.assertFalse(bl.on_file_equal("phone", "714-827-6168", "(714) 827-6186"))          # two digits swapped
        self.assertTrue(bl.on_file_equal("website", "https://WWW.Shop.com/about", "shop.com"))  # host
        self.assertFalse(bl.on_file_equal("website", "https://shop.com", "https://shop.com.mx"))
        self.assertTrue(bl.on_file_equal("company_name", "  PERFUMERÍA  Élite, S.A. ", "perfumeria elite sa"))
        self.assertTrue(bl.on_file_equal("country", "United States", "US"))
        self.assertTrue(bl.on_file_equal("website", "https://www.pyd.es", "www.pyd.es"))        # on file without https://
        self.assertTrue(bl.on_file_equal("address", "3690 NW 62nd St Miami", "3690 NW 62nd St"))
        self.assertTrue(bl.on_file_equal("address", "3690 NW 62nd St", "3690 NW 62nd St, Miami, FL 33147"))
        self.assertFalse(bl.on_file_equal("address", "3690 NW 62nd St", "3960 NW 62nd St"))
        self.assertTrue(bl.on_file_equal("state", "New York", "NY"))
        self.assertFalse(bl.on_file_equal("state", "NJ", "NY"))
        self.assertTrue(bl.on_file_equal("country", "MONACO", "MC"))
        self.assertEqual(bl.decision_for("person_name", "Ana Ruiz", ["José Pérez"]), ("queued", "found, not yet written"))
        self.assertEqual(self.of(F, "phone")[0]["decision"], "applied")                         # merged record reads through

    def test_rule_2_different_value_is_queued_with_both_values(self):
        (c,) = self.of(B, "phone")
        self.assertEqual((c["decision"], c["reason"]), ("queued", "found 714-827-6168; on file (714) 827-6186"))

    def test_rule_3_blank_on_file_is_queued_not_yet_written(self):
        (c,) = self.of(C, "phone")
        self.assertEqual((c["decision"], c["reason"]), ("queued", "found, not yet written: never applied"))

    def test_shared_rule_and_extra_file(self):
        # c. a pair the strict comparison leaves different becomes applied only when the shared rule says it is the same value
        self.assertEqual(bl.decision_for("address", "2319 NW 20 ST", "2319 NW 20th St")[0], "queued")
        bl.SAME_CACHE[("address", "2319 NW 20 ST", "2319 NW 20th St")] = True
        try:
            self.assertEqual(bl.decision_for("address", "2319 NW 20 ST", "2319 NW 20th St"), ("applied", "confirms the value on file"))
        finally:
            bl.SAME_CACHE.clear()
        # a + b. titles and social links are compared only when the lead's export (onfile-extra.json) is there
        with tempfile.TemporaryDirectory() as tmp:
            folder(tmp)
            rows = json.load(open(os.path.join(tmp, "130-1.checked.json")))
            rows[0]["people"] = [{"name": "Jose Perez", "title": "purchasing manager", "evidence_file": ""}, {"name": "Ana Ruiz", "title": "Owner", "evidence_file": ""}]
            json.dump(rows, open(os.path.join(tmp, "130-1.checked.json"), "w"))
            json.dump([{"cid": A, "email": "x@y.z", "url": "https://www.facebook.com/EliteFragancias/", "file": ""}], open(os.path.join(tmp, "t3-hits-1.json"), "w"))
            before = {c["value"]: c["reason"] for c in bl.build(tmp)[0] if c["kind"] in ("person_title", "facebook")}
            self.assertTrue(all("not exported yet (onfile-extra.json)" in r for r in before.values()), before)
            json.dump({"companies": [{"id": A, "facebook": "facebook.com/elitefragancias", "instagram": None}],
                       "people": [{"company_id": A, "name": "José Pérez", "title": "Purchasing Manager"}]}, open(os.path.join(tmp, "onfile-extra.json"), "w"))
            after = {c["value"]: (c["decision"], c["reason"]) for c in bl.build(tmp)[0] if c["kind"] in ("person_title", "facebook")}
            self.assertFalse(any("not exported yet" in r for _, r in after.values()))
            # the lead's export shape: keyed by company, people inside — the same decisions
            json.dump({A: {"facebook": "facebook.com/elitefragancias", "instagram": None, "other_phones": [],
                           "people": [{"id": "p1", "name": "José Pérez", "title": "Purchasing Manager", "email": None}]}}, open(os.path.join(tmp, "onfile-extra.json"), "w"))
            self.assertEqual({c["value"]: (c["decision"], c["reason"]) for c in bl.build(tmp)[0] if c["kind"] in ("person_title", "facebook")}, after)
            self.assertEqual(after, {"Jose Perez — purchasing manager": ("applied", "confirms the title on file"),
                                     "Ana Ruiz — Owner": ("queued", "person not on file"),
                                     "https://www.facebook.com/EliteFragancias/": ("applied", "confirms the value on file")})

    def test_the_loader_sends_nothing(self):
        src = open(bl.__file__).read()
        for word in ("urllib", "requests", "http.client", "Coo" + "kie", "Authorization", "--post"):
            self.assertNotIn(word, src, f"the loader must not send or log in: {word}")

    def test_emit_writes_one_body_per_call_and_a_manifest(self):
        with tempfile.TemporaryDirectory() as out:
            m = bl.emit(out, self.cands, self.atts, bl.make_plan(self.cands, self.atts, self.stats))
            files = m["send_in_this_order"]
            self.assertEqual([f["file"] for f in files], ["candidates-001.json", "attempts-001.json"])
            self.assertEqual(files[0], {"file": "candidates-001.json", "method": "POST", "path": "/api/v1/perfume/research/candidates", "rows": 16})
            body = json.load(open(os.path.join(out, "candidates-001.json")))
            self.assertEqual(list(body), ["candidates"])
            self.assertEqual(len(body["candidates"]), 16)
            self.assertEqual(m["expected_summary_after_all"]["by_decision"], {"applied": 6, "queued": 4, "rejected": 6})
            self.assertEqual(json.load(open(os.path.join(out, "manifest.json"))), m)

    def test_rule_4_pages_of_a_none_row_are_rejected_candidates(self):
        rows = self.of(D)
        self.assertEqual({c["decision"] for c in rows}, {"rejected"})
        self.assertEqual({c["kind"] for c in rows}, {"website"})
        self.assertEqual({c["reason"] for c in rows}, {"listing is a different business in another state"})
        self.assertEqual({bl.host_of(c["value"]): c["source_type"] for c in rows},
                         {"yelp.com": "directory", "spokeo.com": "people_search", "google.com": "search_summary",
                          "dailynews.example": "press", "nothingfound.example": "own_site", "someoneelse.example": "directory"})

    def test_rule_5_conflict_lines_are_queued_candidates(self):
        (c,) = self.of(E_, "phone")
        self.assertEqual((c["decision"], c["value"], c["reason"], c["source_type"], c["found_by"]),
                         ("queued", "+971 55 8353 643", "found +971 55 8353 643; on file +971 4 449 6307", "import", "lead"))

    def test_rule_6_plan_counts_and_lists_what_could_not_be_placed(self):
        plan = bl.make_plan(self.cands, self.atts, self.stats)
        self.assertEqual(plan["by_decision"], {"applied": 6, "queued": 4, "rejected": 6})
        self.assertEqual(plan["candidates_total"], 16)
        reasons = " | ".join(r["reason"] for r in plan["rows_skipped_with_reason"])
        for needle in ("company_id missing or not a UUID", "company not in leaked-status-final.json", "opened item is not a web page",
                       "conflict line: company 'Unknown Shop' is not a single record"):
            self.assertIn(needle, reasons)
        self.assertEqual(plan["rows_skipped_total"], 4)
        (gone,) = self.of(GONE)
        self.assertEqual(gone["decision"], "queued")                                           # kept, never marked as written
        out = os.path.join(self.dir, "plan.json")
        run = subprocess.run([sys.executable, os.path.join(os.path.dirname(HERE), "backfill_ledger.py"), "--dir", self.dir, "--plan", out],
                             capture_output=True, text=True)
        self.assertIn("PLAN ONLY — nothing sent. candidates=16 applied=6 queued=4 rejected=6", run.stdout)
        self.assertEqual(json.load(open(out))["rows_skipped_total"], 4)

    def test_every_applied_candidate_equals_the_value_on_file(self):
        recs, people, _ = bl.load_on_file(self.dir)
        for c in (c for c in self.cands if c["decision"] == "applied"):
            rec = recs[c["company_id"]]
            on_file = bl.on_file_value(c["kind"], rec, people.get(rec.get("_merged_into") or c["company_id"], []))
            self.assertTrue(bl.on_file_equal(c["kind"], c["value"], on_file), c)


if __name__ == "__main__":
    unittest.main()
