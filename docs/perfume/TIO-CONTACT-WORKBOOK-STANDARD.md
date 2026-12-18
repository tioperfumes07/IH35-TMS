# TIO Perfumes — Contact Workbook Standard (owner law, every coder)

Owner: Jorge Muñoz. Rules from his messages 12-17-2026 and 12-18-2026 (Laredo Central time). Every coder, every Claude seat and Codex
builds TIO vendor / customer / contact files and screens the same way. If a rule here and a habit disagree, this file wins.

## 1. The workbook has 4 tabs — nothing else
| Tab | What goes in it |
|---|---|
| **Vendors** | Everyone who sells perfume to TIO. One section per vendor type, in this order: **Brands → Distributors → Traders → Exporters → Type not known yet**. |
| **Customers** | Everyone who buys or asked to buy. One section per customer type: **Retail-department store → Perfume retail chain → Perfume retail → Retail-distributor → Duty free (all kinds) → US-Border shop → Wholesale → Mex-Informal wholesale → Comercializadora → Distributor → Importer → Trader → Online → Beauty & cosmetics supply → Persona fisica → Type not known yet**. A **Status** column says **Customer** (bought — mail or invoice evidence) or **Lead** (asked for prices / lists). Inside each section Customers come before Leads. |
| **Review** | Only contacts that have perfume evidence but no proof of vendor or customer. Each row says why. Never a dumping ground. |
| **Removed** | Everything taken out, with the reason, grouped by reason. Kept so nothing is lost. |

No "Left out", "Other contacts", "Added today", "Brands" or "App vendors" tabs. A tab that sorts *mails* instead of *people* is wrong
(that is how good leads ended up in "Left out" on 12-17).

## 2. Columns
Every row carries the **complete email**, **Company**, **where the company name came from** (App / Mail header (not verified) / Email domain
(not verified)), **Person**, **Role in app**, **Type**, **Type set by** (App / Owner / Claude: reason), phone, website, city/country, mails from
them, mails you sent them, first/last mail, last subject. Vendors also carry the **price-list column in the app, the current list date and
the last import date** (owner: every vendor always shows its last import date — app and reports).

## 3. What is removed from every tab (owner list, 12-18)
Transport / freight / trucking / brokers / tráfico / customs (DHL, logistics, forwarding, pedimentos); funding / credit / line of credit /
lenders / banks (IBC and every bank); insurance (Progressive, seguros, pólizas); government (.gov, .gob, Texas, DPS, SAT, city); legal (law,
abogados, Lexis Nexis, notaries); accounting / tax / CFDI / facturas; car dealers and car brands (e.g. Ford Vista Hermosa); tech and platforms
(Microsoft, Google, Beacon, AT&T, Airbnb…); newsletters, marketing, no-reply and bulk senders never answered; the owner's own mailboxes, staff
and his other businesses (Eurolux, CJP); personal mail (parties, family documents, shopping orders).

Guards that protect real contacts:
- On free mail (gmail, hotmail, outlook, att, yahoo…) judge only the part **before the @** — never remove a person for using Outlook.
- An address or sender name with perfume words (perfum, parfum, fragan, fragrance, frag, beauty, cosmet, aroma, scent, essence, colonia) is **never** removed.
- The owner's own company names in a subject ("TIO PERFUMES", "SCENTSX") are **not** perfume evidence.
- A company domain that has an order / price / stock subject anywhere protects all its people.
- Rows the owner deleted in his own edited copy are removed from **every** tab.

## 4. Names
Never invent a company or person name from an email address or a domain (contact law L2). A name from the mail header or the domain may be
shown only as a **suggestion**, labeled as such in "Company name from".

## 5. Types and the app
- The type comes from the app first. When the app is blank, the type is set from evidence (website, signature, name, what they sold or asked
  for) and marked "Claude: reason". A vendor that sends wholesale price lists and is not a brand, exporter or trader is a **Distributor**.
- Owner rule 12-18: when a type is set in the workbook and the app is blank, **write it into the app** (fill-blank only:
  `POST /api/v1/perfume/companies/bulk-set-type`, `source` required: `owner` when he ruled it, `inferred` when worked out), ≤1 write/second,
  then re-read and prove it. Only his ruling replaces a type on file: `POST /api/v1/perfume/companies/correct-type`.
- Customer types added 12-18 at the owner's words: **Retail-department store, Retail-distributor, Comercializadora**.

