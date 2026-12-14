#!/usr/bin/env python3
"""ROUND 150.3 — nightly.py --emit and sender.py: checksum manifest, stale-decide refusal, idempotent re-send, resume."""
import json, os, re, shutil, sys, tempfile, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import nightly  # noqa: E402
import sender  # noqa: E402

A, B = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
CAND = {"company_id": A, "kind": "phone", "value": "+1 305 555 0110", "source_type": "own_site", "source_url": "https://a.example/contact", "evidence_file": f"{A}/01.txt",
        "found_at": "2026-12-14T02:00:00Z", "found_by": "engine", "score": 85, "decision": "applied", "reason": "company domain + own site", "page_emails": ["x@a.example"]}
ATT = {"company_id": A, "method": "own_site", "query": "https://a.example", "result_count": 1, "at": "2026-12-14T02:00:00Z", "outcome": "done", "note": "read 2 pages"}


class Ledger:
    """Stands in for the app: stores a row once, answers like the ledger routes."""

    def __init__(self, fail_on=None):
        self.rows, self.posts, self.fail_on = set(), [], fail_on

    def post(self, entry, body):
        self.posts.append(entry["file"])
        if entry["file"] == self.fail_on:
            return 500, {"error": "boom"}
        items = body.get("candidates") or body.get("attempts") or body.get("decisions") or []
        new = [json.dumps(i, sort_keys=True) for i in items if json.dumps(i, sort_keys=True) not in self.rows]
        self.rows.update(new)
        return 200, {"inserted": len(new), "duplicates": len(items) - len(new)}


