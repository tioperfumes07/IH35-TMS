# ROUND L.76 — LEAD · review-tool flaws found while fixing Esperanza N19 + Sonia (12-09-2026 19:20 CT / 12-10 01:20 UTC)

Measured on live app.ih35dispatch.com while applying 520 Esperanza N19 + 143 Sonia line fixes (owner OK 12-09 17:50 CT).
Final proof: re-export 19:17 CT — N19 linked 2,072 / review 25 / unmatched 9; Sonia linked 520 / review 23 / unmatched 22; every fixed line equals its decision, 0 other lines changed.

| # | Flaw (measured) | File / rule | Required value | Seat · PR · guard | Due UTC |
|---|---|---|---|---|---|
| F15 | `POST rows/bulk {action:"link_item"}` on an already-linked row returns `{"rows":1,"linked":0,"skipped":[]}` and changes nothing (row 0bcc3433…, 12-09 18:00 CT). Single `rows/:id/confirm {item_id}` on the same row relinks it (rows_linked:1). | desk.service.ts `bulkReview` link_item path | link_item relinks matched rows exactly like confirmRow, or returns each row in `skipped` with a reason — never silent 0 | CC-2 · one PR · guard `review-bulk-link-relinks-matched` | 2026-12-10 20:00 |
| F16 | `rows/:id/confirm {create_new:true}` → 500 `item_needs_a_name` for "VINCE CAMUTO HOMME B/MIST" (row 86b16374…). The UI has no way to give the new item a name; owner is stuck. | desk.service.ts confirmRow L1035; desk.routes.ts confirm schema | confirm accepts optional `{brand,name,size_ml,conc,gender,flags}` for create_new; error returns 400 with the parsed reading, never 500 | CC-2 · one PR · guard `confirm-create-new-named` | 2026-12-10 20:00 |
| F17 | create_new built wrong identities, measured on 169 new items: brand lost (`BODY · 212 VIP ROSE…`, `SIGNATURE · MT BLANC EXPLORER`, `FRESH · POLO SPORT FRESH`), words cut (`VIVA JUICY` for VIVA LA JUICY, `LE INTENSE` for LE MALE LE PARFUM, `LOLITA LEMPICA · LE`), and 9 twins of existing items (Le Male Intense 125, LVEB Intensement, Uomo BIR Purple, Toy Story, Polo Sport Fresh, AdG Profondo 125, SWY Intensely, Lolita Le Parfum, NR Her). LEAD corrected 76 names and moved the 9 lines by hand. | normalize.ts identity (RC3/RC4/RC8 in L.75) | covered by L.75.1/L.75.2 — add these 9 pairs as fixtures that must resolve to the existing item | CC-1 + CC-2 (existing L.75 PRs) | per L.75 |
| F18 | 429 rate limit hit at ~2 confirms/sec; create_new takes ~5–10 s each (reloads ~34k-item index per call). | desk.routes.ts RL_WRITE; confirmRow `loadIndex` | create_new reuses a cached index; confirm limit fits a 500-line review | CC-2 · same PR as F16 | 2026-12-10 20:00 |

Evidence: Downloads/12-09-2026-ESPERANZA-N19-SONIA-LINE-FIXES.xlsx (every line, before → action → now).

## Added 12-09-2026 19:35 CT (01:35 UTC 12-10)
| # | Flaw (measured) | File / rule | Required value | Seat · guard | Due UTC |
|---|---|---|---|---|---|
| F19 | `POST item-file {brand:"DOLCE & GABBANA",name:"THE ONLY ONE",size_ml:100,conc:"EDP",gender:"W"}` → 400 "already the item THE ONE · 100 ml · EDP · Women". "ONLY" is in the stopword list (normalize.ts L290), so The Only One cannot exist apart from The One. | normalize.ts stopwords | drop "ONLY" from stopwords when not inside a vendor tail like "(ONLY USA)"; fixture: THE ONLY ONE ≠ THE ONE | CC-1 · guard `identity-keeps-only-in-name` | 2026-12-10 18:00 |
| F20 | Brand words cut from item names on create/edit: "ARI 3PC SET" → "ARIANA GRANDE · 3PC SET BODY SET"; "COACH FOR MEN 3PC SET" → "COACH · 3PC SET SET"; "ELLEN TRACY 3PC SET" → "ELLEN TRACY · 3PC SET SET"; "OSCAR 3PC SET" → "OSCAR DE LA RENTA · 3PC SET SET" ("SET SET" doubled too). | normalize.ts brand-word strip + displayNameOf | a name that IS the product name (ARI, COACH, OSCAR) stays; "SET" never doubled | CC-1 · guard `display-name-keeps-product-word` | 2026-12-10 18:00 |