## 6. Owner rulings (12-18-2026 12:03 PM CT) — apply every time
| Company | Ruling |
|---|---|
| Seven Star | Vendor |
| Price Shoes | Customer (all of them) — retail chain |
| Intcomm / Intcomme | Customer — Comercializadora |
| Coppel | Customer — **Retailer-Department Store** (corrected 12-18 1:15 PM CT; was Retail-distributor) |
| MB Fragrances | Vendor |
| Grupo Andrea | Customer only |
| Carnes Viba | Meat — removed |
| Echo | Logistics — removed |
| Quality King (Kumar), KTS (Michael) | Vendors |
| VTX Trading (Kumail), DJR Trading (Joseph Falik's company), Beauty World 180 | Vendor-customers |
| L'Oréal México and brand houses | Brands (Vendors tab, first section) |

## 7. Price lists (owner 12-17)
- Every vendor shows the date of its last list import, in the app and in every report.
- Package deals stay out of price lists.
- When a list has quantity tiers, always use the lowest price.
- Vendors that send several lists (e.g. Kunal) get one column per list, not one merged column.

## 8. Working rules
- Start from the owner's own edited copy of a file (he renames it, e.g. `-JPM.xlsx`); his deletions are final.
- Prod writes only through the live app API; never delete — archive, merge, move.
- Save deliverables to Desktop and Downloads; keep the final version only.

## 9. Type definitions and trade direction (owner 12-18-2026 1:15 PM CT) — these words are law

**Brand-house and brand are the same thing. One type: BRAND.** Never create both.

| Type | The owner's own definition | Companies he named |
|---|---|---|
| **Brand** | Holds the brand licence | Franslux, Versailles, IBW, Antera (Mexico) · Essence, Tairo, Actium (Miami) · Luxe Brands (Ariana Grande) · Perfumes Plus (Armaf) |
| **Distributor** | Distributes; does **not** hold a licence | Marcas de Lujo (Chacour — distributor only, no licence) · Mufel (duty free, Mexico) · Universo de Fragancias (Mexico; also a customer) |
| **Comercializadora** | A Mexican import company that imports **for other companies and assumes all the risk** | Intcomm |
| **Trader** | Buys and sells quickly, **entire packages**; does **not** sell to hundreds of customers | — |
| **Vendor** | A supplier that is none of the above | Seven Star · RS · Liberty · Puny · MB Fragrances |
| **Wholesale** (customer side) | The person-name email addresses | Veronica Rojo · Cesar Cervera · Sonia Pichardo and the like |
| **Retailer-Department Store** | | Coppel · Liverpool México · Grupo Andrea · Price Shoes (all) · Mavi |

A comercializadora is **not** a trader. The comercializadora imports and carries the risk; the trader
flips whole packages. Do not merge the two types or use one word for both.

### Trade direction — NEVER OFFER
- **We buy direct from brands. We never offer them merchandise.** Buy-only, one direction.
- **One exception, owner-named: Perfumes Plus (Armaf) — selling to him is allowed.**
- This is a **hard flag on the company record** that keeps brands out of every outreach and campaign
  list. It is not a note in a spreadsheet; a spreadsheet rule gets broken the first time anyone
  builds a list.

### Every type write carries its source
`type_source` on every write: `owner` (the owner said it) · `app` (already in the app) ·
`inferred` (set from evidence). **Never overwrite a type that is already set — blanks only**; where
a type exists and the evidence disagrees, write the finding, not the value. A reversal route must be
able to roll back every inferred write by `type_source = 'inferred'` alone, dry run first with the
count.

Why: on 12-15 a phone rule inferred a country for numbers that already carried a valid one and wrote
**7 wrong rows to production** — Coty's Mexico City number became New Jersey, BP MC's Monterrey
number became Indiana, Puig México's Miami number became +52. The owner caught it, not a test. The
reversal (PR #30980) only worked because the touched rows could still be identified. An inferred
type sitting beside an owner-set type is indistinguishable a week later.

### Columns
**Country and City are columns on every row of every tab.** Never sections.

### One file
One workbook holds **everything pending**, so the owner verifies in one place: which are customers,
which are vendors, whether the profiles are right, and whether each contact is linked to the right
company or person. No seat ships a second overlapping workbook.

## 10. Owner rulings (12-18-2026 1:32 PM CT)
| Company / person | Ruling |
|---|---|
| **PYD — Perfumes y Diseños** | **Brand house.** |
| **IPB** | **Is PYD now** — same company, renamed. One record, not two. |
| **Quality King / Parlux Fragrances** | **Brand house.** **Kumar works for them** — he is not "type not known yet". |
| Al Haramain | **Brand** (the name says it). |
| Premier Fragrance | **Distributor and customer.** |
| Vanity Trading | **Trader, customer side.** |
| Sameer | **Is Avi** — the same person under two names. One record. |
| Universal Perfumes | Two company records for one company — merge. |
| Perfumes Masti | The company name is **Perfumes Mast**. |
| Zahid | **Contact person**; his company is **BS Fragrances**. |

### Company vs person — the column rule
A person's name goes in the **Person** column and the company in the **Company** column, on every
row, with no exceptions. A row whose Company holds a person's name is wrong and must be fixed, not
typed. **The person-name email addresses are WHOLESALE** (owner 12-18: Veronica Rojo, Cesar Cervera,
Sonia Pichardo and the like) — never Retail-department store, never Brand direct.

### Several contacts at one company is CORRECT, not a duplicate
One company with many named people, each with their own address, is what the owner asked for
(Perfume Center of America, 14 people; Victory International, 13). Never merge those rows.
A **duplicate** is something else: the same company written two ways, the same person under two
names, or extra rows carrying no person and an unverified name.
