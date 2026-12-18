import { apiRequest, apiRequestFormData, generateIdempotencyKey, resolveApiUrl } from "./client";

/** PERFUME-DESK — owner-only TIO Perfumes price desk. Every amount is integer cents. */
/** True only for the login listed in perfume.desk_users (other Owner-role users get false). */
export function getPerfumeAccess(): Promise<{ allowed: boolean }> {
  return apiRequest<{ allowed: boolean }>("/api/v1/perfume/access");
}
export type PerfumeVendorKind = "buy" | "sell" | "both" | "offer" | "inventory";
/** Owner 2026-11-23 12:32 CT: the desk tabs a vendor's list feeds — purchase, trading, wholesale (toggle buttons). */
export type PerfumeVendorRole = "purchase" | "trading" | "wholesale" | "distributor" | "customer";
/** The desk-tab roles first; then the owner's own tags (2026-11-25 23:41 CT) — Distributor, Customer ("also buys from me"). */
export const PERFUME_VENDOR_ROLES: Array<[PerfumeVendorRole, string]> = [["purchase", "Purchase"], ["trading", "Trading"], ["wholesale", "Wholesale"],
  ["distributor", "Distributor"], ["customer", "Customer"]];
export type PerfumeVendor = {
  id: string;
  name: string;
  /** The owner's column-header abbreviation (PCA, MTZ, NAND, PPW …); the full name when empty. */
  short_name: string | null;
  /** L.104.1: set on vendors outside the US — drives EXW header label + tariff + landed columns. */
  exw_country: string | null;
  kind: PerfumeVendorKind;
  roles: PerfumeVendorRole[];
  cushion_lo_cents: number | null;
  cushion_hi_cents: number | null;
  freight_lo_cents: number | null;
  freight_hi_cents: number | null;
  earn_pct: string | null;
  sells_by_box: boolean;
  contact: string | null;
  column_mapping: Record<string, unknown>;
};
export type PerfumeRules = {
  round_step: "1" | "5" | "10" | "25" | "50" | "100" | "75";
  round_dir: "up" | "nearest" | "down";
  cushion_lo_cents: number;
  cushion_hi_cents: number;
  freight_lo_cents: number;
  freight_hi_cents: number;
  vendor_earn_pct: number;
  store_earn_pct: number;
  wholesale_targets_pct: number[];
  /** Cushion by list price for a competitor's cost: highest tier whose over_cents the price exceeds. */
  competitor_cushion_tiers: Array<{ over_cents: number; cushion_cents: number }>;
  /** I match the competitor's price less this (owner 2026-11-20: "the .25 difference"). */
  match_under_cents?: number;
  /** Owner 2026-11-27 15:40 CT: % per margin group — my margin, and what a vendor earns on Trading. null / missing = the tab's %. */
  group_margins?: Partial<Record<PerfumeMarginGroup, number | null>>;
  group_earn?: Partial<Record<PerfumeMarginGroup, number | null>>;
};
export type PerfumeMarginGroup = "new_launch" | "exclusive" | "tester" | "set" | "mini" | "regular";
export const PERFUME_MARGIN_GROUPS: Array<[PerfumeMarginGroup, string]> = [["regular", "Regular"], ["exclusive", "Exclusive"], ["new_launch", "New launch"], ["tester", "Tester"], ["mini", "Mini"], ["set", "Set"]];
export type PerfumeGridCol = { key: string; label: string; group: string; kind: "text" | "money" | "pct" | "int"; /** "List 11/25/2026" — the vendor's list in use. */ sub?: string };
export type PerfumeGridRow = Record<string, string | number | null>;
export type PerfumeGridView = "buy" | "trade" | "wholesale" | "comp" | "analysis" | "all";
export type PerfumeGrid = {
  cols: PerfumeGridCol[];
  rows: PerfumeGridRow[];
  total: number;
  rules: PerfumeRules;
  vendors: PerfumeVendor[];
  /** Type (category), gender and brand options with counts for the current view, search and other picks. */
  /** The margin the "My target" columns were computed at. */
  target_pct?: number;
  /** The % vendors are believed to earn that the Trading columns were computed at. */
  earn_pct?: number;
  facets?: Record<PerfumeFacetKey, Array<{ value: string; count: number }>>;
  measured_at: string;
};
export type PerfumeFacetKey = "category" | "gender" | "brand" | "size" | "vendor" | "group";
export type PerfumeImportRow = {
  sheet?: string | null;
  row_no: number;
  raw?: unknown;
  upc?: string | null;
  sku?: string | null;
  brand?: string | null;
  description: string;
  size_text?: string | null;
  gender?: string | null;
  type?: string | null;
  section?: string | null;
  price: number | string | null;
  qty?: number | string | null;
  case_pack?: number | string | null;
  purchase_date?: string | null;
  qty_purchased?: number | string | null;
  qty_sold?: number | string | null;
  /** My inventory by location: { "008": 12, "011": 5 } (owner 2026-11-20). */
  qty_by_location?: Record<string, number | string> | null;
};
export type PerfumeImportBody = {
  vendor_id: string;
  list_date: string;
  label?: string | null;
  file_name: string;
  source_kind: "xlsx" | "xls" | "csv" | "pdf_text" | "image" | "manual";
  rows_read: number;
  file_price_total_cents: number;
  rows: PerfumeImportRow[];
  /** false = supplement (new arrivals): added next to the vendor's current list instead of replacing it. */
  replaces_current?: boolean;
  /** My own lists: keep every list I have, save this one under its own name and put it in use (switch back any time). */
  save_as_new?: boolean;
};
export type PerfumeImportCheck = {
  rows_read: number;
  rows_saved: number;
  rows_skipped: number;
  price_total_file_cents: number;
  price_total_saved_cents: number;
  totals_match: boolean;
  by_method: Record<string, number>;
  review: number;
  unmatched: number;
  items_created: number;
  /** Items a newer list re-identified (old rule name corrected) or merged into the item that already had that identity. */
  items_renamed?: number;
  items_merged?: number;
  /** UPCs this file prints on two different products — not trusted for those lines. */
  upcs_on_two_products?: number;
};
export type PerfumeList = {
  id: string;
  vendor_id: string;
  vendor_name: string;
  kind: PerfumeVendorKind;
  list_date: string;
  label: string | null;
  file_name: string;
  source_kind: string;
  rows_read: number;
  rows_saved: number;
  rows_skipped: number;
  price_total_file_cents: string;
  price_total_saved_cents: string;
  is_current: boolean;
  imported_at: string;
  matched: number;
  review: number;
  unmatched: number;
};
export type PerfumeSuggestion = { item_id: string; display_name: string; score: number; why: string };
export type PerfumeReviewRow = {
  id: string;
  /** Narrowed to my offer list: the offer item this line most likely is. */
  for_my_item?: string | null;
  /** My own offer-list wording for that item. */
  for_my_desc?: string | null;
  list_id: string;
  /** perfume.vendors id — the Vendor cell opens that vendor's card on the Lists tab. */
  vendor_id: string;
  vendor_name: string;
  row_no: number;
  upc: string | null;
  sku: string | null;
  brand: string | null;
  description: string;
  /** The vendor line split into columns by the server's identity engine (brand canonical: CK → CALVIN KLEIN). */
  brand_name?: string | null;
  model?: string | null;
  size_ml?: number | null;
  conc?: string | null;
  gender?: string | null;
  flags?: string;
  /** Women / Men / Unisex / Set … / Tester … / Cosmetics / Various — from gender + flags (server). */
  category?: string;
  country?: string | null;
  case_pack?: number | null;
  price_cents: number;
  match_status: "review" | "unmatched";
  suggestions: PerfumeSuggestion[];
};
export type PerfumeItemHit = { id: string; display_name: string; internal_code: string | null; upcs: string[] | null };

export const getPerfumeRules = () => apiRequest<PerfumeRules>("/api/v1/perfume/rules");
export const putPerfumeRules = (patch: Partial<PerfumeRules>) => apiRequest<PerfumeRules>("/api/v1/perfume/rules", { method: "PUT", body: patch });
export const listPerfumeVendors = () => apiRequest<{ vendors: PerfumeVendor[] }>("/api/v1/perfume/vendors");
export const savePerfumeVendor = (v: Omit<Partial<PerfumeVendor>, "earn_pct"> & { name: string; earn_pct?: number | null }) =>
  apiRequest<PerfumeVendor>("/api/v1/perfume/vendors", { method: "POST", body: v });
export const listPerfumeLists = () => apiRequest<{ lists: PerfumeList[] }>("/api/v1/perfume/lists");
/** One picture sent to the reader (already shrunk to JPEG in the browser). */
export type PerfumePicture = { name: string; media_type: "image/jpeg" | "image/png" | "image/webp" | "image/gif"; data_base64: string };
export type PerfumeExtractedLine = {
  image: number; image_name: string; brand: string | null; description: string; size: string | null; type: string | null;
  gender: string | null; price: string | null; qty: string | null; section: string | null; note: string | null;
};
/** Reads up to 6 pictures (offer photos / scanned list pages). Writes nothing — the owner approves the lines. */
export const extractPerfumeLines = (images: PerfumePicture[]) =>
  apiRequest<{ lines: PerfumeExtractedLine[]; model_id: string; images: number }>("/api/v1/perfume/extract", { method: "POST", body: { images } });
export const previewPerfumeImport = (b: PerfumeImportBody) => apiRequest<PerfumeImportCheck>("/api/v1/perfume/lists/preview", { method: "POST", body: b });
export const savePerfumeImport = (b: PerfumeImportBody) =>
  apiRequest<{ list_id: string; check: PerfumeImportCheck }>("/api/v1/perfume/lists", { method: "POST", body: b });
export const setPerfumeListCurrent = (id: string, current: boolean) =>
  apiRequest<{ ok: true }>(`/api/v1/perfume/lists/${id}/current`, { method: "POST", body: { current } });
/** One saved list of mine (offer / inventory): every live list of that vendor sharing one name. */
export type PerfumeSavedList = { key: string; vendor_id: string; vendor_name: string; kind: "offer" | "inventory"; number: number; name: string;
  list_ids: string[]; files: string[]; first_date: string; last_date: string; lines: number; in_use: boolean; imported_at: string };
export const listPerfumeSavedLists = () => apiRequest<{ saved: PerfumeSavedList[] }>("/api/v1/perfume/mine/saved-lists");
export const activatePerfumeSavedList = (vendorId: string, key: string | null) =>
  apiRequest<{ ok: true; in_use: number }>("/api/v1/perfume/mine/saved-lists/use", { method: "POST", body: { vendor_id: vendorId, key } });
/** L.158 — ONE list of mine: puts the list of that name in use on both sides (my prices and my costs). */
export const activatePerfumeMyList = (key: string | null) =>
  apiRequest<{ ok: true; price_in_use: number; cost_in_use: number }>("/api/v1/perfume/mine/my-list/use", { method: "POST", body: { key } });
/** The owner's locations register (owner 2026-11-20 20:38 CT): store / bodega number + name. */
export type PerfumeLocation = { code: string; name: string; sort_order: number; active: boolean; updated_at: string };
export const listPerfumeLocations = () => apiRequest<{ locations: PerfumeLocation[] }>("/api/v1/perfume/locations");
export const savePerfumeLocation = (b: { code: string; name: string; sort_order?: number | null; active?: boolean | null }) =>
  apiRequest<{ location: PerfumeLocation }>("/api/v1/perfume/locations", { method: "POST", body: b });
export const voidPerfumeList = (id: string, reason: string) => apiRequest<{ ok: true }>(`/api/v1/perfume/lists/${id}/void`, { method: "POST", body: { reason } });
/** A voided list (owner 2026-11-27 08:51 CT: "restore buttons"): every void and restore is kept in perfume.price_list_events. */
export type PerfumeVoidedList = { id: string; vendor_id: string; vendor_name: string; list_date: string; label: string | null; file_name: string;
  rows_saved: number; voided_at: string; void_reason: string; linked: number; vendor_has_current: boolean };
export const listPerfumeVoidedLists = () => apiRequest<{ lists: PerfumeVoidedList[] }>("/api/v1/perfume/lists/voided");
export const restorePerfumeList = (id: string, reason: string, replace: boolean) =>
  apiRequest<{ ok: true; voided_now: string[]; is_current: boolean }>(`/api/v1/perfume/lists/${id}/restore`, { method: "POST", body: { reason, replace } });
export type PerfumeReviewFilter = { listIds?: string[]; q?: string; status?: "review" | "unmatched" | null; mine?: "offer" | null; gender?: string[]; conc?: string[]; kind?: string[]; category?: string[]; brand?: string[]; suggest?: PerfumeSuggestBucket | null };
/** Owner 11-15 19:24 CT: lines with a suggestion / best ≥95/90/80/70% alike / no suggestion. */
export type PerfumeSuggestBucket = "any" | "95" | "90" | "80" | "70" | "none";
/** One choice of a Review line filter and how many waiting lines it shows (with every other filter applied). */
export type PerfumeReviewFacet = { value: string; count: number };
export type PerfumeReviewFacets = { gender: PerfumeReviewFacet[]; conc: PerfumeReviewFacet[]; kind: PerfumeReviewFacet[]; category: PerfumeReviewFacet[]; brand: PerfumeReviewFacet[]; suggest?: PerfumeReviewFacet[] };
export const getPerfumeReview = (offset = 0, limit = 100, f: PerfumeReviewFilter = {}) => {
  const p = new URLSearchParams({ offset: String(offset), limit: String(limit) });
  if (f.listIds?.length) p.set("list_ids", f.listIds.join(","));
  if (f.q?.trim()) p.set("q", f.q.trim());
  if (f.mine) p.set("mine", f.mine);
  if (f.status) p.set("status", f.status);
  if (f.suggest) p.set("suggest", f.suggest);
  for (const k of ["gender", "conc", "kind", "category", "brand"] as const) if (f[k]?.length) p.set(k, f[k]!.join(","));
  return apiRequest<{ rows: PerfumeReviewRow[]; total: number; facets?: PerfumeReviewFacets }>(`/api/v1/perfume/review?${p.toString()}`);
};
export type PerfumeBulkAction =
  | { action: "confirm_best"; row_ids: string[] }
  | { action: "link_item"; row_ids: string[]; item_id: string }
  | { action: "create_new"; row_ids: string[] }
  | { action: "set_gender"; row_ids: string[]; gender: "M" | "W" | "U" };
export type PerfumeBulkResult = { rows: number; linked: number; items_created: number; now_matched: number; skipped: Array<{ row_id: string; reason: string }> };
/** Owner 11-12: one spelling per brand — respelled twins merge into the canonical item. Idempotent. */
export const canonicalizePerfumeBrands = () =>
  apiRequest<{ checked: number; renamed: number; merged: number; brands: Record<string, string> }>("/api/v1/perfume/items/canonicalize-brands", { method: "POST", body: {} });
/** Re-runs the matching engine over every line still in Review (new suggestions, new links). */
export type PerfumeRematchJob = { state: "idle" | "running" | "done" | "failed"; started_at: string | null; finished_at: string | null; result: Record<string, number> | null; error: string | null };
/** Starts the Review rematch (it runs in the background, minutes) and waits for it — polling every 3 s. */
export async function rematchPerfumeReview(): Promise<Record<string, number>> {
  const started = await apiRequest<PerfumeRematchJob>("/api/v1/perfume/review/rematch", { method: "POST", body: {} });
  // The API runs on more than one server and the job lives on the one that started it (measured 02:03Z: GET answered
  // "idle" 7 times out of 8). Keep asking until the server running THIS job (same started_at) says done or failed.
  for (let i = 0; i < 400; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const job = await apiRequest<PerfumeRematchJob>("/api/v1/perfume/review/rematch");
    if (job.started_at !== started.started_at) continue;
    if (job.state === "failed") throw new Error(job.error ?? "Rematch failed");
    if (job.state === "done" && job.result) return job.result;
  }
  throw new Error("Rematch still running — check again in a minute");
}
export const bulkPerfumeReview = (b: PerfumeBulkAction) => apiRequest<PerfumeBulkResult>("/api/v1/perfume/rows/bulk", { method: "POST", body: b });
export const confirmPerfumeRow = (rowId: string, target: { item_id: string } | { create_new: true }) =>
  apiRequest<{ item_id: string; rows_linked: number }>(`/api/v1/perfume/rows/${rowId}/confirm`, { method: "POST", body: target });
/** Owner 2026-11-17: type my list price (my current offer list — one line, or every line of the item) or my last / avg
 *  cost (per item) right on the desk. 409 not_on_my_list: the item is not on my offer list. */
export type PerfumeMyPriceField = "offer" | "last_cost" | "avg_cost";
export const setPerfumeMyPrice = (body: { item_id?: string | null; line_id?: string | null; field: PerfumeMyPriceField; cents: number | null }) =>
  apiRequest<{ ok: true; updated: number }>(`/api/v1/perfume/mine/price`, { method: "PUT", body });
/** L.30 item 11: the ticked items' "My price @ my margin" written into my current offer list (one transaction). */
export type PerfumeConfirmPricesResult = { ok: true; updated: number; unchanged: number; not_on_my_list: string[]; no_price: string[]; changes: Array<{ item_id: string; from: number | null; to: number }> };
export const confirmPerfumePrices = (body: { item_ids: string[]; target_pct?: number | null; earn_pct?: number | null }) =>
  apiRequest<PerfumeConfirmPricesResult>(`/api/v1/perfume/mine/confirm-prices`, { method: "POST", body });
// L.106.1 — apply the engine's suggested cash price to the owner's list (POST /pricing/suggested/apply, Lead L.133 #30602).
export type ApplySuggestedResult = {
  updated: number;
  unchanged: number;
  not_on_my_list: string[];
  no_price: string[];
  changes: Array<{ item_id: string; from: number; to: number; rule: string; reason: string }>;
};
export const applySuggestedPrices = (item_ids: string[]) =>
  apiRequest<ApplySuggestedResult>(`/api/v1/perfume/pricing/suggested/apply`, { method: "POST", body: { item_ids, confirm: true } });
/** Match my list ↔ competitor: my offer items with no competitor line linked, and the lines each most likely is. */
export type PerfumeLineCandidate = { row_id: string; vendor: string; description: string; price_cents: number; score: number; why: string; linked_to: string | null };
/** gender: the line being linked is Men (M) or Women (W) — the other gender's bottles are never returned. */
const genderParam = (g: string | null | undefined) => (g === "M" || g === "W" ? `&gender=${g}` : "");
export const searchPerfumeItems = (q: string, gender?: string | null) => apiRequest<{ items: PerfumeItemHit[] }>(`/api/v1/perfume/items/search?q=${encodeURIComponent(q)}${genderParam(gender)}`);
export type PerfumeLineHit = { row_id: string; description: string; vendor: string; price_cents: number | null; linked_to: string | null; gender?: string | null };
export const searchPerfumeLines = (q: string, gender?: string | null) => apiRequest<{ lines: PerfumeLineHit[] }>(`/api/v1/perfume/lines/search?q=${encodeURIComponent(q)}${genderParam(gender)}`);
export const setPerfumeInternalCode = (itemId: string, code: string | null) =>
  apiRequest<{ ok: true }>(`/api/v1/perfume/items/${itemId}/internal-code`, { method: "PUT", body: { internal_code: code } });

export function perfumeGridQuery(p: { view: PerfumeGridView; sort?: string; dir?: "asc" | "desc"; q?: string; offset?: number; limit?: number; category?: string[]; gender?: string[]; brand?: string[]; size?: string[]; vendor?: string[]; group?: string[]; target_pct?: number | null; earn_pct?: number | null; mine?: "offer" | "inventory" | "need" | null; carried?: boolean; base?: "mine" | "theirs"; match?: "all" | "matched" | "unmatched"; comps?: string[] }) {
  const s = new URLSearchParams({ view: p.view, dir: p.dir ?? "asc", q: p.q ?? "", offset: String(p.offset ?? 0), limit: String(p.limit ?? 200) });
  if (p.sort) s.set("sort", p.sort);
  for (const k of ["category", "gender", "brand", "size", "vendor", "group"] as const) if (p[k]?.length) s.set(k, p[k]!.join(","));
  if (p.target_pct != null) s.set("target_pct", String(p.target_pct));
  if (p.earn_pct != null) s.set("earn_pct", String(p.earn_pct));
  if (p.mine) s.set("mine", p.mine);
  if (p.carried) s.set("carried", "1");
  if (p.view === "analysis") { s.set("base", p.base ?? "mine"); s.set("match", p.match ?? "all"); }
  if (p.comps?.length) s.set("comps", p.comps.join(","));
  return s;
}
export const getPerfumeGrid = (p: Parameters<typeof perfumeGridQuery>[0]) => apiRequest<PerfumeGrid>(`/api/v1/perfume/grid?${perfumeGridQuery(p).toString()}`);

/** Downloads the Excel workbook the server builds (live formulas for cost, margin and markup). */
export async function downloadPerfumeExcel(p: Parameters<typeof perfumeGridQuery>[0], cols: string[]) {
  const q = perfumeGridQuery({ ...p, offset: 0, limit: 1 });
  if (cols.length) q.set("cols", cols.join(","));
  const res = await fetch(resolveApiUrl(`/api/v1/perfume/export.xlsx?${q.toString()}`), { credentials: "include" });
  if (!res.ok) throw new Error(`Export failed (${res.status})`);
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "TIO-Perfumes.xlsx";
  const url = URL.createObjectURL(blob);
  // The link must be in the page and the blob must outlive the click: revoking it in the same tick cancels the
  // download in Chrome/Edge before it starts (owner 2026-11-14: "i am not able to export").
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  window.setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 60_000);
}

/** One vendor list as written + the BRAND the engine reads, its link, and vendor coverage (owner 11-14). */
export async function downloadPerfumeListExcel(listId: string) {
  const res = await fetch(resolveApiUrl(`/api/v1/perfume/lists/${encodeURIComponent(listId)}/export.xlsx`), { credentials: "include" });
  if (!res.ok) throw new Error(`Export failed (${res.status})`);
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "TIO-List.xlsx";
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  window.setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 60_000);
}

