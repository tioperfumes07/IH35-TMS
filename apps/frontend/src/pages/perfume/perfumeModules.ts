/**
 * PERFUME-WORKSPACE — TIO Perfumes as its own workspace (owner 2026-11-26 17:38 CT: "THIS SHOULD ONLY BE VISIBLE FOR TIO
 * PERFUMES. AND HAVE OUR OWN MODULES AS PART OF THE APP"). When the app is on /perfume the left menu shows these modules
 * and nothing from the carriers; on any carrier page none of these show. Each module is a set of desk tabs.
 * The data stays walled (perfume schema, FORCE RLS owner-only) — this file only decides what the menu shows.
 */
import { BookOpen, Barcode, Boxes, CalendarDays, FileSearch, FileText, Landmark, Handshake, Mail, Send, ShieldCheck, ShoppingCart, Store, Tags, UserRound, Users } from "lucide-react";
import type { ComponentType } from "react";

export type PerfumeModuleId = "desk" | "mail" | "leads" | "vendors" | "customers" | "campaigns" | "traders" | "shows" | "catalogs" | "sales" | "purchasing" | "items" | "inventory" | "reports" | "books" | "compliance";
/** `subtabs`: a top tab's hover drop-down (Transportation format — owner 2026-11-28 21:37 CT "tabs on top, sub tabs are drop down
 *  hover"); each is [sub key in the URL (?sub=), label]. */
export type PerfumeModule = { id: PerfumeModuleId; label: string; Icon: ComponentType<{ className?: string }>; tabs: string[]; subtabs?: Record<string, ReadonlyArray<readonly [string, string]>> };

