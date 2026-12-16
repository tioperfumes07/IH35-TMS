# TIO contact-research law — L1, L2, L3, L4, L9 (ROUND 174.2, CC-2)

A clause without a passing guard is not in force. These five are enforced in CI (static wiring + the canonical case
tables in `scripts/perfume-research/research_law.py` and `page_guard.py`) and, on the research Mac, in data mode over
`~/Downloads/_claude-work/applists` (CI has no research folder; there data mode prints "skipped").

| Law | Rule | Guard |
|---|---|---|
| L1 | A lane reports the MAILABLE delta: mailable before/after and complete profiles before/after, measured on live engine exports (`lane_result.py`). Pages fetched and candidates queued are not progress. | `scripts/verify-lane-reports-mailable-delta.mjs` |
| L2 | No company or person name is the local part or the domain of one of its own addresses, unless its evidence prints the name as written apart from the address. | `scripts/verify-no-name-from-address.mjs` |
| L3 | No block / challenge / 404 / coming-soon / parked / captcha / 5xx page is saved as evidence; it is logged in `evidence/_refused-174-2.jsonl` so a retry routes elsewhere. A blocked company is not a researched company. | `scripts/verify-evidence-no-block-pages.mjs` |
| L4 | An evidence page's host is one of the company's own email domains or carries its name (official government registries excepted). Never a search-result, social, directory, whois or parking host. | `scripts/verify-evidence-host-matches-company.mjs` |
| L9 | Scope is judged per ADDRESS: a junk or out-of-scope address is dropped, the business keeps its other addresses. Out: freight, logistics, trucking, transportation, customs brokers, payroll, staffing, legal, accounting. In: perfume, fragrance, cosmetics, beauty, duty free, wholesale, import/export, distribution. Every token anchored. | `scripts/verify-prospect-scope.mjs` |

Bad evidence is MOVED to `applists/evidence-quarantine-174-2/` with `_moved.jsonl` (reason per file) — never deleted.
The only extractor is `scripts/perfume-research/extract_leaked.py`: plain-text evidence, line 1 URL, line 2 FETCHED, the
title is the first content line (there is no HTML `<title>` in a saved file).