/* ---------------- Mail price lists (owner 2026-11-25 17:29 CT) ---------------- */
/** "AN ENGINE THAT AUTOMATICALLY GOES TO MY MAIL APP, GETS ALL THE PRICE LISTS DAILY AND UPDATES THE APP WITH THE NEW PRICES". */
export type PerfumeMailAccount = { email: string; status: "connected" | "reconnect" | "disconnected"; last_error: string | null; connected_at: string; last_checked_at: string | null; can_send?: boolean; provider?: "google" | "microsoft" };
export type PerfumeMailRule = { id: string; from_address: string; file_text: string | null; vendor_id: string | null; vendor_name: string | null; special: boolean; ignore: boolean; created_at: string };
export type PerfumeMailRun = { id: string; trigger: "schedule" | "manual"; started_at: string; finished_at: string | null; accounts: number; messages_seen: number;
  imported: number; held: number; unassigned: number; failed: number; error: string | null };
export type PerfumeMailFileStatus = "imported" | "held" | "unassigned" | "duplicate" | "failed";
export type PerfumeMailFile = { id: string; account_email: string; file_name: string; sender: string; subject: string | null; received_at: string;
  status: PerfumeMailFileStatus; reason: string | null; vendor_id: string | null; vendor_name: string | null; list_id: string | null; rows_read: number | null;
  rows_saved: number | null; file_total_cents: number | string | null; processed_at: string; list_voided_at: string | null };
export type PerfumeMailSendBatch = { id: string; from_email: string; subject: string; attachment_names: string[]; recipients: number; sent: number;
  skipped: number; failed: number; status: "sending" | "done" | "stopped" | "failed"; error: string | null; started_at: string; finished_at: string | null };
export type PerfumeMailOptout = { email: string; reason: string | null; created_at: string };
export type PerfumeMailSendState = { sender: string; daily_cap: number; sent_last_24h: number; max_recipients: number; max_attachment_bytes: number;
  footer: string; batches: PerfumeMailSendBatch[]; optouts: PerfumeMailOptout[] };
export type PerfumeMailState = { configured: boolean; microsoft_configured?: boolean; microsoft_mailboxes?: string[]; mailboxes: string[]; schedule: string; running: boolean; accounts: PerfumeMailAccount[];
  rules: PerfumeMailRule[]; runs: PerfumeMailRun[]; files: PerfumeMailFile[]; send?: PerfumeMailSendState };
export const getPerfumeMail = () => apiRequest<PerfumeMailState>("/api/v1/perfume/mail");
/** Google sign-in for one TIO mailbox (read-only; jpm@tioperfumes.com also asks for send). A page navigation, not a fetch. */
export function perfumeMailConnectUrl(email: string, send = false, microsoft = false): string {
  if (microsoft) return resolveApiUrl(`/api/v1/perfume/mail/microsoft/connect?${new URLSearchParams({ returnTo: window.location.origin, email }).toString()}`);
  const q = new URLSearchParams({ email, returnTo: window.location.origin, ...(send ? { send: "1" } : {}) });
  return resolveApiUrl(`/api/v1/perfume/mail/connect?${q.toString()}`);
}
export type PerfumeMailSendBody = { to: string; subject: string; body: string; attachments: Array<{ name: string; mime_type?: string; content_base64: string }> };
export const sendPerfumeMail = (b: PerfumeMailSendBody) =>
  apiRequest<{ batch_id: string; recipients: number }>("/api/v1/perfume/mail/send", { method: "POST", body: b });
export const stopPerfumeMailSend = (id: string) => apiRequest<{ ok: true }>(`/api/v1/perfume/mail/send/${encodeURIComponent(id)}/stop`, { method: "POST", body: {} });
export const addPerfumeMailOptouts = (emails: string, reason?: string) =>
  apiRequest<{ added: number }>("/api/v1/perfume/mail/optouts", { method: "POST", body: { emails, ...(reason ? { reason } : {}) } });
export const removePerfumeMailOptout = (email: string) => apiRequest<{ ok: true }>("/api/v1/perfume/mail/optouts/remove", { method: "POST", body: { email } });
export const disconnectPerfumeMail = (email: string) =>
  apiRequest<{ ok: true }>(`/api/v1/perfume/mail/accounts/${encodeURIComponent(email)}/disconnect`, { method: "POST", body: {} });
export const runPerfumeMail = (days?: number) => apiRequest<{ started: true }>("/api/v1/perfume/mail/run", { method: "POST", body: days ? { days } : {} });
export const savePerfumeMailRule = (r: { from_address: string; file_text?: string | null; vendor_id?: string | null; special?: boolean; ignore?: boolean }) =>
  apiRequest<{ id: string }>("/api/v1/perfume/mail/rules", { method: "POST", body: r });
export const switchOffPerfumeMailRule = (id: string) => apiRequest<{ ok: true }>(`/api/v1/perfume/mail/rules/${encodeURIComponent(id)}/off`, { method: "POST", body: {} });
export const importPerfumeMailFile = (id: string, b: { vendor_id?: string; special?: boolean; file_text?: string | null; force?: boolean }) =>
  apiRequest<{ status: PerfumeMailFileStatus; reason?: string | null; rowsSaved?: number | null }>(`/api/v1/perfume/mail/files/${encodeURIComponent(id)}/import`, { method: "POST", body: b });
/** The bytes of one mailed file (the server fetches it from the mailbox). */
export async function fetchPerfumeMailFileBytes(id: string): Promise<Blob> {
  const res = await fetch(resolveApiUrl(`/api/v1/perfume/mail/files/${encodeURIComponent(id)}/download`), { credentials: "include" });
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  return res.blob();
}
/** An old .xls the engine held: its cells, read in this browser, go back to the engine for the same checks as any mailed list. */
export const sendPerfumeMailXlsCells = (id: string, sheets: Array<{ name: string; cells: Array<Array<string | number | null>> }>) =>
  apiRequest<{ status: PerfumeMailFileStatus; reason?: string | null; rowsSaved?: number | null }>(`/api/v1/perfume/mail/files/${encodeURIComponent(id)}/xls-cells`, { method: "POST", body: { sheets } });
export async function downloadPerfumeMailFile(id: string, fileName: string) {
  const res = await fetch(resolveApiUrl(`/api/v1/perfume/mail/files/${encodeURIComponent(id)}/download`), { credentials: "include" });
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  window.setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 60_000);
}

/* PERFUME-CONTACTS (owner 2026-11-25 22:04 / 22:11 CT) — the contacts database, and the Google business search (22:09 CT). */
export type PerfumeContactRole = "vendor" | "customer" | "both";
export type PerfumeContactCounts = { companies: number; vendors: number; customers: number; both: number; unclassified: number; from_google: number;
  needs_email: number; people: number; with_email: number; phone_only: number;
  /** Owner 2026-11-28 14:30 CT (migration 202617320100): not approved yet = a lead; approved customers / vendors. */
  leads?: number; leads_mine?: number; leads_research?: number; leads_phone?: number; leads_email?: number; leads_leaked?: number; deleted?: number; approved_customers?: number; approved_vendors?: number };
export type PerfumeContactRow = { id: string; contact_code?: number | null; name: string; legal_name?: string | null; legal_name_source?: string | null; display_name?: string; domain: string | null; role: PerfumeContactRole | null; vendor_type: string | null;
  customer_type: string | null; main_category: string | null; categories: string[]; city: string | null; state: string | null; country: string | null;
  phone: string | null; website: string | null; maps_uri: string | null; google_rating: string | null; google_rating_count: number | null;
  status: string; source: string; first_contact_on: string | null; last_email_on: string | null; people: number; with_email: number; how_started: string | null;
  /** The main person of the company (most emails exchanged) — owner 2026-11-28 14:05 CT "which contact is it, the email or telephone". */
  main_contact?: string | null; main_email?: string | null; main_phone?: string | null;
  /** ROUND 144.3: "live", or why the lists normally leave it out — "deleted", "merged into <name>", "research lead (hidden from lists)". A text search shows these. */
  record_state?: string };
export type PerfumeContactFacet = "country" | "state" | "city" | "category" | "relationship" | "industry" | "tag" | "source" | "how" | "region" | "ctype" | "vtype" | "segment" | "status" | "show" | "reach" | "kind";
export type PerfumeContactList = { counts: PerfumeContactCounts; in_view?: { all: number; vendor: number; customer: number; both: number; none: number }; total: number; limit: number; offset: number; rows: PerfumeContactRow[];
  facets?: Record<PerfumeContactFacet, Array<{ value: string; count: number }>> };
/** Several values per filter box ("|"-separated on the wire — a city name can hold a comma). */
export type PerfumeContactPicks = Partial<Record<"countries" | "states" | "cities" | "categories" | "sources" | "hows" | "regions" | "ctypes" | "vtypes" | "segments" | "statuses" | "shows" | "reach" | "research" | "kinds" | "relationships" | "industries" | "tags" | "title_ids" | "divisions", string[]>>;
export function listPerfumeContacts(q: { role?: PerfumeContactRole | "none" | "all"; stage?: "lead" | "approved" | "deleted" | "all"; origin?: "mine" | "research" | "phone" | "email" | "leaked"; q?: string; source?: string; limit?: number; offset?: number; sort?: "recent" | "code" } & PerfumeContactPicks) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (Array.isArray(v)) { if (v.length) p.set(k, v.join("|")); }
    else if (v != null && v !== "") p.set(k, String(v));
  }
  return apiRequest<PerfumeContactList>(`/api/v1/perfume/contacts?${p.toString()}`);
}
export type PerfumeContactProfile = {
  company: Record<string, unknown> & { id: string; name: string };
  people: Array<{ id: string; name: string | null; email: string | null; phones: string[]; role: PerfumeContactRole | null; how_started: string | null;
    first_contact_on: string | null; last_email_on: string | null; email_count: number | null;
    /** ROUND 171.3: the person's own numbers (cell first, company numbers left out) and where each number came from. */
    own_phones?: string[]; phone_labels?: Record<string, { label: string; source?: string }> | null }>;
  origins: Array<{ id: string; occurred_on: string | null; how: string; source: string; source_url: string | null; detail: string | null; person_name: string | null }>;
  /** ROUND 171.3: source of the company's own phone / address (the engine's last applied value). */
  sources?: { phone?: string; address?: string };
};
export const getPerfumeContact = (id: string) => apiRequest<PerfumeContactProfile>(`/api/v1/perfume/contacts/${encodeURIComponent(id)}`);
export type PerfumeGoogleRun = { id: string; kind: "single" | "batch"; status: "running" | "done" | "stopped" | "failed" | "interrupted";
  planned_searches: number; searches_done: number; requests_made: number; results: number; inserted: number; matched: number; skipped_closed: number;
  by_city: Record<string, { searches: number; results: number; inserted: number; matched: number; skipped_closed: number }>;
  query: Record<string, unknown> | null; error: string | null; started_at: string; finished_at: string | null };
export type PerfumeGooglePlan = { configured: boolean; field_mask: string; running: string | null; full_matrix_unlocked: boolean;
  all: { searches: number; maxRequests: number; cities: number }; first_city: { city: string; searches: number; maxRequests: number; cities: number };
  cities: Array<{ city: string; searches: number; max_requests: number }>; runs: PerfumeGoogleRun[] };
export const getPerfumeGooglePlan = () => apiRequest<PerfumeGooglePlan>("/api/v1/perfume/prospects/google-plan");
export type PerfumeGoogleResult = { place_id: string; name: string; address: string | null; city: string | null; state: string | null; country: string | null;
  phone: string | null; website: string | null; maps_uri: string | null; rating: number | null; rating_count: number | null; business_status: string | null;
  outcome: "inserted" | "matched" | "skipped_closed" };
export const perfumeGoogleSearch = (b: { query: string; city?: string; state?: string; country?: string; max?: number }) =>
  apiRequest<{ run_id: string; text_query: string; requests: number; inserted: number; matched: number; skipped_closed: number; results: PerfumeGoogleResult[] }>(
    "/api/v1/perfume/prospects/google-search", { method: "POST", body: b });
export const startPerfumeGoogleRun = (city: string) => apiRequest<{ run_id: string }>("/api/v1/perfume/prospects/google-run", { method: "POST", body: { city } });
export const stopPerfumeGoogleRun = (id: string) => apiRequest<{ stopping: boolean }>(`/api/v1/perfume/prospects/google-run/${encodeURIComponent(id)}/stop`, { method: "POST", body: {} });
export type PerfumeContactImportTally = { records: number; inserted: number; matched: number; by: Record<string, number>; people_inserted: number; people_existing: number; origins: number };
/** Owner 2026-11-27 21:39 CT: delete the selected contacts that are not for the business (a company with business on file is kept, with the reason). */
export type PerfumeContactDeleteResult = { deleted: number; people: number; already_deleted: number; not_found: number; kept: Array<{ id: string; name: string; reason: string }> };
export const deletePerfumeContacts = (ids: string[]) =>
  apiRequest<PerfumeContactDeleteResult>("/api/v1/perfume/contacts/delete", { method: "POST", body: { ids } });
/** Owner 2026-11-28 14:30 CT: a lead becomes a customer / vendor only when approved; "Send back to leads" undoes it. */
export const approvePerfumeContacts = (ids: string[], role: PerfumeContactRole) =>
  apiRequest<{ approved: number; not_found: number }>("/api/v1/perfume/contacts/approve", { method: "POST", body: { ids, role } });
export const unapprovePerfumeContacts = (ids: string[]) =>
  apiRequest<{ sent_back: number; kept: Array<{ id: string; name: string; reason: string }> }>("/api/v1/perfume/contacts/unapprove", { method: "POST", body: { ids } });
export const restorePerfumeContacts = (ids: string[]) =>
  apiRequest<{ restored: number }>("/api/v1/perfume/contacts/restore", { method: "POST", body: { ids } });
/** Owner 2026-11-28 14:24 CT: leads with no email or phone — how many, and the lookup that finds it (Google Places + the company's own website). */
export type PerfumeNoContactInfo = { configured: boolean; total: number; looked_up: number };
export type PerfumeFindContactInfoResult = { looked_up: number; phone: number; website: number; email: number; no_match: number; nothing: number; error: number;
  remaining: { total: number; looked_up: number };
  rows: Array<{ id: string; name: string; result: "phone" | "website" | "email" | "nothing" | "no_match" | "error"; phone?: string | null; website?: string | null; email?: string | null; note?: string }> };
export const getPerfumeNoContactInfo = () => apiRequest<PerfumeNoContactInfo>("/api/v1/perfume/contacts/no-contact-info");
export const findPerfumeContactInfo = (body: { ids?: string[]; limit?: number; since?: string; missing?: "contact" | "vendor_address" }) =>
  apiRequest<PerfumeFindContactInfoResult>("/api/v1/perfume/contacts/find-contact-info", { method: "POST", body });
export const importPerfumeContacts = (records: unknown[]) =>
  apiRequest<PerfumeContactImportTally>("/api/v1/perfume/contacts/import", { method: "POST", body: { records } });

/* ------------------------------------------------------------------ Trade show planner (owner 2026-11-26 15:56 CT) */
export type PerfumeShow = { id: string; name: string; starts_on: string | null; ends_on: string | null; city: string | null; country: string | null;
  kind: string | null; dates_status: string | null; i_go: boolean; venue: string | null; website: string | null; notes: string | null; source: string | null;
  organizer: string | null; register_url: string | null; contact_email: string | null; contact_phone: string | null;
  contacts: number; meetings: number };
export type PerfumeShowContactStatus = "attends" | "meeting_asked" | "meeting_booked" | "met";
export type PerfumeShowContact = { id: string; company_id: string; company: string; role: PerfumeContactRole | null; city: string | null; country: string | null;
  person_id: string | null; person: string | null; email: string | null; phone: string | null; status: PerfumeShowContactStatus; meeting_at: string | null;
  booth: string | null; note: string | null };
export const listPerfumeShows = () => apiRequest<{ shows: PerfumeShow[] }>("/api/v1/perfume/trade-shows");
export const savePerfumeShow = (s: Partial<PerfumeShow> & { name: string }) => apiRequest<{ id: string; created: boolean }>("/api/v1/perfume/trade-shows", { method: "POST", body: s });
export const importPerfumeShows = (shows: Array<Partial<PerfumeShow> & { name: string }>) =>
  apiRequest<{ shows: number; created: number; matched: number }>("/api/v1/perfume/trade-shows/import", { method: "POST", body: { shows } });
export const setPerfumeShowIGo = (id: string, i_go: boolean) => apiRequest<{ ok: true }>(`/api/v1/perfume/trade-shows/${id}/i-go`, { method: "POST", body: { i_go } });
export const listPerfumeShowContacts = (id: string) => apiRequest<{ contacts: PerfumeShowContact[] }>(`/api/v1/perfume/trade-shows/${id}/contacts`);
export const addPerfumeShowContact = (id: string, b: { company_id: string; person_id?: string | null; status?: PerfumeShowContactStatus; booth?: string | null; note?: string | null }) =>
  apiRequest<{ id: string }>(`/api/v1/perfume/trade-shows/${id}/contacts`, { method: "POST", body: b });
export const updatePerfumeShowContact = (id: string, b: { status?: PerfumeShowContactStatus; meeting_at?: string | null; booth?: string | null; note?: string | null; archived?: boolean }) =>
  apiRequest<{ ok: true }>(`/api/v1/perfume/trade-show-contacts/${id}`, { method: "PATCH", body: b });

/* ------------------------------------------------------------------ campaigns + traders (design boards 4 and 3) */

export type PerfumeCampaignFilters = PerfumeContactPicks & { roles?: Array<PerfumeContactRole | "none">; q?: string; audience_section?: "all" | "my_contacts" | "research" | "customers" | "vendors" | "bought_in_year"; bought_year?: number };
export type PerfumeSegment = { id: string; name: string; filters: PerfumeCampaignFilters; created_at: string; updated_at: string };
export type PerfumeAudience = { companies: number; people: number; with_email: number; phone_only: number; opted_out: number; invalid: number;
  bounced: number; deleted: number; left_out: number; hkg_left_out?: number;
  recipients: number; en: number; es: number; sample: Array<{ email: string; language: "en" | "es" }> };
export type PerfumeCampaignStatus = "draft" | "scheduled" | "sending" | "sent" | "stopped" | "failed";
export type PerfumeCampaign = { id: string; name: string; segment_id: string | null; segment_name?: string | null; filters: PerfumeCampaignFilters;
  language: "auto" | "en" | "es"; subject_en: string | null; subject_es: string | null; body_en: string | null; body_es: string | null;
  attachment_names: string[]; per_hour: number; status: PerfumeCampaignStatus; scheduled_for: string | null; recipients: number; sent: number;
  skipped: number; failed: number; error: string | null; started_at: string | null; finished_at: string | null; created_at: string; updated_at: string; batches?: number };
export type PerfumeCampaignDetail = { campaign: PerfumeCampaign; attachments: Array<{ id: string; file_name: string; mime_type: string; bytes: number }>;
  batches: Array<{ id: string; language: "en" | "es"; seq: number; recipients: number; sent: number; skipped: number; failed: number; status: string; error: string | null }> };
export type PerfumeCampaignInput = { id?: string; name: string; segment_id?: string | null; filters: PerfumeCampaignFilters; language: "auto" | "en" | "es";
  subject_en?: string | null; subject_es?: string | null; body_en?: string | null; body_es?: string | null; per_hour: number };

export const listPerfumeSegments = () => apiRequest<{ segments: PerfumeSegment[] }>("/api/v1/perfume/segments");
export const savePerfumeSegment = (b: { id?: string; name: string; filters: PerfumeCampaignFilters }) =>
  apiRequest<{ id: string }>("/api/v1/perfume/segments", { method: "POST", body: b });
export const archivePerfumeSegment = (id: string) => apiRequest<{ ok: true }>(`/api/v1/perfume/segments/${encodeURIComponent(id)}/archive`, { method: "POST", body: {} });
export const getPerfumeAudience = (filters: PerfumeCampaignFilters, language: "auto" | "en" | "es") =>
  apiRequest<PerfumeAudience>("/api/v1/perfume/campaigns/audience", { method: "POST", body: { filters, language } });
export const listPerfumeCampaigns = () => apiRequest<{ campaigns: PerfumeCampaign[] }>("/api/v1/perfume/campaigns");
export const getPerfumeCampaign = (id: string) => apiRequest<PerfumeCampaignDetail>(`/api/v1/perfume/campaigns/${encodeURIComponent(id)}`);
export const savePerfumeCampaign = (b: PerfumeCampaignInput) => apiRequest<{ id: string }>("/api/v1/perfume/campaigns", { method: "POST", body: b });
export const addPerfumeCampaignAttachment = (id: string, a: { name: string; mime_type?: string; content_base64: string }) =>
  apiRequest<{ id: string; bytes: number }>(`/api/v1/perfume/campaigns/${encodeURIComponent(id)}/attachments`, { method: "POST", body: a });
export const removePerfumeCampaignAttachment = (id: string, attachmentId: string) =>
  apiRequest<{ ok: true }>(`/api/v1/perfume/campaigns/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachmentId)}/remove`, { method: "POST", body: {} });
export const testPerfumeCampaign = (id: string, language: "en" | "es") =>
  apiRequest<{ batch_id: string; to: string }>(`/api/v1/perfume/campaigns/${encodeURIComponent(id)}/test`, { method: "POST", body: { language } });
export const sendPerfumeCampaign = (id: string, when?: string | null) =>
  apiRequest<{ status: "sending" | "scheduled"; recipients: number; scheduled_for?: string }>(`/api/v1/perfume/campaigns/${encodeURIComponent(id)}/send`, { method: "POST", body: { when: when ?? null } });
export const stopPerfumeCampaign = (id: string) => apiRequest<{ ok: true }>(`/api/v1/perfume/campaigns/${encodeURIComponent(id)}/stop`, { method: "POST", body: {} });
export const getPerfumeCampaignCompanies = (id: string) => apiRequest<{ companies: Array<{ company_id: string; name: string; sent_at: string }> }>(`/api/v1/perfume/campaigns/${encodeURIComponent(id)}/companies`);

export type PerfumeTradeStage = "offer_received" | "buyers_matched" | "offer_sent" | "negotiating" | "closed" | "lost";
export type PerfumeTradeBuyer = { id: string; company_id: string; company: string; status: "matched" | "offered" | "negotiating" | "won" | "lost"; offer_cents: number | null; note: string | null };
export type PerfumeTrade = { id: string; item: string; brand: string | null; upc: string | null; from_company_id: string | null; from_company: string | null;
  buy_cents: number | null; sell_cents: number | null; qty: number | null; stage: PerfumeTradeStage; note: string | null; closed_on: string | null;
  created_at: string; updated_at: string; buyers: PerfumeTradeBuyer[] };
