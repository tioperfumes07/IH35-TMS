# Contact Match Engine — source runners (PR-C, ROUND 134.2)

Design: Contact Match Engine design (lead, 2026-12-13), sections 5, 7, 9 and 11 (scenarios 19-24).
Rules: `apps/backend/src/perfume/contact-match.rules.ts` — the runners call them through `rules_bridge.ts`; no rule is re-written in Python.

| File | What it does |
|---|---|
| `runners/base.py` | `candidate()` refuses a fact with no saved evidence file or from a source that is never evidence. `finish()` keeps a value only if `valueInEvidence()` is true. `Context` holds the page reader and the paid search behind `spendGuard()`. |
| `runners/owner_data.py` … `linkedin.py` | One runner per source, in the order of design section 5. `linkedin.py` is an interface only: it records "blocked: needs the owner's signed-in browser". |
| `run_engine.py` | Per company: `pendingMethods()` → runner → `scoreCandidate()` → ledger. **Dry run unless `--post`.** It writes a blank profile field only with `--post --apply` and decision `applied`. |
| `nightly.py` | The one nightly entry: companies whose `researchStatus()` is `not_finished`, at most $2, one summary line. `npm run perfume:research:nightly -- --companies <file>` |
| `tests/` | `python3 -m unittest discover -s scripts/perfume-research/tests` — saved page fixtures, no network, no paid search. |

## Environment

- `EXA_API_KEY` — search. Without it every search method is "blocked", never "done".
- `PERFUME_API_BASE`, `SERVICE_TOKEN_SECRET` — only with `--post`. The job authenticates as a service (`Authorization: Bearer <secret>`, the pattern of `apps/backend/src/auth/service-token.middleware.ts`), never with a person's browser session. Every row it writes carries `found_by` / `decided_by` = `engine`.
- No key is ever read from a file in this repo.

## State and resuming

`<state-dir>/attempts.jsonl` and `candidates.jsonl` (default `~/Downloads/_claude-work/research-engine`) are the dry-run output and what makes a run resumable. A method with a `done` row is not run again. A refused search, a robot check, or a run stopped by `--max-usd` leaves the method owed.

## Where it runs

On the owner's Mac: the page reader is real Chrome there. Scheduling the nightly entry is a step for the owner or the lead.
