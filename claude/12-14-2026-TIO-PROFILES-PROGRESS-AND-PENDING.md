# TIO Perfumes — contact profiles: progress and what is pending
Written by the Lead, 12-14-2026 16:55 CT (22:55 UTC). Numbers from the live app and the engine's own export (3,171 live companies, 5,005 people).

## THE OWNER'S DEFINITION (16:45 CT, supersedes everything earlier)
A profile is correct when it has: a real business name (not an email used as the name) · at least one EMAIL (he sends lists) · the right people attached, each person once, with real names · his phone contacts linked to their company.
Role (owner / sales / accounting…) helps him know who to call but NEVER blocks a profile. Address, website and phone are nice to have — they never block and never go to his review screen.

## STATUS AGAINST THAT DEFINITION — 3,171 live companies
| State | Count |
|---|---|
| READY — business name + email + a named person | 1,071 |
| EMAIL, NO NAMED PERSON | 357 |
| EMAIL ONLY — the record is named after an email (442 of them are a person on free mail, 16 on a business domain) | 458 |
| NO EMAIL — cannot be mailed at all | 1,285 |
Full list: ~/Desktop and ~/Downloads/12-14-2026-TIO-Profiles-Status-By-Email.csv (one row per company, state, emails, named people, role, domain, first email).

## DONE TODAY (proof in the app)
- His own mail read end to end for this: 125,755 messages indexed, 9,264 read for the leaked profiles, 1,694 invoice/price-list documents opened, ~7,000 signature blocks.
- Mail match: 393 trade senders at 247 companies — all 247 already in the app. 8 perfume senders not in the app created.
- Signatures + letterheads applied: 27 phones, 84 addresses, 14 websites, 14 people, ~90 extra numbers.
- Phone contacts: 794 unassigned classed by phone (A outside US/MX 90 · B US outside Laredo 185 · C Mexico 398 · D Laredo 19). 228 card numbers found printed in a company's mail. 141 + 67 linked. 33 companies CREATED from cards that carry their own business email.
- Engine: own login live (owner stored the credential 16:38 CT), first real run writing from saved evidence.
- Review queue: 47 decisions posted; 90 same-as-on-file rows found and 85 cleared (e.g. "732-515-9357" vs "+1 (732) 515-9357").
- Sources measured and STOPPED as useless for this: Facebook (0 matches in 17 companies; no phone/email search), paid name search (2 websites in 445), Google by phone (caller-ID pages only).

## PENDING — ordered, with who has it
1. CC-1 · needs-eye grouped by company + one address line + Accept all/Reject all; never queue a value equal to the one on file; Sort-contacts table gear + rows per page + pager; a "Phone contacts" filter that shows the 523 unassigned cards with the company written on the card and the card email. PR deployed by 23:40 UTC.
2. CC-1 · NEW: POST /perfume/people/merge-one {keep, ids[]} — there is no way to merge two people today (probed 404). Needed for Nithin / Nithin Muktesh and Acme Zach / Zach Shifflett.
3. Lead · auto-assign by domain: any email at a company's own domain goes to that company with no review. The 11 acme-lux.com people should never have been suggestions.
4. Lead · person dedupe across every company once merge-one exists.
5. CC-2 · the 1,285 companies with NO EMAIL: harvest an address from his mail (any sender at that company's domain), from the saved own-site pages under applists/evidence (mailto: / info@), and from the leaked list by domain and name.
6. CC-2 · the 357 with an email but no named person: name the person from the mail display name and the email local part.
7. CC-2 · the 458 email-named records: business name where the mail gives one; the 442 free-mail ones are individuals — give them the person's real name.
8. CC-3 · sister companies are NEVER merged: company_relations (sister / same owner / same group), "Link as sister companies" instead of Merge when names or domains differ, backfill RS Trading ↔ Liberty Perfumes (Harish), and list every merge done today for his review.
9. CC-3 · person role field (owner / partner / sales / purchasing / accounting / logistics / warehouse / other) — optional, never a blocker.
10. Engine rules so no seat can regress it: certain → write it · possible → queue grouped by company · unproven → leave and say what is missing.

## CANCELLED (he said they are not what he needs)
Google Places address lane, Exa paid name/website search, LinkedIn and Facebook company hunting for addresses and websites.