export type PerfumeTraders = {
  kpis: { both: number; both_with_email: number; sent_lists: number; exposed_lists: number; common_buyers: number; open_trades: number; closed_trades: number };
  trades: PerfumeTrade[];
  common_buyers: Array<{ id: string; name: string; role: PerfumeContactRole | null; city: string | null; country: string | null; lists: number; senders: string[] }>;
  exposed_lists: Array<{ sender: string; buyers: number; first_on: string | null; last_on: string | null; company_id: string | null }>;
  matrix_brands: string[];
  matrix: Array<{ vendor_id: string; vendor: string; brands: Record<string, number>; carried: number; company_id: string | null }>;
  brand_options: Array<{ brand: string; vendors: number }>;
};
export type PerfumeTradeInput = { id?: string; item: string; brand?: string | null; upc?: string | null; from_company_id?: string | null;
  buy_cents?: number | null; sell_cents?: number | null; qty?: number | null; stage: PerfumeTradeStage; note?: string | null };

export const getPerfumeTraders = (brands: string[]) =>
  apiRequest<PerfumeTraders>(`/api/v1/perfume/traders${brands.length ? `?${new URLSearchParams({ brands: brands.join("|") }).toString()}` : ""}`);
export const savePerfumeTrade = (b: PerfumeTradeInput) => apiRequest<{ id: string }>("/api/v1/perfume/trades", { method: "POST", body: b });
export const setPerfumeTradeStage = (id: string, stage: PerfumeTradeStage) =>
  apiRequest<{ ok: true }>(`/api/v1/perfume/trades/${encodeURIComponent(id)}/stage`, { method: "POST", body: { stage } });
export const archivePerfumeTrade = (id: string) => apiRequest<{ ok: true }>(`/api/v1/perfume/trades/${encodeURIComponent(id)}/archive`, { method: "POST", body: {} });
export const addPerfumeTradeBuyer = (id: string, b: { company_id: string; offer_cents?: number | null; note?: string | null }) =>
  apiRequest<{ id: string }>(`/api/v1/perfume/trades/${encodeURIComponent(id)}/buyers`, { method: "POST", body: b });
export const updatePerfumeTradeBuyer = (id: string, b: { status?: PerfumeTradeBuyer["status"]; offer_cents?: number | null; note?: string | null; archived?: boolean }) =>
  apiRequest<{ ok: true }>(`/api/v1/perfume/trade-buyers/${encodeURIComponent(id)}`, { method: "PATCH", body: b });

/** My offer list as the Excel workbook the desk exports (all items I offer), for a campaign attachment. */
export async function fetchPerfumeOfferExcel(): Promise<{ name: string; mime: string; bytes: ArrayBuffer }> {
  const q = perfumeGridQuery({ view: "all", mine: "offer", offset: 0, limit: 1 });
  const res = await fetch(resolveApiUrl(`/api/v1/perfume/export.xlsx?${q.toString()}`), { credentials: "include" });
  if (!res.ok) throw new Error(`Offer list export failed (${res.status})`);
  const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "TIO-Perfumes-offer.xlsx";
  return { name, mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", bytes: await res.arrayBuffer() };
}

/* ------------------------------------------------------------------ leads: catalogs + contacts Excel round trip (owner 2026-11-26 17:38 CT) */

export type PerfumeCatalogKind = "vendor_type" | "customer_type" | "category" | "industry" | "segment" | "source_kind" | "review_tag" | "product_type" | "gender" | "item_category" | "olfactory_family" | "origin_country" | "shipping_method" | "concentration" | "size" | "brand" | "packaging_unit" | "direct_brand_domain";
export type PerfumeCatalogs = { kinds: Array<{ kind: PerfumeCatalogKind; label: string; used_by?: "items" | "contacts" | "families"; values: Array<{ id: string; value: string; sort: number; contacts: number; sales_tax_exempt?: boolean }> }> };
export const listPerfumeCatalogs = () => apiRequest<PerfumeCatalogs>("/api/v1/perfume/catalogs");
export const addPerfumeCatalogValue = (b: { kind: PerfumeCatalogKind; value: string }) => apiRequest<{ id: string }>("/api/v1/perfume/catalogs", { method: "POST", body: b });
export const renamePerfumeCatalogValue = (id: string, value: string) =>
  apiRequest<{ moved: number }>(`/api/v1/perfume/catalogs/${encodeURIComponent(id)}/rename`, { method: "POST", body: { value } });
/** Item category: its items carry no sales tax (owner 2026-11-29 18:10 CT: liquor). */
export const setPerfumeCatalogTaxExempt = (id: string, exempt: boolean) =>
  apiRequest<{ ok: true; sales_tax_exempt: boolean }>(`/api/v1/perfume/catalogs/${encodeURIComponent(id)}/sales-tax-exempt`, { method: "POST", body: { exempt } });
export const archivePerfumeCatalogValue = (id: string, note?: string) => apiRequest<{ ok: true }>(`/api/v1/perfume/catalogs/${encodeURIComponent(id)}/archive`, { method: "POST", body: note ? { note } : {} });
export const reorderPerfumeCatalogValues = (items: Array<{ id: string; sort: number }>) =>
  apiRequest<{ updated: number }>(`/api/v1/perfume/catalogs/reorder`, { method: "PATCH", body: { items } });
export const bulkSetPerfumeCompanyType = (kind: "vendor_type" | "customer_type", value: string, source: "owner" | "app" | "inferred", company_ids?: string[]) =>
  apiRequest<{ updated: number }>(`/api/v1/perfume/companies/bulk-set-type`, { method: "POST", body: { kind, value, source, ...(company_ids ? { company_ids } : {}) } });
export const getPerfumeUntypedCount = (kind: "vendor_type" | "customer_type") =>
  apiRequest<{ count: number }>(`/api/v1/perfume/companies/untyped-count?kind=${kind}`);

/** Every contact as the Excel file the owner filters and categorizes (one row per person), saved to the computer. */
export async function downloadPerfumeContactsExcel(): Promise<number> {
  const res = await fetch(resolveApiUrl("/api/v1/perfume/contacts/export.xlsx"), { credentials: "include" });
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "TIO-Perfumes-Leads.xlsx";
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; a.rel = "noopener"; a.style.display = "none";
  document.body.appendChild(a); a.click();
  window.setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 60_000);
  return Number(res.headers.get("X-Rows") ?? 0);
}

export type PerfumeUploadKind = "export" | "email" | "leaked" | "phone" | "research" | "removed" | "other" | "phone_review" | "deleted_review";
export type PerfumeUploadSummary = {
  file_name: string;
  sheets: Array<{ name: string; kind: PerfumeUploadKind | "skipped"; header_row: number | null; rows: number; used: number; columns: string[] }>;
  existing: { rows: number; companies_changed: number; people_changed: number; remove_companies: number; remove_people: number; not_found: number; conflicts: number };
  changes: Array<{ company: string; person: string | null; field: string; from: string | null; to: string | null }>;
  changes_total: number;
  conflicts: Array<{ company: string; field: string; values: string[] }>;
  not_found: Array<{ sheet: string; row: number; id: string }>;
  removals: Array<{ scope: "company" | "person"; company: string; person: string | null }>;
  new: { records: number; would_match: number; would_insert: number; people: number; by_kind: Partial<Record<PerfumeUploadKind, number>>;
    by_category: Record<string, { records: number; match: number }>;
    samples: Array<{ name: string; kind: PerfumeUploadKind; category: string | null; email: string | null; phone: string | null; country: string | null; leaked_from: string | null; match: string | null }> };
  unknown: Partial<Record<PerfumeCatalogKind, string[]>>;
  removed_check?: { companies: number; people: number; list: Array<{ scope: "company" | "person"; company: string; person: string | null }> };
  review?: { phone_assign: number; phone_delete: number; phone_restore: number; person_moves: number; company_restore: number;
    list: Array<{ what: string; who: string; to: string | null }>; problems: Array<{ sheet: string; row: number; problem: string }>; problems_total: number };
};
export type PerfumeUploadResult = { companies_changed: number; people_changed: number; companies_removed: number; people_removed: number; records: number; inserted: number;
  matched: number; people_inserted: number; origins: number; skipped: number; catalog_added: number; errors: string[];
  review?: { phone_assigned: number; phone_deleted: number; phone_restored: number; people_moved: number; companies_restored: number } | null };
export type PerfumeUpload = { id: string; file_name: string; status: "previewed" | "applying" | "applied" | "failed" | "discarded"; summary: PerfumeUploadSummary;
  options: PerfumeApplyOptions | null; result: PerfumeUploadResult | null; error: string | null; created_at: string; applied_at: string | null };
export type PerfumeApplyOptions = { skip_categories: string[]; skip_kinds: PerfumeUploadKind[]; add_unknown: boolean; apply_removed_check?: boolean };
export type PerfumeUploadRow = { id: string; file_name: string; status: PerfumeUpload["status"]; created_at: string; applied_at: string | null; error: string | null;
  existing: PerfumeUploadSummary["existing"] | null; new: Pick<PerfumeUploadSummary["new"], "records" | "would_match" | "would_insert" | "people"> | null; result: PerfumeUploadResult | null };

export const uploadPerfumeContacts = (b: { file_name: string; sheets: Array<{ name: string; rows: Array<Array<string | number | boolean | null>> }> }) =>
  apiRequest<{ id: string; summary: PerfumeUploadSummary }>("/api/v1/perfume/contacts/uploads", { method: "POST", body: b });
export const listPerfumeContactUploads = () => apiRequest<{ uploads: PerfumeUploadRow[] }>("/api/v1/perfume/contacts/uploads");
export const getPerfumeContactUpload = (id: string) => apiRequest<PerfumeUpload>(`/api/v1/perfume/contacts/uploads/${encodeURIComponent(id)}`);
export const applyPerfumeContactUpload = (id: string, b: PerfumeApplyOptions) =>
  apiRequest<{ status: "applying" }>(`/api/v1/perfume/contacts/uploads/${encodeURIComponent(id)}/apply`, { method: "POST", body: b });
export const discardPerfumeContactUpload = (id: string) => apiRequest<{ ok: true }>(`/api/v1/perfume/contacts/uploads/${encodeURIComponent(id)}/discard`, { method: "POST", body: {} });

/* ------------------------------------------------------------------ M20 document catalogs (LEAD ROUND L.32) */
/** The picks on a quote / sales order / PO: terms from the engine's terms list (due date = date + days), shipping method, sales-tax code. */
export type PerfumeDocPicks = { payment_terms_id?: string | null; terms_days?: number | null; shipping_method?: string | null; tax_code_id?: string | null; tax_code_name?: string | null };
export type PerfumeDocPickPatch = { payment_terms_id?: string | null; shipping_method?: string | null; tax_code_id?: string | null };
export type PerfumeDocCatalogs = { terms: Array<{ id: string; name: string; days: number }>; shipping_methods: string[];
  tax_codes: Array<{ id: string; code: string; name: string; rate_pct: number | null }>; payment_methods: Array<{ code: string; name: string }> };
export const getPerfumeDocCatalogs = () => apiRequest<PerfumeDocCatalogs>("/api/v1/perfume/doc-catalogs");
/* ------------------------------------------------------------------ Quotations (owner 2026-11-26 18:13 CT) */
export type PerfumeQuoteStatus = "draft" | "sent" | "accepted" | "rejected" | "expired";
export type PerfumeQuoteRow = { id: string; number: string; company_id: string | null; customer_name: string; customer_email: string | null;
  customer_phone: string | null; quote_date: string; valid_until: string | null; status: PerfumeQuoteStatus; currency: "USD" | "MXN";
  terms: string | null; notes: string | null; total_cents: string | number; cost_cents: string | number; costed_total_cents: string | number; lines: number; units: number;
  /** The sales order this quote became (one per quote). */
  order_id?: string | null; order_number?: string | null } & PerfumeDocPicks;
export type PerfumeQuoteLine = { id: string; line_no: number; item_id: string | null; description: string; upc: string | null; qty: number;
  unit_price_cents: number; cost_cents: number | null; cost_vendor_id: string | null; cost_vendor: string | null; item_name: string | null };
export type PerfumeQuoteEvent = { id: string; kind: string; detail: Record<string, unknown>; created_at: string; by_email: string | null };
export type PerfumeQuote = Omit<PerfumeQuoteRow, "lines"> & { lines: PerfumeQuoteLine[]; events: PerfumeQuoteEvent[] };
export type PerfumeQuoteItem = { id: string; display_name: string; upc: string | null; best: { cents: number; vendor_id: string; vendor: string } | null };
export const listPerfumeQuotes = () => apiRequest<{ quotes: PerfumeQuoteRow[] }>("/api/v1/perfume/quotes");
export const getPerfumeQuote = (id: string) => apiRequest<PerfumeQuote>(`/api/v1/perfume/quotes/${id}`);
export const createPerfumeQuote = (b: { company_id?: string | null; customer_name?: string | null; valid_until?: string | null; currency?: "USD" | "MXN" }) =>
  apiRequest<{ id: string; number: string }>("/api/v1/perfume/quotes", { method: "POST", body: b });
export const updatePerfumeQuote = (id: string, b: Partial<Pick<PerfumeQuoteRow, "customer_name" | "customer_email" | "customer_phone" | "valid_until" | "currency" | "terms" | "notes" | "quote_date">> & PerfumeDocPickPatch) =>
  apiRequest<{ ok: true }>(`/api/v1/perfume/quotes/${id}`, { method: "PATCH", body: b });
export const setPerfumeQuoteStatus = (id: string, status: PerfumeQuoteStatus) => apiRequest<{ ok: true }>(`/api/v1/perfume/quotes/${id}/status`, { method: "POST", body: { status } });
export const archivePerfumeQuote = (id: string) => apiRequest<{ ok: true }>(`/api/v1/perfume/quotes/${id}/archive`, { method: "POST", body: {} });
export const copyPerfumeQuote = (id: string) => apiRequest<{ id: string; number: string }>(`/api/v1/perfume/quotes/${id}/copy`, { method: "POST", body: {} });
export const addPerfumeQuoteLine = (id: string, b: { item_id?: string | null; description?: string | null; qty: number; unit_price_cents?: number | null }) =>
  apiRequest<{ id: string; unit_price_cents: number }>(`/api/v1/perfume/quotes/${id}/lines`, { method: "POST", body: b });
export const updatePerfumeQuoteLine = (lineId: string, b: { qty?: number; unit_price_cents?: number; description?: string }) =>
  apiRequest<{ ok: true }>(`/api/v1/perfume/quote-lines/${lineId}`, { method: "PATCH", body: b });
export const removePerfumeQuoteLine = (lineId: string) => apiRequest<{ ok: true }>(`/api/v1/perfume/quote-lines/${lineId}/archive`, { method: "POST", body: {} });
export const searchPerfumeQuoteItems = (q: string) => apiRequest<{ items: PerfumeQuoteItem[] }>(`/api/v1/perfume/quote-items?q=${encodeURIComponent(q)}`);
export const perfumeQuotesOfContact = (companyId: string) => apiRequest<{ quotes: PerfumeQuoteRow[] }>(`/api/v1/perfume/contacts/${companyId}/quotes`);
export const perfumeQuotesOfItem = (itemId: string) => apiRequest<{ quotes: PerfumeQuoteRow[] }>(`/api/v1/perfume/items/${itemId}/quotes`);
/** Downloads a file the server builds (quote Excel / PDF, the quotes list). */
export async function downloadPerfumeFile(path: string, fallbackName: string) {
  const res = await fetch(resolveApiUrl(path), { credentials: "include" });
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; a.rel = "noopener"; a.style.display = "none";
  document.body.appendChild(a); a.click();
  window.setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 60_000);
}

/** L.159 (owner 12-12 14:35 CT "all these reports in one excel tab by tab … with all the conditions selected"): the all-reports
 *  workbook with the price desk's conditions. Empty lists = all. */
export const ALL_REPORT_TABS: ReadonlyArray<readonly [string, string]> = [
  ["laredo", "Laredo 008 stock"], ["house", "By house and brand"], ["buy", "Purchase · compare vendors"], ["trade", "Trading · sell to my vendors"],
  ["wholesale", "Wholesale · vs competition"], ["analysis", "List analysis"], ["summary", "Summary"], ["perfumes", "Perfumes & body"],
  ["accessories", "Accessories & other"], ["novdec", "Nov vs Dec 008 Laredo"], ["novdecsum", "Nov vs Dec summary"],
  ["invstatus", "Inventory status"], ["pricebook", "Price book"], ["tiers", "Vendor tiers"], ["families", "Families"],
  ["salesitem", "Sales by item"], ["salesmonth", "Sales by month"], ["saleswarehouse", "Sales by warehouse"],
  ["mylist", "My list"], ["onhandchange", "On hand change"], ["aging90", "Aging over 90 Nov vs now"],
];
export type AllReportsConditions = { tabs?: string[]; category?: string[]; gender?: string[]; brand?: string[]; size?: string[]; q?: string;
  mine?: "offer" | "inventory" | "need" | null; comps?: string[]; target_pct?: number | null };
export function allReportsPath(c: AllReportsConditions): string {
  const s = new URLSearchParams();
  for (const k of ["tabs", "category", "gender", "brand", "size", "comps"] as const) if (c[k]?.length) s.set(k, c[k]!.join(","));
  if (c.q?.trim()) s.set("q", c.q.trim());
  if (c.mine) s.set("mine", c.mine);
  if (c.target_pct != null) s.set("target_pct", String(c.target_pct));
  const qs = s.toString();
  return `/api/v1/perfume/reports/all-reports/export.xlsx${qs ? `?${qs}` : ""}`;
}
export const downloadAllReports = (c: AllReportsConditions) => downloadPerfumeFile(allReportsPath(c), "TIO all-reports.xlsx");

/* ------------------------------------------------------------------ Sales orders (owner 2026-11-26 19:08 / 19:12 CT) */
export type PerfumeOrderStatus = "open" | "shipped" | "cancelled";
export type PerfumeOrderRow = { id: string; number: string; quote_id: string | null; quote_number: string | null; company_id: string | null; customer_name: string;
  customer_email: string | null; customer_phone: string | null; ship_to: string | null; order_date: string; ship_by: string | null; status: PerfumeOrderStatus;
  currency: "USD" | "MXN"; terms: string | null; notes: string | null; purchase_orders: number; location_code: string | null; sale_for_export: boolean | null; total_cents: string | number; cost_cents: string | number;
  costed_total_cents: string | number; lines: number; units: number; units_shipped: number } & PerfumeDocPicks;
export type PerfumeOrderLine = { id: string; line_no: number; item_id: string | null; description: string; upc: string | null; qty: number; qty_shipped: number;
  unit_price_cents: number; cost_cents: number | null; cost_vendor_id: string | null; cost_vendor: string | null;
  sold_by?: "piece" | "pack" | null; pack_unit?: string | null; units_per_pack?: number | null };
export type PerfumeOrder = Omit<PerfumeOrderRow, "lines"> & { lines: PerfumeOrderLine[]; events: PerfumeQuoteEvent[] };
export const listPerfumeOrders = () => apiRequest<{ orders: PerfumeOrderRow[] }>("/api/v1/perfume/orders");
export const getPerfumeOrder = (id: string) => apiRequest<PerfumeOrder>(`/api/v1/perfume/orders/${id}`);
export const createPerfumeOrder = (b: { company_id?: string | null; customer_name?: string | null; ship_by?: string | null; location_code?: string | null }) =>
  apiRequest<{ id: string; number: string }>("/api/v1/perfume/orders", { method: "POST", body: b });
export const orderFromPerfumeQuote = (quoteId: string, b: { ship_by?: string | null } = {}) =>
  apiRequest<{ id: string; number: string; created: boolean }>(`/api/v1/perfume/quotes/${quoteId}/order`, { method: "POST", body: b });
export const updatePerfumeOrder = (id: string, b: Partial<Pick<PerfumeOrderRow, "customer_name" | "customer_email" | "customer_phone" | "ship_to" | "ship_by" | "currency" | "terms" | "notes" | "location_code" | "sale_for_export">> & PerfumeDocPickPatch) =>
  apiRequest<{ ok: true }>(`/api/v1/perfume/orders/${id}`, { method: "PATCH", body: b });
export const setPerfumeOrderStatus = (id: string, status: "open" | "cancelled") => apiRequest<{ ok: true }>(`/api/v1/perfume/orders/${id}/status`, { method: "POST", body: { status } });
export const shipAllPerfumeOrder = (id: string, location_code?: string) => apiRequest<{ lines: number; cost_cents: number }>(`/api/v1/perfume/orders/${id}/ship-all`, { method: "POST", body: location_code ? { location_code } : {} });
export const perfumePackingSlipPdfUrl = (id: string) => resolveApiUrl(`/api/v1/perfume/orders/${id}/packing-slip.pdf`);
export type PerfumeShipmentRow = { order_id: string; order_number: string; ship_date: string; customer_name: string | null; company_id: string | null; order_status: "open" | "shipped" | "cancelled";
  shipping_method: string | null; ship_to: string | null; moves: number; lines: number; units: number; location_code: string | null };
export const listPerfumeShipments = () => apiRequest<{ shipments: PerfumeShipmentRow[]; as_of: string }>("/api/v1/perfume/shipments");
export const archivePerfumeOrder = (id: string) => apiRequest<{ ok: true }>(`/api/v1/perfume/orders/${id}/archive`, { method: "POST", body: {} });
export const addPerfumeOrderLine = (id: string, b: { item_id?: string | null; description?: string | null; qty: number; unit_price_cents?: number; price_override_reason?: string }) =>
  apiRequest<{ id: string; unit_price_cents: number }>(`/api/v1/perfume/orders/${id}/lines`, { method: "POST", body: b });
export const updatePerfumeOrderLine = (lineId: string, b: { qty?: number; unit_price_cents?: number; qty_shipped?: number; price_override_reason?: string }) =>
  apiRequest<{ ok: true }>(`/api/v1/perfume/order-lines/${lineId}`, { method: "PATCH", body: b });
export const removePerfumeOrderLine = (lineId: string) => apiRequest<{ ok: true }>(`/api/v1/perfume/order-lines/${lineId}/archive`, { method: "POST", body: {} });
export const perfumeOrdersOfContact = (companyId: string) => apiRequest<{ orders: PerfumeOrderRow[] }>(`/api/v1/perfume/contacts/${companyId}/orders`);
export const perfumeOrdersOfItem = (itemId: string) => apiRequest<{ orders: PerfumeOrderRow[] }>(`/api/v1/perfume/items/${itemId}/orders`);

