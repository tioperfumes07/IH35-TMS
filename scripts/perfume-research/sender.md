# Sending a night's research files (ROUND 150.3)

`nightly.py --emit <dir>` writes one flat folder. Nothing in it has been sent. A sender — today the lead's loop in the owner's logged-in tab — sends it. Every sender follows the same rules; `sender.py` holds the checks and no connection of its own.

## The folder
- `candidates-NNN.json` → `POST /api/v1/perfume/research/candidates`, body `{candidates: [...]}`, at most 500 rows.
- `attempts-NNN.json` → `POST /api/v1/perfume/research/attempts`, body `{attempts: [...]}`, at most 500 rows.
- `decide-NNN.json` → one `POST /api/v1/perfume/research/candidates/{id}/decide` per row, body `{decision, reason}`. The file is `{queue_read_at, decisions: [{id, decision, reason}]}`.
- `manifest.json` → `send_in_this_order` `[{file, kind, method, path, rows, sha256}]`, `expected_summary_delta`, `inputs` (each input file with the time it was saved and the time it was read).
- `results.json` → written by the sender: `[{file, status, inserted, duplicates, ok, resend}]`.

## Rules, in order, for each file
1. **Checksum.** The file's sha256 must equal the manifest's. If not: refuse the file, send nothing more.
2. **Stale decide.** Before a decide file, read the live queue's newest `decided_at`. If it is later than the file's `queue_read_at`, refuse: someone decided after the export. Export the queue again and emit again.
3. **Send.** Anything but HTTP 200 stops the run at that file. For a decide file, stop at the first row that is not 200.
4. **Re-send is success.** `inserted 0` with `duplicates` = the file's rows means the ledger already has them.
5. **Result.** Write the file's result to `results.json` before sending the next file.
6. **Resume.** A new run starts at the first file without a 200 result. Nothing is sent twice.

## Never
No cookie is copied, no service secret is used, row-level security is never bypassed. The sender acts as whoever is logged in.
