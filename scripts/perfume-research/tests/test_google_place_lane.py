#!/usr/bin/env python3
"""ROUND 162.3 — the Google listing lane: businesses only, the round's order, the cap, fill-blank only after an accept."""
import json, os, shutil, sys, tempfile, types, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import google_place_lane as gpl  # noqa: E402

A, B, C, D = ("aaaaaaaa-0000-4000-8000-00000000000%d" % i for i in range(1, 5))
EXPORT = {"companies": [
    {"id": A, "name": "Zeta Perfumes", "phone": None, "address": None},
    {"id": B, "name": "Alpha Trade", "phone": "1", "address": None},
    {"id": C, "name": "Olivia Blaire", "phone": None, "address": None},
    {"id": D, "name": "Done Co", "phone": "1", "address": "x"}]}
CLASSES = {A: "business_own_domain", B: "business_name_free_mail", C: "individual", D: "business_own_domain"}
LISTING = {"place_id": "ChIJabcdefghijkl", "maps_uri": "https://maps.google.com/?cid=1", "name": "Zeta Perfumes"}


class FakeApi:
    def __init__(self, verdict):
        self.verdict, self.calls = verdict, []

    def call(self, method, path, body=None):
        self.calls.append((method, path, body))
        if path == gpl.ROUTE:
            return {"query": "q", "listings": 1, "verdict": self.verdict, "listing": LISTING}
        if "/queued" in path:
            return {"rows": [{"id": "c1", "kind": "phone", "score": 90, "source_url": LISTING["maps_uri"]},
                             {"id": "c2", "kind": "address", "score": 60, "source_url": LISTING["maps_uri"]},
                             {"id": "c3", "kind": "city", "score": 90, "source_url": "https://other"}]}
        if path.endswith("/fill-blank"):
            return {"wrote": True, "field": "phone", "decision": "applied"}
        raise AssertionError(path)


class Lane(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.args = types.SimpleNamespace(cap=1000, apply=True, evidence=os.path.join(self.dir, "ev"), state=os.path.join(self.dir, "st.json"))

    def tearDown(self):
        shutil.rmtree(self.dir)

    def test_businesses_missing_phone_or_address_in_order(self):
        todo = gpl.targets(EXPORT, CLASSES, [[B]])
        self.assertEqual([c["id"] for c in todo], [B, A])  # B first (trade list); C an individual; D complete

    def test_accepted_listing_fills_only_its_own_apply_rows(self):
        api = FakeApi({"accept": True, "by": "site", "closed": False, "reason": "r"})
        num = gpl.run(api, [EXPORT["companies"][0]], {"done": {}}, self.args, log=lambda *_: None, sleep=lambda *_: None)
        fills = [b["candidate_id"] for m, p, b in api.calls if p.endswith("/fill-blank")]
        self.assertEqual(fills, ["c1"])
        self.assertEqual(num["accepted"], {"site": 1})
        self.assertEqual(num["written"], {"phone": 1})
        ev = os.listdir(os.path.join(self.args.evidence, A))
        self.assertEqual(ev, ["01-google-place.json"])

    def test_not_accepted_never_fills(self):
        api = FakeApi({"accept": False, "by": None, "closed": False, "reason": "other city"})
        num = gpl.run(api, [EXPORT["companies"][0]], {"done": {}}, self.args, log=lambda *_: None, sleep=lambda *_: None)
        self.assertFalse(any(p.endswith("/fill-blank") for _, p, _ in api.calls))
        self.assertEqual(num["queued"], 1)

    def test_closed_is_a_note(self):
        api = FakeApi({"accept": False, "by": "site", "closed": True, "reason": "closed"})
        num = gpl.run(api, [EXPORT["companies"][0]], {"done": {}}, self.args, log=lambda *_: None, sleep=lambda *_: None)
        self.assertEqual(num["closed"], 1)
        self.assertFalse(any(p.endswith("/fill-blank") for _, p, _ in api.calls))

    def test_cap_and_resume(self):
        self.args.cap = 1
        api = FakeApi({"accept": False, "by": None, "closed": False, "reason": "x"})
        state = {"done": {B: "queued for the owner"}}
        num = gpl.run(api, gpl.targets(EXPORT, CLASSES, [[B]]) * 2, state, self.args, log=lambda *_: None, sleep=lambda *_: None)
        self.assertEqual(num["lookups"], 1)
        self.assertEqual(sum(1 for _, p, _ in api.calls if p == gpl.ROUTE), 1)


if __name__ == "__main__":
    unittest.main()