/* ------------------------------------------------------------------ Purchase orders (owner 2026-11-26 19:12 CT) */
export type PerfumePoStatus = "open" | "received" | "cancelled";
export type PerfumePoRow = { id: string; number: string; vendor_id: string; vendor_name: string; vendor_contact: string | null; sales_order_id: string | null;
  sales_order_number: string | null; sales_order_customer: string | null; order_date: string; expected_by: string | null; status: PerfumePoStatus;
  currency: "USD" | "MXN"; terms: string | null; notes: string | null; location_code: string | null; total_cents: string | number; lines: number; units: number; units_received: number } & PerfumeDocPicks;
export type PerfumePoLine = { id: string; line_no: number; sales_order_line_id: string | null; item_id: string | null; price_list_row_id: string | null;
  vendor_sku: string | null; description: string; upc: string | null; qty: number; qty_received: number; unit_cost_cents: number;
  sold_by?: "piece" | "pack" | null; pack_unit?: string | null; units_per_pack?: number | null };
export type PerfumePo = Omit<PerfumePoRow, "lines"> & { lines: PerfumePoLine[]; events: PerfumeQuoteEvent[]; approved_at?: string | null; approval_note?: string | null;
  approved_by_email?: string | null; approval_over_cents?: number | null; needs_approval?: boolean; awaiting_approval?: boolean };
export const listPerfumePurchaseOrders = () => apiRequest<{ purchase_orders: PerfumePoRow[] }>("/api/v1/perfume/purchase-orders");
export type PerfumeReceivingOpenLine = { line_id: string; po_id: string; po_number: string; vendor_id: string; vendor_name: string; order_date: string; expected_by: string | null; item_id: string | null; display_name: string | null; internal_code: string | null; upc: string | null; vendor_sku: string | null; description: string; qty: number; qty_received: number; qty_open: number; unit_cost_cents: number; location_code: string | null };
export type PerfumeReceivingHistoryRow = { lot_id: string; received_on: string; po_id: string | null; po_number: string | null; vendor_name: string | null; item_name: string | null; internal_code: string | null; qty: number; lot_code: string | null; unit_cost_cents: number; total_cost_cents: number; location_code: string };
export const listPerfumeReceiving = (f?: { vendor_id?: string; po_id?: string; q?: string }) => {
  const params = new URLSearchParams();
  if (f?.vendor_id) params.set("vendor_id", f.vendor_id);
  if (f?.po_id) params.set("po_id", f.po_id);
  if (f?.q) params.set("q", f.q);
  const qs = params.toString();
  return apiRequest<{ open: PerfumeReceivingOpenLine[]; history: PerfumeReceivingHistoryRow[] }>(`/api/v1/perfume/receiving${qs ? `?${qs}` : ""}`);
};
export const receivePerfumePurchaseLines = (id: string, body: { location_code?: string; lines?: Array<{ line_id: string; qty: number; lot_code?: string | null }> }) =>
  apiRequest<{ lines: number; units: number }>(`/api/v1/perfume/purchase-orders/${id}/receive-all`, { method: "POST", body });
export const getPerfumePurchaseOrder = (id: string) => apiRequest<PerfumePo>(`/api/v1/perfume/purchase-orders/${id}`);
export const createPerfumePurchaseOrder = (b: { vendor_id: string; expected_by?: string | null; location_code?: string | null }) =>
  apiRequest<{ id: string; number: string }>("/api/v1/perfume/purchase-orders", { method: "POST", body: b });
export const purchaseFromPerfumeOrder = (orderId: string, b: { expected_by?: string | null } = {}) =>
  apiRequest<{ purchase_orders: Array<{ id: string; number: string; vendor_id: string; lines: number }>; skipped: Array<{ line_no: number; description: string; reason: string }> }>(
    `/api/v1/perfume/orders/${orderId}/purchase`, { method: "POST", body: b });
export const updatePerfumePurchaseOrder = (id: string, b: Partial<Pick<PerfumePoRow, "expected_by" | "currency" | "terms" | "notes" | "order_date" | "location_code">> & Omit<PerfumeDocPickPatch, "tax_code_id">) =>
  apiRequest<{ ok: true }>(`/api/v1/perfume/purchase-orders/${id}`, { method: "PATCH", body: b });
export const setPerfumePurchaseOrderStatus = (id: string, status: "open" | "cancelled") => apiRequest<{ ok: true }>(`/api/v1/perfume/purchase-orders/${id}/status`, { method: "POST", body: { status } });
export const receiveAllPerfumePurchaseOrder = (id: string, location_code?: string) => apiRequest<{ lines: number; units: number }>(`/api/v1/perfume/purchase-orders/${id}/receive-all`, { method: "POST", body: location_code ? { location_code } : {} });
export const archivePerfumePurchaseOrder = (id: string) => apiRequest<{ ok: true }>(`/api/v1/perfume/purchase-orders/${id}/archive`, { method: "POST", body: {} });
export const addPerfumePurchaseLine = (id: string, b: { item_id?: string | null; description?: string | null; qty: number; unit_cost_cents?: number }) =>
  apiRequest<{ id: string; unit_cost_cents: number }>(`/api/v1/perfume/purchase-orders/${id}/lines`, { method: "POST", body: b });
export const updatePerfumePurchaseLine = (lineId: string, b: { qty?: number; unit_cost_cents?: number; qty_received?: number }) =>
  apiRequest<{ ok: true }>(`/api/v1/perfume/purchase-order-lines/${lineId}`, { method: "PATCH", body: b });
export const removePerfumePurchaseLine = (lineId: string) => apiRequest<{ ok: true }>(`/api/v1/perfume/purchase-order-lines/${lineId}/archive`, { method: "POST", body: {} });
export const perfumePurchaseOrdersOfOrder = (orderId: string) => apiRequest<{ purchase_orders: PerfumePoRow[] }>(`/api/v1/perfume/orders/${orderId}/purchase-orders`);


/* ------------------------------------------------------------------ Profiles (owner 2026-11-26 19:12 CT) */
export type PerfumeProfileCompany = { id: string; name: string; role: string | null; vendor_type: string | null; customer_type: string | null; phone: string | null;
  website: string | null; address: string | null; city: string | null; state: string | null; country: string | null; status: string; people: number; email: string | null };
export type PerfumeVendorProfile = {
  vendor: { id: string; name: string; short_name: string | null; kind: PerfumeVendorKind; roles: string[]; contact: string | null; company_id: string | null };
  company: PerfumeProfileCompany | null;
  /** Contacts companies whose name matches, while the supplier is not linked — never linked on its own. */
  suggestions?: PerfumeProfileCompany[];
  lists: Array<{ id: string; list_date: string; label: string | null; file_name: string; source_kind: string; rows_saved: number; is_current: boolean; voided_at: string | null; matched: number; waiting: number }>;
  items: number; waiting: number; codes: number; words: number; confirmed: number; purchase_orders: PerfumePoRow[]; po_total_cents: number; po_open: number;
};
/** CONTROL item fields (migration 202617100100 + 202617600700 adds pack_unit). Prices in cents. */
export type PerfumeItemControl = { pos_code?: string | null; ticket_description?: string | null; sold_by?: "piece" | "pack";
  /** L.70.2: packaging unit label (e.g. "case") — from catalog_values kind=packaging_unit. */ pack_unit?: string | null;
  units_per_pack?: number | null;
  preferred_vendor_id?: string | null; is_stock_item?: boolean; is_active?: boolean; special_price_cents?: number | null; min_price_cents?: number | null; price_locked?: boolean;
  /** Margin groups (migration 202617150100). */ is_exclusive?: boolean; is_new_launch?: boolean };
export type PerfumeItemVendorLine = { id: string; vendor_id: string; vendor: string; kind: PerfumeVendorKind; sku: string | null; upc: string | null; brand: string | null;
  description: string; size_text: string | null; price_cents: number | null; qty: number | null; match_method: string | null; list_date: string };
export type PerfumeItemProfile = {
  item: { id: string; internal_code: string | null; brand: string; name: string; size_ml: string | null; conc: string; gender: string; flags: string[]; display_name: string;
    model?: string | null; product_type?: string | null; category?: string | null; description?: string | null; family_id?: string | null; family?: string | null;
  case_pack?: number | null; min_order_qty?: number | null; weight_g?: number | null; origin_country?: string | null; hs_code?: string | null;
  regular_item_id?: string | null; regular_name?: string | null; } & PerfumeItemControl & { preferred_vendor?: string | null };
  upcs: string[];
  hk_codes: Array<{ id: string; sku: string; list: string; method: string; confirmed_at: string | null }>;
  upc_sources: Array<{ upc: string; vendor_id: string | null; vendor: string | null; kind: string | null; company_id: string | null; source_list: string | null; list_date: string | null }>;
  vendor_lines: PerfumeItemVendorLine[];
  remembered: Array<{ id: string; vendor: string; vendor_id: string; sku: string | null; text_key: string | null; method: string; confirmed_at: string | null }>;
  quotes: PerfumeQuoteRow[]; orders: PerfumeOrderRow[]; purchase_orders: PerfumePoRow[]; best_cost_cents: number | null;
};
export type PerfumeCompanyActivity = { company: PerfumeProfileCompany; quotes: PerfumeQuoteRow[]; orders: PerfumeOrderRow[]; vendors: Array<{ id: string; name: string; kind: string }>;
  purchase_orders: PerfumePoRow[]; quoted_cents: number; ordered_cents: number; bought_cents: number };
/** Owner L.67: what the desk remembered from one vendor — its codes or its spellings, each with the item it links to. */
export type PerfumeVendorRemembered = { kind: "codes" | "words"; total: number;
  rows: Array<{ id: string; value: string; method: string; confirmed_at: string | null; created_at: string; item_id: string; item: string; internal_code: string | null }> };
export const getPerfumeVendorRemembered = (vendorId: string, kind: "codes" | "words", q: string) =>
  apiRequest<PerfumeVendorRemembered>(`/api/v1/perfume/vendors/${vendorId}/remembered?kind=${kind}&limit=200${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ""}`);
export const getPerfumeVendorProfile = (vendorId: string) => apiRequest<PerfumeVendorProfile>(`/api/v1/perfume/vendors/${vendorId}/profile`);
export const setPerfumeVendorCompany = (vendorId: string, companyId: string | null) =>
  apiRequest<{ ok: true }>(`/api/v1/perfume/vendors/${vendorId}/company`, { method: "PATCH", body: { company_id: companyId } });
/** One company record (owner 2026-11-27 17:25 CT): each supplier / competitor list → its company in Contacts. */
export type PerfumeLinkCandidate = { id: string; name: string; role: string | null; city: string | null; state: string | null; country: string | null; people: number; exact: boolean; by_email?: "email" | "domain" };
export type PerfumeLinkProposal = { vendor_id: string; vendor: string; short_name: string | null; kind: string; company_name: string;
  action: "link" | "choose" | "create"; company_id: string | null; candidates: PerfumeLinkCandidate[] };
export type PerfumeNameCheckRow = { vendor_id: string; vendor: string; company_id: string; company: string; proposed: string };
export const getPerfumeCompanyNameCheck = () => apiRequest<{ rows: PerfumeNameCheckRow[] }>("/api/v1/perfume/vendor-links/names");
export const renamePerfumeCompany = (companyId: string, name: string) =>
  apiRequest<{ changed: boolean; name: string }>(`/api/v1/perfume/companies/${companyId}/name`, { method: "PATCH", body: { name } });
/** Owner 2026-11-28 14:05 CT: the people of a company — add, change, remove (archive) from its profile. */
export type PerfumePersonInput = { name?: string | null; title?: string | null; title_id?: string | null; division?: string | null; email?: string | null; other_emails?: string[]; phones?: string[]; role?: PerfumeContactRole | null; phone_contact_id?: string | null };
export const addPerfumePerson = (companyId: string, b: PerfumePersonInput) =>
  apiRequest<{ person: { id: string } }>(`/api/v1/perfume/companies/${encodeURIComponent(companyId)}/people`, { method: "POST", body: b });
export const updatePerfumePerson = (personId: string, b: PerfumePersonInput) =>
  apiRequest<{ person: { id: string }; changed: string[] }>(`/api/v1/perfume/people/${encodeURIComponent(personId)}`, { method: "PATCH", body: b });
/** Owner 2026-11-28 21:09 + 21:37 CT: the Leads home — live counts, origin / country mix, 12-week intake vs approvals. */
export type PerfumeLeadsHome = {
  as_of: string;
  kpis: { leads: number; approval_waiting: number; leads_phone: number; leads_email: number; leads_leaked: number; leads_research: number;
    approved_customers: number; approved_vendors: number; needs_email: number; unclassified: number; phone_total: number; phone_unassigned: number;
    phone_unassigned_with_email: number; emails_to_assign: number; people: number };
  by_country: Array<{ country: string; leads: number; approved: number }>;
  weeks: Array<{ week: string; added: number; approved: number }>;
  by_source: Array<{ source: string; n: number }>;
};
export type PerfumeDeskHome = {
  kpis: { current_lists: number; vendors_with_list: number; lists_older_30d: number; rows_matched: number; rows_review: number; rows_unmatched: number;
    items: number; items_with_cost: number; items_on_a_list: number };
  by_vendor: Array<{ vendor: string; kind: string; list_date: string; matched: number; review: number; unmatched: number }>;
  list_age: Array<{ bucket: string; lists: number }>;
};
export const getPerfumeDeskHome = () => apiRequest<PerfumeDeskHome>("/api/v1/perfume/desk/home");
export const getPerfumeLeadsHome = () => apiRequest<PerfumeLeadsHome>("/api/v1/perfume/leads/home");

export type PerfumePurchasingHome = {
  as_of: string;
  kpis: { total: number; open: number; received: number; cancelled: number; to_receive_lines: number; pending_value_cents: number };
  by_vendor: Array<{ vendor_id: string; vendor_name: string; open: number; total_cents: number }>;
  by_month: Array<{ month: string; pos: number; value_cents: number }>;
  recent_pos: Array<{ id: string; number: string; vendor_id: string | null; vendor_name: string | null; order_date: string; status: string; total_cents: number }>;
};
export const getPerfumePurchasingHome = () => apiRequest<PerfumePurchasingHome>("/api/v1/perfume/purchasing/home");

export type PerfumeItemsHome = {
  as_of: string;
  kpis: { total: number; in_stock: number; no_cost: number; no_brand: number; missing_data: number; no_upc: number; families: number };
  by_brand: Array<{ brand: string; items: number; in_stock: number }>;
  by_family: Array<{ family: string; items: number }>;
  recent_items: Array<{ id: string; display_name: string; brand: string | null; upc: string | null; created_at: string }>;
};
export const getPerfumeItemsHome = () => apiRequest<PerfumeItemsHome>("/api/v1/perfume/items/home");

export type PerfumeSalesHome = {
  as_of: string;
  kpis: { quotes_open: number; quotes_total: number; orders_open: number; orders_total: number; shipped_this_month_cents: number; open_orders_cents: number; pos_today: number };
  by_month: Array<{ month: string; quotes: number; orders: number; ordered_cents: number }>;
  top_customers: Array<{ company_id: string | null; customer_name: string; orders: number; total_cents: number }>;
};
export const getPerfumeSalesHome = () => apiRequest<PerfumeSalesHome>("/api/v1/perfume/sales/home");

export type PerfumeCustomersHome = {
  as_of: string;
  kpis: { total: number; active_90d: number; no_purchase_90d: number; with_ar: number; top_country: string | null };
  sales_by_month: Array<{ month: string; revenue_cents: number; orders: number }>;
  top_by_revenue: Array<{ id: string; name: string; revenue_cents: number; orders: number }>;
};
export const getPerfumeCustomersHome = () => apiRequest<PerfumeCustomersHome>("/api/v1/perfume/customers/home");
export type PerfumeVendorsHome = {
  as_of: string;
  kpis: { total: number; with_pricelist: number; with_ap: number; active_90d: number };
  purchases_by_month: Array<{ month: string; amount_cents: number; orders: number }>;
  top_by_purchases: Array<{ id: string; name: string; amount_cents: number; orders: number }>;
};
export const getPerfumeVendorsHome = () => apiRequest<PerfumeVendorsHome>("/api/v1/perfume/vendors/home");
export type PerfumeCampaignsHome = {
  as_of: string;
  kpis: { total: number; sent: number; draft: number; opted_out: number };
  recent_batches: Array<{ id: string; name: string; status: string; sent_at: string | null; recipients: number }>;
  by_month: Array<{ month: string; sent: number; recipients: number }>;
};
export const getPerfumeCampaignsHome = () => apiRequest<PerfumeCampaignsHome>("/api/v1/perfume/campaigns/home");
export type PerfumeTradersHome = {
  as_of: string;
  kpis: { total: number; with_email: number; sent_lists: number; approved: number };
  rows: Array<{ id: string; name: string; city: string | null; country: string | null; with_email: boolean; sent_lists: boolean; approved: boolean }>;
};
export const getPerfumeTradersHome = () => apiRequest<PerfumeTradersHome>("/api/v1/perfume/traders/home");
export type PerfumeShowsHome = {
  as_of: string;
  kpis: { total: number; upcoming: number; past: number; total_contacts: number };
  rows: Array<{ id: string; name: string; starts_on: string | null; ends_on: string | null; city: string | null; contacts: number; with_email: number }>;
};
export const getPerfumeShowsHome = () => apiRequest<PerfumeShowsHome>("/api/v1/perfume/shows/home");
/** Owner 2026-11-28 21:58 CT: the person-title catalog (migration 202617450200) and the divisions on file. */
export type PerfumePersonTitle = { id: string; department: string; name: string; aliases: string[]; sort_order: number; people: number };
export const PERFUME_TITLE_DEPARTMENTS = ["Executive", "Sales", "Purchasing", "Accounting & Finance", "Operations & Logistics", "Marketing", "Administration & Legal", "General"] as const;
export const getPerfumePersonTitles = () =>
  apiRequest<{ titles: PerfumePersonTitle[]; divisions: Array<{ division: string; people: number }>; unlinked_titles: number }>("/api/v1/perfume/person-titles");
export const addPerfumePersonTitle = (b: { department: string; name: string; aliases?: string[] }) =>
  apiRequest<{ title: PerfumePersonTitle }>("/api/v1/perfume/person-titles", { method: "POST", body: b });
/** L.60.3: rename a person title. */
export const renamePerfumePersonTitle = (id: string, name: string) =>
  apiRequest<{ title: PerfumePersonTitle }>(`/api/v1/perfume/person-titles/${encodeURIComponent(id)}/rename`, { method: "POST", body: { name } });
/** L.60.3: merge a person title into another (moves all contact_people, unions aliases, archives merged). */
export const mergePerfumePersonTitle = (id: string, intoId: string) =>
  apiRequest<{ moved: number; from: string; into: string }>(`/api/v1/perfume/person-titles/${encodeURIComponent(id)}/merge`, { method: "POST", body: { into_id: intoId } });
/** L.60.3: archive a person title (refused if people still use it). */
export const archivePerfumePersonTitle = (id: string) =>
  apiRequest<{ ok: boolean }>(`/api/v1/perfume/person-titles/${encodeURIComponent(id)}/archive`, { method: "POST" });
/** L.60.3: computed near-duplicate detector across all catalog_values + person_titles. */
export type CatalogDuplicateEntry = { id: string; value: string; contacts: number };
export type CatalogDuplicateGroup = { kind: string; label: string; norm: string; entries: CatalogDuplicateEntry[] };
export const getPerfumeCatalogDuplicates = () =>
  apiRequest<{ groups: CatalogDuplicateGroup[] }>("/api/v1/perfume/catalogs/duplicates");
/** Owner 2026-11-28 15:12 CT: one search box over every person on file and the phone contacts of both phones (migration 202617340100). */
export type PerfumePickerPerson = { id: string; name: string | null; title: string | null; email: string | null; phones: string[]; company_id: string; company: string; in_leads?: boolean };
export type PerfumePickerPhone = { id: string; name: string | null; company_text: string | null; phones: string[]; emails: string[]; country: string | null; section: string | null; books: string | null; assigned_company_id: string | null; assigned_company: string | null };
export const getPerfumeContactPicker = (q: { q?: string; section?: string; source?: "all" | "people" | "phone"; limit?: number }) => {
  const p = new URLSearchParams(); for (const [k, v] of Object.entries(q)) if (v != null && v !== "") p.set(k, String(v));
  return apiRequest<{ people: PerfumePickerPerson[]; phone: PerfumePickerPhone[]; sections: Array<{ section: string | null; total: number; assigned: number }> }>(`/api/v1/perfume/contact-picker?${p.toString()}`);
};
/** Owner 2026-11-28 17:24 CT: Leads › Phone contacts review (migration 202617360100). */
export type PerfumePhoneReviewRow = { id: string; name: string | null; company_text: string | null; phones: string[]; emails: string[]; country: string | null;
  section: string | null; books: string | null; why: string | null; assigned_company_id: string | null; assigned_company: string | null; assigned_at: string | null;
  archived_at: string | null; archive_reason: string | null;
  /** Owner 2026-12-11 12:03 CT: "Country-Company-Contact-Role" and the company read from the name (suggestion only). */
  label?: string; suggested_company_id?: string | null; suggested_company?: string | null };
export const getPerfumePhoneReview = (q: { status: "unassigned" | "assigned" | "deleted"; q?: string; section?: string; limit?: number; offset?: number }) => {
  const p = new URLSearchParams(); for (const [k, v] of Object.entries(q)) if (v != null && v !== "") p.set(k, String(v));
  return apiRequest<{ total: number; rows: PerfumePhoneReviewRow[]; counts: { unassigned: number; assigned: number; deleted: number }; sections: Array<{ section: string | null; n: number }> }>(`/api/v1/perfume/phone-contacts?${p.toString()}`);
};
export const deletePerfumePhoneContacts = (ids: string[], reason?: string) =>
  apiRequest<{ deleted: number }>("/api/v1/perfume/phone-contacts/delete", { method: "POST", body: { ids, reason } });
/** Leads › Assigned (owner 2026-11-29 17:19 CT): every phone contact, email and person already placed on a company; Undo for a phone contact. */
export type PerfumeAssignedRow = { key: string; kind: "phone" | "email" | "person"; phone_contact_id: string | null; who: string | null; phones: string | null; emails: string | null;
  company_id: string | null; company: string | null; company_role: PerfumeContactRole | null; assigned_at: string | null; assigned_by: string | null; how: string;
  has_people: boolean };
