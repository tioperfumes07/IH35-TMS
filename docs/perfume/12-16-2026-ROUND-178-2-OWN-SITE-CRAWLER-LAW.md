# ROUND 178.2 — own-site contact crawler: evidence URL law (CC-2, 2026-12-16)

**Law.** A research candidate read from a company's own website — phone, address, city, state, zip, country, legal name
(`company_name`, which fills `legal_name`), or a named person (`person_name`) — carries:

- `evidence_url`: the exact page that was fetched. Its registrable host must equal the registrable host of that company's own `website`.
- `evidence_text`: the saved line that carries the value.

A candidate with no `evidence_url`, with no `evidence_text`, or with a URL on any other host (a directory, a marketplace, a social page, another firm) is not evidence.

**Fill blank only.** A field already on the record never becomes a candidate. A different value is logged in the lane's conflicts file and is never queued.

**Guard.** `scripts/verify-own-site-evidence-url-required.mjs`, run as verify-step 20355.
- It scans every committed `docs/perfume/candidates/*.json` and runs a case table that must fail on a missing URL and on a foreign host.
- It also checks that the crawler (`scripts/perfume-research/own_site_crawler_178.py`) refuses a redirect off the company's site and judges each page with `page_guard` before saving it.
