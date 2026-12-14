# TIO Perfumes — contact profiles: every Owner request of the last 72 hours and its measured status

Written by the Lead, 12-14-2026 14:50 CT (20:50 UTC). Source of the requests: the conversation register (Owner messages verbatim). Numbers: live app (`/api/v1/perfume/contacts/completeness`, `/research/summary`) and `~/Downloads/_claude-work/applists/`.

## Standing laws for this work
- Do not delete any data — archive, merge or move only.
- No RLS bypass, no impersonation; writes go through the Owner's signed-in tab or (from 152.3) the engine's own login with blank-only policies.
- Evidence rule: a value is written only from the business's own site / own social page / official registry / tenant or trade-show page printing the exact email / the Owner's own mail (signature or letterhead line). Directories, people-search and caller-ID sites, AI summaries are not evidence. Fill blank only; conflicts are logged, never overwritten.
- Businesses only; no people-search sites; no CAPTCHA solving; no account creation.
- HK company names stay off client-facing material. Price list campaign 1b817475 stays draft until the Owner says "send".
- Exa key only in the master keys file on the Desktop; never in repo, register, journal or chat.

## Requests and status

| # | Owner request (date CT) | Status 12-14 14:50 CT | Proof / file |
|---|---|---|---|
| 1 | Create and complete a profile for every leaked email (12-12, repeated 12-14 11:49) | 1,229 leaked records exist (1,202 live). Complete 225 at the 00:50 CT re-count; re-count pending after today's applies | `leaked-status-final.json` |
| 2 | Use what we already hold: current vendors, friends, phone contacts, his mail | Mail match done: 8 mailboxes, 125,755 messages; 393 trade senders at 247 companies, all 247 in the app; 123 of them had phone+address+website before today's signature apply | `151-1-senders.json`, `151-1-summary.md`, `trade-incomplete.json` |
| 3 | Search tioperfumes07, jpm, acct, direccion operaciones, hotmail boxes, compras for quote / needs list / urgent quote / new contact and create or merge those profiles (12-13 16:08) | Done twice (12-13 scan: 898 counterparts, 31 imported; 12-14 CC-1 151.1 per-sender file). 8 perfume senders not in the app → being created 12-14. operaciones@, compras@, ventas@ are not accounts on the Mac (seen only as recipients) | `151-1b-create.json` |
| 4 | Research the rest on Google, LinkedIn and other tools | Exa email lane 903/903 (90 own-site hits applied); LinkedIn lane 23/124; registries TX/NY/CT/CO done, FL/NJ/CA/PA blocked by robot check; DENUE (MX) 462 → 45 matched. Owner added $25 Exa credit 12-14 14:43 CT → ROUND 154 name-search lane on the incomplete real correspondents and leaked companies | `exa-stats.json`, `145-3.json`, `146-*.json`, `box-154-*.json` |
| 5 | Find the companies behind the unassigned phone cards by their numbers and assign them (12-13 22:04) | 576 cards searched; 34 assigned | `phone-hits.json`, `phone-stats.json` |
| 6 | Build an engine that always does this matching correctly (12-13 22:07) | Contact Match Engine live: rules, ledger (4,985 candidates = 1,927 applied · 494 queued · 2,564 rejected), review tabs, reconcile-on-write. PRs #30773 … #30841 | `apps/backend/src/perfume/contact-match.rules.ts`, `scripts/perfume-research/` |
| 7 | "Let it login" — the engine may write on its own (12-14 11:55) | ROUND 152.3 (CC-3): engine identity, blank-only policies and trigger, off switch. NOT finished — PR #30842 is a finding only; network outage 12:20–14:32 CT; new deadline 15:30 CT login, 16:15 CT first run | box `12-14-2026-CC-3-ROUND-152.3.md` |
| 8 | Worldwide Perfumes vs Miami Trading Zone — same company? | Merged into Miami Trading Zone LLC (20 contacts; note "also traded as Worldwide Perfumes LLC") | app record |
| 9 | "Español-Jose" — which company? | Euromaster Ventanas y Puertas Españolas, Saltillo — confirmed by its own page and a 2018 mail; kept | app record |
| 10 | Signatures in his own mail as a source | CC-2 150.2: 4,966 messages / 808 senders / 568 signatures → 160 companies: 218 phones, 51 addresses, 130 people, 67 titles. Applying 12-14 14:35 CT from the Owner tab | `150-2.checked.json` |
| 11 | Complete the profiles and the research today (12-14 14:43) | Running: signature apply; 154 Exa lane; 153.2 letterheads from invoices/price lists; 153.1 leaked × mail; 152.3 engine | updated when each lands |

## Whole database (live, 12-14 12:04 CT)
3,167 live companies · complete 434 · no phone 1,936 · no address 1,436 · no website 1,753 · no named person 1,721 · email-named 458. Origins: Master Database 1,851 · BBB research 458 · other web research 458 · Google 217 · LinkedIn research 182 · market directory 1.

## Open, not done
- Engine login (7).
- Queue clean-up: 494 queued rows incl. 50 DENUE.
- Leaked re-count after today's applies.
- LinkedIn lane 101 companies; 3 remaining DENUE card matches; 24 mailbox-key values to list before applying.
- Role audit (customer / vendor) against QuickBooks and app records.