export const getPerfumeAssigned = () => apiRequest<{ rows: PerfumeAssignedRow[]; counts: { phone: number; email: number; person: number } }>("/api/v1/perfume/assigned");
export const unassignPerfumePhoneContacts = (ids: string[]) =>
  apiRequest<{ unassigned: number; people_removed: number }>("/api/v1/perfume/phone-contacts/unassign", { method: "POST", body: { ids } });
export const undoPerfumePeoplePlacements = (eventIds: string[]) =>
  apiRequest<{ undone: number; refused: number }>("/api/v1/perfume/contacts/assigned/undo-people", { method: "POST", body: { event_ids: eventIds } });
export const undoPerfumeEmailPlacements = (eventIds: string[]) =>
  apiRequest<{ undone: number; refused: number; refused_no_data: number }>("/api/v1/perfume/contacts/assigned/undo-email", { method: "POST", body: { event_ids: eventIds } });
export const restorePerfumePhoneContacts = (ids: string[]) =>
  apiRequest<{ restored: number }>("/api/v1/perfume/phone-contacts/restore", { method: "POST", body: { ids } });
export const assignPerfumePhoneContacts = (ids: string[], companyId: string, as?: { title_id: string | null; division: string | null }) =>
  apiRequest<{ assigned: number; skipped: number; email_kept: Array<{ name: string | null; email: string; at: string }> }>("/api/v1/perfume/phone-contacts/assign", { method: "POST", body: { ids, company_id: companyId, ...(as ?? {}) } });
export const movePerfumePerson = (personId: string, companyId: string) =>
  apiRequest<{ moved: boolean }>(`/api/v1/perfume/people/${encodeURIComponent(personId)}/move`, { method: "POST", body: { company_id: companyId } });
export const removePerfumePerson = (personId: string, reason?: string) =>
  apiRequest<{ removed: boolean }>(`/api/v1/perfume/people/${encodeURIComponent(personId)}/remove`, { method: "POST", body: { reason } });
export const confirmPerfumeCompanyName = (companyId: string) => apiRequest<{ ok: true }>(`/api/v1/perfume/companies/${companyId}/name-ok`, { method: "POST", body: {} });
export const getPerfumeVendorLinkPreview = () => apiRequest<{ proposals: PerfumeLinkProposal[]; linked: number; unlinked: number }>("/api/v1/perfume/vendor-links/preview");
export const applyPerfumeVendorLinks = (decisions: Array<{ vendor_id: string; company_id?: string; create_name?: string }>) =>
  apiRequest<{ linked: number; created: number }>("/api/v1/perfume/vendor-links/apply", { method: "POST", body: { decisions } });
export const getPerfumeItemProfile = (itemId: string) => apiRequest<PerfumeItemProfile | { merged_into_id: string }>(`/api/v1/perfume/items/${itemId}/profile`);
/** Role (vendor / customer / both) + vendor / customer type on the one company record. */
export const setPerfumeCompanyRole = (companyId: string, b: { role?: "vendor" | "customer" | "both" | null; vendor_type?: string | null; customer_type?: string | null }) =>
  apiRequest<{ changed: boolean; role: string | null; vendor_type: string | null; customer_type: string | null }>(`/api/v1/perfume/companies/${companyId}/role`, { method: "PATCH", body: b });
/** M19: the company center — open A/R + A/P from the books' aging, every transaction (each opens its page), notes. */
export type PerfumeCenterTxn = { key: string; type: "Quote" | "Sales order" | "Invoice" | "Payment" | "Credit memo" | "Purchase order" | "Bill" | "Bill payment" | "Vendor credit";
  side: "customer" | "vendor"; id: string; number: string | null; date: string | null; due_date: string | null; status: string | null; amount_cents: number; open_cents: number | null;
  tab: string | null; path: string | null };
type PerfumeAging = { current: number; b1: number; b2: number; b3: number; total: number };
export type PerfumeHistoryTxnRow = { period_start: string; period_kind: string; invoices: number | null; amount_cents: number; currency: string; source: string };
export type PerfumeCompanyCenter = { company: { id: string; name: string } & Record<string, unknown>; notes: string | null; customer_ids: string[]; vendor_ids: string[];
  open_ar_cents: number; open_ap_cents: number; ar_aging: PerfumeAging; ap_aging: PerfumeAging; quoted_cents: number; ordered_cents: number; bought_cents: number;
  transactions: PerfumeCenterTxn[]; history_rows: PerfumeHistoryTxnRow[]; operating_company_id: string; scentsx_books_since: string | null;
  last_order_date: string | null; last_list_date: string | null; compliance_missing: number };
export const getPerfumeCompanyCenter = (companyId: string) => apiRequest<PerfumeCompanyCenter>(`/api/v1/perfume/companies/${companyId}/center`);
export const savePerfumeCompanyNotes = (companyId: string, notes: string | null) =>
  apiRequest<{ updated: number }>(`/api/v1/perfume/companies/${companyId}/notes`, { method: "PUT", body: { notes } });
export const getPerfumeCompanyActivity = (companyId: string) => apiRequest<PerfumeCompanyActivity>(`/api/v1/perfume/contacts/${companyId}/activity`);
export type PerfumeCompanyBrandRow = { brand: string; vendor_lines: number; customer_units: number; customer_last_bought: string | null; open_trades: number };
export const getPerfumeCompanyBrands = (companyId: string) => apiRequest<{ brands: PerfumeCompanyBrandRow[] }>(`/api/v1/perfume/companies/${companyId}/brands`);
/* ------------------------------------------------------------------ L.58.5 tasks */
export type PerfumeCompanyTask = { id: string; company_id: string; person_id: string | null; title: string; due_on: string | null; done_at: string | null; assigned_to: string | null; note: string | null; created_at: string };
export type PerfumeMyTask = PerfumeCompanyTask & { company_name: string };
export const getPerfumeCompanyTasks = (companyId: string) => apiRequest<PerfumeCompanyTask[]>(`/api/v1/perfume/companies/${companyId}/tasks`);
export const createPerfumeTask = (companyId: string, body: { title: string; due_on?: string | null; person_id?: string | null; assigned_to?: string | null; note?: string | null }) =>
  apiRequest<{ id: string }>(`/api/v1/perfume/companies/${companyId}/tasks`, { method: "POST", body });
export const completePerfumeTask = (taskId: string) => apiRequest<{ updated: number }>(`/api/v1/perfume/tasks/${taskId}/complete`, { method: "POST", body: {} });
export const reopenPerfumeTask = (taskId: string) => apiRequest<{ updated: number }>(`/api/v1/perfume/tasks/${taskId}/reopen`, { method: "POST", body: {} });
export const voidPerfumeTask = (taskId: string, void_reason: string) => apiRequest<{ updated: number }>(`/api/v1/perfume/tasks/${taskId}/void`, { method: "POST", body: { void_reason } });
export const getPerfumeMyTasks = () => apiRequest<PerfumeMyTask[]>(`/api/v1/perfume/tasks/mine`);
/* ------------------------------------------------------------------ L.58.6 company documents */
export type PerfumeCompanyDoc = { id: string; source: string; label: string; original_filename: string; mime_type: string; size_bytes: number; created_at: string; voided_at: string | null; voided_by_name: string | null };
export const getPerfumeCompanyDocs = (companyId: string) => apiRequest<PerfumeCompanyDoc[]>(`/api/v1/perfume/companies/${companyId}/docs`);
export const linkPerfumeCompanyDoc = (companyId: string, file_id: string, label?: string | null) =>
  apiRequest<{ id: string }>(`/api/v1/perfume/companies/${companyId}/docs`, { method: "POST", body: { file_id, label: label ?? null } });
/* ------------------------------------------------------------------ L.59 reverse-route: campaigns a company was sent */
export type PerfumeCompanyCampaign = { campaign_id: string; campaign_name: string; sent_at: string };
export const getPerfumeCompanyCampaigns = (companyId: string) => apiRequest<PerfumeCompanyCampaign[]>(`/api/v1/perfume/companies/${companyId}/campaigns`);
/* ------------------------------------------------------------------ L.59 reverse-route: phone contacts assigned to a company */
export type PerfumeCompanyPhoneContact = { id: string; name: string | null; phones: string[]; emails: string[]; section: string | null; assigned_at: string | null };
export const getPerfumeCompanyPhoneContacts = (companyId: string) => apiRequest<{ rows: PerfumeCompanyPhoneContact[] }>(`/api/v1/perfume/companies/${companyId}/phone-contacts`);
/* ------------------------------------------------------------------ lead history + reverse links (fully-wired items f + g, owner 2026-11-26 18:13 CT) */
export type PerfumeLeadEvent = { id: string; entity: string; entity_id: string; action: string; detail: Record<string, unknown>; upload_id: string | null; created_at: string; by_name: string | null };
export const perfumeContactHistory = (id: string) => apiRequest<{ events: PerfumeLeadEvent[] }>(`/api/v1/perfume/contacts/${encodeURIComponent(id)}/history`);
export const perfumeHistoryOf = (kind: "trades" | "campaigns" | "segments" | "catalogs", id: string) =>
  apiRequest<{ events: PerfumeLeadEvent[] }>(`/api/v1/perfume/${kind}/${encodeURIComponent(id)}/history`);
export type PerfumeContactTrade = { id: string; item: string; brand: string | null; stage: PerfumeTradeStage; buy_cents: number | null; sell_cents: number | null;
  qty: number | null; updated_at: string; side: "offered by them" | "offered to them"; buyer_status: string | null; offer_cents: number | null };
export const perfumeContactTrades = (id: string) => apiRequest<{ trades: PerfumeContactTrade[] }>(`/api/v1/perfume/contacts/${encodeURIComponent(id)}/trades`);

/* ------------------------------------------------------------------ Inventory (ScentsX stock ledger, owner 2026-11-26 20:21 CT) */
export type PerfumeSiteKind = "warehouse" | "store" | "transit" | "consignment" | "quarantine" | "airport_duty_free" | "border_duty_free";
export type PerfumeSite = { code: string; name: string; kind: PerfumeSiteKind | null; own: boolean; active: boolean; address: string | null;
  sort_order: number; units: number; items: number; fifo_value_cents: string | number;
  /** The site's own sales tax (migration 202617520100). Duty-free = kind airport / border duty free. */
  state: string | null; tax_jurisdiction: string | null; sales_tax_rate_pct: string | null; tax_rate_source: string | null; tax_rate_verified_on: string | null };
export type PerfumeSiteTaxIn = { state?: string | null; tax_jurisdiction?: string | null; sales_tax_rate_pct?: number | null; tax_rate_source?: string | null; tax_rate_verified_on?: string | null };
export type PerfumeStockRow = { item_id: string; display_name: string; internal_code: string | null; location_code: string; location_name: string; qty: number;
  avg_cost_cents: number; fifo_value_cents: number; oldest_lot: string | null; min_qty: number | null; max_qty: number | null };
export type PerfumeMove = { id: string; moved_at: string; kind: string; item_id: string; display_name: string; location_code: string; qty: number; unit_cost_cents: number;
  qty_after: number; avg_cost_after_cents: number; lot_id: string | null; lot_code: string | null; reason: string | null;
  purchase_order_id: string | null; po_number: string | null; sales_order_id: string | null; so_number: string | null; transfer_id: string | null; transfer_number: string | null;
  count_id: string | null; count_number: string | null; writeoff_id?: string | null; writeoff_number?: string | null; by_email: string | null;
  journal_entry_id?: string | null };
export type PerfumeLot = { id: string; location_code: string; lot_code: string | null; source: string; received_on: string; qty_in: number; qty_left: number; unit_cost_cents: number;
  vendor: string | null; po_line_id: string | null; po_number: string | null; po_id: string | null };
export type PerfumeTransferRow = { id: string; number: string; from_code: string; to_code: string; status: "draft" | "shipped" | "received" | "cancelled"; notes: string | null;
  created_at: string; shipped_at: string | null; received_at: string | null; lines: number; units: number };
export type PerfumeTransfer = PerfumeTransferRow & { lines: Array<{ id: string; item_id: string; display_name: string; qty: number; on_hand_from: number }>;
  moves: Array<{ kind: string; location_code: string; qty: number; unit_cost_cents: number; moved_at: string; display_name: string }> };
export type PerfumeCountRow = { id: string; number: string; location_code: string; status: "draft" | "submitted" | "posted" | "cancelled"; diff_value_cents: number | null;
  created_at: string; submitted_at: string | null; approved_at: string | null; submitted_by_email: string | null; approved_by_email: string | null; lines: number };
export type PerfumeCountLine = { id: string; item_id: string; display_name: string; tio_code: string | null; brand: string; upc: string | null; bin: string | null;
  expected_qty: number; counted_qty: number | null; counted_at: string | null; counted_by_email: string | null; on_hand_now: number; unit_cost_cents: number; variance: number | null };
export type PerfumeCount = Omit<PerfumeCountRow, "lines"> & { lines: PerfumeCountLine[]; needs_second_person: boolean; notes: string | null;
  totals: { lines: number; counted: number; not_counted: number; gain_cents: number; loss_cents: number; net_cents: number };
  selection?: { category?: string | null; brand?: string | null; product_type?: string | null; family_id?: string | null; include_zero?: boolean; all_items?: boolean } };
export type PerfumeOpening = { lists: string[]; lines: number; units: number; value_cents: number; skipped_no_cost: number; skipped_unknown_site: number;
  by_site: Array<{ code: string; units: number; value: number; lines: number }>; already_applied: boolean };
const qs = (o: Record<string, string | number | boolean | null | undefined>) => {
  const p = Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== "" && v !== false).map(([k, v]) => `${k}=${encodeURIComponent(v === true ? "1" : String(v))}`);
  return p.length ? `?${p.join("&")}` : "";
};
/** Inventory home (owner 2026-11-28 20:53 CT): the HK aging report + item sales as of a date. */
export type PerfumeAgingBucket = "0_30" | "31_60" | "61_90" | "91_120" | "120";
export type PerfumeInvHomeRow = { item_number: string; name: string; item_id: string | null; brand: string | null; gender: string | null; product_type: string | null;
  size_ml: number | null; conc: string | null; upc: string | null; qty: number; value_cents: number; sites: number; sold_qty: number | null; sales_cents: number | null;
  days_of_supply: number | null; item_group: string | null; cost_cents: number | null; margin_pct: number | null;
  wh_qty: number | null; wh_sales_cents: number | null; wh_margin_pct: number | null; store_qty: number | null; store_sales_cents: number | null; store_margin_pct: number | null } & Record<`aged_${PerfumeAgingBucket}_qty` | `aged_${PerfumeAgingBucket}_cents`, number>;
export type PerfumeInvHomeTop = { item_number: string; name: string; brand: string | null; qty: number; value_cents: number; aged_120_cents: number; sold_qty: number | null; sales_cents: number | null;
  cost_cents: number | null; wh_qty: number | null; wh_sales_cents: number | null; store_qty: number | null; store_sales_cents: number | null; store_cost_cents: number | null };
export type PerfumeChannel = { qty: number; sales_cents: number; cost_cents: number; margin_pct: number | null };
export type PerfumeInvHome = {
  snapshot: { id: string; as_of: string; label: string; source_file: string | null; sales_from: string | null; sales_to: string | null; imported_at: string } | null;
  kpis: { skus: number; units: number; value_cents: number; avg_cost_cents: number | null; aged_120_cents: number; aged_120_pct: number | null; aged_over_90_cents: number;
    sold_qty: number; sales_cents: number; period_days: number | null; days_of_supply: number | null; sell_through_pct: number | null; no_sale_skus: number;
    no_sale_value_cents: number; sold_out_skus: number; unlinked_skus: number; cost_cents: number; margin_pct: number | null; wholesale: PerfumeChannel; stores: PerfumeChannel } | null;
  aging: Array<{ bucket: PerfumeAgingBucket; qty: number; value_cents: number }>;
  sites: Array<{ site: string; name: string | null; kind: PerfumeSiteKind | null; skus: number; units: number; value_cents: number; aged_120_cents: number; aged_0_30_cents: number; sold_qty: number; sales_cents: number;
    report_site: string | null; cost_cents: number | null; margin_pct: number | null; wholesale: boolean }>;
  rows: PerfumeInvHomeRow[]; total: number;
  top: { aged: PerfumeInvHomeTop[]; sellers: PerfumeInvHomeTop[]; dead: PerfumeInvHomeTop[]; stores: PerfumeInvHomeTop[] };
  filters: { brands: Array<{ brand: string; n: number }>; product_types: Array<{ product_type: string; n: number }>;
    groups: Array<{ code: string; name: string; n: number; value_cents: number }> };
};
export type PerfumeInvHomeFilters = { q?: string; sites?: string; bucket?: PerfumeAgingBucket; brand?: string; gender?: "M" | "W" | "U"; product_type?: string;
  group?: string; movement?: "selling" | "no_sales" | "aged_no_sales" | "store_selling" | "wholesale_only";
  sort?: "value" | "aged_120" | "sold" | "sales" | "days_supply" | "name" | "qty" | "margin" | "store_sales" | "unit_cost"; dir?: "asc" | "desc"; limit?: number; offset?: number };
export const getPerfumeInventoryHome = (f: PerfumeInvHomeFilters = {}) => apiRequest<PerfumeInvHome>(`/api/v1/perfume/inventory/home${qs(f)}`);
export type HkSalesImportResult = { import_id: string; inserted: number; skipped_duplicate: number; linked: number; date_min: string; date_max: string };
export const importPerfumeHkSalesLines = (file: File): Promise<HkSalesImportResult> => {
  const fd = new FormData(); fd.append("file", file, file.name);
  return apiRequestFormData<HkSalesImportResult>("/api/v1/perfume/hk-sales-lines/import", fd);
};
export const listPerfumeSites = () => apiRequest<{ sites: PerfumeSite[] }>("/api/v1/perfume/inventory/sites");
export const updatePerfumeSite = (code: string, b: { name?: string; kind?: Exclude<PerfumeSiteKind, "transit"> | null; own?: boolean; active?: boolean; address?: string | null } & PerfumeSiteTaxIn) =>
  apiRequest<{ ok: true }>(`/api/v1/perfume/inventory/sites/${encodeURIComponent(code)}`, { method: "PATCH", body: b });
export const listPerfumeStock = (f: { location?: string; q?: string; item_id?: string; low?: boolean } = {}) =>
  apiRequest<{ stock: PerfumeStockRow[] }>(`/api/v1/perfume/inventory/stock${qs(f)}`);
export const perfumeStockExportPath = (f: { location?: string; q?: string; low?: boolean } = {}) => `/api/v1/perfume/inventory/stock/export.xlsx${qs(f)}`;
export const setPerfumeReorder = (b: { item_id: string; location_code: string; min_qty: number | null; max_qty: number | null }) =>
  apiRequest<{ ok: true }>("/api/v1/perfume/inventory/reorder", { method: "PUT", body: b });
export const perfumeItemLots = (itemId: string) => apiRequest<{ lots: PerfumeLot[]; stock: PerfumeStockRow[] }>(`/api/v1/perfume/items/${itemId}/lots`);
export const listPerfumeMoves = (f: { item_id?: string; location?: string; kind?: string; purchase_order_id?: string; sales_order_id?: string; limit?: number } = {}) =>
  apiRequest<{ moves: PerfumeMove[] }>(`/api/v1/perfume/inventory/moves${qs(f)}`);
export const listPerfumeTransfers = () => apiRequest<{ transfers: PerfumeTransferRow[] }>("/api/v1/perfume/inventory/transfers");
export const getPerfumeTransfer = (id: string) => apiRequest<PerfumeTransfer>(`/api/v1/perfume/inventory/transfers/${id}`);
export const createPerfumeTransfer = (b: { from_code: string; to_code: string; notes?: string | null }) =>
  apiRequest<{ id: string; number: string }>("/api/v1/perfume/inventory/transfers", { method: "POST", body: b });
export const addPerfumeTransferLine = (id: string, b: { item_id: string; qty: number }) => apiRequest<{ id: string }>(`/api/v1/perfume/inventory/transfers/${id}/lines`, { method: "POST", body: b });
export const removePerfumeTransferLine = (lineId: string) => apiRequest<{ ok: true }>(`/api/v1/perfume/inventory/transfer-lines/${lineId}/archive`, { method: "POST", body: {} });
export const perfumeTransferAction = (id: string, action: "ship" | "receive" | "cancel") => apiRequest<{ ok: true }>(`/api/v1/perfume/inventory/transfers/${id}/${action}`, { method: "POST", body: {} });
export const listPerfumeCounts = () => apiRequest<{ counts: PerfumeCountRow[] }>("/api/v1/perfume/inventory/counts");
export const getPerfumeCount = (id: string) => apiRequest<PerfumeCount>(`/api/v1/perfume/inventory/counts/${id}`);
export const createPerfumeCount = (b: { location_code: string; all_items?: boolean; notes?: string | null; category?: string | null; brand?: string | null;
  product_type?: string | null; family_id?: string | null; include_zero?: boolean }) =>
  apiRequest<{ id: string; number: string }>("/api/v1/perfume/inventory/counts", { method: "POST", body: b });
export const setPerfumeCountLine = (id: string, b: { item_id: string; counted_qty: number }) => apiRequest<{ ok: true }>(`/api/v1/perfume/inventory/counts/${id}/lines`, { method: "PUT", body: b });
export const submitPerfumeCount = (id: string) => apiRequest<{ diff_value_cents: number; needs_second_person: boolean }>(`/api/v1/perfume/inventory/counts/${id}/submit`, { method: "POST", body: {} });
export const postPerfumeCount = (id: string) => apiRequest<{ lines_moved: number }>(`/api/v1/perfume/inventory/counts/${id}/post`, { method: "POST", body: {} });
export const cancelPerfumeCount = (id: string) => apiRequest<{ ok: true }>(`/api/v1/perfume/inventory/counts/${id}/cancel`, { method: "POST", body: {} });
export type PerfumeWriteoffReason = "damaged" | "expired" | "stolen" | "counterfeit" | "sample" | "other";
export type PerfumeWriteoffRow = { id: string; number: string; location_code: string; reason: PerfumeWriteoffReason; notes: string | null;
  status: "draft" | "submitted" | "posted" | "cancelled"; value_cents: number | null; created_at: string; submitted_at: string | null; approved_at: string | null;
  submitted_by_email: string | null; approved_by_email: string | null; lines: number; units: number };
