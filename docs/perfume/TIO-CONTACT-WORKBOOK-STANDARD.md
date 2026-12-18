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
| Coppel | Customer — Retail-distributor |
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