class NightlyEmit(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="nightly-emit-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.out = os.path.join(self.tmp, "night")

    def emit(self, n_cands=3, decisions=None, queue_read_at="2026-12-14T07:32:00Z"):
        cands = [{**CAND, "value": f"+1 305 555 01{i:02d}"} for i in range(n_cands)]
        atts = [ATT, {**ATT, "company_id": B, "outcome": "blocked"}]
        return nightly.emit(self.out, cands, atts, decisions or [], queue_read_at, [{"input": "companies", "file": "c.json", "saved_at": "2026-12-14T06:39:00Z", "read_at": "2026-12-14T08:00:00Z"}])

    def test_reads_the_engines_own_export(self):
        path = os.path.join(tempfile.mkdtemp(), "export.json")
        with open(path, "w") as fh:
            json.dump({"exported_at": "2026-12-14T22:00:00Z", "companies": [{"id": A, "name": "Acme", "phone": None, "address": "x"}],
                       "people": [{"company_id": A, "email": "ana@a.example", "other_emails": ["sales@a.example"]}]}, fh)
        rows, meta = nightly.read_export(path)
        self.assertEqual(meta["saved_at"], "2026-12-14T22:00:00Z")
        c = nightly.company_of(rows[0])
        self.assertEqual([p["email"] for p in c["people"]], ["ana@a.example", "sales@a.example"])
        self.assertEqual(c["missing"], ["phone", "person"])

    def test_emit_writes_one_flat_folder_and_a_manifest_with_sha256(self):
        old, nightly.BATCH = nightly.BATCH, 2
        self.addCleanup(setattr, nightly, "BATCH", old)
        m = self.emit(decisions=[{"id": "q1", "decision": "applied", "reason": "engine"}])
        names = [e["file"] for e in m["send_in_this_order"]]
        self.assertEqual(names, ["candidates-001.json", "candidates-002.json", "attempts-001.json", "decide-001.json"])      # candidates, then attempts, then decide
        self.assertEqual(sorted(os.listdir(self.out)), sorted(names + ["manifest.json"]))                                  # flat: no sub-folder
        for e in m["send_in_this_order"]:
            self.assertEqual(e["sha256"], sender.sha256_of(os.path.join(self.out, e["file"])))
            self.assertRegex(e["sha256"], r"^[0-9a-f]{64}$")
        self.assertEqual([e["rows"] for e in m["send_in_this_order"]], [2, 1, 1, 1])                                        # the blocked attempt is not a row
        body = json.load(open(os.path.join(self.out, "candidates-001.json")))["candidates"][0]
        self.assertNotIn("page_emails", body)                                                                              # ledger columns only
        self.assertEqual(m["expected_summary_delta"], {"candidates": 3, "by_decision": {"applied": 3}, "attempts": 1, "by_method": {"own_site": 1}, "decisions_changed": 1})
        self.assertEqual(m["inputs"][0]["saved_at"], "2026-12-14T06:39:00Z")
        self.assertEqual(json.load(open(os.path.join(self.out, "decide-001.json")))["queue_read_at"], "2026-12-14T07:32:00Z")
        with self.assertRaises(SystemExit):
            self.emit()                                                                                                    # a second night never lands in the same folder

    def test_checksum_mismatch_is_refused_and_nothing_is_sent(self):
        self.emit()
        with open(os.path.join(self.out, "candidates-001.json"), "a") as fh:
            fh.write(" ")
        app = Ledger()
        r = sender.send_all(self.out, app.post)
        self.assertEqual((r["stopped"]["refused"], r["sent"], app.posts), ("checksum", [], []))
        self.assertFalse(os.path.exists(os.path.join(self.out, sender.RESULTS)))

    def test_stale_decide_file_is_refused(self):
        self.emit(decisions=[{"id": "q1", "decision": "applied", "reason": "engine"}])
        app = Ledger()
        r = sender.send_all(self.out, app.post, live_newest_decided_at=lambda: "2026-12-14T09:31:05.000Z")                   # the owner decided after the export
        self.assertEqual(r["stopped"]["refused"], "stale_decide")
        self.assertEqual(app.posts, ["candidates-001.json", "attempts-001.json"])                                          # the decide file was never sent
        self.assertEqual(r["left"], ["decide-001.json"])
        ok = sender.send_all(self.out, app.post, live_newest_decided_at=lambda: "2026-12-14T07:00:00.000Z")                  # nothing decided since: sent
        self.assertTrue(ok["complete"])
        self.assertEqual(app.posts[-1], "decide-001.json")

    def test_decide_file_without_a_queue_time_is_never_written_or_sent(self):
        with self.assertRaises(SystemExit):
            self.emit(decisions=[{"id": "q1", "decision": "applied", "reason": "engine"}], queue_read_at=None)

    def test_resend_is_idempotent(self):
        self.emit()
        app = Ledger()
        first = sender.send_all(self.out, app.post)
        self.assertTrue(first["complete"])
        stored = len(app.rows)
        os.remove(os.path.join(self.out, sender.RESULTS))                                                                  # the sender lost its notes: everything goes again
        again = sender.send_all(self.out, app.post)
        self.assertTrue(again["complete"])
        self.assertEqual(len(app.rows), stored)                                                                            # the ledger gained nothing
        results = json.load(open(os.path.join(self.out, sender.RESULTS)))
        self.assertTrue(all(r["status"] == 200 and r["inserted"] == 0 and r["resend"] for r in results))

    def test_resume_after_an_interrupted_run_posts_nothing_twice(self):
        old, nightly.BATCH = nightly.BATCH, 1
        self.addCleanup(setattr, nightly, "BATCH", old)
        self.emit()                                                                                                        # 3 candidate files + 1 attempts file
        app = Ledger(fail_on="candidates-002.json")
        r = sender.send_all(self.out, app.post)
        self.assertEqual((r["sent"], r["stopped"]), (["candidates-001.json"], {"file": "candidates-002.json", "status": 500}))
        self.assertEqual(r["left"][0], "candidates-002.json")                                                              # stopped at the first non-200
        app.fail_on = None
        r2 = sender.send_all(self.out, app.post)
        self.assertEqual(r2["sent"], ["candidates-002.json", "candidates-003.json", "attempts-001.json"])
        self.assertEqual(app.posts.count("candidates-001.json"), 1)                                                        # not sent again
        self.assertTrue(r2["complete"])
        self.assertEqual(sender.send_all(self.out, app.post)["sent"], [])                                                  # a third run sends nothing

    def test_decision_changes_come_only_from_undecided_queue_rows_with_the_same_value(self):
        queue = [{"id": "q1", "company_id": A, "kind": "phone", "value": "+1 305 555 0110", "decided_at": None},
                 {"id": "q2", "company_id": A, "kind": "phone", "value": "+1 305 555 0110", "decided_at": "2026-12-14T09:00:00Z"},
                 {"id": "q3", "company_id": B, "kind": "phone", "value": "+1 305 555 0110", "decided_at": None}]
        out = nightly.decisions_changed(queue, [CAND, {**CAND, "value": "other", "decision": "queued"}])
        self.assertEqual([(d["id"], d["decision"]) for d in out], [("q1", "applied")])

    def test_companies_come_from_the_exports_never_from_the_database(self):
        rows = [{"id": A, "name": "Rosa", "phone": None, "address": "1 Main", "emails": ["a@rosa.example"]}, {"id": B, "name": "Gone", "archived_at": "2026-01-01"}]
        cos = [c for c in map(nightly.company_of, rows) if c]
        self.assertEqual([(c["company_id"], c["missing"], c["people"]) for c in cos], [(A, ["phone", "person"], [{"email": "a@rosa.example"}])])
        ledger = [{"company_id": A, "status": "found"}, {"company_id": B, "status": "not_finished"}]
        self.assertEqual(nightly.owed(cos, ledger, None, None), [])                                                        # A is found; B is archived
        self.assertEqual(nightly.owed(cos, [{"company_id": A, "status": "not_finished"}], None, None), cos)

    def test_main_emit_end_to_end_with_a_fake_engine(self):
        comp, led, que = (os.path.join(self.tmp, n) for n in ("c.json", "l.json", "q.json"))
        json.dump([{"id": A, "name": "Rosa", "emails": []}], open(comp, "w"))
        json.dump([{"company_id": A, "status": "not_finished"}], open(led, "w"))
        json.dump({"exported_at": "2026-12-14T07:32:00Z", "rows": [{"id": "q1", "company_id": A, "kind": "phone", "value": CAND["value"], "decided_at": None}]}, open(que, "w"))

        def engine(todo, ctx, state, api=None, apply=False, log=None):
            self.assertIsNone(api); self.assertFalse(apply)                                                                # the night never sends, never applies
            state.add_attempt(ATT); state.add_candidates([CAND])
            return {"companies": len(todo), "searched": 0, "applied": 1, "queued": 0, "rejected": 0, "blocked": 0, "cost": 0.0, "stopped": None}
        state_dir = os.path.join(self.tmp, "state")
        os.makedirs(state_dir)
        with open(os.path.join(state_dir, "candidates.jsonl"), "w") as fh:
            fh.write(json.dumps({**CAND, "value": "from an earlier night"}) + "\n")
        self.assertEqual(nightly.main(["--companies", comp, "--ledger-export", led, "--queue-export", que, "--emit", self.out, "--state-dir", state_dir], runner=engine, context=object()), 0)
        m = json.load(open(os.path.join(self.out, "manifest.json")))
        self.assertEqual([(e["file"], e["rows"]) for e in m["send_in_this_order"]], [("candidates-001.json", 1), ("attempts-001.json", 1), ("decide-001.json", 1)])   # tonight's rows only
        self.assertEqual([i["input"] for i in m["inputs"]], ["companies", "ledger", "queue"])
        self.assertEqual(m["send_in_this_order"][2]["queue_read_at"], "2026-12-14T07:32:00Z")

    def test_the_night_and_the_sender_hold_no_secret_and_open_no_connection(self):
        """ROUND 152.3: nightly.py may send on the engine's own login (--post), but only through engine_session.py — the file itself
        still holds no secret, opens no connection and names no person's session. sender.py has no sending path at all."""
        for name in ("nightly.py", "sender.py"):
            src = open(os.path.join(os.path.dirname(HERE), name)).read()
            words = ["Coo" + "kie", "SERVICE_" + "TOKEN", "Authori" + "zation", "Bea" + "rer", "by" + "pass", "urllib.re" + "quest", "http.cl" + "ient", "import re" + "quests", "psy" + "copg", "DATABASE_" + "URL", "pass" + "word"]
            if name == "sender.py":
                words += ["--po" + "st", "--app" + "ly", "engine_" + "session"]
            for word in words:
                self.assertNotIn(word.lower(), src.lower(), f"{name} must not contain {word}")

    def test_without_post_nothing_is_sent_and_apply_needs_post(self):
        asked = []
        main_args = ["--companies", self.companies_file(), "--state-dir", os.path.join(self.tmp, "state")]
        nightly.main(main_args, runner=self.fake_engine(asked), context=object(), engine_api=lambda *a: self.fail("no login without --post"))
        self.assertEqual(asked, [(None, False)])
        with self.assertRaises(SystemExit):
            nightly.main(main_args + ["--apply"], runner=self.fake_engine(asked), context=object())
        with self.assertRaises(SystemExit):
            nightly.main(main_args + ["--post", "--emit", os.path.join(self.tmp, "out")], runner=self.fake_engine(asked), context=object(), engine_api=lambda *a: "API")

    def test_post_and_apply_run_on_the_engines_own_login(self):
        asked = []
        main_args = ["--companies", self.companies_file(), "--state-dir", os.path.join(self.tmp, "state2"), "--post"]
        nightly.main(main_args, runner=self.fake_engine(asked), context=object(), engine_api=lambda base, refuse: "ENGINE-API")
        nightly.main(main_args + ["--apply"], runner=self.fake_engine(asked), context=object(), engine_api=lambda base, refuse: "ENGINE-API")
        self.assertEqual(asked, [("ENGINE-API", False), ("ENGINE-API", True)])

    def companies_file(self):
        p = os.path.join(self.tmp, "companies-post.json")
        json.dump([{"id": "c1", "name": "One", "missing": ["phone"]}], open(p, "w"))
        return p

    def fake_engine(self, asked):
        def run(todo, ctx, state, api=None, apply=False, log=None):
            asked.append((api, apply))
            return {"companies": len(todo), "searched": 0, "applied": 0, "queued": 0, "rejected": 0, "blocked": 0, "cost": 0.0, "stopped": None}
        return run


if __name__ == "__main__":
    unittest.main()