export type PerfumeWriteoff = Omit<PerfumeWriteoffRow, "lines" | "units"> & { needs_second_person: boolean;
  lines: Array<{ id: string; item_id: string; display_name: string; qty: number; lot_id: string | null; lot_code: string | null; on_hand: number }>;
  moves: Array<{ id: string; item_id: string; qty: number; unit_cost_cents: number; lot_id: string | null; moved_at: string }> };
export const listPerfumeWriteoffs = () => apiRequest<{ writeoffs: PerfumeWriteoffRow[] }>("/api/v1/perfume/inventory/writeoffs");
export const getPerfumeWriteoff = (id: string) => apiRequest<PerfumeWriteoff>(`/api/v1/perfume/inventory/writeoffs/${id}`);
export const createPerfumeWriteoff = (b: { location_code: string; reason: PerfumeWriteoffReason; notes?: string | null }) =>
  apiRequest<{ id: string; number: string }>("/api/v1/perfume/inventory/writeoffs", { method: "POST", body: b });
export const addPerfumeWriteoffLine = (id: string, b: { item_id: string; qty: number; lot_id?: string | null }) =>
  apiRequest<{ id: string }>(`/api/v1/perfume/inventory/writeoffs/${id}/lines`, { method: "POST", body: b });
export const removePerfumeWriteoffLine = (lineId: string) => apiRequest<{ ok: true }>(`/api/v1/perfume/inventory/writeoff-lines/${lineId}`, { method: "DELETE" });
export const perfumeWriteoffAction = (id: string, action: "submit" | "post" | "cancel") =>
  apiRequest<Record<string, unknown>>(`/api/v1/perfume/inventory/writeoffs/${id}/${action}`, { method: "POST", body: {} });
export type PerfumeValuationRow = { location_code: string; item_id: string; display_name: string; qty: number; fifo_cents: number; avg_cents: number };
export type PerfumeValuation = { as_of: string; rows: PerfumeValuationRow[]; sites: Array<{ location_code: string; units: number; fifo_cents: number; avg_cents: number }>;
  total_fifo_cents: number; total_avg_cents: number };
export const getPerfumeValuation = (asOf: string, location?: string) => apiRequest<PerfumeValuation>(`/api/v1/perfume/inventory/valuation${qs({ as_of: asOf, location })}`);
export const perfumeValuationExportPath = (asOf: string, location?: string) => `/api/v1/perfume/inventory/valuation/export.xlsx${qs({ as_of: asOf, location })}`;
export const getPerfumePoApproval = () => apiRequest<{ approval_over_cents: number | null }>("/api/v1/perfume/purchase-orders-approval");
export const setPerfumePoApproval = (cents: number | null) =>
  apiRequest<{ approval_over_cents: number | null }>("/api/v1/perfume/purchase-orders-approval", { method: "PUT", body: { approval_over_cents: cents } });
export const approvePerfumePurchaseOrder = (id: string, note?: string | null) =>
  apiRequest<{ approved: true; total_cents: number }>(`/api/v1/perfume/purchase-orders/${id}/approve`, { method: "POST", body: { note: note ?? null } });
export const getPerfumeOpening = () => apiRequest<PerfumeOpening>("/api/v1/perfume/inventory/opening");
export const applyPerfumeOpening = (onDate: string) =>
  apiRequest<{ lines: number; units: number; value_cents: number }>("/api/v1/perfume/inventory/opening", { method: "POST", body: { on_date: onDate, confirm: true } });

/* ------------------------------------------------------------------ Price levels + customer accounts (owner 2026-11-26 20:21 / 20:28 CT) */
export type PerfumePriceLevel = { id: string; name: string; channel: "retail" | "wholesale" | "distributor" | "export"; method: "markup" | "margin"; pct: number | null;
  cost_basis: "avg" | "best_vendor"; floor_pct: number | null; tester_pct: number; active: boolean; sort_order: number; fixed_prices: number; customers: number };
export type PerfumeLevelItem = { id: string; item_id: string; display_name: string; min_qty: number; price_cents: number };
export type PerfumeAccountType = "cash" | "prepaid" | "credit" | "export";
export type PerfumeCustomerAccount = { company_id: string; company_name: string; city: string | null; country: string | null; account_type: PerfumeAccountType;
  price_level_id: string | null; price_level: string | null; terms_days: number | null; credit_limit_cents: number | null; on_hold: boolean; hold_reason: string | null;
  approved_at: string | null; approved_by_email: string | null; review_on: string | null; tax_number: string | null; resale_certificate: boolean; notes: string | null;
  open_applications: number; open_orders_cents: number };
export type PerfumeCreditApplication = { id: string; company_id: string; company_name?: string; legal_name: string; tax_number?: string | null; requested_limit_cents: number;
  requested_terms_days: number; status: "submitted" | "approved" | "rejected" | "withdrawn"; approved_limit_cents: number | null; approved_terms_days: number | null;
  decision_note?: string | null; created_at: string; decided_at: string | null; decided_by_email: string | null };
export const listPerfumePriceLevels = () => apiRequest<{ levels: PerfumePriceLevel[]; costs?: { stock: number; my_avg_cost: number; inventory_file: number; vendor_lists: number; any_cost: number } }>("/api/v1/perfume/price-levels");
export const savePerfumePriceLevel = (id: string | null, b: Partial<Pick<PerfumePriceLevel, "name" | "channel" | "method" | "pct" | "cost_basis" | "floor_pct" | "tester_pct" | "active">>) =>
  id ? apiRequest<{ id: string }>(`/api/v1/perfume/price-levels/${id}`, { method: "PATCH", body: b }) : apiRequest<{ id: string }>("/api/v1/perfume/price-levels", { method: "POST", body: b });
export const listPerfumeLevelItems = (id: string) => apiRequest<{ items: PerfumeLevelItem[] }>(`/api/v1/perfume/price-levels/${id}/items`);
export const setPerfumeLevelItem = (id: string, b: { item_id: string; min_qty: number; price_cents: number | null }) =>
  apiRequest<{ ok: true }>(`/api/v1/perfume/price-levels/${id}/items`, { method: "PUT", body: b });
export const listPerfumeCustomerAccounts = () => apiRequest<{ accounts: PerfumeCustomerAccount[] }>("/api/v1/perfume/customer-accounts");
export const getPerfumeCustomerAccount = (companyId: string) =>
  apiRequest<{ account: PerfumeCustomerAccount | null; applications: PerfumeCreditApplication[]; events: PerfumeQuoteEvent[] }>(`/api/v1/perfume/contacts/${companyId}/account`);
export const savePerfumeCustomerAccount = (companyId: string, b: { account_type?: "cash" | "prepaid" | "export"; price_level_id?: string | null; terms_days?: number | null;
  credit_limit_cents?: number | null; review_on?: string | null; tax_number?: string | null; resale_certificate?: boolean; notes?: string | null }) =>
  apiRequest<{ ok: true }>(`/api/v1/perfume/contacts/${companyId}/account`, { method: "PUT", body: b });
export const setPerfumeCustomerHold = (companyId: string, hold: boolean, reason: string) =>
  apiRequest<{ ok: true }>(`/api/v1/perfume/contacts/${companyId}/account/hold`, { method: "POST", body: { hold, reason } });
export const listPerfumeCreditApplications = (status?: string) => apiRequest<{ applications: PerfumeCreditApplication[] }>(`/api/v1/perfume/credit-applications${status ? `?status=${status}` : ""}`);
export const submitPerfumeCreditApplication = (companyId: string, b: { legal_name: string; tax_number?: string | null; address?: string | null; owners?: string | null;
  trade_references?: string | null; bank_reference?: string | null; requested_limit_cents: number; requested_terms_days: number; resale_certificate?: boolean; personal_guarantee?: boolean }) =>
  apiRequest<{ id: string }>(`/api/v1/perfume/contacts/${companyId}/credit-applications`, { method: "POST", body: b });
export const decidePerfumeCreditApplication = (id: string, b: { decision: "approved"; limit_cents: number; terms_days: number; note?: string | null } | { decision: "rejected"; note: string } | { decision: "withdrawn"; note?: string | null }) =>
  apiRequest<{ ok: true }>(`/api/v1/perfume/credit-applications/${id}/decide`, { method: "POST", body: b });

/* ------------------------------------------------------------------ Item file + linkage (owner 2026-11-26 22:51 CT) */
export type PerfumeItemFileRow = { id: string; display_name: string; brand: string; name: string; size_ml: number | null; conc: string | null; gender: string | null; flags: string[] | null;
  model: string | null; product_type: string | null; category: string | null; description: string | null; family_id?: string | null; family?: string | null;
  case_pack?: number | null; min_order_qty?: number | null; weight_g?: number | null; origin_country?: string | null; hs_code?: string | null;
  tio_code: string | null; upcs: string[]; hk_codes: string[]; lists_linked: number; best_cost_cents: number | null; my_avg_cost_cents: number | null; my_last_cost_cents: number | null }
  & PerfumeItemControl & { preferred_vendor?: string | null };
export type PerfumeItemFileHas = "tio" | "no_tio" | "hk" | "no_hk" | "upc" | "no_upc" | "mine" | "active" | "inactive";
export type PerfumeItemScope = "mine" | "vendors" | "all";
export type PerfumeItemFileList = { total: number; rows: PerfumeItemFileRow[]; counts: { items: number; with_tio: number; with_hk: number; with_upc: number; mine: number; vendors_only: number } };
export type PerfumeItemFile = PerfumeItemProfile & {
  hk_codes: Array<{ id: string; sku: string; list: string; method: string; confirmed_at: string | null }>;
  costs: { my_avg_cost_cents: number | null; my_last_cost_cents: number | null };
  events: Array<{ id: string; kind: string; detail: Record<string, unknown>; created_at: string; by_email: string | null }>;
};
export type PerfumeItemEdit = { brand?: string; name?: string; size_ml?: number | null; conc?: string; gender?: string; flags?: string[]; tio_code?: string | null;
  model?: string | null; product_type?: string | null; category?: string | null; description?: string | null; family_id?: string | null; regular_item_id?: string | null;
  case_pack?: number | null; min_order_qty?: number | null; weight_g?: number | null; origin_country?: string | null; hs_code?: string | null; } & PerfumeItemControl;
export type PerfumeItemBulk = { ids: string[]; set: Omit<PerfumeItemEdit, "name" | "tio_code" | "flags" | "regular_item_id" | "pos_code" | "ticket_description">; flags_add?: string[]; flags_remove?: string[] };
export type PerfumeItemCreate = { brand: string; name: string; size_ml?: number | null; conc?: string; gender?: string; flags?: string[]; model?: string | null;
  product_type?: string | null; category?: string | null; description?: string | null; tio_code?: string | null; hk_code?: string | null; upc?: string | null; family_id?: string | null;
  case_pack?: number | null; min_order_qty?: number | null; weight_g?: number | null; origin_country?: string | null; hs_code?: string | null; } & PerfumeItemControl;
export const createPerfumeItem = (b: PerfumeItemCreate) => apiRequest<{ id: string; display_name: string }>("/api/v1/perfume/item-file", { method: "POST", body: b });
export const getPerfumeItemOptions = () => apiRequest<{ brands: string[]; models: string[]; sizes: string[] }>("/api/v1/perfume/item-file-options");
export const bulkEditPerfumeItems = (b: PerfumeItemBulk) => apiRequest<{ updated: number }>("/api/v1/perfume/item-file-bulk", { method: "POST", body: b });
export type PerfumeLinkageLine = { line_id: string; vendor_id: string; vendor: string; kind: string; sku: string | null; upc: string | null; brand: string | null; description: string;
  size_text: string | null; price_cents: number | null; match_status: string; match_method: string | null; list_date: string; item_id: string | null; item: string | null; tio_code: string | null;
  found_by: "upc" | "code" | "item" | "words" };
export type PerfumeLinkage = { q: string; upc: string | null; items: Array<{ id: string; display_name: string; tio_code: string | null; upcs: string[] }>; lines: PerfumeLinkageLine[] };
/** Owner 17:28 CT: multi-select filters on the item file (comma lists; empty = all). */
export type PerfumeItemFilters = Partial<Record<"stock" | "brand" | "product_type" | "gender" | "category" | "conc" | "origin" | "scent" | "family", string[]>>;
const itemQs = (f: { q?: string; has?: PerfumeItemFileHas; scope?: PerfumeItemScope; limit?: number; offset?: number; filters?: PerfumeItemFilters }) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f.filters ?? {})) if (v && v.length) p.set(k, v.join(","));
  if (f.scope) p.set("scope", f.scope);
  if (f.q?.trim()) p.set("q", f.q.trim());
  if (f.has) p.set("has", f.has);
  if (f.limit != null) p.set("limit", String(f.limit));
  if (f.offset != null) p.set("offset", String(f.offset));
  const s = p.toString();
  return s ? `?${s}` : "";
};
export const listPerfumeItemFile = (f: { q?: string; has?: PerfumeItemFileHas; scope?: PerfumeItemScope; limit?: number; offset?: number; filters?: PerfumeItemFilters } = {}) => apiRequest<PerfumeItemFileList>(`/api/v1/perfume/item-file${itemQs(f)}`);
export const perfumeItemFileExportPath = (f: { q?: string; has?: PerfumeItemFileHas; scope?: PerfumeItemScope; filters?: PerfumeItemFilters } = {}) => `/api/v1/perfume/item-file/export.xlsx${itemQs(f)}`;
export const getPerfumeItemFile = (id: string) => apiRequest<PerfumeItemFile | { merged_into_id: string }>(`/api/v1/perfume/item-file/${id}`);
export const updatePerfumeItemFile = (id: string, b: PerfumeItemEdit) => apiRequest<{ ok: true }>(`/api/v1/perfume/item-file/${id}`, { method: "PATCH", body: b });
export const addPerfumeItemUpc = (id: string, upc: string) =>
  apiRequest<{ upc: string; moved_from: string | null; lines_relinked: number }>(`/api/v1/perfume/item-file/${id}/upcs`, { method: "POST", body: { upc } });
export const addPerfumeItemHkCode = (id: string, hk_code: string) =>
  apiRequest<{ hk_code: string; moved_from: string | null; lines_relinked: number }>(`/api/v1/perfume/item-file/${id}/hk-codes`, { method: "POST", body: { hk_code } });
export const getPerfumeFillCodes = () => apiRequest<{ codes_on_list: number; will_fill: number; sample: Array<{ code: string; item_id: string; display_name: string }> }>("/api/v1/perfume/item-file-fill-codes");
export type PerfumeNoBrandGroup = { prefix: string; items: number; on_inventory: number; samples: string[]; alias_brand: string | null };
export const getPerfumeNoBrand = () => apiRequest<{ total: number; on_inventory: number; groups: PerfumeNoBrandGroup[] }>("/api/v1/perfume/item-file-no-brand");
export const applyPerfumeNoBrand = (body: { prefix: string; brand: string; remember: boolean }) =>
  apiRequest<{ prefix: string; brand: string; remembered: boolean; updated: number; already_an_item: Array<{ id: string; display_name: string; reason: string }> }>(
    "/api/v1/perfume/item-file-no-brand", { method: "POST", body });
export const applyPerfumeFillCodes = () => apiRequest<{ filled: number; previewed: number }>("/api/v1/perfume/item-file-fill-codes", { method: "POST", body: { confirm: true } });
export type FillFieldId = "size_ml" | "conc" | "gender" | "upc";
export type FillProposedRow = { item_id: string; display_name: string; proposed: string | number; from_lines: number };
export type FillConflictRow = { item_id: string; display_name: string; possible: Array<string | number>; from_lines: number };
export type FillFieldPreview = { field: FillFieldId; missing: number; proposed: FillProposedRow[]; conflicts: FillConflictRow[] };
export type FillMissingPreview = { fields: FillFieldPreview[] };
export type FillMissingResult = { updated: number; already_an_item: Array<{ id: string; display_name: string; reason: string }>; no_proposal: number };
export const getPerfumeFillMissing = () => apiRequest<FillMissingPreview>("/api/v1/perfume/item-file-fill-missing");
export const applyPerfumeFillMissing = (body: { field: FillFieldId; item_ids: string[] }) =>
  apiRequest<FillMissingResult>("/api/v1/perfume/item-file-fill-missing", { method: "POST", body });
export const getPerfumeLinkage = (q: string) => apiRequest<PerfumeLinkage>(`/api/v1/perfume/linkage?q=${encodeURIComponent(q)}`);

/* ------------------------------------------------------------------ Stock linkage (owner 2026-11-27 06:19 CT) */
export type PerfumeStockCandidate = { mine_id: string; id: string; display_name: string; score: number; same_brand: boolean; exact: boolean; lists: number; best_cents: number | null;
  upcs: string[] | null; sample: string | null };
export type PerfumeStockLinkRow = { id: string; display_name: string; upcs: string[] | null; hk: string | null; my_desc: string | null; candidates: PerfumeStockCandidate[] };
export type PerfumeStockQueue = { total: number; mine: number; linked: number; rows: PerfumeStockLinkRow[] };
export type PerfumeStrictPair = { mine_id: string; mine: string; vend_id: string; vend: string };
export const getPerfumeStockLinkage = (f: { q?: string; perfumes_only?: boolean; limit?: number; offset?: number } = {}) => {
  const p = new URLSearchParams();
  if (f.q) p.set("q", f.q);
  if (f.perfumes_only === false) p.set("perfumes_only", "false");
  if (f.limit) p.set("limit", String(f.limit));
  if (f.offset) p.set("offset", String(f.offset));
  const qs = p.toString();
  return apiRequest<PerfumeStockQueue>(`/api/v1/perfume/stock-linkage${qs ? `?${qs}` : ""}`);
};
export const linkPerfumeStockItem = (from_item_id: string, to_item_id: string) =>
  apiRequest<{ lines: number; into: string }>("/api/v1/perfume/stock-linkage/link", { method: "POST", body: { from_item_id, to_item_id } });
export const getPerfumeStrictLinks = () => apiRequest<{ pairs: PerfumeStrictPair[] }>("/api/v1/perfume/stock-linkage/strict");
export const applyPerfumeStrictLinks = () => apiRequest<{ linked: number }>("/api/v1/perfume/stock-linkage/strict", { method: "POST", body: { confirm: true } });

/* ------------------------------------------------------------------ Send list (owner 2026-11-26 23:23 CT) */
/** No HK item number: Ricardo (HKG) 2026-11-23 — "ese número no se le envía a nadie". */
export const PERFUME_SEND_COLUMNS = ["description", "brand", "category", "size", "conc", "upc", "tio_code", "qty", "my_price", "level_price"] as const;
export type PerfumeSendColumn = (typeof PERFUME_SEND_COLUMNS)[number];
export type PerfumeSendListInput = { columns: PerfumeSendColumn[]; level_id?: string | null; sites: string[]; in_stock_only: boolean; exclude_restricted: boolean;
  exclude_brands: string[]; categories: string[]; title?: string };
export type PerfumeSendRow = { item_id: string; description: string; brand: string; category: string; size: number | null; conc: string; upc: string; tio_code: string;
  qty: number; my_price: number | null; level_price: number | null };
export type PerfumeSendPreview = { rows: PerfumeSendRow[]; total: number; level: string | null; our_items: number; brands: string[];
  left_out: { restricted: number; brand: number; no_stock: number; category: number } };
/** Who a list goes to (ROUND 182.1): the side, then that side's business types. Brands we never offer to are left out and counted. */
export const PERFUME_BUSINESS_TYPES = ["brand", "distributor", "trader", "duty_free", "comercializadora", "retailer_department_store", "wholesale"] as const;
export type PerfumeBusinessType = (typeof PERFUME_BUSINESS_TYPES)[number];
export type PerfumeListSide = "vendor" | "customer" | "both";
export type PerfumeForList = { side: PerfumeListSide; types: PerfumeBusinessType[]; country: string | null; count: number; companies: number; with_email: number;
  never_offer_excluded: number; not_mailable_excluded: number; types_on_side: Array<{ business_type: PerfumeBusinessType; contacts: number }>; no_type: number;
  contacts: Array<{ company_id: string; contact_code: number | null; company: string; person_id: string; person: string | null; email: string | null;
    business_type: PerfumeBusinessType | null; type_source: "owner" | "app" | "inferred" | null; country: string | null }> };
export const getPerfumeContactsForList = (side: PerfumeListSide, types: PerfumeBusinessType[]) => {
  const p = new URLSearchParams({ side });
  if (types.length) p.set("types", types.join(","));
  return apiRequest<PerfumeForList>(`/api/v1/perfume/contacts/for-list?${p.toString()}`);
};
export const getPerfumeRestricted = () => apiRequest<{ brands: string[]; items: Array<{ id: string; display_name: string }> }>("/api/v1/perfume/send-list/restricted");
export const setPerfumeRestricted = (b: { brands: string[]; item_ids: string[] }) =>
  apiRequest<{ brands: string[]; items: Array<{ id: string; display_name: string }> }>("/api/v1/perfume/send-list/restricted", { method: "PUT", body: b });
export const previewPerfumeSendList = (b: PerfumeSendListInput) => apiRequest<PerfumeSendPreview>("/api/v1/perfume/send-list/preview", { method: "POST", body: b });
export const attachPerfumeSendList = (b: PerfumeSendListInput & { campaign_id: string }) =>
  apiRequest<{ attached: string; rows: number }>("/api/v1/perfume/send-list/attach", { method: "POST", body: b });
/** The Excel he sends (POST: the choices travel in the body). */
export async function downloadPerfumeSendList(b: PerfumeSendListInput) {
  const res = await fetch(resolveApiUrl("/api/v1/perfume/send-list/export.xlsx"), { method: "POST", credentials: "include", headers: { "Content-Type": "application/json", "Idempotency-Key": generateIdempotencyKey() }, body: JSON.stringify(b) });
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "TIO price list.xlsx";
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; a.rel = "noopener"; a.style.display = "none";
  document.body.appendChild(a); a.click();
  window.setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 60_000);
}

/* ------------------------------------------------------------------ item families + replenishment (owner 2026-11-27 08:10 CT) */

export type PerfumeFamilyRow = { id: string; name: string; brand: string | null; olfactory_family: string | null; gender: string | null; launch_year: number | null;
  items: number; on_hand: number; stock_value_cents: number };