export const PERFUME_MODULES: PerfumeModule[] = [
  { id: "desk", label: "Price desk", Icon: Tags, tabs: ["deskhome", "buy", "trade", "wholesale", "comp", "analysis", "all", "lists", "review", "rules"] },
  { id: "mail", label: "Mail lists", Icon: Mail, tabs: ["mailhome", "mail"] },
  // Owner 2026-11-28 21:35 CT: each job its own top tab — Cust-Vendor Approval, Leaked Emails, Assign Tel Contact, Assign Email — and
  // inside each the sub tabs (hover), "this way we assign correctly".
  // Owner 2026-11-30 08:13 CT: Approve · Telephone contacts · Emails · Leaked emails · Research — each with Pending and Assigned (Approved);
  // an assigned / approved row leaves Pending by itself (PerfumeLeadsSplit.tsx).
  { id: "leads", label: "Leads", Icon: Users, tabs: ["leadshome", "approval", "assigntel", "assignemail", "leakedemails", "research", "contacts", "excel"],
    subtabs: {
      contacts: [["allcontacts", "All contacts A–Z"], ["phone", "Tel contacts"], ["email", "TIO emails"], ["leaked", "Leaked"], ["research", "Research"], ["all", "All leads"], ["similar", "Similar names"], ["assigned", "Assigned"], ["tools", "Import & research tools"], ["deleted", "Deleted"]],
      approval: [["pending", "Pending"], ["approved", "Approved"]],
      assigntel: [["pending", "Pending to assign"], ["assigned", "Assigned"]],
      assignemail: [["pending", "Pending"], ["assigned", "Assigned"]],
      leakedemails: [["pending", "Pending"], ["assigned", "Assigned"]],
      research: [["pending", "Pending"], ["approved", "Approved"]],
    } },
  // Owner 2026-11-27 17:25 CT ("WE CANNOT HAVE DATA IN MULTIPLE PLACES … LETS GO"): ONE company record (Contacts) with a role,
  // shown as a Vendors center and a Customers center like QuickBooks. A vendor's price lists, payables and its profile live under
  // Vendors; a customer's accounts, ranking and receivables under Customers. Leads keeps every company not converted yet.
  { id: "vendors", label: "Vendors", Icon: Store, tabs: ["vendorshome", "vendors", "bills", "payables", "suppliers", "vendorranking"] },
  { id: "customers", label: "Customers", Icon: UserRound, tabs: ["customershome", "customers", "accounts", "ranking", "salespeople", "receivables", "invoices", "salesbymonth", "salesbyyear"] },
  { id: "campaigns", label: "Campaigns", Icon: Send, tabs: ["campaignshome", "campaign", "sendlist"] },
  { id: "traders", label: "Traders", Icon: Handshake, tabs: ["tradershome", "traders"] },
  { id: "shows", label: "Trade shows", Icon: CalendarDays, tabs: ["showshome", "shows"] },
  { id: "catalogs", label: "Catalogs", Icon: BookOpen, tabs: ["catalogshome", "catalogs"] },
  // Owner 2026-11-26 18:13 CT: "we need quotations, and then historoy for quotations"; 19:12 CT: "sales order and purchase ordres
  // should already be created, i need my complete customer and vendors profile".
  { id: "sales", label: "Sales", Icon: FileText, tabs: ["saleshome", "storesale", "quotes", "orders", "shipments", "levels", "pricelists"] },
  { id: "purchasing", label: "Purchasing", Icon: ShoppingCart, tabs: ["purchasinghome", "purchases", "poentry"] },
  // Owner 2026-11-26 22:51 CT: "THE ITEM FILE FOR EACH ITEM … SO WE CAN EDIT … AND THE LINKAGE SCREEN THAT SHOWS THE ITEM UPC AND
  // LINKED TO AND DESCRIPTIONS TO ALL LINKED".
  { id: "items", label: "Items", Icon: Barcode, tabs: ["itemshome", "itemfile", "stocklink", "linkage", "mergehist", "items", "families", "nobrand", "missingdata", "upcreport", "barcodes"] },
  // Owner 2026-11-26 20:21 CT: "multiple inventories warehouses retail locations" — the ScentsX stock ledger.
  // Owner 2026-11-29 17:14 CT: "receive inventory should be in inventory module" — receiving (against a PO or straight off the vendor's
  // invoice) lives with the stock it brings in.
  { id: "inventory", label: "Inventory", Icon: Boxes, tabs: ["invhome", "receiving", "stock", "reorder", "moves", "transfers", "counts", "writeoffs", "valuation", "sites"] },
  // LEAD ROUND L.20 (owner 2026-11-27 13:50 CT "bring what we need from CONTROL"): CONTROL's inquiry screens and reports.
  // L.40 CC-2: "reportshub" is the grouped-by-type Reports Hub; individual tabs kept for direct URL access.
  { id: "reports", label: "Inquiry & reports", Icon: FileSearch, tabs: ["reportshub", "iteminquiry", "salesinquiry", "pricebook", "invstatus", "famreport", "vendortiers"] },
  // Owner 2026-11-26 20:13 CT "Own company, same engine": ScentsX LLC's own books (chart, roles, balances).
  { id: "books", label: "Books", Icon: Landmark, tabs: ["bookshome", "books", "gl", "statements", "journal", "banking", "expenses", "salestax", "assets", "loans", "budgets", "periods"] },
  // Owner 2026-11-28 19:28 CT: "we are still missing compliance module". Cash & Form 8300 / FinCEN 105, OFAC sanctions screening and
  // KYC + tax forms already run (scentsx compliance engine) — they lived at the bottom of Books; now one module of their own.
  { id: "compliance", label: "Compliance", Icon: ShieldCheck, tabs: ["compliance"] },
];

/** The module a desk tab belongs to (unknown / missing tab → the price desk). */
export function perfumeModuleOf(tab: string | null | undefined): PerfumeModule {
  return PERFUME_MODULES.find((m) => m.tabs.includes(tab ?? "")) ?? PERFUME_MODULES[0]!;
}

export const isPerfumePath = (pathname: string) => pathname === "/perfume" || pathname.startsWith("/perfume/");
