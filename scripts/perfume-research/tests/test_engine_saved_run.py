#!/usr/bin/env python3
"""ROUND 152.3 — the saved-evidence run: reads only what is on disk, sends only as the engine, writes only through its routes."""
import json, os, shutil, sys, tempfile, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import engine_saved_run as esr  # noqa: E402
import engine_session  # noqa: E402
import run_engine  # noqa: E402
from runners.base import Rules  # noqa: E402

CID = "11111111-1111-4111-8111-111111111111"
SIG = """URL: owner-mail
FETCHED: 2026-12-14T18:05:58Z SENDER: luis@moraperfumes.example SENT: 2024-03-02 (signature lines of one message; no message body)

Luis Mora
Purchasing Manager
MORA PERFUMES INC
7801 NW 37th Street, Doral, FL 33166
Tel: (305) 555-0142
"""


class SavedRun(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="saved-run-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.root = os.path.join(self.tmp, "evidence")
        os.makedirs(os.path.join(self.root, CID))
        with open(os.path.join(self.root, CID, "01-owner-mail-2024-03-02.txt"), "w") as fh:
            fh.write(SIG)
        self.companies = [{"id": CID, "name": "Mora Perfumes", "missing": ["phone", "address", "person"], "emails": ["luis@moraperfumes.example"]}]
        self.records = {CID: {"id": CID, "name": "Mora Perfumes", "phone": None, "address": None, "website": None}}
        self.sig_rows = {CID: [{"company_id": CID, "people": [{"name": "Luis Mora", "title": "Purchasing Manager", "email": "luis@moraperfumes.example",
                                                                 "evidence_file": f"{CID}/01-owner-mail-2024-03-02.txt"}]}]}
        self.rules = Rules()

    def collect(self):
        return esr.collect(self.companies, self.records, self.sig_rows, self.root, self.rules, log=lambda *_: None)

    def test_reads_the_signature_file_and_every_value_is_in_it(self):
        by, read = self.collect()
        cands = by[CID]
        self.assertEqual(read["signature_files"], 1)
        kinds = {c["kind"] for c in cands}
        self.assertTrue({"person_name", "person_title", "phone"} <= kinds, kinds)
        text = open(os.path.join(self.root, CID, "01-owner-mail-2024-03-02.txt")).read()
        for c in cands:
            self.assertEqual((c["found_by"], c["source_type"]), ("engine", "owner_mail"))
            self.assertEqual(c["source_url"], "owner-mail:01-owner-mail-2024-03-02.txt")
            self.assertTrue(os.path.isfile(c["evidence_file"]))
            if c["kind"] in ("person_name", "person_title"):
                self.assertIn(c["value"], text)
        name = next(c for c in cands if c["kind"] == "person_name")
        self.assertIn("luis@moraperfumes.example", name["page_emails"])  # the sender's address is the identity link
        title = next(c for c in cands if c["kind"] == "person_title")
        self.assertNotEqual(title["decision"], "applied")  # a title is never written on its own

    def test_a_name_that_is_not_in_the_file_is_dropped(self):
        self.sig_rows[CID][0]["people"][0]["name"] = "Somebody Else"
        by, _ = self.collect()
        self.assertFalse([c for c in by.get(CID, []) if c["kind"] == "person_name"])

    def test_send_posts_queued_rows_and_writes_only_through_the_engines_routes(self):
        by, _ = self.collect()
        calls = []

        class Api(run_engine.Api):
            def __init__(self):
                self.posted = []

            def call(self, method, path, body=None):
                calls.append((method, path.split("?")[0], body))
                if path.endswith("/research/candidates"):
                    self.posted += body["candidates"]
                if "/engine/queued" in path:
                    return {"rows": [{"id": f"id-{i}", "kind": c["kind"], "value": c["value"], "source_url": c["source_url"]} for i, c in enumerate(self.posted) if c["decision"] == "queued"]}
                if path.endswith("/engine/add-person"):
                    return {"wrote": True, "decision": "applied"}
                if path.endswith("/engine/fill-blank"):
                    return {"wrote": True, "decision": "applied", "field": self.posted[int(body["candidate_id"].split("-")[1])]["kind"]}
                return {}

        out = esr.send(by, Api(), run_engine.State(os.path.join(self.tmp, "state")), apply=True, sleep=lambda s: None, log=lambda *_: None)
        paths = {p for _, p, _ in calls}
        self.assertTrue(paths <= {"/api/v1/perfume/research/candidates", "/api/v1/perfume/research/engine/queued",
                                  "/api/v1/perfume/research/engine/fill-blank", "/api/v1/perfume/research/engine/add-person"}, paths)
        sent = [c for m, p, b in calls if p.endswith("/research/candidates") for c in b["candidates"]]
        self.assertTrue(sent and all(c["found_by"] == "engine" and c["decision"] in ("queued", "rejected") for c in sent))
        wanted = sum(1 for c in by[CID] if c["decision"] == "applied")
        writes = [p for _, p, _ in calls if p.endswith(("/fill-blank", "/add-person"))]
        self.assertEqual(len(writes), wanted)
        self.assertEqual(out["people"], 1 if any(c["kind"] == "person_name" and c["decision"] == "applied" for c in by[CID]) else 0)
        again = esr.send(by, Api(), run_engine.State(os.path.join(self.tmp, "state")), apply=True, sleep=lambda s: None, log=lambda *_: None)
        self.assertEqual(again["posted"], 0)  # a second run sends nothing twice

    def test_dry_run_opens_no_login(self):
        out = os.path.join(self.tmp, "n.json")
        comp, rec, sig = (os.path.join(self.tmp, n) for n in ("c.json", "r.json", "s.json"))
        json.dump(self.companies, open(comp, "w")); json.dump(list(self.records.values()), open(rec, "w")); json.dump(self.sig_rows[CID], open(sig, "w"))
        real = run_engine.engine_api
        run_engine.engine_api = lambda *a: self.fail("a dry run must not log in")
        self.addCleanup(setattr, run_engine, "engine_api", real)
        import contextlib, io
        with contextlib.redirect_stdout(io.StringIO()):
            esr.main(["--companies", comp, "--records", rec, "--signature-rows", sig, "--evidence", self.root, "--out", out])
        self.assertEqual(json.load(open(out))["mode"], "dry run")

    def test_certificate_checking_is_on(self):
        import ssl
        ctx = engine_session.tls_context()
        self.assertEqual(ctx.verify_mode, ssl.CERT_REQUIRED)
        self.assertTrue(ctx.check_hostname)


if __name__ == "__main__":
    unittest.main()