export type PerfumeFamilyInput = { name: string; brand?: string | null; olfactory_family?: string | null; gender?: string | null; launch_year?: number | null; notes?: string | null };
export type PerfumeFamilyProfile = {
  family: PerfumeFamilyRow & { notes: string | null; created_at: string; archived_at: string | null };
  items: Array<{ id: string; display_name: string; tio_code: string | null; size_ml: number | null; conc: string | null; product_type: string | null; flags: string[] | null;
    on_hand: number; avg_cost_cents: number | null; upcs: string[] }>;
  events: Array<{ id: string; kind: string; detail: Record<string, unknown>; created_at: string; by_email: string | null }>;
};
export const listPerfumeFamilies = (q = "") => apiRequest<{ rows: PerfumeFamilyRow[] }>(`/api/v1/perfume/families?${new URLSearchParams(q ? { q } : {}).toString()}`);
export const getPerfumeFamily = (id: string) => apiRequest<PerfumeFamilyProfile>(`/api/v1/perfume/families/${encodeURIComponent(id)}`);
export const createPerfumeFamily = (b: PerfumeFamilyInput) => apiRequest<{ id: string }>("/api/v1/perfume/families", { method: "POST", body: b });
export const updatePerfumeFamily = (id: string, b: Partial<PerfumeFamilyInput>) => apiRequest<{ ok: true }>(`/api/v1/perfume/families/${encodeURIComponent(id)}`, { method: "PATCH", body: b });
export const archivePerfumeFamily = (id: string) => apiRequest<{ ok: true }>(`/api/v1/perfume/families/${encodeURIComponent(id)}/archive`, { method: "POST", body: {} });

export type PerfumeItemSite = { location_code: string; location_name: string; kind: string | null; on_hand: number; avg_cost_cents: number | null; min_qty: number | null;
  max_qty: number | null; bin: string | null; reorder_qty: number | null };
export const getPerfumeItemSites = (itemId: string) => apiRequest<PerfumeItemSite[]>(`/api/v1/perfume/inventory/item-sites/${encodeURIComponent(itemId)}`);
export const setPerfumeItemReorder = (b: { item_id: string; location_code: string; min_qty: number | null; max_qty: number | null; bin?: string | null; reorder_qty?: number | null }) =>
  apiRequest<{ ok: true }>("/api/v1/perfume/inventory/reorder", { method: "PUT", body: b });
export type PerfumeReorderRow = { item_id: string; display_name: string; tio_code: string | null; location_code: string; location_name: string; bin: string | null;
  on_hand: number; on_order: number; min_qty: number; max_qty: number | null; reorder_qty: number | null; to_buy: number; vendor_id: string | null; vendor: string | null;
  unit_cost_cents: number | null; line_cost_cents: number | null };
export const getPerfumeReorder = (location_code?: string) =>
  apiRequest<{ rows: PerfumeReorderRow[] }>(`/api/v1/perfume/inventory/reorder-report?${new URLSearchParams(location_code ? { location_code } : {}).toString()}`);
export const makePerfumeReorderPos = (b: { location_code: string; item_ids: string[]; expected_by?: string | null }) =>
  apiRequest<{ purchase_orders: Array<{ id: string; number: string; vendor_id: string; lines: number }>; skipped: Array<{ item_id: string; display_name: string; reason: string }> }>(
    "/api/v1/perfume/inventory/reorder-report/purchase-orders", { method: "POST", body: b });

/* ------------------------------------------------------------------ wholesale lists (owner 2026-11-27 08:10 CT) */
export type PerfumeWholesaleRow = { item_id: string; tio_code: string | null; display_name: string; brand: string; family: string | null; category: string | null;
  product_type: string | null; size_ml: number | null; conc: string | null; gender: string | null; upc: string | null; case_pack: number | null; min_order_qty: number | null;
  available: number; origin_country: string | null; hs_code: string | null; price_cents: number | null; case_price_cents: number | null; price_from: "fixed" | "rule" | "tester" | null; regular_item_id: string | null; regular_name: string | null;
  breaks: Array<{ min_qty: number; price_cents: number }>; price_set_on: string | null };
export type PerfumeWholesaleFilter = { level_id: string; q?: string; category?: string; family_id?: string; in_stock?: "1" };
const wholesaleQs = (f: PerfumeWholesaleFilter) => new URLSearchParams(Object.entries(f).filter(([, v]) => v) as Array<[string, string]>).toString();
export const getPerfumeWholesaleList = (f: PerfumeWholesaleFilter) =>
  apiRequest<{ level: { id: string; name: string; channel: string; active: boolean; tester_pct: number }; rows: PerfumeWholesaleRow[]; priced: number }>(`/api/v1/perfume/wholesale-list?${wholesaleQs(f)}`);
export const perfumeWholesaleExportPath = (f: PerfumeWholesaleFilter) => `/api/v1/perfume/wholesale-list.xlsx?${wholesaleQs(f)}`;

/* ------------------------------------------------------------------ Inquiry + reports (LEAD ROUND L.20 items 2–6, CONTROL parity) */
export type PerfumeReportFilter = { family_id?: string; family_from?: string; family_to?: string; code_from?: string; code_to?: string; q?: string; zero?: "Y" | "N"; active_only?: "Y" | "N" };
export const perfumeReportQs = (f: Record<string, string | undefined>) =>
  Object.entries(f).filter(([, v]) => v != null && v !== "").map(([k, v]) => `${k}=${encodeURIComponent(v!)}`).join("&");
export type PerfumeItemInquiry = {
  item: { id: string; display_name: string; brand: string; name: string; size_ml: number | null; conc: string | null; gender: string | null; flags: string[] | null;
    product_type: string | null; category: string | null; tio_code: string | null; pos_code: string | null; ticket_description: string | null; sold_by: "piece" | "pack";
    units_per_pack: number | null; is_stock_item: boolean; is_active: boolean; price_locked: boolean; case_pack: number | null; family_id: string | null; family: string | null;
    preferred_vendor_id: string | null; preferred_vendor: string | null };
  codes: { tio_code: string | null; pos_code: string | null; upcs: string[]; hk_codes: string[] };
  prices: Array<{ level_id: string; level: string; price_cents: number | null; how: string | null }>;
  special_price_cents: number | null; min_price_cents: number | null; best_supplier_cents: number | null;
  avg_cost_cents: number | null; avg_cost_source: string | null; last_cost_cents: number | null; last_cost_source: string | null; last_receipt_at: string | null;
  on_hand: number; inventory_value_cents: number; stock: Array<{ location_code: string; site: string | null; qty: number; avg_cost_cents: number | null; value_cents: number }>;
};
export const getPerfumeItemInquiry = (id: string) => apiRequest<PerfumeItemInquiry | { merged_into_id: string }>(`/api/v1/perfume/reports/item-inquiry/${id}`);
export type PerfumeStatusRow = { id: string; tio_code: string | null; pos_code: string | null; display_name: string; family: string | null; on_hand: number; avg_cost_cents: number | null; value_cents: number };
export const getPerfumeInventoryStatus = (f: PerfumeReportFilter) =>
  apiRequest<{ rows: PerfumeStatusRow[]; total: { items: number; on_hand: number; value_cents: number }; truncated: boolean }>(`/api/v1/perfume/reports/inventory-status?${perfumeReportQs(f)}`);
export type PerfumePriceBookRow = { id: string; tio_code: string | null; pos_code: string | null; upc: string | null; display_name: string; family: string | null; size_ml: number | null;
  on_hand: number; price_cents: number | null; special_price_cents: number | null; min_price_cents: number | null };
export const getPerfumePriceBook = (f: PerfumeReportFilter & { level_id: string }) =>
  apiRequest<{ level: { id: string; name: string }; rows: PerfumePriceBookRow[]; total: { items: number; priced: number }; truncated: boolean }>(`/api/v1/perfume/reports/price-book?${perfumeReportQs(f)}`);
export type PerfumeFamilyReportRow = { family_id: string | null; family: string; brand: string | null; items: number; items_on_hand: number; on_hand: number; value_cents: number };
export const getPerfumeFamilyReport = (activeOnly: "Y" | "N") =>
  apiRequest<{ rows: PerfumeFamilyReportRow[]; total: { families: number; items: number; items_on_hand: number; on_hand: number; value_cents: number } }>(`/api/v1/perfume/reports/families?active_only=${activeOnly}`);

/** ROUND P1.31 L2: company names in proper format — preview (rule's result per company), Apply (renames + one history row each). */
export type PerfumeNameFix = { id: string; role: string | null; from: string; to: string; added_on: string | null };
export const getPerfumeNameFixes = () => apiRequest<{ count: number; fixes: PerfumeNameFix[] }>("/api/v1/perfume/contacts/name-format/preview");
export const applyPerfumeNameFixes = (ids: string[]) =>
  apiRequest<{ renamed: number; skipped: number }>("/api/v1/perfume/contacts/name-format/apply", { method: "POST", body: { ids } });
export type PerfumeVendorTierRow = { vendor_id: string; vendor: string; items_compared: number; index_pct: number | null; cheapest_pct: number | null; priciest_pct: number | null;
  tier: "Low" | "Medium" | "High" | "Too few items" };
export const getPerfumeVendorTiers = (q: { min_items?: number; low_below?: number; high_above?: number } = {}) =>
  apiRequest<{ rows: PerfumeVendorTierRow[]; total: { vendors: number; low: number; medium: number; high: number; too_few: number } }>(
    `/api/v1/perfume/reports/vendor-tiers?${perfumeReportQs(Object.fromEntries(Object.entries(q).map(([k, v]) => [k, v == null ? undefined : String(v)])))}`);

/** ROUND P1.31 L1: customers ranked A/B/C on purchases (old systems' history + ScentsX invoices), per currency. */
export type PerfumeRankRow = { key: string; company_id: string | null; customer: string; role: string | null; linked: boolean; sources: string[];
  lifetime_cents: number; last12_cents: number; invoices: number; months: number; first_period: string | null; last_period: string | null; units: number; tier: "A" | "B" | "C"; rank: number; share: number };
export const getPerfumeCustomerRanking = (currency: "USD" | "MXN") =>
  apiRequest<{ currency: string; total_cents: number; customers: number; tiers: { A: number; B: number; C: number }; linked: number; rows: PerfumeRankRow[] }>(
    `/api/v1/perfume/customers/ranking?currency=${currency}`);

export type PerfumeContactTierResult = Record<string, { tier: "A" | "B" | "C"; rank: number; of: number; lifetime_cents: number; last12_cents: number } | null>;
export const getPerfumeContactTier = (id: string) =>
  apiRequest<PerfumeContactTierResult>(`/api/v1/perfume/contacts/${encodeURIComponent(id)}/tier`);

/** L.43.1 — sales by customer by month / year. */
export type PerfumeByMonthRow = { key: string; company_id: string | null; customer: string; amounts: Record<string, number>; books: Record<string, number>; total: number; total_books: number; last_period?: string | null };
export type PerfumeByYearRow = { key: string; company_id: string | null; customer: string; years: Record<string, number>; total: number; growth_pct: number | null; last_period?: string | null };
export const getPerfumeSalesByMonth = (year: number, currency: "USD" | "MXN") =>
  apiRequest<{ year: number; currency: string; months: string[]; rows: PerfumeByMonthRow[]; grand_totals: PerfumeByMonthRow }>(
    `/api/v1/perfume/customers/sales-by-month?year=${year}&currency=${currency}`);
export const getPerfumeSalesByYear = (currency: "USD" | "MXN") =>
  apiRequest<{ currency: string; years: string[]; rows: PerfumeByYearRow[]; grand_totals: PerfumeByYearRow }>(
    `/api/v1/perfume/customers/sales-by-year?currency=${currency}`);

/** ROUND L.31 M27 — vendor ranking: ScentsX bills per buying vendor (the books), POs ordered / received, ABC on billed. */
export type PerfumeVendorRankRow = { vendor_id: string; vendor: string; company_id: string | null; billed_cents: number; billed12_cents: number; bills: number;
  ordered_cents: number; received_cents: number; units_ordered: number; units_received: number; pos: number; last_po_date: string | null; last_bill_date: string | null; price_rows: number;
  brands_carried: number; cheapest_at_count: number; last_list_date: string | null;
  tier: "A" | "B" | "C" | null; rank: number | null; share: number };
export const getPerfumeVendorRanking = () =>
  apiRequest<{ total_billed_cents: number; vendors: number; bought_from: number; tiers: { A: number; B: number; C: number }; ordered_cents: number; rows: PerfumeVendorRankRow[] }>(
    "/api/v1/perfume/vendors/ranking");

export type PerfumeItemCostHistoryRow = { date: string | null; vendor_id: string; vendor: string; cost_cents: number; source: "price_list" };
export const getPerfumeItemCostHistory = (itemId: string) =>
  apiRequest<{ rows: PerfumeItemCostHistoryRow[] }>(`/api/v1/perfume/items/${encodeURIComponent(itemId)}/cost-history`);

/** Owner 16:32 CT: one company, many contacts — duplicate companies (same match key) merged into one; the others kept as its locations. */
export type PerfumeDupMember = { id: string; name: string; role: string | null; city: string | null; state: string | null; people: number; docs: number; sx_link: boolean; account: boolean; created_at: string };
export type PerfumeDupGroup = { key: string; name: string; keep: PerfumeDupMember; merge: PerfumeDupMember[]; companies: number };
export const getPerfumeDuplicates = () => apiRequest<{ groups: number; extra: number; rows: PerfumeDupGroup[] }>("/api/v1/perfume/contacts/duplicates");
export const mergePerfumeDuplicates = (keys: string[]) =>
  apiRequest<{ groups: number; merged: number; kept: string[] }>("/api/v1/perfume/contacts/duplicates/merge", { method: "POST", body: { keys } });
export type PerfumeCompanyLocation = { id: string; name: string; address: string | null; city: string | null; state: string | null; zip: string | null; country: string | null; phone: string | null; merged_at: string | null };
export const getPerfumeCompanyLocations = (id: string) => apiRequest<{ locations: PerfumeCompanyLocation[] }>(`/api/v1/perfume/contacts/${encodeURIComponent(id)}/locations`);
/** ROUND P1.31 L1: the old systems' purchase history (no balances) → POST in chunks of up to 5,000 rows. */
export type PerfumeHistoryRow = { source: "usa_store" | "mexico_file"; customer_no: string; customer_name: string; period_kind: "month" | "year"; period_start: string;
  invoices: number | null; amount_cents: number; currency: "USD" | "MXN" };
export const importPerfumePurchaseHistory = (rows: PerfumeHistoryRow[]) =>
  apiRequest<{ rows: number; inserted: number; updated: number }>("/api/v1/perfume/customers/purchase-history/import", { method: "POST", body: { rows } });

/** Owner 17:17 CT: automatic duplicate detector — recommendations the owner confirms (merge) or dismisses (not a duplicate). */
export type PerfumeDupCard = { id: string; name: string; role: string | null; city: string | null; state: string | null; phone: string | null; domain: string | null;
  address: string | null; people: number; docs: number; created_at: string };
export type PerfumeDupRec = { id: string; reasons: string[]; score: number; first_seen_at: string; a: PerfumeDupCard; b: PerfumeDupCard; keep: "a" | "b";
  /** ROUND 168.3: different names or own domains → "Link as sister companies" first, never Merge first. */
  first_action?: "merge" | "sister" };
export const linkPerfumeDuplicatesAsSisters = (ids: string[]) =>
  apiRequest<{ linked: number; skipped: number }>("/api/v1/perfume/contacts/duplicate-recommendations/sister", { method: "POST", body: { ids } });
/** ROUND 168.3 — sister companies are never merged: they are linked. */
export type PerfumeRelationKind = "sister" | "same_owner" | "same_group" | "parent" | "subsidiary";
export type PerfumeRelation = { id: string; other_id: string; other_name: string; other_city: string | null; other_country: string | null; kind: PerfumeRelationKind;
  status: "linked" | "proposed" | "declined"; note: string | null; evidence: string | null; proposed_by: string; created_at: string };
export const getPerfumeCompanyRelations = (id: string) => apiRequest<{ rows: PerfumeRelation[] }>(`/api/v1/perfume/companies/${encodeURIComponent(id)}/relations`);
export const linkPerfumeCompanies = (id: string, related_company_id: string, kind: PerfumeRelationKind, note?: string) =>
  apiRequest<{ id: string; linked: boolean }>(`/api/v1/perfume/companies/${encodeURIComponent(id)}/relations`, { method: "POST", body: note ? { related_company_id, kind, note } : { related_company_id, kind } });
export type PerfumeRelationProposal = { id: string; kind: PerfumeRelationKind; evidence: string | null; created_at: string;
  a_id: string; a_name: string; a_city: string | null; a_country: string | null; b_id: string; b_name: string; b_city: string | null; b_country: string | null };
export const getPerfumeRelationProposals = () => apiRequest<{ rows: PerfumeRelationProposal[] }>("/api/v1/perfume/companies/relations/proposed");
export const decidePerfumeRelations = (ids: string[], decision: "link" | "decline") =>
  apiRequest<{ decided: number; skipped: number }>("/api/v1/perfume/companies/relations/decide-many", { method: "POST", body: { ids, decision } });
export const decidePerfumeRelation = (id: string, decision: "link" | "decline") =>
  apiRequest<{ id: string; linked: boolean }>(`/api/v1/perfume/companies/relations/${encodeURIComponent(id)}/decide`, { method: "POST", body: { decision } });
export const voidPerfumeRelation = (id: string) => apiRequest<{ id: string; voided: boolean }>(`/api/v1/perfume/companies/relations/${encodeURIComponent(id)}`, { method: "DELETE", body: {} });
export type PerfumeMergeRow = { event_id: string; merged_at: string; merged_id: string; merged_name: string; merged_city: string | null; into_id: string; into_name: string | null;
  people: number; reason: string | null; by: string | null; can_put_back: boolean };
export const getPerfumeMergesOfDay = (day?: string) => apiRequest<{ day: string; rows: PerfumeMergeRow[] }>(`/api/v1/perfume/contacts/merges${day ? `?day=${day}` : ""}`);
export const getPerfumeDupRecommendations = () => apiRequest<{ open: number; found: number | null; scanned: boolean; rows: PerfumeDupRec[] }>("/api/v1/perfume/contacts/duplicate-recommendations");
export const confirmPerfumeDuplicates = (ids: string[], keep: Record<string, "a" | "b">) =>
  apiRequest<{ merged: number }>("/api/v1/perfume/contacts/duplicate-recommendations/confirm", { method: "POST", body: { ids, keep } });
export const dismissPerfumeDuplicates = (ids: string[], reason?: string) =>
  apiRequest<{ dismissed: number }>("/api/v1/perfume/contacts/duplicate-recommendations/dismiss", { method: "POST", body: reason ? { ids, reason } : { ids } });
/** Owner 17:25 CT: merge one duplicate company from its pop-up — the record picked stays, the others become its locations. */
export const mergeOnePerfumeDuplicate = (keep: string, ids: string[]) =>
  apiRequest<{ merged: number }>("/api/v1/perfume/contacts/duplicates/merge-one", { method: "POST", body: { keep, ids } });
/** Owner 17:35 CT: catalog cleanup — product types without genders, customer / vendor types without overlaps (preview → Apply). */
export type PerfumeCleanupRow = { key: string; kind: PerfumeCatalogKind; list: string; from: string; to: string; why: string; carriers: number; done: boolean; counted_on: string };
export const getPerfumeCatalogCleanup = () =>
  apiRequest<{ rows: PerfumeCleanupRow[]; adds: Array<{ kind: PerfumeCatalogKind; list: string; value: string; exists: boolean }> }>("/api/v1/perfume/catalogs/cleanup");
export const applyPerfumeCatalogCleanup = (keys: string[]) =>
  apiRequest<{ applied: number; moved: number }>("/api/v1/perfume/catalogs/cleanup/apply", { method: "POST", body: { keys } });
export type PerfumeItemFacet = { value: string; count: number; label?: string };
export type PerfumeItemFacets = Record<"brand" | "product_type" | "gender" | "category" | "conc" | "origin" | "scent" | "family", PerfumeItemFacet[]>
  & { stock: { in_stock: number; out_of_stock: number; never_purchased: number; below_min: number } };
export const getPerfumeItemFacets = () => apiRequest<PerfumeItemFacets>("/api/v1/perfume/item-file/facets");
/** Owner 16:57 CT: merge a duplicate catalog value into another of the same list. */
export const mergePerfumeCatalogValue = (id: string, intoId: string) =>
  apiRequest<{ moved: number; into: string }>(`/api/v1/perfume/catalogs/${encodeURIComponent(id)}/merge`, { method: "POST", body: { into_id: intoId } });
/** L.70.2 (migration 202617600700): the payment methods from catalogs.payment_methods — used as the company's default payment method. */
export type PerfumePaymentMethodRow = { id: string; code: string; display_name: string; sort_order: number; is_active: boolean; voided_at: string | null };
export const listPerfumePaymentMethodsCatalog = () => apiRequest<{ methods: PerfumePaymentMethodRow[] }>("/api/v1/perfume/payment-methods");
/** Owner 18:21 CT: Create vendor / Create customer — one company through the import engine (never a second record for one on file). */
export const createPerfumeCompany = (record: unknown) => apiRequest<{ id: string | null; existed: boolean }>("/api/v1/perfume/contacts/create", { method: "POST", body: record });
/** Owner 18:21 CT: the company profile's Edit pop-up — contact fields + Relationship / Industry / Review tags / Business type. */
export type PerfumeCompanyDetails = Partial<Record<"phone" | "website" | "domain" | "address" | "city" | "state" | "zip" | "country" | "notes"
  | "linkedin" | "facebook" | "instagram" | "tiktok" | "x_handle" | "whatsapp" | "youtube", string | null>>
  & { categories?: string[]; review_tags?: string[]; payment_method_id?: string | null; is_individual?: boolean; other_phones?: string[] };
export const updatePerfumeCompanyDetails = (id: string, b: PerfumeCompanyDetails) =>
  apiRequest<{ changed: number }>(`/api/v1/perfume/companies/${encodeURIComponent(id)}/details`, { method: "PATCH", body: b });
/** LEAD item 23: re-link the purchase history to companies (after customers are imported or merged). */
export const relinkPerfumePurchaseHistory = () =>
  apiRequest<{ followed_merge: number; linked: number; unlinked_customers: number }>("/api/v1/perfume/customers/purchase-history/relink", { method: "POST", body: {} });

