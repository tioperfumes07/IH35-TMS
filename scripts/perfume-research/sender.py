#!/usr/bin/env python3
"""sender.py — the checks every sender of a night's request files makes (ROUND 150.3). Pure: it opens no connection and holds
no login. The caller gives it a `post(entry, body) -> (http status, answer)` function: today the lead's loop in the owner's
tab, later whatever the owner allows. See sender.md.

  for each file of manifest.json, in order, that has no result yet:
    1. the file's sha256 must equal the manifest's           -> else REFUSED, nothing sent
    2. a decide file must not be older than the live queue   -> else REFUSED, nothing sent
    3. send; anything but 200 stops the run there
    4. write the result {file, status, inserted, duplicates} to results.json, next to the manifest
  A second run starts at the first file without a result, so nothing is sent twice.
"""
from __future__ import annotations

import hashlib
import json
import os

MANIFEST, RESULTS = "manifest.json", "results.json"


class Refused(Exception):
    """The file is not sent. `code` is checksum | stale_decide | missing."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def sha256_of(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def load(directory: str) -> tuple[dict, list[dict]]:
    """(manifest, results so far)."""
    with open(os.path.join(directory, MANIFEST)) as fh:
        manifest = json.load(fh)
    path = os.path.join(directory, RESULTS)
    results = json.load(open(path)) if os.path.exists(path) else []
    return manifest, results


def pending(manifest: dict, results: list[dict]) -> list[dict]:
    """The files still to send, in order: every file from the first one without a 200 result."""
    sent = {r["file"] for r in results if r.get("status") == 200}
    files = manifest["send_in_this_order"]
    first = next((i for i, e in enumerate(files) if e["file"] not in sent), len(files))
    return files[first:]


def check(directory: str, entry: dict, live_newest_decided_at: str | None = None) -> dict:
    """The body to send, after the checks. Raises Refused; then nothing of this file is sent."""
    path = os.path.join(directory, entry["file"])
    if not os.path.isfile(path):
        raise Refused("missing", f"{entry['file']} is in the manifest but not in the folder")
    got = sha256_of(path)
    if got != entry["sha256"]:
        raise Refused("checksum", f"{entry['file']} changed after the manifest was written (sha256 {got[:12]}…, manifest {entry['sha256'][:12]}…)")
    with open(path) as fh:
        body = json.load(fh)
    if entry.get("kind") == "decide":
        read_at = body.get("queue_read_at") or entry.get("queue_read_at")
        if not read_at:
            raise Refused("stale_decide", f"{entry['file']} does not say when the queue was read")
        if live_newest_decided_at and _t(live_newest_decided_at) > _t(read_at):
            raise Refused("stale_decide", f"{entry['file']} was built from the queue as read at {read_at}; a decision was made after that ({live_newest_decided_at}). Export the queue again and re-emit.")
    return body


def _t(stamp: str) -> str:
    """ISO times compared as text: same length, UTC, no fraction."""
    return stamp.replace(".000Z", "Z")[:19]


def result_of(entry: dict, status: int, answer: dict | None) -> dict:
    """What is written for one sent file. On a re-send the ledger answers inserted 0 and duplicates = rows: that is a success."""
    a = answer or {}
    return {"file": entry["file"], "status": status, "inserted": a.get("inserted"), "duplicates": a.get("duplicates"),
            "ok": status == 200, "resend": status == 200 and a.get("inserted") == 0 and a.get("duplicates") == entry.get("rows")}


def send_all(directory: str, post, live_newest_decided_at=None) -> dict:
    """Sends what is pending. `post(entry, body)` returns (status, answer dict). `live_newest_decided_at()` returns the newest
    decided_at of the live queue, or None; it is asked only before a decide file. Stops at the first refusal or non-200."""
    manifest, results = load(directory)
    done, stopped = [], None
    for entry in pending(manifest, results):
        try:
            newest = live_newest_decided_at() if entry.get("kind") == "decide" and live_newest_decided_at else None
            body = check(directory, entry, newest)
        except Refused as e:
            stopped = {"file": entry["file"], "refused": e.code, "message": str(e)}
            break
        status, answer = post(entry, body)
        r = result_of(entry, status, answer)
        results = [x for x in results if x["file"] != entry["file"]] + [r]
        with open(os.path.join(directory, RESULTS), "w") as fh:
            json.dump(results, fh, indent=1)
        if status != 200:
            stopped = {"file": entry["file"], "status": status}
            break
        done.append(entry["file"])
    left = [e["file"] for e in pending(manifest, results)]
    return {"sent": done, "stopped": stopped, "left": left, "complete": not left}
