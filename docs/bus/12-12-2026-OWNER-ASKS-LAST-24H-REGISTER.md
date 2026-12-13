# OWNER ASKS — last 24 h (12-11 09:32 CT → 12-12 09:52 CT) — measured status

Source: owner chat, CONVERSATION REGISTER 12-11, IH35-CLAUDE-JOURNAL, repo PRs #30535–#30594, live app (12-12 09:55 CT).
Scope: TIO Perfumes only. Status = DONE only with a live proof line.

| # | Owner ask (CT) | Status | Proof / what is left | Owner of the rest |
|---|---|---|---|---|
| 1 | 09:32 Euro + Jizan (Ardalan) lists both uploaded? | DONE | both current Dec 11 on the desk | — |
| 2 | 10:47 United has 2 lists (USA + Panama) | DONE | mail rule split B2B→United USA, EXPORT→United Panama; re-imported | — |
| 3 | 10:49 daily automatic upload engine | DONE | runs daily; L.125 #30571 formula cells, L.127 #30575 EXW/FOB price + "Item" name | — |
| 4 | 11:31 cannot open PERFUMES 008 …12-2-26-Updated_3.xlsx | DONE | both versions copied back to Desktop, open | — |
| 5 | 11:45 EXW <COUNTRY>, offer, +10 %, est. landed (+$1, up to $0.25), highlighted | DONE | #30534 workbook; #30578 desk grid live (JIZAN EXW DUBAI, United Panama EXW PANAMA, WCDI EXW HONG KONG) | OPEN: owner names the Netherlands vendor(s) |
| 6 | 13:57 who else has Armaf Odyssey Mandarin Sky 6.8 can | DONE | answered: PCA $2.45, United USA $2.16, Jizan $1.90 EXW → $3.25 landed | — |
| 7 | 12:21 best plan, all coders, fast-merge, perfumes only | DONE | ROUND 103 + 104 all merged (#30547 … #30590) | — |
| 8 | 11:42–16:24 brand/duty-free typing; How it started; filter + multi-sort every tab; phone beside email; mail since 2008; TFWA Singapore | DONE | #30535/#30542/#30544/#30548 How it started; #30549/#30550 filters + multi-sort; #30553 phones; #30555 mail extractor; TFWA Asia Pacific 2022 Singapore created, 12 companies linked | — |
| 9 | 16:24 + 21:59 + 22:48 LinkedIn for every contact / every email, create profiles | IN PROGRESS | 171 connections → companies + people created with LinkedIn url/title/location (171/171 written); search of 1,531 named + email contacts at 702 — 99 matches written. LinkedIn PAUSED the account's search 12-12 00:20 CT ("unusual search traffic") | LEAD: resume 25–45 s pace after the pause lifts (check 12:30 CT) |
| 10 | 16:38 LinkedIn invites ~100/week, small wholesalers/distributors, no note | PARTIAL | 16 sent 12-11; 12-12 batch held (account search paused) | OWNER: hold or send once linked |
| 11 | 17:05 Kumar / Parlux / QFG leads = customers | DONE | 15 set live; #30547 makes imports default to customer | — |
| 12 | 18:26 Luis Sanson = Cosper, Dominican Republic | DONE | Cosper S.R.L. (DR), Luis Sansón Retail & Purchases Director, duplicate archived | — |
| 13 | 18:39 merge duplicate emails/phones, assign to correct companies | PARTIAL | 21+12 same-person pairs merged; 81 + 50 phone cards attached; LEFT: 663 unassigned phone cards (115 strict suggestions), 13 same-phone groups, 8 card collisions | CC-2 ROUND 105.2 |
| 14 | 19:36 / 19:37 / 20:02 finish all, fast-merge law | IN FORCE | all coders on fast-merge | — |
| 15 | 20:30 root issues, permanent fixes | DONE (this round) | L.121–L.130 merged and proven live (D365 import, warehouse key, HK sales, column guard, barcode = item, one merge engine, majority rename, contact name match) | — |
| 16 | 20:37 no item twice; rebuild matching engines; UPC most-common description | PARTIAL | live 33,934 items: names with another item's barcode 0 (was 275); same-name with one/no barcode 0 (was 50); symbol brands 0 (was 56); doubled flag words 0; own barcode in name 0 (was 33, fixed 12-12 09:55); LEFT: 22 same-name groups with DIFFERENT barcodes (separate products, same name); 54 items brand ?/UNDEFINED | CC-1 ROUND 105.1 (22 groups) · CC-3 ROUND 105.3 (54 brands) |
| 17 | 21:59 search all companies' emails + phones | PARTIAL | Google lookup exhausted (306 companies with no phone/email, all looked up in 30 days, 1/8 yield); mail 2008+ gave 5 phones + 1 website | CC-3 ROUND 105.3 (mail-dump signatures for the 306) |
| 18 | 12-12 09:52 list all asks, save in repo, all coders complete | THIS FILE + ROUND 105 | — | — |

Owner questions still open (one line each): Netherlands vendor name for EXW · hold or send LinkedIn invites while LinkedIn search is paused · 22 testers + 39 all-reports rows have no price source (owner prices) · 4 unassigned price-list senders (prestigesupply, michaelmalul, questerusa, WCDI offers) · HK sales re-upload needs a DELETE grant (replace rule).

---

## 12-12-2026 — owner messages 09:58–10:06 CT (verbatim) and every point in them

### 09:55 CT (with WCDI screenshot: office Causeway Bay, Hong Kong)
"van caemp and amine from bs they are in holland and england. from hong kong, look at the"
- P1 Van Caemp → EXW (Holland/England). Found in Apple Mail: "Van Caem Fragrance" sales.fragrance@prestigesupply.com; ponc.torras@prestigesupply.com is the same company (unassigned sender since 12-08: Testers Offer, 30ml Stock Offer). Status: OPEN — vendor not yet created; country per signature to confirm.
- P2 Amine (B&S) → EXW. Measured: Amine Somrani = B&S Brand Distribution BV (B&S Group), asomrani@bs-htg.com, phone card "Holanda-Bs Group". NOT the app's US vendor "B&S Fragrances and Cosmetics" (bsfragrances.com, 631 fax). Lead wrongly marked the US one ENGLAND, reverted same session (exw_country null). Status: OPEN — B&S Group has no vendor/list in the app.
- P3 WCDI = HONG KONG. DONE (EXW HONG KONG live).

### 09:58 CT
"search their emails in my mail app and you get the data from there. search, you hvae in the app all the contacts search all lists"
- P4 Use Apple Mail + app contacts + all lists for vendor identity. DONE for lookup (Envelope Index + perfume.contact_* searched).

### 09:59 CT
"anyhow we are dfrifintg, and deviating. is the engine complete is my file complete? read the registry, repo, conversations etc so you get all pending tasks complete and done. do it now. read the instructions etc."
- P5 Is the engine complete? Measured 15:58 UTC: design steps 1–2 done; step 3 partial (desk grid still cost-plus "target"); step 4 WRONG — confirm-prices writes desk cost-plus target_price_margin, not the engine price. all-reports had sales hard-coded null (M3 never fired) → L.132.
- P6 Is my file complete? On-hand file: P&B 4,457 / 3,970 priced / 487 NEEDS / 0 below (owner 4,458 / 3,978 / 480 / 0); Acc 397 / 175 NEEDS (owner 396). Testers 641 / 619 / 22 / 0 / sold 111. NOT complete until L.132 live + re-measure + files saved to Desktop + Downloads (replace, not new).
- P7 Read registry, repo, conversations, instructions; finish all pending. IN PROGRESS.

### 10:06 CT
"you must always read my entire message before you begin working, add all points and requests to repo so they do not get lost. all you must save in repo and never lose anything. once you finish this, you then continue teesting all the enginnes, create adn poerfect, research items, lists, etc. remove duplilcates, etc. the most reliabjle upcs will come from perfume center, msimi trading, our own hk inventory from december and november. and remember the engines with slang, double language, spanish, our own rules, and laws, logic, reserarch on line for brands, amazon mexico usa, mercado libre, for any reference etc. and remember if all items pass or any work passes local tests then you and all coders must folow fast merge law, the fast 4 minute weekend merge method."
- P8 LAW: read the whole message before working; every point saved in repo (this section).
- P9 After this: keep testing all engines; create and perfect.
- P10 Research items and lists; remove duplicates.
- P11 UPC reliability order: Perfume Center of America (PCA) · Miami Trading Zone (MTZ) · own HK inventory December + November.
- P12 Engines must handle slang, two languages (Spanish/English), owner rules, laws, logic.
- P13 Online research for brands: Amazon Mexico, Amazon USA, Mercado Libre, any reference.
- P14 LAW: local tests pass → fast-merge (4-minute weekend method) for lead and all coders.

### Status 12-12 10:22 CT (live 16:20 UTC)
- P5 engine: steps 1, 2, 4 (L.133 #30602) DONE; step 3 desk grid → CC-2 ROUND 106.1 (deadline 22:00 UTC). L.132 #30600 fixed sales null in all-reports + loader cost/landed.
- P6 files: on-hand priced EXACT vs owner (P&B 3,978 = 3,978; Acc 249 = 249), 0 below cost; 1 item (68294) tab differs. Testers 641 / 619 / 22 NEEDS (honest: no Price 10, owner's 12-10 vendor prices gone). Both files replaced on Desktop + Downloads 10:21 CT.
- P1/P2 OPEN: Van Caem (prestigesupply.com) and B&S Group BV (bs-htg.com) have no vendor or price list in the app — create when their lists arrive / owner confirms which country each.
- P14 fast-merge law: re-sent to CC-1/2/3 10:18 CT; lead PRs #30600 #30601 #30602 #30603 merged same minute.

### 11:04 CT — owner: "Yes I need you to finish all pending" — status 11:17 CT
- Sales tabs in the workbook: DONE L.135 #30616 (totals = HK source $1,441,903.31 net). Color defect: DONE L.136 #30617. Files replaced 11:15 CT.
- Desk engine Suggested + Apply: DONE CC-2 #30614 (live 15:39 UTC).
- IMH Dec PDFs: no prices (availability chart) — nothing to import. Quester Dec 11: imported.
- OPEN: Downloads cleanup (204 items) needs an owner-confirmed delete list; 68294 C&E mini set tab (1 item vs owner file).

### 11:19 CT "Clean let's go. I follow your recommendation." / 11:21 CT "Continue testing ... fix every engine" — status 12:00 CT
- Downloads 204 → 120 (30 moved to HK folders, 60 to Trash, 12 boxes saved to repo first #30619). 68294 stays on the size rule (recommendation).
- Price-engine invariant test (1,530 in-stock items, 12-10 design rules) → 3 defects fixed + live: L.137 #30620 (247 tester raises above my list; Apply would have written them), L.138 #30621 (testers "Our list price" was 70% of regular), L.139 #30622 (Laredo Esperanza + Broadway never matched by name; coverage 94 → 271).
- Live after: raised 0, below cost 0, priced 1,357/1,530. Files replaced 11:35 CT (testers 641/621/20 NEEDS; on-hand 3,978/249 priced).
- For the duplicates engine (evidence, not merged): Tommy Now Girl 7640496670276 vs 7440496670276; Marc Jacobs Perfect (gender blank twin); YSL MYSLF Parfum (Esperanza twin without UPC).

### 12-12 11:13 CT — L.143/L.144/L.145
- Nov vs Dec tabs fixed (#30629, #30631): On both 3,986; Not on current 32 / 10,083; Not on 11-17 911 / 7,009. Nov 218,485 and Dec 210,859 tie to prod.
- Void route for non-current inventory reports live (#30630). Voiding 42a0d07c + e44027dc waits on owner yes (auto mode blocked).

### 12-12 13:40 CT — L.146–L.149, void, relinks
- Voided superseded Dec-07 reports 42a0d07c + e44027dc (owner yes 13:12), kept with reason, lines intact (16,797 each).
- L.146 #30633: NEEDS reason truthful when a vendor cost exists (5,511 of 7,969 rows).
- 6 VS Fantasies regular offer rows were on TESTER items; relinked by HK# + UPC + description (rows 946/949/952/955/958/961).
- L.147 #30634: export my-list = the HK line's own offer row, else lowest (was highest). L.148 #30636 / L.149 #30637: Price 10 = 008 first, else any line of the item, in app and export.
- Live: app vs file 1,574 same / 19 per-HK-line / 0 gaps (was 3). On-hand 4,012 priced / 445 NEEDS / 0 below cost. Testers 630/641, 0 above own list.
- For the matching lane (not touched, L.141b #30638 unboxed testers): VS Pure Seduction tester 4be8f18a vs NP fb6da1f7 (offer row 960 sku 101316 $5 on 4be8f18a, HK puts 101316 on fb6da1f7); Aqua Kiss 882450c1 vs NP 81889454 (row 948 sku 101346).
- Offer-list duplicates for owner decision: Malul Ocean Noir Parfum $52 (UPC 810181100617) vs EDP $39 (745178710411) — one item, two UPCs; Tous Kids Girl NEW tester (8436603331029) vs tester (8436038838216); Paco 82990 rows 637/639 $18.50/$18.55; JPG Le Male tester 102470/43204 $41/$43.

### 12-12 12:49 CT — Malul Ocean Noir split DONE (owner 13:33)
- PARFUM item 7a8a7ef9 (UPC 810181100617, HK 111198, list $52) split from EDP e13f9d52 (UPC 745178710411, HK 109560, $39). L.150 #30640, L.150b #30641.
- Moved: 2 current list rows, HK aliases, 10 stock lines, 3 sales periods, 5 sales lines. Old non-current list rows stay as history.

### 12-12 14:04 CT — OWNER MESSAGE (verbatim)
> yes split into two- nothing should be listed twice in my lists unless its old upc and new and the newest one should say new. i am on the app, and afnan 9am appears twice, nothing should be duplicated, you are not checking how the app works, check and fix the engines never duplicates, not mislabeled etc. make sure all filters and additions work. the excel file i had asked for was in one tab all my invnetory items from both lists that we have in stock in laredo. with last cost avg cost, rec date, aging, the offer price i had uploaded the price 10 if different as well all with the margins and then the competition in laredo, esperanza, broadway, omni, sonia. and the lowest price with new margins. on another tab i wanted the other reporta with all the relevant data, the purchase compare vendors, trding sell to my vendors, wholesale vs competition, list analysis. etc.

Points read:
1. Split Tous Kids Girl NEW tester vs older tester into two items (YES).
2. LAW: nothing listed twice in my lists — only exception old UPC + new UPC, and the newest one says NEW.
3. Afnan 9am appears twice in the app — find root cause, fix engines: never duplicates, never mislabeled. Check how the app actually works (live screens), all filters and additions.
4. Excel tab 1 = ONE tab: every inventory item from both lists (regulars + testers) in stock at Laredo 008 — last cost, avg cost, received date, aging, uploaded offer price, Price 10 if different, margins on each; Laredo competition Esperanza, Broadway, Omni, Sonia; lowest price with new margins.
5. Excel other tab(s): purchase compare vendors, trading (sell to my vendors), wholesale vs competition, list analysis, etc.

### 12-12 14:35 CT — OWNER MESSAGE (verbatim)
> The app is supposed to be able to produce These reports on excel, make sure the app produces all these reports in one excel tab by tab etc with all the conditions selected etc design that and get it built as well

Points read:
1. The APP itself (a button, not the lead) must produce the workbook: all these reports in one Excel file, tab by tab.
2. "With all the conditions selected": the owner picks the conditions (filters: which reports/tabs, brands, kinds, gender, sizes, my lists, vendors/competitors, Laredo-only, margin %) and the file honours them.
3. Design it, then build it live (L.159).

### 12-12 15:30 CT — L.152–L.159 status (owner 14:04 + 14:35)
- Afnan 9am twice, root causes: (1) desk Name hid TESTER — L.152 #30647 shows "· TESTER / SET / MINI"; (2) Items > Duplicates only matched identical keys, always 0 — L.153 #30648 finds near-duplicates.
- 151 same-product duplicate items merged via /stock-linkage/link (all verified merged). 1 wrong merge (9 AM POUR FEMME tester) split back with its 27 lines. 2 Brit Rhythm tester lines moved to tester items.
- Afnan 9am: Esperanza "9AM M (WHITE)", Sonia "9AM BLANCO", B&S row (barcode in SKU) moved to UPC 6290171002345; "9AM WHITE" retired. Pour Femme items renamed "9 AM POUR FEMME". Afnan 9PM Women renamed "9PM POUR FEMME" (UPC 6290171072607); Sonia plain "9PM" moved to 9PM Men.
- Splits (owner yes): Tous Kids Girl NEW (HK 109666), Tous Kids Boy NEW tester (HK 109665) + sample NEW (HK 109737), Malul Ocean Noir PARFUM tester (HK 111278), D&G Devotion women tester (HK 108934).
- L.154 #30649 typed names shown as typed; L.157 #30655 re-save fixes a stale shown name.
- L.155/L.156 #30654: workbook tab 1 "Laredo 008 stock" + Purchase / Trading / Wholesale / List analysis tabs; Omni added as Laredo store (no Omni list anywhere); blank HK cost no longer shows $0 on the desk (was 226–235 rows).
- L.158 #30657: Laredo tab one row per item (0 descriptions twice; 11 joined rows).
- L.159 #30664 (the other session also used "L.159" for #30662 contacts): All reports (Excel) from the app with conditions — Reports hub panel (17 tabs; Kind, Gender, Brand, Size, Competitors, My list, search, margin percent) and a desk button that carries the desk's current conditions; "Conditions" tab first. Live proof: the button sent tabs=laredo&category=Tester+Women → 260 items / 11,102 units = read-only DB 260 / 11,102; unknown tab → 400.
- Files replaced (Desktop + Downloads): on-hand 18 tabs, Laredo 1,537 rows / 210,859 units / 0 below cost / 0 cost $0; testers 641 / 630 priced / 0 above own list.
- Owner calls pending: Carolina Herrera "CH MEN" 8411061665091 vs "HERRERA MEN" 8411061080573 (which is NEW); Halloween Man vanity case '25; Items > Duplicates: 22 gift-set groups, 88 old/new-barcode groups, 11 gender-ambiguous groups; Omni price list needed; Sonia "9AM CAJA NARAN" unverified.

### 12-12 16:50 CT — owner "continue" (16:30): search + filter audit
- L.160 #30684 live: desk search — 1–2 character words are whole words; spaces optional. Before: "9am" 9 items, "9 am" 2,805 (AM matched PARMA/CAMELIA). After: "9am" = "9 am" = "9 AM" = 21.
- Filter audit, live GET /grid, 6 tabs × Kind/Gender/Brand/Size (top 3 each) = 72 checks: picked count = picker count on all 72. My list: offer 1,044 / inventory 4,653 / need 38 on every tab (List analysis = my 1,056 offer lines by design).
- Items › Duplicates live: 82 groups (70 two-barcode, 12 written two ways) — waiting on owner rules.
- Owner calls pending: Carolina Herrera CH MEN 8411061665091 vs HERRERA MEN 8411061080573 (which is NEW); Sonia "AFNAN 9AM CAJA NARAN" ($19.50, item 5aefa426) — same 9am in an orange box, or another product?; Omni price list.

### 12-12 16:59 CT — OWNER MESSAGE (verbatim)
> They are differential ch by Carolina Herrera and the other is the Herrera man  just make sure not to confuse

Points read: CH MEN (CH by Carolina Herrera) and HERRERA MEN (Herrera for Men) are two different products -> split into two items, never confuse them (verify barcodes).

### 12-12 17:20 CT — CH vs Herrera for Men (owner 16:59 "different … make sure not to confuse")
- Root cause: reader stripped "CH" and "HERRERA" as house abbreviations → "CH MEN" and "HERRERA MEN" both read "MEN" (HK filed both on one item). L.161 #30691: PRODUCT_LINE_SHORTS (CAROLINA HERRERA: CH, HERRERA) kept as product names. Old-vs-new reader over all 55,558 current lines: 17 change, all Carolina Herrera (general rule would change 195 and split D&G spellings — scoped).
- Data: CH NEW tester item a94e71c4 (HK 17187, UPC 8411061665091 — second CH Men tester barcode; older CH tester keeps 8411061067864). Herrera for Men: 100 ml f97d3db5 (HK 19428, UPC 8411061081600), tester cdd1d9c4 (HK 19578 + 90150, UPC 8411061080573), 200 ml 8a614fc8 (HK 40363) — duplicates merged in (Esperanza "CH HERRERA M" items, HK 90150 tester). CH Men 100 got Esperanza "CH MEN 3.4oz"; CH Women got Esperanza "CH WOMEN 3.4oz" and Sonia "CH D."; 7 old crossed lines moved; HK 19428/44360/50415/84044/87167 stock + sales unified on one item each (35 stock lines, 11 sales periods). Renamed: HERRERA FOR MEN ×3, Carolina Herrera women EDP tester, HERRERA women tester (brand was "C.HERRERA").
- Verified: 13 CH / Herrera items, every current line and HK number on its own product, 0 crossings.
- Pattern to fix next, same as CH/Herrera: Hugo vs Boss ("HUGO WOMAN" and "BOSS WOMEN" both read "WOMEN"), Tommy, DKNY, Ferragamo, Perry Ellis short forms — measured 178 lines; needs per-house spellings first (D&G written D G / DG / DOLCE).

### 12-12 18:15 CT — owner 17:58: barcode cross-check, Hugo/Boss, Afnan orange box (IN PROGRESS — writes running through the app, 1/sec)
- Barcode cross-check, all current lines of all lists vs every barcode on file: 555 lines carry a barcode owned by a different item.
  - 299 go to the barcode's own item (same house, size, kind; name a spelling of the same product, colours must agree): Mysti/Mystic, Dhalia/Dahlia, Black XS/XS Black, Kenneth C → Kenneth Cole, etc.
  - 67 brand fixes: 47 lines to the right house (Fire & Ice → Revlon, Safari → Ralph Lauren, Kenneth C, Curve → Liz Claiborne, P.Cardin → Pierre Cardin …); 20 misbranded duplicate items merged into the right one (STERLING·ARMAF ×5 → ARMAF, LACSOTE → LACOSTE, LOMAIN → LOMANI, CUBA·PITBULL → PITBULL …). White Diamonds lines go to Elizabeth Taylor.
  - 13 tester duplicates ("T", "TS", "TT" written in the name) merged into / linked to the TESTER item (TT Rochas ×2, TT Atkinsons ×5, TT Dsquared, Paco 1 Million Royal T, Fame recharge T, Very Irresistible T, Swiss Army ×2).
  - 1 barcode moved: 6290360591988 — 4 vendors carry it on Lattafa Pride Art of Arabia I; it sat on CK One Body with 0 lines.
  - 39 tester lines carrying the bottle barcode: correct, unchanged.
  - 158 held, line stays on its own item (nothing discarded): HAZ International barcodes point at unrelated items (Burberry Weekend→Touch, Daisy Wild→Love, YSL→Xerjoff) — HAZ barcodes are unreliable, the lines are on the right items by name; set/refill/body/size variants. List: ~/Downloads/12-12-2026-TIO-BARCODE-CROSSCHECK-HELD-LINES.csv
- Hugo vs Boss: L.162 #30695 live (deploy dep-dcet6gu7bikc739qgfqg 23:08Z). Reader: HUGO / BOSS are product lines, never the house abbreviation; HUGO WOMAN = HUGO WOMAN RED; BOSS WOMAN / WOMEN / WOMAN(white) = BOSS WOMAN WHITE; BOSS FEMME stays Femme. Measured 23 of 55,558 current lines change, all Hugo Boss. Guard hugo-boss-lines.test.ts; backend perfume suite 784 pass.
  - Data: Hugo Man = Hugo green: 6 items merged into GREEN 40/75/125/200. HUGO WOMAN RED renamed ×6 (75 EDP, 75 tester, 30 EDP, 125 EDT + tester, "HUGO ROJO D."), 125 tester duplicate merged. BOSS WOMAN WHITE 90 + "HUGO BOSS WHITE W 3oz" merged. Boss Femme 75 tester lines (filed on "HUGO BOSS") merged into FEMME tester. Hugo Woman Extreme tester, The Scent her 50 tester duplicates merged.
- Afnan 9AM CAJA NARAN (Sonia $19.50): researched — original 9AM box is cream/white (Sonia's "9AM BLANCO" $16), 9AM Dive blue, 9PM Femme purple, 9AM Pour Femme box is peach/coral-pink. The orange box = 9AM POUR FEMME; line 4edf2b33 → item 236b8be7 (UPC 6290171072591).
- API restarted once 23:12Z (Render instance restart, 502 for ~30 s); batch resumed with 40 s time limit + one retry.

### 12-12 19:25 CT — owner 17:58 DONE (barcode cross-check, Hugo/Boss, Afnan orange box) — measured
- Writes through the app API: 237 run (225 ok first pass; 11 tester duplicates refused by the kind guard → 5 marked TESTER + merged, 6 barcodes moved onto the TESTER item), + 9 last same-product relinks. 0 failures left.
- Re-measure (read-only, same query as before): lines whose barcode belongs to another item 555 → 165. Of the 165: 39 tester lines carrying the bottle barcode (correct); 126 stay on their own item by name, nothing discarded — list ~/Downloads + ~/Desktop 12-12-2026-TIO-BARCODE-CROSSCHECK-HELD-LINES.csv (HAZ barcodes pointing at unrelated items, refills/sets/body/size variants, different flankers such as Allure Sport vs Allure Sport Cologne, Nomade Jasmin vs Nomade Naturelle, CK bandana colours).
- Verified live rows: AFNAN 9AM CAJA NARAN → AFNAN · 9 AM POUR FEMME · 100 ml (orange/coral box). Hugo Boss: HUGO WOMAN RED 30/75/125 + testers; BOSS WOMAN WHITE 90 (UPC 737052057989); GREEN 40/75/125/200 now carry the old "HUGO MAN" barcodes (716393067680, 737052664026, 737052515045). 6290360591988 now on LATTAFA ART OF ARABIA I.

### 12-12 19:35 CT — owner 19:13 "Continue until fully complete": duplicates, short house names, owner files (measured)
- Items › Duplicates 82 → 2 groups (read-only re-run of the app's own finder). Through the app, 1/sec, 78 ok + 2 already merged earlier (Lancome Idole Now Florale, ADP mini set):
  - 42 old/new barcode pairs: both kept, the barcode that appeared later in the lists says NEW (Penhaligon's ×4, Acqua di Parma Colonia Pura/Club, Marc Jacobs Perfect, Tommy Girl 200, Terre d'Hermes 200, Le Male 40, Moschino Toy Boy, Lattafa Pride Ansaam Gold / Breeze, Ard Al Zaafaran Dirham Wardi / Qaed Al Fursan …).
  - 11 barcode typos merged (Tommy Now Girl 744…/764…, CK One 882…/883…, Asad Elixir 609…/629…, Marc Ecko Red missing digit, Idole Florale extra digit, Mercedes Man Bright, Al Haramain Dubai Night, Chloe Nomade, CK Be, Ser Al Khulood, Adidas Pure Game).
  - 25 merged where the second item had no current line or no barcode (sets, Afnan "9AM · Men" empty item, Xerjoff Muse, Jo Malone, Kalan, Cacharel Eden …); 3 merged where the second barcode is not the house barcode (Bob Mackie 860950000, Moschino Funny 820455200059, Clinique Happy Heart).
  - Renamed apart, different products: FRAGRANCE WORLD EXPOSE POUR ELLE vs EXPOSE; MFK APOM POUR FEMME vs APOM.
  - Left apart on purpose (the 2 remaining groups): Lattafa Thouq unisex vs Thouq women; Perfumes Plus "M-SP AMEER AL OUD" (no house, non-Lattafa barcode 819929012663) vs Lattafa Ameer Al Oud.
- L.163 #30709 merged: Tommy, DKNY, Ferragamo, Perry short forms are products when only gender follows ("TOMMY M" = "TOMMY MEN" = "TOMMY MAN" = Tommy). 42 of 55,558 current lines change, only those 4 houses. Guard house-line-shorts.test.ts; 790 pass. Data: 23 ops ok — Tommy items renamed TOMMY ×7 + 3 merged; DKNY ×4 renamed + 2 merged, DKNY MEN tester; Ferragamo men renamed FERRAGAMO + 2 testers merged; Perry Ellis Woman 100 tester + 2 duplicates merged.
- Owner files refreshed from the live app (same names, Desktop + Downloads): 12-10-2026-TIO-ON-HAND-DECEMBER-BY-TYPE.xlsx (18 tabs; Laredo 008 stock 1,536 rows, 0 descriptions twice; new names show, e.g. TOMMY HILFIGER · TOMMY) and 12-09-2026-TESTERS-PRICING-LAREDO-008.xlsx (643 rows).

### 12-12 21:25 CT — owner 21:04 "Continue": items with no house, same product written two ways (measured)
- Audit of all live items: 1,075 had no house (910 with current lines); 165 used a gender word as the name; 472 name = house.
- L.164 #30719 merged: reader learns FC = FRAGRANCE COUTURE ("FC MEN - X" / "FC WOMEN - X": gender to its column), KENNETH C, BETSEY J, S.DALI. Old-vs-new reader: 260 of 55,558 current lines change (214 Fragrance Couture incl. 8 FC copies that were filed under Lattafa / Armani / D&G, 28 Kenneth Cole, 8 Betsey Johnson, 2 Salvador Dali). Guard house-short-aliases.test.ts; 794 pass.
- Data through the app: 290 items given their house + clean name (138 Fragrance Couture, Fariis 19, Bujairami 17, Mykonos 13, Cubano 13, Ariaz 13, Naseem 11, Auraa 11, Trojan 9, Paris Royale 9, Kenneth Cole 5, Surrati 5, Snoopy 5 …); 1 collided with an existing FC Empire item and was merged into it. Items with no house 1,075 → 854 (remaining: one-off clone houses / "J." "MCH" "MDM" codes not identifiable from the lines).
- Same product written two ways (house name vs MAN / WOMEN / FEMME / L as the name, same size, type, kind and gender): 26 merged (Bvlgari Man, Jimmy Choo Man ×4, Coach Man, Usher ×2, Joop Femme ×2, Vince Camuto Femme ×2, Paris Hilton Men, Tous Man, Candies, Carolina Herrera, Ed Hardy, Bob Mackie, Boucheron, Lolita mini, Versace Woman, D&G, Paco Rabanne, French Connection). Left apart on purpose: Versace "L" (L'Homme) vs Versace Pour Homme, Lacoste "L" 50, Lomani "L".
- Owner files refreshed again from the live app (same names, Desktop + Downloads).

### 12-13 00:17 CT — OWNER MESSAGE (verbatim)
> Find the brand for those item

### 12-13 11:24 CT — OWNER MESSAGE (verbatim)
> Get current read repo live and get back to work

### 12-13 11:55 CT — houses found for the items with no house (measured, live)
- Get current: main at ae5895cc; Render live dep-dcfam1h42hec738475dg. MY DEFECT: L.165 #30725 added "CAVALI" twice in one object (TS1117) → build_failed on dep-dcf6br942hec73fvc9t0 (09:31Z) until CC-3 removed the duplicate (#30730, 10:54Z). From now on I run `tsc` before every push, not only vitest.
- Mac disconnected at ~00:40 CT mid-run: of 318 house writes 127 had saved; 184 "Failed to fetch". Rerun 11:30 CT: 178 ok + 4 collisions merged (Carolina Herrera tester, Jessica McClintock, Dynamite Edgy, Cigar new packing → Remy Latour Cigar).
- Evidence used: Secret Plus barcode 819929 (upcitemdb: "SECRET PLUS CHARMING BLUE"); barcode company prefix owned by one house; misspelled / short house names; well-known products.
- Secret Plus copies filed under real houses: 22 moved to SECRET PLUS (717 VIP → was Carolina Herrera, Catch → Cacharel, Lucky Bamboo → Gucci, Fantastic → Montale, Party Girl → Escada …); "MY WISH" split — Secret Plus line + barcode to new item SECRET PLUS · MY WISH 47af498b, Jesus del Pozo Halloween lines stay. Items holding an 819929 barcode under another house: 0.
- Items with no house: 854 → 540 (440 with current lines).
- New finding: 619 items carry a house that was guessed from the product name and is NOT shown in the name (filters use it). 84 of them print a different house on their own lines (Paris Royale / Paris Riviera roll-ons filed under Chanel, Dior, YSL, Armani, Carolina Herrera, MFK; Fariis under Givenchy/Afnan; Naseem under Anfar; Bujairami under Estee Lauder/Benetton …) → corrected; 206 print the same house → house now shown. 329 + 48 have no house printed anywhere — list for review (several guesses are wrong: Etat Libre d'Orange under YSL, Umbro under Trussardi, Versage (copy) under Versace, Kim Kardashian under Calvin Klein).
- Result (live re-count 12:25 CT): 236 of 242 written; 6 were the same product as an existing item and were merged in (MFK Baccarat Rouge 540 70 ml — 26 vendor lines had been on a hidden duplicate; Kenneth Cole Reaction ×2, Black Bold, White, Mankind Legacy set). Items with a hidden guessed house 619 → 377. Items with no house 540.
- Owner review file (Desktop + Downloads): 12-13-2026-TIO-ITEMS-HOUSE-TO-CONFIRM.csv — 917 items (540 no house + 377 guessed house), with barcodes, every vendor line, and an empty "house (fill in)" column.
