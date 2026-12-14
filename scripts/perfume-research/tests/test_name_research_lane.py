"""ROUND 154.2 — the batch lane. Made-up companies and pages only; no search is called."""
import json
import os
import sys
import tempfile
import types
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import name_research_lane as lane  # noqa: E402
from runners.base import NoProvider, RateLimited  # noqa: E402


class Tool(unittest.TestCase):
    def test_tool_output_is_parsed_into_leads(self):
        leads = lane.parse("URL: https://example-trading.com/contact\nTITLE: Contact\nTEXT: call us\n---\nURL: https://other.com\nTITLE: O\nTEXT: t\n---\n")
        self.assertEqual([(l.url, l.title, l.text) for l in leads], [("https://example-trading.com/contact", "Contact", "call us"), ("https://other.com", "O", "t")])

    def test_one_paid_search_per_company_the_exact_email_search_is_refused_without_a_call(self):
        calls = []
        s = lane.ToolSearch(runner=lambda *a, **k: calls.append(a) or types.SimpleNamespace(returncode=0, stdout="URL: https://a.com\nTITLE: A\nTEXT: t\n---\n"))
        with self.assertRaises(NoProvider):
            s.search('"ana@example-trading.com"')
        self.assertEqual((calls, s.calls), ([], 0))
        self.assertEqual(len(s.search('"Example Trading" perfume Miami contact phone')), 1)
        self.assertEqual(s.calls, 1)
        env = None

    def test_the_key_is_never_passed_or_read_here_and_the_coder_tag_is_set(self):
        seen = {}
        s = lane.ToolSearch(runner=lambda cmd, **k: seen.update(cmd=cmd, env=k["env"]) or types.SimpleNamespace(returncode=0, stdout=""))
        s.search('"Example Trading" perfume')
        self.assertEqual(seen["env"]["CODER"], "cc2")
        self.assertTrue(seen["cmd"][1].endswith("exasearch.py"))
        self.assertNotIn("EXA_API_KEY", open(lane.__file__).read().replace('"EXA_API_KEY"', ""))   # the lane has no code that touches the key

    def test_a_tool_error_is_a_refusal_never_an_empty_result(self):
        s = lane.ToolSearch(runner=lambda *a, **k: types.SimpleNamespace(returncode=1, stdout="ERROR rate limit"))
        with self.assertRaises(RateLimited):
            s.search('"Example Trading" perfume')
        self.assertEqual(s.calls, 0)


class BatchRows(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp()
        self.ev = os.path.join(self.d, "evidence")
        os.makedirs(os.path.join(self.ev, "c1"))
        self.file = os.path.join(self.ev, "c1", "01-example-trading.com.txt")
        open(self.file, "w").write("URL: https://example-trading.com/contact\nFETCHED: 2026-12-14T21:00:00Z\n\nExample Trading\n1200 Example Ave\nMiami, FL 33101\n(305) 555-0142\n")

    def cand(self, kind, value, decision="applied", source="own_site", score=85, **more):
        return {"company_id": "c1", "kind": kind, "value": value, "source_type": source, "source_url": "https://example-trading.com/contact", "evidence_file": self.file,
                "score": score, "decision": decision, "reason": "r", "place": {"city": "Miami", "state": "FL", "zip": "33101"}, **more}

    def rows(self, cands, missing=("phone", "address", "website")):
        state = os.path.join(self.d, "state")
        os.makedirs(state, exist_ok=True)
        open(os.path.join(state, "candidates.jsonl"), "w").write("".join(json.dumps(c) + "\n" for c in cands))
        open(os.path.join(state, "attempts.jsonl"), "w").write(json.dumps({"company_id": "c1", "method": "name_place_search", "outcome": "done", "query": '"Example Trading" perfume Miami contact phone'}) + "\n"
                                                                 + json.dumps({"company_id": "c1", "method": "linkedin", "outcome": "blocked", "note": "blocked: needs the owner's signed-in browser"}) + "\n")
        return lane.batch_rows([{"company_id": "c1", "name": "Example Trading", "missing": list(missing)}], [state], self.ev)

    def test_157_2_a_value_two_companies_print_and_a_year_sentence_are_refused(self):
        mk = lambda cid, street, phone: {"company_id": cid, "status": "data", "notes": [], "address": {"street": street, "evidence_file": "e"}, "phone": [{"value": phone, "evidence_file": "e"}]}
        seen = {}
        first = lane.not_theirs([mk("a", "151 Example Street", "305 555 0142"), mk("b", "2025 autorisant la mise en place", "305 555 0143")], seen)
        self.assertIn("address", first[0])
        self.assertNotIn("address", first[1])
        later = lane.not_theirs([mk("c", "151 EXAMPLE STREET", "(305) 555-0142"), mk("d", "9 Other Rd", "305 555 0199")], seen)   # a later batch: both values belong to "a" too
        self.assertEqual((later[0].get("address"), later[0].get("phone"), later[0]["status"]), (None, None, "none"))
        self.assertEqual((later[1]["address"]["street"], later[1]["status"]), ("9 Other Rd", "data"))

    def test_157_2_a_website_that_is_not_a_host_name_is_refused(self):
        row = self.rows([self.cand("website", "applemail:somebody <x@example.com> fri, 19 jun 2020 re: an order")])[0]
        self.assertNotIn("website", row)
        self.assertTrue(any(n["why"] == "not a host name: refused" for n in row["notes"]))

    def test_applied_own_site_values_for_missing_fields_become_a_judge_row(self):
        row = self.rows([self.cand("phone", "(305) 555-0142"), self.cand("address", "1200 Example Ave"), self.cand("website", "example-trading.com"),
                         self.cand("country", "USA", derived=True)])[0]
        self.assertEqual(row["status"], "data")
        self.assertEqual(row["phone"][0]["evidence_file"], "c1/01-example-trading.com.txt")
        self.assertEqual((row["address"]["street"], row["address"]["state"], row["address"]["country"], row["address"]["country_derived"]),
                         ("1200 Example Ave", "FL", "USA", "derived from the state and ZIP printed"))
        self.assertEqual(row["website"], "https://example-trading.com")
        self.assertEqual(row["queries"][0], 'exasearch: "Example Trading" perfume Miami contact phone')

    def test_only_what_is_missing_and_only_apply_from_own_site_social_or_registry(self):
        row = self.rows([self.cand("phone", "(305) 555-0142"), self.cand("address", "1200 Example Ave")], missing=("address",))[0]
        self.assertNotIn("phone", row)                                                     # the phone is on file: not in "missing"
        row = self.rows([self.cand("phone", "(305) 555-0142", decision="queued", score=75), self.cand("phone", "(305) 555-0143", source="tenant_page", score=80),
                         self.cand("phone", "(305) 555-0144", confirms=True)])[0]
        self.assertEqual(row["status"], "none")                                            # queued, a tenant page, a confirmation: none is a batch value
        self.assertIn("held", [n["value"] for n in row["notes"]])
        self.assertIn("linkedin", row["notes"][-1]["why"])


if __name__ == "__main__":
    unittest.main()
