"""Tenant directories (ROUND 145.1). No network: a saved page text and the real rules through rules_bridge.ts.

Run:  python3 -I scripts/perfume-research/tests/test_tenant_directories.py
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import tenant_directories as td  # noqa: E402


def co(i, name, city, country="US", **kw):
    return {"id": f"00000000-0000-4000-8000-{i:012d}", "name": name, "city": city, "country": country, "phone": None, "other_phones": [], "emails": [], **kw}


class TenantDirectories(unittest.TestCase):
    def test_city_is_one_comparable_word(self):
        self.assertEqual(td.city_of({"city": "Miami FL"}), "miami")
        self.assertEqual(td.city_of({"city": "Miami Area"}), "miami")
        self.assertEqual(td.city_of({"city": "CDMX"}), "ciudad de mexico")
        self.assertEqual(td.city_of({"city": "San Luis Río Colorado"}), "san luis rio colorado")

    def test_wanted_is_no_phone_with_a_city_in_us_or_mexico(self):
        rows = [co(1, "Perfume Hut", "El Paso"), co(2, "Has Phone", "El Paso", phone="915 555 0100"), co(3, "Other Phone", "El Paso", other_phones=["915 555 0101"]),
                co(4, "No City", ""), co(5, "Not Verified Phone", "El Paso", phone="Not verified"), co(6, "Canada Co", "Toronto", country="CA"),
                co(7, "a@b.com", "El Paso", name_is_email=True), co(8, "Merged", "El Paso", merged_into_id="x"), co(9, "Archived", "El Paso", archived_at="2026-01-01")]
        got = td.wanted(rows)
        self.assertEqual(list(got), ["el paso|US"])
        self.assertEqual(sorted(r["name"] for r in got["el paso|US"]), ["Not Verified Phone", "Perfume Hut"])

    def test_every_listed_directory_is_a_centre_site_not_a_business_directory(self):
        banned = ("yelp.", "yellowpages", "seccionamarilla", "cylex", "manta.com", "foursquare", "facebook.com", "google.")
        dirs = td.directories()
        self.assertGreater(len(dirs), 50)
        for d in dirs:
            self.assertTrue(d["url"].startswith("https://"), d["url"])
            self.assertFalse(any(b in d["url"].lower() for b in banned), d["url"])
            self.assertIn(d["country"], ("US", "MX"))

    def test_match_needs_name_and_city_and_name_only_elsewhere_is_rejected(self):
        tmp = tempfile.mkdtemp()
        ev = os.path.join(tmp, "01-mall.txt")
        with open(ev, "w") as fh:
            fh.write("URL: https://mall.example/stores\nFETCHED: 2026-12-14T10:00:00Z\n\n" + "Stores\n" * 40 + "Perfume Hut\nPerfume World\nFoot Locker\nWrite to shop@genesisperfumeria.example\n")
        export, state, report = (os.path.join(tmp, n) for n in ("export.json", "state.json", "report.json"))
        rows = [co(1, "Perfume Hut", "El Paso TX"), co(2, "Perfume World", "Tucson"), co(3, "Genesis Perfumeria Inc", "El Paso", emails=["shop@genesisperfumeria.example"]),
                co(4, "Foot Locker", "El Paso", phone="915 555 0100")]
        json.dump({"rows": rows}, open(export, "w"))
        json.dump({"https://mall.example/stores": {"city": "El Paso", "country": "US", "name": "Test Mall", "evidence_file": ev, "chars": 500, "outcome": "done"},
                   "https://blocked.example/stores": {"city": "Tucson", "country": "US", "name": "Blocked Mall", "evidence_file": None, "chars": 0, "outcome": "blocked", "note": "blocked: HTTP 403"}}, open(state, "w"))
        self.assertEqual(td.match(export, state, report), 0)
        r = json.load(open(report))
        self.assertEqual(sorted((m["by"], m["company"]) for m in r["matched"]), [("email", "Genesis Perfumeria Inc"), ("name+city", "Perfume Hut")])
        self.assertEqual([(x["company"], x["city_on_file"]) for x in r["rejected"]], [("Perfume World", "Tucson")])
        self.assertIn("Tucson", r["rejected"][0]["reason"])
        self.assertEqual((r["directories_read"], r["directories_blocked"]), (1, 1))
        rows_out, payload = os.path.join(tmp, "rows.json"), os.path.join(tmp, "payload")
        self.assertEqual(td.emit(export, state, report, rows_out, payload), 0)
        out = json.load(open(rows_out))
        self.assertTrue(all(o.get("key") for o in out))
        self.assertEqual(sorted(o["status"] for o in out), ["matched_needs_tenant_page", "matched_needs_tenant_page", "rejected"])
        cand = json.load(open(os.path.join(payload, "candidates-001.json")))["candidates"]
        self.assertEqual([(c["decision"], c["source_type"], c["value"]) for c in cand], [("rejected", "tenant_page", "Perfume World")])
        att = json.load(open(os.path.join(payload, "attempts-001.json")))["attempts"]
        self.assertEqual({a["method"] for a in att}, {"tenant_pages"})
        self.assertEqual(len(att), 2)  # the two El Paso companies; Tucson's only directory was blocked, so nothing was tried there

    def test_category_headings_are_not_tenants(self):
        self.assertEqual(td.tenant_lines("Stores\nPerfumes\nPerfume Hut\nThe Store\n"), ["Perfume Hut", "The Store"])

    def test_the_job_sends_nothing_and_builds_no_fact_by_hand(self):
        src = open(os.path.join(os.path.dirname(HERE), "tenant_directories.py")).read()
        for word in ("urllib.request", "requests.", "http.client", "exasearch", "paid_search", '"source_type": "', "'source_type': '"):
            self.assertNotIn(word, src, word)
        self.assertIn('candidate(x["company_id"]', src)  # every fact goes through candidate(), which refuses a missing evidence file


if __name__ == "__main__":
    unittest.main()