/* M22: packing slip + invoice print / e-mail from the sales order. */
export type PerfumeOrderInvoice = { id: string; display_id: string | null; status: string; total_cents: string | null; issue_date: string; customer_id: string | null };
export const getPerfumeOrderInvoices = (orderId: string) =>
  apiRequest<{ invoices: PerfumeOrderInvoice[]; operating_company_id: string | null }>(`/api/v1/perfume/orders/${orderId}/invoices`);
export const emailPerfumeOrderDocument = (orderId: string, b: { doc: "packing_slip" | "invoice"; invoice_id?: string; to: string; subject?: string; message?: string }) =>
  apiRequest<{ ok: true; batch_id: string; recipients: number; file: string }>(`/api/v1/perfume/orders/${orderId}/email-document`, { method: "POST", body: b });

/* Concentration check (owner 2026-11-27 20:59 CT): items with no concentration compared with every list. */
export type PerfumeConcRow = { id: string; display_name: string; product_type: string; size_ml: number | null; status: "proposed" | "conflict" | "none";
  proposed: string | null; concs: string | null; agree_n: number; items_n: number; lines_n: number; evidence: string[] };
export type PerfumeConcCheck = { total: number; counts: { proposed: number; conflict: number; none: number }; limit: number; offset: number; rows: PerfumeConcRow[] };
export const getPerfumeConcCheck = (f: { product_type?: string; status?: string; q?: string; limit?: number; offset?: number }) =>
  apiRequest<PerfumeConcCheck>(`/api/v1/perfume/item-file/conc-check?${Object.entries(f).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join("&")}`);
/** Owner 2026-11-28 16:40 CT: companies named only by an email — the owner types a company: an existing one takes the person, or he names it. */
export type PerfumeNoNameRow = { id: string; name: string; role: "vendor" | "customer" | "both" | null; approved: boolean; first_contact_on: string | null;
  last_email_on: string | null; city: string | null; country: string | null; person: string | null; email: string | null; phones: string[] | null;
  found_in: string | null; how_started: string | null;
  /** Owner 16:13 CT: the person behind the row; a provider-named company ("Bellsouth") has one row per person (shared_provider). */
  person_id: string | null; shared_provider: boolean;
  /** A recommendation only — shown, never applied until the owner presses Add. */
  rec_company_id: string | null; rec_company: string | null; rec_score: number | null };
/** Owner 2026-11-30 09:49 CT ("i need speed"): the pending list comes back at once (no recommendations); the recommended company per
 *  email is its own read (slow look-up), loaded once and merged on screen. */
export const getPerfumeNoCompanyName = () => apiRequest<{ total: number; rows: PerfumeNoNameRow[] }>("/api/v1/perfume/contacts/no-company-name?recs=0");
export type PerfumeNoNameRec = { id: string; person_id: string | null; rec_company_id: string | null; rec_company: string | null; rec_score: number | null };
export const getPerfumeNoCompanyNameRecs = () => apiRequest<{ rows: PerfumeNoNameRec[] }>("/api/v1/perfume/contacts/no-company-name/recommendations");
export const deletePerfumeNoCompanyName = (entries: Array<{ id: string; person_id: string | null; shared_provider: boolean }>) =>
  apiRequest<{ deleted: number }>("/api/v1/perfume/contacts/no-company-name/delete", { method: "POST", body: { entries } });

/** Owner 2026-11-28 20:04 / 20:05 CT: one row per contact (person or phone card) — All contacts A–Z, Leaked emails — and assign to a company. */
export type PerfumeContactViewStatus = "pending" | "lead" | "approved" | "removed";
export type PerfumeContactViewRow = {
  kind: "person" | "phone_card"; id: string; name: string | null; email: string | null; phones: string[]; company_id: string | null; company: string | null; company_domain: string | null;
  role: string | null; status: PerfumeContactViewStatus; sources: string[]; lists: string | null; senders: string | null; first_leak_on: string | null;
  undo_event_id: string | null;
};
export const getPerfumeContactsView = (only?: "leaked") =>
  apiRequest<{ counts: Record<"all" | PerfumeContactViewStatus, number>; rows: PerfumeContactViewRow[] }>(`/api/v1/perfume/contacts/view${only ? "?only=leaked" : ""}`);
export const assignPerfumeContactsToCompany = (b: { ids: string[]; phone_card_ids: string[]; company_id: string; title_id?: string | null; division?: string | null }) =>
  apiRequest<{ company: string; merged_records: number; moved: number; already_there: number; not_live: number; phone_cards: { assigned: number } | null }>(
    "/api/v1/perfume/contacts/people/assign", { method: "POST", body: b });

/** L.53 — unassigned lead suggestions while typing in create-contact forms. */
export type PerfumeUnassignedSuggestRow = {
  source: "Tel contact" | "Lead" | "No company name";
  /** Tel contact: the phone card. Lead / No company name: the person (Use moves it here; an email-only record joins whole). */
  id: string;
  name: string | null;
  emails: string[];
  phones: string[];
  lead_company_id: string | null;
  lead_company_name: string | null;
};
export const getPerfumeUnassignedSuggest = (field: "name" | "email" | "phone", q: string, limit = 20) =>
  apiRequest<PerfumeUnassignedSuggestRow[]>(`/api/v1/perfume/contacts/unassigned-suggest?field=${field}&q=${encodeURIComponent(q)}&limit=${limit}`);

/** L.57.3 — Catalogs home */
export type PerfumeCatalogsHome = {
  as_of: string;
  kpis: { total_values: number; total_archived: number; total_kinds: number; total_duplicates: number; person_titles: number; person_titles_unlinked: number; title_departments: number; divisions: number };
  by_kind: Array<{ kind: string; total: number; archived: number; duplicates: number }>;
  duplicate_details: Array<{ kind: string; value: string; count: number }>;
  divisions: Array<{ division: string; people: number }>;
};
export const getPerfumeCatalogsHome = () => apiRequest<PerfumeCatalogsHome>("/api/v1/perfume/catalogs/home");

/** L.57.3 — Mail lists home */
export type PerfumeMailHome = {
  as_of: string;
  kpis: { total_7d: number; total_30d: number; total_all: number; pending_7d: number; pending_30d: number; imported_7d: number; imported_30d: number; ignored_7d: number; unmatched_7d: number; accounts_connected: number; accounts_total: number };
  by_vendor: Array<{ vendor_id: string | null; vendor_name: string; lists: number; imported: number; pending: number }>;
  by_week: Array<{ week: string; received: number; imported: number }>;
  pending: Array<{ id: string; file_name: string; sender: string; received_at: string; vendor_name: string | null }>;
  accounts: Array<{ email: string; status: string; last_checked_at: string | null; can_send: boolean }>;
};
export const getPerfumeMailHome = () => apiRequest<PerfumeMailHome>("/api/v1/perfume/mail/home");

/** L.60.4 — Items › Merge history */
export type ItemMergeHistoryRow = {
  id: string;
  event_type: "merged" | "split";
  from_item_id: string;
  from_item_name: string;
  into_item_id: string;
  into_item_name: string;
  lines_moved: number;
  cost_carried: boolean;
  created_at: string;
  by_name: string | null;
  still_merged: boolean;
};
/** L.89 (owner 12-10 06:55 CT "Yes unmerge button"). */
export type PerfumeUnmergeLine = { id: string; vendor: string; description: string; upc: string | null; price_cents: number | null; match_method: string | null; suggested: boolean };
export const getPerfumeUnmergeLines = (itemId: string) =>
  apiRequest<{ item: string; into_item_id: string; into: string; lines: PerfumeUnmergeLine[] }>(`/api/v1/perfume/items/${encodeURIComponent(itemId)}/unmerge-lines`);
export const unmergePerfumeItem = (itemId: string, rowIds: string[]) =>
  apiRequest<{ item: string; from: string; lines: number; upcs: number; aliases: number; tio_code: string | null }>(
    `/api/v1/perfume/items/${encodeURIComponent(itemId)}/split`, { method: "POST", body: { row_ids: rowIds } });
export const getPerfumeItemMergeHistory = () =>
  apiRequest<{ rows: ItemMergeHistoryRow[] }>("/api/v1/perfume/items/merge-history");
export async function downloadPerfumeItemMergeHistoryExcel() {
  const res = await fetch(resolveApiUrl("/api/v1/perfume/items/merge-history.xlsx"), { credentials: "include" });
  if (!res.ok) throw new Error(`Export failed (${res.status})`);
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "Item merge history.xlsx";
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; a.rel = "noopener"; a.style.display = "none";
  document.body.appendChild(a); a.click();
  window.setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 60_000);
}

// ─── L.104.2 Item duplicates ───────────────────────────────────────────────
export type ItemDupMember = {
  id: string;
  display_name: string;
  identity_key: string;
  upcs: string[];
  majority_key: string | null;
  majority_desc: string | null;
  majority_vendor_count: number;
};
export type ItemDupGroup = {
  kind: "same_key_no_upc_conflict" | "same_key_different_upcs";
  identity_key: string;
  members: ItemDupMember[];
};
export const getPerfumeItemDuplicates = () =>
  apiRequest<{ groups: ItemDupGroup[] }>("/api/v1/perfume/items/duplicates");

// ─── L.73.2 Tester Engine ──────────────────────────────────────────────────

export type TesterRow = {
  item_id: string; display_name: string; brand: string; name: string;
  size_ml: number | null; conc: string; gender: string; flags: string[];
  upcs: string[]; hk_codes: string[];
  regular_item_id: string | null; regular_name: string | null;
  qty_008: number | null; hk_cost_cents: number | null;
  last_received_date: string | null; aging_days: number | null;
  sold_cents: number | null; sold_qty: number | null; sold_date: string | null;
  vendor_min_cents: number | null; vendor_min_name: string | null;
  regular_offer_cents: number | null; tester_pct_override: number | null; tester_pct_used: number;
  tester_pct_result_cents: number | null;
  comp: Record<string, number | null>;
  recommended_cents: number | null; rule: string; over_pct: boolean;
};
export type TestersResponse = {
  rows: TesterRow[]; snapshot_as_of: string | null;
  total_testers: number; linked: number; unlinked: number;
};
export const listPerfumeTesters = () =>
  apiRequest<TestersResponse>("/api/v1/perfume/desk/testers");
export const setTesterPctOverride = (itemId: string, pct: number | null) =>
  apiRequest<void>(`/api/v1/perfume/desk/testers/${itemId}/pct-override`, { method: "PUT", body: { pct } });

// ---- UPC engine & barcode view (L.73.3) ----
export type PerfumeUpcCollectPreview = {
  to_add: number;
  conflicts: number;
  already_set: number;
  sample_conflicts: Array<{ upc: string; item: string; conflict_item: string; vendor: string }>;
};
export type PerfumeUpcCollectResult = {
  added: number;
  conflicts: number;
  already_set: number;
  by_vendor: Array<{ vendor: string; added: number; conflicts: number }>;
  conflict_rows: Array<{ upc: string; item: string; conflict_item: string; vendor: string }>;
};
export type PerfumeUpcReport = {
  no_upc_offer: Array<{ item_id: string; display_name: string; brand: string; product_type: string | null; section: string }>;
  no_upc_hk008: Array<{ item_id: string; display_name: string; brand: string; product_type: string | null; section: string }>;
  total_no_upc: number;
  conflicts: Array<{ upc: string; items: string[] }>;
};
export type PerfumeBarcodeRow = {
  upc: string;
  item_id: string;
  tio_code: string | null;
  display_name: string;
  brand: string;
  size_ml: number | null;
  conc: string | null;
  gender: string | null;
  product_type: string | null;
  section: string;
  hk_code: string | null;
};

export const getPerfumeUpcCollectPreview = () => apiRequest<PerfumeUpcCollectPreview>("/api/v1/perfume/upc-collect/preview");
export const applyPerfumeUpcCollect = () => apiRequest<PerfumeUpcCollectResult>("/api/v1/perfume/upc-collect/apply", { method: "POST" });
export const getPerfumeUpcReport = () => apiRequest<PerfumeUpcReport>("/api/v1/perfume/upc-report");
export const getPerfumeItemBarcodes = (q?: { q?: string; limit?: number; offset?: number }) => {
  const p = new URLSearchParams();
  if (q?.q) p.set("q", q.q);
  if (q?.limit) p.set("limit", String(q.limit));
  if (q?.offset) p.set("offset", String(q.offset));
  return apiRequest<{ total: number; rows: PerfumeBarcodeRow[] }>(`/api/v1/perfume/item-barcodes${p.toString() ? `?${p}` : ""}`);
};
// L.78 Gate 3 — integrity snapshots
export type PerfumeIntegritySnapshot = {
  run_date: string;
  upc_verified: number;
  attribute_wrong: number;
  wrong_check: number;
  twin: number;
  not_linked: number;
  verified_to_wrong_check: number;
  multi_product_upc: number;
  total_items: number;
};
export const getPerfumeIntegritySnapshots = (limit?: number) =>
  apiRequest<PerfumeIntegritySnapshot[]>(`/api/v1/perfume/desk/integrity-snapshots${limit ? `?limit=${limit}` : ""}`);

export async function downloadPerfumeItemBarcodesExcel() {
  const res = await fetch(resolveApiUrl("/api/v1/perfume/item-barcodes.xlsx"), { credentials: "include" });
  if (!res.ok) throw new Error(`Export failed (${res.status})`);
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "Items by barcode.xlsx";
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; a.rel = "noopener"; a.style.display = "none";
  document.body.appendChild(a); a.click();
  window.setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 60_000);
}

// L.103.1 — person-level duplicates
export type PersonDupPhoneCardMember = {
  id: string; name: string | null; phones: string[]; emails: string[];
  books: string | null; assigned_company_id: string | null; assigned_company_name: string | null;
  assigned_person_id: string | null; imported_at: string;
};
export type PersonDupPersonMember = {
  id: string; name: string | null; email: string | null; phones: string[];
  company_id: string; company_name: string;
};
export type PersonDupPhoneCardGroup = {
  kind: "phone_card_collision"; key: string; shared_number: string; reason: string; members: PersonDupPhoneCardMember[];
};
export type PersonDupPeopleGroup = {
  kind: "same_company_same_phone"; key: string; shared_number: string; reason: string; members: PersonDupPersonMember[];
};
export type PersonDupSameNameGroup = {
  kind: "same_company_same_name"; key: string; shared_number: string; reason: string; members: PersonDupPersonMember[];
};
export type PersonDupGroup = PersonDupPhoneCardGroup | PersonDupPeopleGroup | PersonDupSameNameGroup;

export const getPersonDuplicates = () =>
  apiRequest<PersonDupGroup[]>("/api/v1/perfume/contacts/person-duplicates");
export const mergePersonDuplicateCards = (keep_id: string, archive_ids: string[]) =>
  apiRequest<{ merged: number; kept: string; archived: string[] }>("/api/v1/perfume/contacts/person-duplicates/merge-cards",
    { method: "POST", body: { keep_id, archive_ids } });
export const mergePersonDuplicatePeople = (keep_id: string, archive_id: string) =>
  apiRequest<{ merged: number; kept: string; archived: string }>("/api/v1/perfume/contacts/person-duplicates/merge-people",
    { method: "POST", body: { keep_id, archive_id } });
export type StrictAssignResult = { assigned: number; merged: number; skipped: number };
export const strictAssignPhoneCards = () =>
  apiRequest<StrictAssignResult>("/api/v1/perfume/contacts/phone-cards/strict-assign", { method: "POST", body: {} });
export type AutoMergeResult = { groups: number; removed: number };
export const autoMergePhoneCards = () =>
  apiRequest<AutoMergeResult>("/api/v1/perfume/contacts/phone-cards/auto-merge", { method: "POST", body: {} });

/** L.152 (owner 12-12-2026 14:11 CT): ONE Sort contacts screen — the queue with a suggestion per row, and one apply for many rows. */
export type PerfumeSortSuggestion =
  | { kind: "not_relevant"; reason: string }
  | { kind: "individual"; reason: string; role: "customer" | "vendor" }
  | { kind: "company"; reason: string; company_id: string | null; company_name: string; role: "customer" | "vendor" | "both"; possible_duplicate?: { company_id: string; company_name: string } };
export type PerfumeSortRow = { kind: "person" | "phone_card"; id: string; name: string | null; email: string | null; phones: string[]; company_id: string | null;
  company: string | null; role: string | null; sources: string[]; country?: string | null; suggestion: PerfumeSortSuggestion;
  /** L.159: phone contacts (for a person) or people on file (for a phone contact) that are probably the same person. */
  matches?: Array<{ kind: "phone_card" | "person"; id: string; name: string | null; detail: string; score: number; why: string }> };
export const getPerfumeSortQueue = () =>
  apiRequest<{ counts: { to_sort: number; not_relevant: number; individual: number; company: number }; rows: PerfumeSortRow[] }>("/api/v1/perfume/contacts/sort-queue");
export type PerfumeSortApply =
  | { action: "not_relevant"; items: Array<{ kind: "person" | "phone_card"; id: string }>; reason?: string }
  | { action: "approve"; items: Array<{ kind: "person" | "phone_card"; id: string }>; role: "customer" | "vendor" | "both";
      company_id?: string; new_company?: string; person_id?: string; individual?: boolean; title_id?: string | null; person_name?: string; customer_type?: string };
export const applyPerfumeSort = (b: PerfumeSortApply) =>
  apiRequest<Record<string, unknown>>("/api/v1/perfume/contacts/sort/apply", { method: "POST", body: b });
// 106.3(b): merge the duplicate twin into the suggested company (keeps the suggested company).
export const mergeSortDuplicate = (keep: string, merge_into: string) =>
  apiRequest<{ merged: number }>("/api/v1/perfume/contacts/duplicates/merge-one", { method: "POST", body: { keep, ids: [merge_into] } });

// L.108.2 / L.110.2 — company duplicate pairs with classification
export type DupClassification = "person_as_company" | "related_companies" | "duplicate";
export interface CompanyDupRef { id: string; name: string; country: string | null; domain: string | null; phone: string | null; google_place_id: string | null }
export interface CompanyDupPair {
  a: CompanyDupRef; b: CompanyDupRef;
  evidence: string[]; confidence: number;
  classification: DupClassification;
  person_side?: "a" | "b";
}
export interface CompanyDupResult {
  pairs: CompanyDupPair[];
  by_kind: Record<string, number>;
  by_class: Record<DupClassification, number>;
}
export const getCompanyDuplicates = () =>
  apiRequest<CompanyDupResult>("/api/v1/perfume/contacts/companies/duplicates");

// L.110.2 — move a person-as-company into the real company (merge + archive)
export const movePersonCompany = (person_company_id: string, real_company_id: string) =>
  apiRequest<{ merged: number }>("/api/v1/perfume/contacts/companies/move-person", { method: "POST", body: { person_company_id, real_company_id } });

/** ROUND 136.1 — Contact research review queue (PR-D): "Needs your eye" (queued) and "Rejected", plus the six numbers of the research strip. */
export type PerfumeResearchQueueRow = { id: string; company_id: string | null; company: string | null; kind: string; value: string; source_type: string; source_url: string;
  score: number | null; reason: string | null; found_by: string; found_at: string; decided_at: string | null; on_file: string | null; can_apply: boolean };
export const getPerfumeResearchQueue = (q: { decision: "queued" | "rejected"; q?: string; limit?: number; offset?: number }) => {
  const p = new URLSearchParams(); for (const [k, v] of Object.entries(q)) if (v != null && v !== "") p.set(k, String(v));
  return apiRequest<{ decision: string; total: number; rows: PerfumeResearchQueueRow[] }>(`/api/v1/perfume/research/candidates?${p.toString()}`);
};
/** ROUND 167.1 — "Needs your eye" as one card per company (one address line; values equal to the value on file are not shown). */
export type PerfumeResearchCardLine = { group: string; kinds: string[]; found: string; on_file: string | null; conflict: boolean; can_apply: boolean;
  candidate_ids: string[]; score: number | null; sources: Array<{ source_type: string; source_url: string }>; reasons: string[] };
export type PerfumeResearchCard = { company_id: string | null; company: string | null; score: number | null; missing: string[]; values: number; lines: PerfumeResearchCardLine[] };
export const getPerfumeResearchCards = (q: { decision?: "queued" | "rejected"; q?: string; limit?: number; offset?: number }) => {
  const p = new URLSearchParams();
  if (q.decision) p.set("decision", q.decision);
  if (q.q) p.set("q", q.q);
  if (q.limit != null) p.set("limit", String(q.limit));
  if (q.offset != null) p.set("offset", String(q.offset));
  return apiRequest<{ cards_total: number; values_total: number; same_as_on_file_hidden: number; cards: PerfumeResearchCard[] }>(`/api/v1/perfume/research/candidates/cards?${p.toString()}`);
};
export const decidePerfumeResearchCandidate = (id: string, body: { decision: "applied" | "rejected" | "queued"; reason?: string; overwrite?: boolean; page_confirmed?: boolean }) =>
  apiRequest<{ id: string; decision: string; reason: string | null; wrote: boolean; replaced: string | null }>(`/api/v1/perfume/research/candidates/${id}/decide`, { method: "POST", body });
export type PerfumeResearchSummary = { by_decision: Record<string, number>; companies: { found: number; not_public: number; not_finished: number } };
/** ROUND 143.3: research status per company — the same rule as the Contacts "Research" filter and the three company numbers. */
export type PerfumeResearchStatus = "found" | "not_public" | "not_finished";
export type PerfumeResearchStatusRow = { company_id: string; name: string; status: PerfumeResearchStatus; methods_tried: string[]; methods_pending: string[]; unmapped_methods: string[];
  attempts: number; applied: number; queued: number; rejected: number; blank: string[] };
export const getPerfumeResearchStatus = (q: { status?: PerfumeResearchStatus; limit?: number; cursor?: string } = {}) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v != null && v !== "") p.set(k, String(v));
  return apiRequest<{ total: number; rows: PerfumeResearchStatusRow[]; next_cursor: string | null }>(`/api/v1/perfume/research/status?${p.toString()}`);
};
/** ROUND 144.3: what a check of the company's website found; stored beside the website, which is kept. */
export const setPerfumeWebsiteStatus = (id: string, body: { status: "ok" | "dead" | "parked"; checked_at?: string; detail?: string }) =>
  apiRequest<{ company_id: string; website: string; website_status: string; website_checked_at: string; website_status_detail: string | null; changed: boolean }>(
    `/api/v1/perfume/companies/${encodeURIComponent(id)}/website-status`, { method: "POST", body: JSON.stringify(body) });
export const getPerfumeResearchSummary = () => apiRequest<PerfumeResearchSummary>("/api/v1/perfume/research/summary");
