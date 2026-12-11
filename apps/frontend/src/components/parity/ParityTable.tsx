/**
 * ParityTable — shared QBO-parity table grammar (A1).
 *
 * Additive: a NEW shared component (does not modify the existing DataTable or
 * its usages). B1–B3 pages consume this. Non-financial UI only.
 *
 * Grammar (all optional props, default to a plain dense table):
 *  - sortable columns
 *  - density toggle: Regular / Compact / Ultra compact
 *  - gear popover: column show/hide checklist + density + "Save as default"
 *  - advanced pager: First/Prev + numbered pages + "Go to page [input] of N" + Next/Last
 *    + configurable per-page selector + "N–M of TOTAL"
 *  - optional select-all + per-row checkboxes → batch-actions bar
 *  - optional row 3-dots action menu
 *  - toolbar slot (Print / Export / etc.)
 */
import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type TouchEvent as ReactTouchEvent,
} from "react";
import { createPortal } from "react-dom";
import { colors, spacing, typography, MIN_HIT_TARGET_CLASS, TABLE_SELECT_CHECKBOX_CLASS, TABLE_SELECT_HIT_CLASS, TABLE_SELECT_COLUMN_PX, TOOLBAR_ICON_SIZE_CLASS } from "../../design/tokens";
import { QBO_SURFACE, QBO_SURFACE_CLASS, QBO_TOOLBAR_ICON_SLOT } from "../../design/qbo-parity";
import { Button } from "../Button";
import { Settings as GearIcon } from "lucide-react";
import "../../design/ih35-design-tokens.css";
import { UniversalListToolbar, applyUniversalListFilters, type UniversalRange } from "../table/UniversalListToolbar";
import { QBO_MONEY_CELL_CLASS } from "../../design/qbo-parity";
import { TABLE_MISSING } from "../../lib/money";
import { TableMoneyCell } from "../table/TableMoneyCell";
import { downloadXlsx, useParityServerView, type ParityServerView } from "./useParityServerView";

/** V3 select column (docs/design/v3 *.dc.html first <td>: padding 7px 10px). */
const V3_SELECT_TD: React.CSSProperties = { padding: "7px 10px", verticalAlign: "middle" };
/** UI CONTROL LAW on V3 boards: the select wrapper keeps its >=24px clickable area (MIN_HIT_TARGET_CLASS) but takes
 *  19px of the line (-2.5px margins), so the row is the design's 34px (7 + 19 + 7 + the 1px rule) — the hit area never shrinks.
 *  Non-V3 tables keep 443.156's 32px hit class. */
const V3_SELECT_HIT: React.CSSProperties = { margin: "-2.5px 0" };
/** Header: the design's th is 28.5px (7 + 14.5 + 7) — the select-all wrapper keeps its 24px hit area in 14px of line. */
const V3_SELECT_HIT_HEAD: React.CSSProperties = { margin: "-5px 0" };
const selectHitClass = `${MIN_HIT_TARGET_CLASS} ${TABLE_SELECT_HIT_CLASS}`;

export type ParityDensity = "regular" | "compact" | "ultra";

export type ParityColumn<T> = {
  key: keyof T | string;
  label: string;
  /** Stable element-manifest hook for this header cell. */
  testId?: string;
  /** Default true (owner 2026-09-03). Set false only when a column must not sort. */
  sortable?: boolean;
  render?: (row: T) => ReactNode;
  className?: string;
  cellClass?: string;
  /** ROUND 16.25 (owner-reported row-height defect, live-confirmed root cause 2026-09-07):
   *  body cells truncate (nowrap + ellipsis) by default so one wrapped cell can't inflate an
   *  entire row's height. Set true ONLY for a column that legitimately needs multi-line text
   *  (a long description/reason/notes column) — it opts back into wrap-break-word. Default
   *  false/omitted = truncate, matching every existing column's actual data shape. */
  allowWrap?: boolean;
  /** BANK-FEED-ACTION-MENU (owner 2026-10-08): action-column caret menus must not be clipped by
   *  the default `overflow-hidden` body cell. Set true only for cells that render a dropdown /
   *  popover that escapes the cell box. Default false keeps the truncate contract. */
  overflowVisible?: boolean;
  /** Optional native tooltip on the header cell (ROUND 16.1) — lets a column explain itself
   *  (e.g. "Legs = the loads in this tour, in order …"). Additive: omit for no tooltip. */
  headerTitle?: string;
  /** Floor for the auto-fit measured width (never shrinks it, only widens) — a user manual
   *  drag-resize still overrides this completely, same as autoFitWidths always did. Additive:
   *  omitting it preserves today's pure-measured width for every existing column. */
  minWidth?: number;
  /** Ceiling for the auto-fit measured width (ROUND 16.1) — caps a column so one long value can't
   *  let it occupy the whole screen (the owner's Load-Costs "a column occupies all screen" report).
   *  Overrides the global AUTO_FIT_MAX_WIDTH for this column only. A user manual drag-resize still
   *  overrides it. Additive: omitting it preserves today's global-capped measured width. */
  maxWidth?: number;
  /** Initial hidden state in the gear column-toggle (still toggleable on). */
  defaultHidden?: boolean;
  /** Exclude from the gear column-toggle list (always shown). */
  alwaysVisible?: boolean;
  /** C-37 — auto table money formatting (accounting parentheses, missing → "—") when no `render`. */
  kind?: "money" | "number";
  /**
   * Optional sort-value extractor for columns whose sort key isn't a plain `row[key]` lookup
   * (e.g. a computed/derived display column like a running balance). Default: `row[key]`.
   */
  sortValue?: (row: T) => string | number | null | undefined;
  /** Per-column filter: `true` = text-contains input box; `"picklist"` = dropdown of unique values.
   *  Filter row appears beneath column headers and state is remembered per storageKey. */
  filterable?: boolean | "picklist";
  /**
   * PARITY-EXPORT-COMPUTED-COLUMN-BLANK: `exportCsv` used to read `row[key]` directly, never
   * calling `render`. Any column whose value only exists through `render` — a computed field
   * with no matching row property (an HOS event's duration, a module's open-item count), or a
   * `_cents` integer formatted for display — exported blank or a raw, unit-less number under a
   * dollar-labeled header while the on-screen table looked complete. Same precedent as
   * `sortValue` above: an optional plain-text extractor for export, default `row[key]`.
   */
  exportValue?: (row: T) => string | number | null | undefined;
};

/**
 * UI-F414 — HOW WIDE THE ROW-ACTIONS COLUMN IS, and why it is not `w-10`.
 *
 * THE DEFECT: all three row-actions cells carried `className="w-10 px-2"` — 40px, of which `px-2`
 * takes 16, leaving a 24px content box. ParityTable renders `table-fixed` by default
 * (`columnLayout = "fixed"`), and under table-fixed the browser NEVER re-measures a column against
 * its content: the declared width wins. So every Edit / Archive pair in every list screen in the app
 * was laid out inside 24px. The buttons' `flex-wrap` then did the only thing it could and wrapped
 * them one CHARACTER per line, which is why the Actions column renders as a vertical column of
 * letters and cannot be clicked. The owner hit it on the catalogs; it was never a catalogs bug.
 *
 * THE NUMBER, from the classes rather than from taste. A `size="sm"` Button is
 * `h-7 text-xs font-medium px-2` plus a 1px border each side (Button.tsx / design/tokens.ts), so at
 * text-xs (12px) "Edit" is roughly 27 + 16 + 2 = 45px and "Archive" roughly 47 + 16 + 2 = 65px,
 * `gap-2` adds 8, and the cell's own `px-2` adds 16: about 134px for the pair. 160 is that with
 * headroom for a longer verb ("Restore", "Duplicate") without going wide enough to steal space the
 * data columns need. A table with more buttons than that passes `rowActionsWidth`.
 */
export const ROW_ACTIONS_DEFAULT_WIDTH_PX = 160;

export type ParityTableProps<T> = {
  columns: Array<ParityColumn<T>>;
  rows: T[];
  rowKey: (row: T) => string;
  loading?: boolean;
  onRowClick?: (row: T) => void;
  /** Optional row-level context-menu handler (e.g. right-click quick actions). Additive — omitting it renders no listener. */
  onRowContextMenu?: (row: T, event: ReactMouseEvent<HTMLTableRowElement>) => void;
  /** Optional extra className per row (e.g. highlight the currently-open record). Additive — merged with the base row class. */
  rowClassName?: (row: T) => string;
  emptyText?: string;

  density?: ParityDensity;
  pageSizeOptions?: number[];
  /**
   * VC-LIST-02 (owner "ALL PAGE SIZE", 2026-09-06): append an "All" option to the page-size
   * control that renders every matching row on one page. Sort survives it (sorting runs on the
   * full row set before slicing, and "All" simply stops slicing). Off by default so existing
   * lists are unchanged.
   */
  allowAllPageSize?: boolean;
  initialPageSize?: number;
  /** localStorage key to persist column visibility + density + per-page. */
  storageKey?: string;

  /** Left-of-gear toolbar slot (Print / Export / More actions). */
  toolbar?: ReactNode;
  /** LEAD 443.174 — the section's real title (what the rows ARE: "Bills — open"), rendered first on the toolbar row in the
   *  app's section-header style, so a titled table costs no extra height. */
  title?: ReactNode;
  /** Owner 2026-11-27 17:25 CT: the title as a section / card title (.text-card-title, 16px) — the table IS the section. */
  cardTitle?: boolean;
  /** Optional info "i" beside the title (an InfoPopover): explanatory text lives here, never as a paragraph above the table. */
  titleInfo?: ReactNode;
  /** Header select-all + per-row checkboxes. */
  selectable?: boolean;
  /** Batch-actions bar content, shown when ≥1 row selected. */
  batchActions?: (selected: T[]) => ReactNode;
  /** Per-row 3-dots action menu content. */
  rowActions?: (row: T) => ReactNode;
  /**
   * UI-F414 — the width of the row-actions column, in px. Defaults to ROW_ACTIONS_DEFAULT_WIDTH_PX.
   * Raise it for a table whose row actions carry three or more labelled buttons; the default sizes
   * the two-button case (Edit + Archive) that nearly every list screen uses.
   */
  rowActionsWidth?: number;
  /** Max selectable rows at once (mirrors useBulkSelection's cap). Unset = unlimited. Additive. */
  maxSelectable?: number;
  /** Fired when a selection toggle/select-all-on-page would exceed maxSelectable; the toggle is a no-op in that case. */
  onSelectionCapExceeded?: (attempted: number) => void;
  /**
   * OPTIONAL controlled row selection (ParityTable Phase A5).
   * Omitting keeps today's internal Set selection for existing selectable call sites.
   * Presence of `onSelectionChange` = controlled mode: page owns `selectedKeys`;
   * checkbox / select-all toggles call `onSelectionChange(nextKeys)` and never mutate
   * internal selection state. `selectedKeys` is the source of truth when controlled.
   * Keys are row ids from `rowKey` / existing key extractor (match current selection keying).
   */
  selectedKeys?: string[];
  onSelectionChange?: (keys: string[]) => void;

  /** Filter toolbar slot (search + dropdowns), rendered above the table per the universal-list standard. */
  filterBar?: ReactNode;
  /**
   * OWNER DESIGN LAW 2026-10-02 (docs/design/00-OWNER-DESIGN-LAW-READ-BEFORE-ANY-SCREEN.md): "board" renders the
   * boards' table -- head var(--ih-thead), zebra var(--ih-zebra), row rules var(--ih-rule), 12.5px body, 10px/600
   * uppercase muted column labels, left-aligned text (numbers stay right). Opt-in: surfaces move one by one; the
   * default keeps every other table exactly as it is.
   */
  appearance?: "default" | "board" | "v3";
  /**
   * When true, hide UniversalListToolbar TableSearch (page owns server-side search in filterBar).
   * Prevents competing client search over a single page of server results (LV-WORK-ORDERS-CONSOLE-DUPLICATE-SEARCH).
   */
  suppressToolbarSearch?: boolean;
  /** Hide the Range popover when the page already owns date/unit filters. */
  suppressToolbarRange?: boolean;
  /** Completely hide the toolbar row (search, range, row count, print, gear). For board tables where the design shows no toolbar. */
  suppressToolbar?: boolean;
  /** When set, a ⤓ Export button appears that downloads the (sorted, visible-column) rows as CSV. */
  exportFilename?: string;
  /**
   * LEAD 443.181 (owner law: no capability lost) — also offer an Excel (.xlsx) download of the same
   * rows/columns as the CSV export. Requires `exportFilename`. Additive: omit for CSV only.
   */
  exportExcel?: boolean;
  /**
   * LEAD 443.181 — store this table's view (column order / visibility / widths / page size /
   * density) on the server under the user's preferences, so it follows the user to every device.
   * localStorage (`storageKey`) still serves the first paint. Additive: omit for local-only.
   */
  serverViewKey?: string;
  /** Sticky header row on vertical scroll (universal-list standard). Default true. */
  stickyHeader?: boolean;
  /** Opt-in (per board): the table scrolls inside its own box no taller than this (e.g. "calc(100vh - 220px)"), so the
   *  sticky header — group band and column labels — stays frozen while the rows scroll. Without it the header sticks only
   *  to the horizontal-scroll wrapper, which never scrolls vertically, so it scrolls away with the page.
   *  Owner 2026-11-16 19:23 CT (TIO perfume desk): "in all headers … have them freeze when one scrolls down". */
  scrollMaxHeight?: string;
  /** Minimum table width in px. When set, the table never compresses below this inside the
   *  overflow-x-auto wrapper — wide multi-column boards (Load Costs, DESIGN-CONTRACT §14
   *  min-width:1660) scroll horizontally instead of squeezing columns to truncation. Opt-in;
   *  omitting it preserves the w-full behaviour every other table relies on. */
  minWidthPx?: number;
  /** Column sizing model. "fixed" (default) = table-layout:fixed, columns take their stored/auto-fit
   *  width — every existing list relies on this. "auto" = table-layout:auto, each column sizes to its
   *  own label + widest value (DESIGN-CONTRACT §14 for the Load Costs board: NO fixed layout, NO equal
   *  split); the auto-fit/resize width becomes a min-width floor rather than a hard width so content is
   *  never truncated. Opt-in per board. */
  columnLayout?: "fixed" | "auto";
  /** Owner 2026-11-14 (TIO price desk): "if i reduce size of columns i need for the app to place on top of the other …
   *  it would increase or reduce the height of the header". Opt-in: header labels wrap word by word as a column is
   *  narrowed and the header row grows to fit them — the label is never cut. The width floor becomes the longest
   *  single word, not the whole label. Omitted = the one-line 30px header every other table keeps. */
  wrapHeaders?: boolean;
  /** Drag-to-resize columns (widths persist with storageKey). Default true. */
  enableColumnResize?: boolean;
  /** Sticky-left the first N columns, in current visible order, on horizontal scroll
   *  (DESIGN-CONTRACT-DISPATCH-BOARD-2026-09-05 §14: "first four columns sticky-left"). Unset/0 =
   *  no sticky columns, every other table's existing behaviour is unchanged. */
  stickyLeftCount?: number;
  /** Per-instance outer-frame border color override (DESIGN-CONTRACT §14: "1px #C7D2DC outer
   *  frame"). Unset keeps today's plain gray-200 shell border on every other table. */
  frameColor?: string;
  /** Drag-a-header-to-move-it column reordering (order persists per storageKey, alongside width).
   * Default true — set false only for a table with a real reason columns must stay fixed (a
   * written reason, per COLUMN LAW). */
  enableColumnReorder?: boolean;
  /**
   * OPTIONAL controlled column order (COLUMN LAW 2026-09-01) — mirrors controlled sort / A5
   * selection. Omitting keeps internal `colOrder` persisted under storageKey. Presence of
   * `onColumnOrderChange` = controlled mode: page owns `columnOrder` (e.g. from useTablePref).
   */
  columnOrder?: string[];
  onColumnOrderChange?: (order: string[]) => void;
  /**
   * AUTO-FIT (COLUMN LAW 2026-09-01): size columns to header + cell content when no manual width
   * is persisted. Default true — set false only when a table has a real reason to stay fixed-width.
   */
  autoFitColumns?: boolean;
  /**
   * Optional per-row expandable detail. When provided, a ▸/▾ toggle column is prepended; clicking it
   * reveals renderExpanded(row) in a full-width detail row beneath the parent row. Additive — existing
   * consumers that omit it are unchanged.
   */
  renderExpanded?: (row: T) => ReactNode;
  /**
   * Optional data-testid for the outer table container. Lets a migrated page keep the test/e2e hook
   * that its former hand-rolled `<table>` carried. Additive — omitting it renders no testid.
   */
  tableTestId?: string;
  /**
   * Optional data-testid for the gear (column-chooser) button (DESIGN-CONTRACT-DISPATCH-BOARD
   * §A: `data-testid="dispatch-board-column-chooser"`). Additive — omitting it renders no testid;
   * the gear itself is always present regardless of this prop.
   */
  gearButtonTestId?: string;
  /**
   * BANK-TOOLBAR-ONE (owner ROUND 16.19, 2026-09-06): additional page-specific settings rendered
   * inside THIS gear's own popover, below "Columns" and above the Reset/Cancel/Apply footer — lets
   * a page fold its own extra settings (a forced-visible column toggle, a page-size the page itself
   * paginates by, a feature flag) into the ONE canonical gear instead of standing up a second,
   * competing "View settings" gear button next to it. Additive: omitting it renders nothing extra,
   * every existing consumer is byte-identical.
   */
  gearExtra?: ReactNode;
  /**
   * Optional per-row data-testid on the rendered `<tr>`. Lets a migrated page preserve existing
   * row-level test/e2e selectors. Additive — omitting it renders no per-row testid.
   */
  rowTestId?: (row: T) => string;
  /**
   * @deprecated DSP-TBL (owner ruling 2026-09-05, "totals stay stuck"): a raw ReactNode footer
   * is one hand-built `<tr>` the caller must keep in sync with column order/visibility by hand —
   * reorder or hide a column and the totals silently misalign with the header above them. Use
   * `footerCells` instead (keyed by column, follows the same ordered visible-column list the
   * header does). Kept for back-compat; still renders, but logs a dev-only console.warn once per
   * mount so a caller update is visible without a red build. Never delete (Rule 07).
   */
  footer?: ReactNode;
  /**
   * DSP-TBL (owner ruling 2026-09-05): per-column footer content, keyed by `column.key` (as a
   * string — same convention every other column-keyed lookup in this file uses). A value may be
   * a plain ReactNode or `(visibleRows: T[]) => ReactNode` when the total depends on the current
   * rows (sorted/filtered, pre-pagination — the same rows a "grand total" caption already summed
   * over in every existing caller). Rendered as one `<td>` per column in `visibleColumns`' own
   * order — reorder/hide the column and its footer cell moves/disappears with it, automatically.
   * Money/right-aligned columns inherit their own `cellClass`/`className` in the footer cell too,
   * so a numeric total right-aligns without a separate flag. A column with no entry renders an
   * empty `<td>` in its slot (never omitted — that would desync colSpan-free alignment).
   */
  footerCells?: Partial<Record<string, ReactNode | ((visibleRows: T[]) => ReactNode)>>;

  /**
   * OPTIONAL controlled-sort mode (BANK-SORT-ROLLOUT-ACCT). Omitting these three props keeps the
   * existing uncontrolled internal-state sort (unchanged default for the ~130 existing call
   * sites). Pass all three from a page that persists sort in the URL (see `useUrlSort`) — the
   * page owns sortKey/sortDirection and is notified via onSortChange on every header click;
   * ParityTable still performs the actual row sort (using each column's `sortValue` or a
   * `row[key]` default) so pages don't have to re-implement comparison logic.
   */
  sortKey?: string;
  sortDirection?: "asc" | "desc";
  onSortChange?: (key: string, direction: "asc" | "desc") => void;
  /**
   * OPTIONAL external-sort passthrough (ParityTable Phase A4).
   * Default "internal" (current behavior): when sortKey is set, ParityTable sorts rows itself.
   * "external": ParityTable NEVER reorders rows — it only paints the sort indicator from
   * sortKey/sortDirection and fires onSortChange on header clicks. Caller owns the order
   * (server-side sort, or a pre-sorted pipeline like bankTxnSortGroup's sort→group→page).
   * Only meaningful with controlled sort (onSortChange present) — external mode requires
   * controlled sort; if onSortChange is absent, "external" falls back to "internal" so an
   * uncontrolled table can never paint a sort state nobody applied.
   */
  sortMode?: "internal" | "external";

  /**
   * OPTIONAL controlled row-expansion (ParityTable Phase A1) — mirrors the controlled-sort
   * precedent above. Omitting these props keeps the existing uncontrolled multi-expand via the
   * internal `expanded` Set (unchanged default for the ~130 existing call sites). Presence of
   * `onExpandedChange` = controlled mode (mirrors `isSortControlled = onSortChange != null`):
   * the page owns `expandedKeys` and is notified via `onExpandedChange` on every ▸/▾ toggle.
   * Only meaningful when `renderExpanded` is provided (as today).
   */
  expandedKeys?: string[];
  onExpandedChange?: (keys: string[]) => void;
  /**
   * "multi" (default, current behavior) keeps every expanded row open; "single" collapses any
   * other row when one expands. Applies in both controlled and uncontrolled modes.
   */
  expandMode?: "multi" | "single";
  /**
   * LDT-EXPAND (owner 2026-09-06 03:5xZ "I DO NOT SEE THE APP LIKE THE PICTURES … THE BOXES"): the only expand
   * target was the 6px "▸" glyph, so clicking the row did nothing. When true, a click anywhere on the row
   * (outside links / buttons / inputs) toggles the expanded panel. Ignored when onRowClick is supplied.
   */
  expandOnRowClick?: boolean;

  /**
   * OPTIONAL QBO-style group bands (ParityTable Phase A2). Omitting keeps byte-identical current
   * behavior for the ~130 existing call sites. When provided, the CURRENT page's rows are grouped
   * in their CURRENT order by getKey (stable — never re-sorted), and each group is preceded by one
   * full-width band <tr> (colSpan across all rendered columns) produced by renderHeader. Bands are
   * computed over the current page only — pagination math is unchanged. Collapse follows the
   * controlled-sort / A1 controlled-expansion precedents: presence of onCollapsedChange = controlled
   * mode (caller owns collapsedKeys); otherwise an internal Set drives uncontrolled collapse.
   */
  groupBy?: {
    /** Stable group key per row; rows keep their current order (no re-sort). */
    getKey: (row: T) => string;
    /** Full-width band row rendered above each group (spans all rendered columns). */
    renderHeader: (key: string, rows: T[]) => ReactNode;
    /** Band gets a ▸/▾ chevron toggle; collapsed groups hide their rows. Default false. */
    collapsible?: boolean;
    /** Controlled collapse — only meaningful with onCollapsedChange (mirrors expandedKeys). */
    collapsedKeys?: string[];
    /** Presence = controlled mode (mirrors onExpandedChange / onSortChange). */
    onCollapsedChange?: (keys: string[]) => void;
    /**
     * LB-DESIGN-1: fixed band order; keys listed here render a band even with ZERO rows on the page (the approved
     * Dispatch board shows "IN SHOP 0"). Keys not listed follow in first-seen order.
     */
    orderedKeys?: string[];
  };

  /**
   * OPTIONAL controlled / external pagination (ParityTable Phase A3) — mirrors the controlled-sort
   * and A1 controlled-expansion precedents. Omitting ALL of these keeps today's internal pagination
   * byte-identical for the ~130 existing call sites.
   *
   * PAGE — presence of `onPageChange` = controlled page mode (mirrors onSortChange /
   * onExpandedChange): pager clicks never mutate internal page state; ParityTable calls
   * `onPageChange(nextPage)` and renders from the `page` prop (default 1 when undefined).
   *
   * PAGE SIZE — presence of the `pageSize` VALUE = controlled page-size mode (value-presence
   * rule, deliberately NOT notifier-presence): the prop is the source of truth for slicing, the
   * built-in per-page selector fires `onPageSizeChange(size)` without mutating internal state.
   * Value-presence (not `onPageSizeChange != null`) is required so the recommended pre-paged
   * combination below works with no callback at all.
   *
   * `hidePager: true` suppresses the built-in pager / per-page chrome entirely (works in
   * controlled AND uncontrolled modes) so an external toolbar pager can own the UI. Internal page
   * slicing still applies unless the caller also feeds pre-paged rows. Recommended combinations:
   *  - "external chrome + ParityTable slices": pass full row set + page/onPageChange
   *    (+ pageSize/onPageSizeChange) + hidePager — the table slices, the page owns the chrome.
   *  - "external chrome + caller pre-pages" (e.g. server-paged): pass the CURRENT page's rows as
   *    `rows`, pageSize = rows.length (or the server page size), hidePager — no double slicing.
   */
  page?: number;
  onPageChange?: (page: number) => void;
  pageSize?: number;
  onPageSizeChange?: (size: number) => void;
  hidePager?: boolean;
  /**
   * When true, omit the outer rounded border frame so the table sits flush inside a parent
   * section card (BOX-IN-BOX flatten). Additive — default false preserves all existing surfaces.
   */
  embedded?: boolean;
  /**
   * ROUND 9.0 (owner 2026-11-13: "the designs … are not identical in the app"): a SUMMARY PANEL on an approved
   * design board (docs/design/v3). The approved boards draw these as a bare table inside the card — no search,
   * no Range, no row count, no print / export / gear, no pager — with "View all →" in the card header opening the
   * full list (which keeps the full toolbar). panel = embedded + no toolbar row + no pager + every passed row shown.
   * Full list pages must NOT use it (verify-all-module-list-toolbar-* still hold them to the toolbar).
   */
  panel?: boolean;
  /**
   * OPTIONAL grouped column-band row (owner design law, 2026-09-04: "the piece the owner keeps
   * pointing at" -- Load Costs Board GROUPED render). Additive: omitting it keeps every existing
   * consumer byte-identical (no second header row). When provided, renders ONE extra <tr> above the
   * existing column-header row, one <th> per group in declaration order, colSpan'd to however many
   * of that group's `keys` are CURRENTLY in visibleColumns (so hide/reorder never desyncs colSpan
   * from the real header row below it). Any visible column not named in any group's `keys` gets its
   * own 1-colspan, untinted cell so the two header rows always carry the same total column count.
   */
  columnGroups?: Array<{
    label: string;
    keys: string[];
    /** Optional second line under the group name (the perfume desk: the vendor's list date). */
    sublabel?: string;
    /** Odd-row body tint for this group's columns (DESIGN-CONTRACT: .b-rev/.b-cost/.b-pay). The band
     * row itself is always the uniform group-band bg — this colour tints the BODY cells only. */
    bg?: string;
    /** Even-row body tint (DESIGN-CONTRACT even variants: --rev2/--cost2/--pay2). Falls back to `bg`
     * when omitted (a group with no zebra variant). */
    bgEven?: string;
  }>;
  /**
   * OPTIONAL per-instance header re-theme (owner design law 2026-09-04: "the navy table header is
   * RETIRED... light background, regular ink, never white -- this is system wide"). The system-wide
   * fix is CC-2 landing new values for colors.tableHeaderBg/tableHeaderText in design/tokens.ts; this
   * pair exists ONLY so an individual page can opt in ahead of that token landing without every one
   * of ParityTable's ~130 other call sites changing underneath it. Omit both to keep today's
   * colors.tableHeaderBg/tableHeaderText exactly as before (zero behavior change).
   */
  headerBg?: string;
  headerInk?: string;
  /**
   * OPTIONAL per-instance header font-weight (owner ruling 2026-09-05: the Load Costs board's
   * table headers must be REGULAR weight, not 700 — "the blue is too aggressive"). Opt-in like
   * headerBg/headerInk so the ~130 other call sites stay at the shared 700 default; omit to keep
   * today's weight exactly. Applies to both the group-band row and the column-header row.
   */
  headerWeight?: number;
  /**
   * R9.3 board parity — override ALL computed th styles for boards that need a spec-exact header
   * (e.g. Reports boards use Inter 11/600 with 7px 12px padding instead of the default token set).
   * Spread LAST in th inline style so it wins over every computed value above it.
   */
  thStyle?: React.CSSProperties;
  /**
   * R9.3 board parity — override td styles when appearance="board" (e.g. Reports boards need 7px
   * 12px padding, Inter font, and #ECEEF2 row divider instead of the default board token set).
   * Spread LAST in td inline style. Applied when appearance="board" or "v3" (a board whose table draws other cell padding than the register table).
   */
  boardTdStyle?: React.CSSProperties;
  /**
   * V3 cell left/right padding. docs/design/v3 (counted 11-16): 30 boards draw th/td "padding:7px 12px" (the default);
   * the report family — Dispatch-LoadHistory and Reports-Loads / -Customers / -Vendors / -DriverSettlements /
   * -CompanySettlements — draws "padding:7px 10px" on every th and td (those boards pass 10).
   */
  v3CellPadX?: 10 | 12;
};

/** One collator for every text sort. String#localeCompare(x, locale, options) builds a new collator on EVERY comparison — a column sort
 *  on a 31,586-row perfume list is ~470,000 comparisons. Same locale and options, so the same order; measured 152 → 3 ms on 4,832 rows. */
const TEXT_SORT = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function compareSortValues(
  a: string | number | null | undefined,
  b: string | number | null | undefined,
): number {
  const aNull = a == null || a === "";
  const bNull = b == null || b === "";
  if (aNull && bNull) return 0;
  if (aNull) return 1; // ASC: nulls last; ParityTable applies nulls before ASC/DESC flip
  if (bNull) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return TEXT_SORT.compare(String(a), String(b));
}

const DENSITY: Record<ParityDensity, { rowH: number; padY: number; font: number }> = {
  regular: { rowH: 30, padY: 6, font: 12 },
  compact: { rowH: 24, padY: 3, font: 12 },
  ultra: { rowH: 20, padY: 1, font: 11 },
};

// LINK-F5171-PARITYTABLE-NESTED-DRILL — a clickable row is only the fallback target.
// Every nested control owns its own action; otherwise an EntityLink/customer/load drill can
// navigate correctly and then be overwritten by the row's detail navigation in the same click.
// Keeping this in the shared table fixes the class across every module/leaf that uses ParityTable.
const ROW_CLICK_INTERACTIVE_SELECTOR =
  "a, button, input, select, textarea, [role='button'], [role='link'], [data-row-click-ignore]";

function isParityTableInteractiveTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest(ROW_CLICK_INTERACTIVE_SELECTOR));
}

/** Master-data routes (who / what), as opposed to transactions (what happened). */
const ROW_MASTER_DATA_HREF_RE = /^\/(customers|vendors|drivers|units|trailers|equipment|fleet|mdata|employees|lists)\b/;

/**
 * LEAD 443.180 (owner 2026-10-16 19:49 CT: "the entire app must be like quickbooks, clickable and must take you
 * somewhere … in purchase report i am clicking on a purchase, and it is not taking me to that purchase … the entire app
 * is designed in this format"). QuickBooks opens a transaction from a click ANYWHERE on its row, not only on the
 * underlined number. A row with no onRowClick / expandOnRowClick now opens its own record: the first link in the row
 * that points at a transaction, else the row's first link (a customer list's row opens that customer). Clicks on links,
 * buttons, inputs and checkboxes keep their own behaviour, and a drag that selects text never navigates.
 */
export function openParityRowPrimaryLink(rowEl: Element, target: EventTarget | null): boolean {
  if (isParityTableInteractiveTarget(target)) return false;
  const sel = typeof window !== "undefined" ? window.getSelection?.() : null;
  if (sel && String(sel).trim().length > 0) return false;
  const anchors = Array.from(rowEl.querySelectorAll<HTMLAnchorElement>("a[href]"));
  if (anchors.length === 0) return false;
  const primary =
    anchors.find((a) => !ROW_MASTER_DATA_HREF_RE.test(a.getAttribute("href") ?? "")) ?? anchors[0]!;
  primary.click();
  return true;
}

const DENSITY_LABEL: Record<ParityDensity, string> = {
  regular: "Regular",
  compact: "Compact",
  ultra: "Ultra compact",
};

// AUTO-FIT (owner law, COLUMN LAW 2026-09-01): `table-fixed` (below) never re-measures content —
// a column with no explicit width either collapses to whatever the FIRST rendered row happened to
// need or inherits a stale persisted width, silently truncating a real value (Payee/Vendor/State
// were the named examples). AUTO_FIT_MIN/MAX are a WRITTEN bound, not an arbitrary guess: MIN keeps
// a short numeric/status column from shrinking to illegible; MAX stops one long free-text column
// (a memo/description) from eating the whole table — a user who genuinely needs more still has the
// existing manual drag-resize, which always wins once used (see colWidths vs autoFitWidths below).
// VC-LIST-02 — the "All" page-size value. A large FINITE sentinel (never Infinity, which would
// make offset = 0 * Infinity = NaN and break slicing): pageCount = ceil(total / ALL_PAGE_SIZE) = 1,
// offset = 0, and slice(0, ALL_PAGE_SIZE) returns every row. Labeled "All" in the UI.
export const ALL_PAGE_SIZE = 1_000_000;
// Above this many rendered rows, mark each data row content-visibility:auto so the browser skips
// layout/paint for offscreen rows (native, no JS windowing — keeps the locked sticky-header /
// colgroup-width / resizable-th contract intact). Honors VC-LIST-02 "virtualized if >1,000".
const LARGE_RENDER_ROW_THRESHOLD = 1000;
const AUTO_FIT_MIN_WIDTH = 64;
const AUTO_FIT_MAX_WIDTH = 320;
/** V3 board table cells (docs/design/v3/*.dc.html: th/td inline styles, identical on all 30 boards that draw a table). */
const V3_TH: CSSProperties = {
  fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif", fontSize: 11, fontWeight: 600, color: "#5B6576", backgroundColor: "#F7F8FA",
  // Every .dc.html th sets no line-height (normal): 7 + ~14.5 + 7 = 28.5px tall. lineHeight 1 drew 25px headers.
  letterSpacing: "normal", textTransform: "none", lineHeight: "normal", height: "auto",
  paddingTop: 7, paddingBottom: 7, paddingLeft: 12, paddingRight: 12, borderTop: "none", borderBottom: "1px solid #DDE1E7", whiteSpace: "nowrap",
};
const V3_TD: CSSProperties = {
  paddingTop: 7, paddingBottom: 7, paddingLeft: 12, paddingRight: 12, fontSize: 12, borderBottom: "1px solid #ECEEF2", lineHeight: "normal",
  color: "#111827", textOverflow: "clip", boxSizing: "content-box",
};

/** V3 board group band (docs/design/v3/CashFlow-Manual.dc.html priority groups). */
const V3_BAND: CSSProperties = {
  padding: "7px 12px", backgroundColor: "#F3F5F8", fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif", fontSize: 11, fontWeight: 700,
  letterSpacing: "0.04em", textTransform: "uppercase", color: "#111827", borderBottom: "1px solid #ECEEF2", lineHeight: "normal",
};

// COL-WIDTH-FLOOR (BNK-06) — every manual-resize write path (drag, touch-drag, keyboard nudge)
// already clamps to this floor so a user can never shrink a column to unusable/invisible. The one
// path that did NOT clamp was the initial load from localStorage (`persisted.colWidths`): a value
// written before this floor existed, or corrupted/edited outside the app, loaded verbatim and
// rendered a permanently collapsed column (0px reproduces this way) with no self-healing — the
// column looked broken until the user cleared storage, since drag-resize needs a visible handle
// to grab and a 0-width column has none. Named so every write path can share one number.
const MIN_COL_WIDTH_PX = 48;
// Cell horizontal padding (px-2 = 0.5rem each side) + the sort arrow glyph + a small buffer so a
// freshly-measured column isn't immediately re-truncated by its own chrome.
const AUTO_FIT_CHROME_PX = 28;
// AUTO-FIT measures a BOUNDED sample of the current page, not the whole dataset — the default
// `pageSizeOptions` below go up to 300 rows; measuring all of them on every keystroke of a live
// filter would be real, needless canvas work. 40 rows is enough to catch the page's longest value
// in practice without being a performance concern.
const AUTO_FIT_SAMPLE_ROWS = 40;

/** C-37 — numeric/money columns inherit right-aligned tabular-nums unless they declare alignment. */
const PARITY_NUMERIC_KEY =
  /(_cents|_amount|balance|total|qty|quantity|count|rate|price|cost|pay|fee|gross|net|variance|debit|credit|miles|odometer)$/i;

function isParityMoneyColumn<T>(column: ParityColumn<T>): boolean {
  if (column.kind === "money") return true;
  return /_cents$/i.test(String(column.key));
}

function isParityNumericColumn<T>(column: ParityColumn<T>): boolean {
  if (column.kind === "number" || column.kind === "money") return true;
  if (/\btext-right\b/.test(column.cellClass ?? "") || /\btext-right\b/.test(column.className ?? "")) return true;
  return PARITY_NUMERIC_KEY.test(String(column.key));
}

/**
 * Row 247 (live 11-03) — a column's `className` is its HEADER class and is only a fallback for the body cell.
 * Banking's register columns pass the header typography ("uppercase tracking-wide text-section-header") there with no
 * cellClass, so every data cell inherited CSS text-transform:uppercase ("Suggested: LOVES TRUCK CARE (5500)…").
 * Header-only typography never reaches a data cell; alignment / width tokens still fall through.
 */
const HEADER_ONLY_CELL_TOKEN = /^(?:uppercase|normal-case|text-section-header|tracking-\S+)$/;
export function cellClassFromHeaderClass(className: string | undefined): string {
  return String(className ?? "")
    .split(/\s+/)
    .filter((t) => t && !HEADER_ONLY_CELL_TOKEN.test(t))
    .join(" ");
}

function parityMergedCellClass<T>(column: ParityColumn<T>): string {
  const base = column.cellClass ?? cellClassFromHeaderClass(column.className);
  if (!isParityNumericColumn(column)) return base;
  if (/\btext-right\b/.test(base) && /\btabular-nums\b/.test(base)) return base;
  return `${QBO_MONEY_CELL_CLASS}${base ? ` ${base}` : ""}`;
}

function defaultParityCellContent<T>(column: ParityColumn<T>, row: T): ReactNode {
  const raw = (row as Record<string, unknown>)[String(column.key)];
  if (isParityMoneyColumn(column)) {
    return <TableMoneyCell cents={raw as number | string | null | undefined} />;
  }
  if (raw == null || raw === "") return TABLE_MISSING;
  return String(raw);
}

let measureCanvasCtx: CanvasRenderingContext2D | null | undefined;
function getMeasureCanvasCtx(): CanvasRenderingContext2D | null {
  if (measureCanvasCtx !== undefined) return measureCanvasCtx;
  if (typeof document === "undefined") {
    measureCanvasCtx = null;
    return measureCanvasCtx;
  }
  const canvas = document.createElement("canvas");
  measureCanvasCtx = canvas.getContext("2d");
  return measureCanvasCtx;
}

/** Plain-text width of `text` at the table's own font size — same measurement approach export/CSV
 * already relies on (`exportValue`) to get a real value out of a computed/rendered column. */
function measureTextWidth(text: string, fontPx: number): number {
  const ctx = getMeasureCanvasCtx();
  if (!ctx) return text.length * fontPx * 0.6; // SSR / no-canvas fallback: a reasonable estimate.
  ctx.font = `600 ${fontPx}px sans-serif`;
  return ctx.measureText(text).width;
}

/**
 * NO-TRUNCATION LAW (owner ruling 2026-09-04, verbatim: "no header label is ever truncated, the
 * column sizes to its label") — header labels needed their OWN measurement, not the body-text one
 * above. The real rendered `<th>` is `font-weight:700` (autoFitWidths measured at 600) with
 * `text-transform:uppercase` (canvas measurement never applied it — "Late Fee" measures narrower
 * than the "LATE FEE" that actually renders) and a `letterSpacing:0.3` per character canvas
 * `measureText` has no concept of. All three together under-measured just enough to clip "Late
 * Fee"/"Lumper"/"Fuel"/"R&M Exp" on the Load Costs board — confirmed live, owner screenshot. */
/** wrapHeaders: a wrapping header needs room only for its longest single word. */
function longestWordWidth(label: string, fontPx: number, weight: number = 700, letterSpacingPx: number = 0.3): number {
  return Math.max(0, ...label.split(/\s+/).filter(Boolean).map((w) => measureHeaderLabelWidth(w, fontPx, weight, letterSpacingPx)));
}

function measureHeaderLabelWidth(label: string, fontPx: number, weight: number = 700, letterSpacingPx: number = 0.3): number {
  const ctx = getMeasureCanvasCtx();
  const upper = label.toUpperCase();
  if (!ctx) return upper.length * (fontPx * 0.65 + letterSpacingPx);
  ctx.font = `${weight} ${fontPx}px sans-serif`;
  return ctx.measureText(upper).width + upper.length * letterSpacingPx;
}

function cellTextForMeasurement<T>(column: ParityColumn<T>, row: T): string {
  const value = column.exportValue?.(row) ?? column.sortValue?.(row) ?? (row as Record<string, unknown>)[String(column.key)];
  if (value === null || value === undefined) return "";
  return String(value);
}

/** One level in a multi-column sort key (click = primary, Shift+click = add next key). */
type SortEntry = { key: string; dir: "asc" | "desc" };

type Persisted = {
  hidden?: string[];
  density?: ParityDensity;
  pageSize?: number;
  colWidths?: Record<string, number>;
  /** REORDER (COLUMN LAW 2026-09-01) — column keys in display order. Missing/unknown keys keep
   * their original `columns` prop order and are appended after any explicitly ordered ones, so an
   * older saved order never silently hides a column a later release adds. */
  colOrder?: string[];
  /** Multi-column sort state. Primary key is [0]; Shift+click appends secondary keys. */
  multiSortKeys?: SortEntry[];
  /** Per-column filter values keyed by column key. */
  colFilters?: Record<string, string>;
};

function loadPersisted(storageKey?: string): Persisted {
  if (!storageKey || typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(`paritytable:${storageKey}`);
    return raw ? (JSON.parse(raw) as Persisted) : {};
  } catch {
    return {};
  }
}

// COL-WIDTH-FLOOR (BNK-06) — re-clamps every persisted width to MIN_COL_WIDTH_PX so a stale/
// corrupted stored value below the floor (including 0, the reported "collapsed" symptom) can
// never load collapsed again. Every manual-resize write path already enforces this floor; this is
// the missing read-path counterpart.
function clampColWidths(colWidths: Record<string, number> | undefined): Record<string, number> {
  if (!colWidths) return {};
  const clamped: Record<string, number> = {};
  for (const [key, w] of Object.entries(colWidths)) {
    clamped[key] = Math.max(MIN_COL_WIDTH_PX, w);
  }
  return clamped;
}

function savePersisted(storageKey: string | undefined, value: Persisted) {
  if (!storageKey || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`paritytable:${storageKey}`, JSON.stringify(value));
  } catch {
    /* ignore quota/serialization errors */
  }
}

/** Defaults a whole area of the app can give every ParityTable inside it (a table's own prop still wins). Owner 2026-11-29 17:14 CT
 *  ("the leads screen and all screens are not autoadjusting, to screen"): the perfume app wraps headers so a list shrinks to the window
 *  — measured live at 1024 px, the one-line header floors pushed Vendors to 2,747 px inside an 844 px box. Nothing outside a provider changes. */
export const ParityTableDefaults = createContext<{ wrapHeaders?: boolean; fitToWidth?: boolean; filterColumns?: boolean }>({});

export function ParityTable<T>({
  columns,
  rows: sourceRows,
  rowKey,
  loading = false,
  onRowClick,
  onRowContextMenu,
  rowClassName,
  emptyText = "No records found.",
  density: densityProp = "regular",
  pageSizeOptions = [25, 50, 100, 300],
  allowAllPageSize = false,
  initialPageSize,
  storageKey,
  toolbar,
  title,
  cardTitle,
  titleInfo,
  selectable = false,
  batchActions,
  rowActions,
  rowActionsWidth = ROW_ACTIONS_DEFAULT_WIDTH_PX,
  maxSelectable,
  onSelectionCapExceeded,
  selectedKeys: controlledSelectedKeys,
  onSelectionChange,
  filterBar,
  appearance = "default",
  suppressToolbarSearch = false,
  suppressToolbarRange = false,
  suppressToolbar = false,
  exportFilename,
  exportExcel = false,
  serverViewKey,
  stickyHeader = true,
  scrollMaxHeight,
  minWidthPx,
  columnLayout = "fixed",
  wrapHeaders: wrapHeadersProp,
  enableColumnResize = true,
  enableColumnReorder = true,
  stickyLeftCount = 0,
  frameColor,
  columnOrder: controlledColumnOrder,
  onColumnOrderChange,
  autoFitColumns = true,
  renderExpanded,
  tableTestId,
  gearButtonTestId,
  gearExtra,
  rowTestId,
  sortKey: controlledSortKey,
  sortDirection: controlledSortDirection,
  onSortChange,
  sortMode = "internal",
  expandedKeys: controlledExpandedKeys,
  onExpandedChange,
  expandMode = "multi",
  expandOnRowClick = false,
  groupBy,
  page: controlledPage,
  onPageChange,
  pageSize: controlledPageSize,
  onPageSizeChange,
  hidePager = false,
  embedded: embeddedProp = false,
  panel = false,
  columnGroups,
  headerBg,
  headerInk,
  headerWeight,
  thStyle,
  boardTdStyle,
  v3CellPadX = 12,
  footer,
  footerCells,
}: ParityTableProps<T>) {
  const tableDefaults = useContext(ParityTableDefaults);
  const wrapHeaders = wrapHeadersProp ?? tableDefaults.wrapHeaders ?? false;
  const persisted = useMemo(() => loadPersisted(storageKey), [storageKey]);
  const serverView = useParityServerView(serverViewKey);

  // DSP-TBL — dev-only, once-per-mount nudge toward footerCells. Never in prod (bundlers strip
  // NODE_ENV-gated blocks like this one), never a build failure, never more than one line.
  const warnedRawFooter = useRef(false);
  if (footer != null && !warnedRawFooter.current) {
    warnedRawFooter.current = true;
    if (!import.meta.env.PROD) {
      // eslint-disable-next-line no-console
      console.warn(
        `ParityTable: the "footer" prop is deprecated (DSP-TBL, owner ruling 2026-09-05) — a raw footer desyncs from column reorder/hide. Use "footerCells" (keyed by column) instead. storageKey="${storageKey ?? "(none)"}"`
      );
    }
  }

  const isSortControlled = onSortChange != null;
  // Phase A4: external sort passthrough REQUIRES controlled sort — without onSortChange the
  // caller could never apply an order, so "external" falls back to today's internal sort.
  const isSortExternal = sortMode === "external" && isSortControlled;
  const [internalSortKeys, setInternalSortKeys] = useState<SortEntry[]>(persisted.multiSortKeys ?? []);
  // Derived for backward compat — controlled sort path uses sortKey/sortDirection directly.
  const internalSortKey = internalSortKeys[0]?.key ?? "";
  const internalSortDirection = internalSortKeys[0]?.dir ?? "asc";
  const sortKey = isSortControlled ? controlledSortKey ?? "" : internalSortKey;
  const sortDirection = isSortControlled ? controlledSortDirection ?? "asc" : internalSortDirection;
  const [colFilters, setColFilters] = useState<Record<string, string>>(persisted.colFilters ?? {});
  // Captures shift-key state from onMouseDown so the button onClick can stay `() => toggleSort(key)`
  // (guard verify-sort-law.mjs requires that exact signature).
  const sortShiftRef = useRef(false);
  // Controlled pagination (Phase A3) mirrors the controlled-sort split: presence of onPageChange
  // switches the page source of truth from internal state to the caller-owned `page` prop.
  const isPageControlled = onPageChange != null;
  const [internalPage, setInternalPage] = useState(1);
  const page = isPageControlled ? controlledPage ?? 1 : internalPage;
  const [pageInput, setPageInput] = useState("");
  const [density, setDensity] = useState<ParityDensity>(persisted.density ?? densityProp);
  // Page size uses VALUE-presence (pageSize != null = controlled) — see the A3 prop docs — so a
  // pre-paged caller can pin the size with no callback. Internal state is unchanged otherwise.
  const isPageSizeControlled = controlledPageSize != null;
  const [internalPageSize, setInternalPageSize] = useState<number>(
    persisted.pageSize ?? initialPageSize ?? pageSizeOptions[0] ?? 25,
  );
  const embedded = embeddedProp || panel;
  const suppressPager = panel;
  // A panel shows every row it is given (callers pass the few rows the board draws).
  const pageSize = panel ? Math.max(1, sourceRows.length) : isPageSizeControlled ? controlledPageSize : internalPageSize;
  // VC-LIST-02 — page-size options as rendered: append the "All" sentinel when allowed (dedup-safe).
  const renderedPageSizeOptions =
    allowAllPageSize && !pageSizeOptions.includes(ALL_PAGE_SIZE)
      ? [...pageSizeOptions, ALL_PAGE_SIZE]
      : pageSizeOptions;
  const pageSizeOptionLabel = (opt: number) => (opt >= ALL_PAGE_SIZE ? "All" : String(opt));
  const [hidden, setHidden] = useState<Set<string>>(
    () =>
      new Set(
        persisted.hidden ??
          columns.filter((c) => c.defaultHidden).map((c) => String(c.key)),
      ),
  );
  const [gearOpen, setGearOpen] = useState(false);
  const [draftHidden, setDraftHidden] = useState<Set<string>>(() => new Set(hidden));
  const [draftDensity, setDraftDensity] = useState<ParityDensity>(density);
  const [draftPageSize, setDraftPageSize] = useState<number>(pageSize);
  const [toolbarSearch, setToolbarSearch] = useState("");
  const [toolbarRange, setToolbarRange] = useState<UniversalRange | null>(null);
  // Controlled selection (Phase A5) mirrors A1 expansion: presence of onSelectionChange
  // switches the source of truth from internal state to the caller-owned selectedKeys prop.
  const isSelectionControlled = onSelectionChange != null;
  const [internalSelected, setInternalSelected] = useState<Set<string>>(new Set());
  const selected = useMemo(
    () => (isSelectionControlled ? new Set(controlledSelectedKeys ?? []) : internalSelected),
    [isSelectionControlled, controlledSelectedKeys, internalSelected],
  );
  // Controlled expansion mirrors the controlled-sort pattern above: presence of the change
  // notifier switches the source of truth from internal state to the caller-owned prop.
  const isExpandControlled = onExpandedChange != null;
  const [internalExpanded, setInternalExpanded] = useState<Set<string>>(new Set());
  const expanded = useMemo(
    () => (isExpandControlled ? new Set(controlledExpandedKeys ?? []) : internalExpanded),
    [isExpandControlled, controlledExpandedKeys, internalExpanded],
  );
  // Group-band collapse (Phase A2) mirrors the same controlled/uncontrolled split: presence of
  // onCollapsedChange switches the source of truth from internal state to caller-owned collapsedKeys.
  const isCollapseControlled = groupBy?.onCollapsedChange != null;
  const [internalCollapsed, setInternalCollapsed] = useState<Set<string>>(new Set());
  const controlledCollapsedKeys = groupBy?.collapsedKeys;
  const collapsedGroups = useMemo(
    () => (isCollapseControlled ? new Set(controlledCollapsedKeys ?? []) : internalCollapsed),
    [isCollapseControlled, controlledCollapsedKeys, internalCollapsed],
  );
  const [colWidths, setColWidths] = useState<Record<string, number>>(() =>
    clampColWidths(persisted.colWidths),
  );
  // REORDER — drag-to-move columns. `colOrder` holds ONLY keys the user has explicitly reordered
  // into a non-default position; `dragKey`/`dragOverKey` are transient drag-in-progress state, not
  // persisted.
  const isColumnOrderControlled = onColumnOrderChange != null;
  const [internalColOrder, setInternalColOrder] = useState<string[]>(persisted.colOrder ?? []);
  const colOrder = isColumnOrderControlled ? controlledColumnOrder ?? [] : internalColOrder;
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const gearRef = useRef<HTMLDivElement>(null);
  const gearPanelRef = useRef<HTMLDivElement>(null);
  const [gearPanelStyle, setGearPanelStyle] = useState<CSSProperties>({});
  const resizing = useRef<{ key: string; startX: number; startW: number } | null>(null);

  // One write path for the table view: localStorage (storageKey) and, when serverViewKey is set, the
  // user's server-side preferences (LEAD 443.181).
  const persistTable = (value: Persisted) => {
    savePersisted(storageKey, value);
    if (serverView.enabled) {
      const visibleColumns: Record<string, boolean> = {};
      for (const c of columns) visibleColumns[String(c.key)] = !(value.hidden ?? []).includes(String(c.key));
      serverView.persist({
        columnOrder: value.colOrder,
        columnWidths: value.colWidths,
        visibleColumns,
        pageSize: value.pageSize,
        density: value.density,
      });
    }
  };

  // The server copy wins once it arrives (it is the cross-device view).
  const appliedServerView = useRef<ParityServerView | null>(null);
  useEffect(() => {
    const v = serverView.view;
    if (!v || appliedServerView.current === v) return;
    appliedServerView.current = v;
    if (v.visibleColumns) {
      setHidden(new Set(Object.entries(v.visibleColumns).filter(([, shown]) => !shown).map(([key]) => key)));
    }
    if (v.density) setDensity(v.density);
    if (v.columnWidths) setColWidths(clampColWidths(v.columnWidths));
    if (v.columnOrder && !isColumnOrderControlled) setInternalColOrder(v.columnOrder);
    if (v.pageSize && v.pageSize !== pageSize) {
      onPageSizeChange?.(v.pageSize);
      if (!isPageSizeControlled) setInternalPageSize(v.pageSize);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- apply once per loaded server view
  }, [serverView.view]);

  const cancelGear = () => {
    setDraftHidden(new Set(hidden));
    setDraftDensity(density);
    setDraftPageSize(pageSize);
    setGearOpen(false);
  };

  const openGear = () => {
    setDraftHidden(new Set(hidden));
    setDraftDensity(density);
    setDraftPageSize(pageSize);
    setGearOpen(true);
  };

  const applyGear = () => {
    setHidden(new Set(draftHidden));
    setDensity(draftDensity);
    changePageSize(draftPageSize);
    persistTable({ hidden: [...draftHidden], density: draftDensity, pageSize: draftPageSize, colWidths, colOrder });
    setGearOpen(false);
  };

  const resetGear = () => {
    setDraftHidden(new Set(columns.filter((column) => column.defaultHidden).map((column) => String(column.key))));
    setDraftDensity(densityProp);
    setDraftPageSize(pageSizeOptions[0] ?? 25);
  };

  // Outside click / Escape cancels uncommitted gear edits. gearPanelRef is checked too because the
  // panel is portal-rendered (see below) — it no longer lives inside gearRef's DOM subtree, so a
  // click on e.g. a column checkbox would otherwise read as "outside" and cancel the whole popover.
  useEffect(() => {
    if (!gearOpen) return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (gearRef.current?.contains(t) || gearPanelRef.current?.contains(t)) return;
      cancelGear();
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") cancelGear(); };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [density, gearOpen, hidden]);

  // GO-23-REGRESSION-CORRECTION (owner-reported, 2026-09-07): this popover is `position: absolute`
  // with no viewport-collision handling, so a page that wraps ParityTable in a fixed-height
  // `overflow-hidden` card (e.g. LoadCostsBoardPage's <section>) clips it — not a scroll-to-reveal
  // problem, an `overflow: hidden` ancestor with no scrollbar at all, confirmed live
  // (getComputedStyle on the wrapping <section>: overflow-hidden, fixed height ~694px). Same class
  // of bug as HoverDropdownNav.tsx/DispatchSubnav.tsx's nav-dropdown clip, same fix: escape into a
  // document.body portal at `position: fixed`, measured from a live getBoundingClientRect() read,
  // right-aligned under the gear button to preserve its current visual placement.
  const PARITY_GEAR_Z_INDEX = 220;
  // LST-F400 CLASS B — the portal escaped the `overflow: hidden` CLIP and left HEIGHT unbounded: a
  // fixed panel does not move on page scroll, so the tail of a long column list was unreachable by
  // any gesture. The same style object was also computed in TWO places (mount + reposition), so a
  // fix to one would silently miss the other. ONE door now, bounded and scrollable.
  const measureGearPanelStyle = useCallback((anchor: HTMLElement): CSSProperties => {
    const rect = anchor.getBoundingClientRect();
    return {
      position: "fixed",
      top: rect.bottom,
      right: window.innerWidth - rect.right,
      maxHeight: Math.max(window.innerHeight - rect.bottom - 2, 160),
      overflowY: "auto",
      overscrollBehavior: "contain",
      zIndex: PARITY_GEAR_Z_INDEX,
    };
  }, []);

  useLayoutEffect(() => {
    if (!gearOpen || !gearRef.current) return;
    setGearPanelStyle(measureGearPanelStyle(gearRef.current));
  }, [gearOpen, measureGearPanelStyle]);

  useEffect(() => {
    if (!gearOpen) return undefined;
    function reposition() {
      if (!gearRef.current) return;
      setGearPanelStyle(measureGearPanelStyle(gearRef.current));
    }
    window.addEventListener("resize", reposition);
    document.addEventListener("scroll", reposition, true);
    return () => {
      window.removeEventListener("resize", reposition);
      document.removeEventListener("scroll", reposition, true);
    };
  }, [gearOpen]);

  // REORDER — apply the user's saved drag order BEFORE the hidden-column filter, so hiding/showing
  // a column never disturbs the order of the ones that stay visible.
  const orderedColumns = useMemo(() => {
    if (colOrder.length === 0) return columns;
    const byKey = new Map(columns.map((c) => [String(c.key), c]));
    const ordered: typeof columns = [];
    for (const key of colOrder) {
      const c = byKey.get(key);
      if (c) {
        ordered.push(c);
        byKey.delete(key);
      }
    }
    // Any column not in the saved order (new since the order was saved, or never dragged) keeps
    // its original relative position, appended after the explicitly ordered ones.
    for (const c of columns) {
      if (byKey.has(String(c.key))) ordered.push(c);
    }
    return ordered;
  }, [columns, colOrder]);
  const visibleColumns = orderedColumns.filter((c) => c.alwaysVisible || !hidden.has(String(c.key)));
  // Owner 12-11-2026 12:16 CT ("i need the filters in all the tabs, so i can sort various ways, by country, then by name, or by name and
  // telephone, or by company and country"): inside a provider with filterColumns, every column whose value can be read (exportValue,
  // sortValue, or a plain field on the row) gets a filter box; a column's own `filterable` still wins, `false` opts out.
  const filterSample = sourceRows[0] as Record<string, unknown> | undefined;
  const colFilterMode = (c: ParityColumn<T>): boolean | "picklist" => {
    if (c.filterable !== undefined) return c.filterable;
    if (!tableDefaults.filterColumns) return false;
    return Boolean(c.exportValue || c.sortValue || (filterSample && String(c.key) in filterSample));
  };

  // COLUMNS-MUST-DISTINGUISH LAW (owner ruling 2026-09-04) — column-key -> the owning group's `bg`
  // (if any), for tinting body cells the full column height to match the group band above them.
  // Recomputed from `columnGroups` directly (not the visible/ordered list) since a column's group
  // membership doesn't depend on its current position — only the header band row's colSpans do.
  const columnBg = useMemo(() => {
    if (!columnGroups) return null;
    const map = new Map<string, { bg?: string; bgEven?: string }>();
    for (const g of columnGroups) for (const k of g.keys) map.set(k, { bg: g.bg, bgEven: g.bgEven ?? g.bg });
    return map;
  }, [columnGroups]);

  function moveColumn(sourceKey: string, targetKey: string) {
    if (sourceKey === targetKey) return;
    const currentOrder = orderedColumns.map((c) => String(c.key));
    const from = currentOrder.indexOf(sourceKey);
    const to = currentOrder.indexOf(targetKey);
    if (from === -1 || to === -1) return;
    const next = [...currentOrder];
    next.splice(from, 1);
    next.splice(to, 0, sourceKey);
    if (isColumnOrderControlled) {
      onColumnOrderChange?.(next);
      return;
    }
    setInternalColOrder(next);
    persistTable({ hidden: [...hidden], density, pageSize, colWidths, colOrder: next });
  }
  const toolbarFilteredRows = useMemo(
    () => applyUniversalListFilters(sourceRows, toolbarSearch, toolbarRange),
    [sourceRows, toolbarRange, toolbarSearch],
  );
  // Keep the external-sort identity contract: toolbar filtering preserves caller order, then the
  // sort pipeline receives that filtered array as its canonical `rows` input.
  const rows = toolbarFilteredRows;

  // Per-column filter (filterable prop) — applied after toolbar search, before sort.
  const colFilteredRows = useMemo(() => {
    const active = Object.entries(colFilters).filter(([, v]) => v.trim() !== "");
    if (active.length === 0) return rows;
    return rows.filter((row) =>
      active.every(([key, filterVal]) => {
        const col = columns.find((c) => String(c.key) === key);
        const raw = col?.exportValue?.(row) ?? col?.sortValue?.(row) ?? (row as Record<string, unknown>)[key];
        const cellStr = raw == null ? "" : String(raw).toLowerCase();
        return cellStr.includes(filterVal.toLowerCase());
      }),
    );
  }, [rows, colFilters, columns]);

  const sortedRows = useMemo(() => {
    // Phase A4 external passthrough: identity — the caller owns row order.
    if (isSortExternal) return rows;
    // Multi-column sort (uncontrolled path); single-column for controlled path (backward compat).
    const keysToSort: SortEntry[] = isSortControlled
      ? (sortKey ? [{ key: sortKey, dir: sortDirection }] : [])
      : internalSortKeys;
    if (keysToSort.length === 0) return colFilteredRows;
    const copy = [...colFilteredRows];
    copy.sort((a, b) => {
      for (const { key, dir } of keysToSort) {
        const col = columns.find((c) => String(c.key) === key);
        const extract = (row: T): string | number | null | undefined =>
          col?.sortValue ? col.sortValue(row) : ((row as Record<string, unknown>)[key] as string | number | null | undefined);
        const av = extract(a);
        const bv = extract(b);
        const aNull = av == null || av === "";
        const bNull = bv == null || bv === "";
        // Nulls/blanks always last — do not flip with DESC.
        if (aNull && bNull) continue;
        if (aNull) return 1;
        if (bNull) return -1;
        const cmp = compareSortValues(av, bv);
        if (cmp !== 0) return dir === "asc" ? cmp : -cmp;
      }
      return 0;
    });
    return copy;
  }, [rows, columns, sortKey, sortDirection, isSortExternal, internalSortKeys, colFilters, colFilteredRows, isSortControlled]);

  const total = sortedRows.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, pageCount);
  const offset = (safePage - 1) * pageSize;
  const pageRows = sortedRows.slice(offset, offset + pageSize);
  const d = DENSITY[density];
  // OWNER DESIGN LAW 2026-10-02 — the boards' table palette (appearance="board"); default = the existing tokens.
  // "v3": the V3 boards' own table (docs/design/v3/*.dc.html — every board draws the same one): head 600 11px Inter
  // #5B6576 on #F7F8FA, 7px 12px cells, 12px body, row rule #ECEEF2, head rule #DDE1E7, no zebra, line-height normal.
  const v3 = appearance === "v3";
  const board = appearance === "board" || v3;
  const BOARD_RULE = "var(--ih-rule)"; // board mode (literal kept for verify-dispatch-tables-board-appearance)
  // v3 boards use head rule #DDE1E7 / td rule #ECEEF2 instead of the shared board token.
  const effectiveRule = v3 ? "#DDE1E7" : BOARD_RULE;
  // v3 mode: Inter 11/600 #5B6576 on #F7F8FA — exact spec values shared by all v3 boards.
  const BOARD_LABEL = v3
    ? { fontFamily: "Inter, sans-serif" as const, fontSize: 11, fontWeight: 600, letterSpacing: "normal" as const, textTransform: "none" as const, textAlign: "left" as const, color: "#5B6576", backgroundColor: "#F7F8FA", paddingTop: 7, paddingBottom: 7, paddingLeft: v3CellPadX, paddingRight: v3CellPadX, height: "auto" as const, whiteSpace: "nowrap" as const }
    : { fontSize: 10, fontWeight: 600, letterSpacing: "0.09em", textTransform: "uppercase" as const, textAlign: "left" as const };
  // VC-LIST-02 — when "All" renders a large set, let the browser skip offscreen row paint/layout.
  const virtualizeRows = pageRows.length > LARGE_RENDER_ROW_THRESHOLD;

  // AUTO-FIT — only for columns the user has NOT manually resized (colWidths, still the source of
  // truth once set — see the `w = colWidths[key] ?? autoFitWidths[key]` lookup below). Recomputed
  // per page/column-set rather than truly once-ever: a column can legitimately need to widen again
  // when a later page's data is longer than what was on screen at mount, and the owner's actual law
  // is "must always show fully", not "measured once and then possibly wrong forever".
  const autoFitWidths = useMemo(() => {
    if (!autoFitColumns) return {};
    const widths: Record<string, number> = {};
    const sample = pageRows.slice(0, AUTO_FIT_SAMPLE_ROWS);
    for (const column of visibleColumns) {
      const key = String(column.key);
      if (colWidths[key] != null) continue; // manual resize already won for this column.
      let widest = wrapHeaders ? longestWordWidth(column.label, typography.panelHeader ?? 11) : measureHeaderLabelWidth(column.label, typography.panelHeader ?? 11);
      for (const row of sample) {
        const text = cellTextForMeasurement(column, row);
        if (!text) continue;
        const w = measureTextWidth(text, d.font);
        if (w > widest) widest = w;
      }
      // ROUND 16.1 — a per-column maxWidth (when set) caps the auto-fit below the global ceiling so
      // one long value can't stretch the column across the whole screen; minWidth still floors it.
      const ceiling = Math.min(AUTO_FIT_MAX_WIDTH, column.maxWidth ?? AUTO_FIT_MAX_WIDTH);
      const floor = Math.max(AUTO_FIT_MIN_WIDTH, column.minWidth ?? 0);
      widths[key] = Math.max(floor, Math.min(ceiling, Math.max(AUTO_FIT_MIN_WIDTH, Math.ceil(widest + AUTO_FIT_CHROME_PX))));
    }
    return widths;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- colWidths only gates which columns are
    // (re)computed; including it would recompute every autofit width on every manual drag-resize.
  }, [autoFitColumns, visibleColumns, pageRows, d.font]);

  // STICKY-LEFT (DESIGN-CONTRACT-DISPATCH-BOARD-2026-09-05 §14: "first four columns sticky-left").
  // Sticks the first `stickyLeftCount` columns in CURRENT visible order (not by key), so dragging a
  // column into/out of the leading run moves the sticky boundary with it rather than pinning a
  // stale key set. `left` is the cumulative width of the sticky columns before this one, same
  // width source (`colWidths` manual-resize wins, else `autoFitWidths`, else the 120px fallback
  // every other width lookup in this file already uses) as the header/cell width itself, so the
  // sticky offset never drifts out of sync with the actual rendered column width.
  const stickyLeftPx = useMemo(() => {
    const offsets: Record<string, number> = {};
    if (!stickyLeftCount || stickyLeftCount <= 0) return offsets;
    let cum = (renderExpanded ? 32 : 0) + (selectable ? TABLE_SELECT_COLUMN_PX : 0);
    for (let i = 0; i < Math.min(stickyLeftCount, visibleColumns.length); i += 1) {
      const key = String(visibleColumns[i].key);
      offsets[key] = cum;
      cum += colWidths[key] ?? autoFitWidths[key] ?? 120;
    }
    return offsets;
  }, [stickyLeftCount, visibleColumns, colWidths, autoFitWidths, renderExpanded, selectable]);

  // Phase A2: group the CURRENT page's rows in their CURRENT order (stable — first appearance of
  // each key sets group order; rows are never re-sorted). Pagination math above is untouched.
  const groupGetKey = groupBy?.getKey;
  const groupOrderedKeys = groupBy?.orderedKeys;
  const groupedPageRows = useMemo(() => {
    if (!groupGetKey) return null;
    const order: string[] = [];
    const byKey = new Map<string, T[]>();
    for (const row of pageRows) {
      const key = groupGetKey(row);
      const bucket = byKey.get(key);
      if (bucket) bucket.push(row);
      else {
        byKey.set(key, [row]);
        order.push(key);
      }
    }
    if (groupOrderedKeys && groupOrderedKeys.length > 0) {
      const fixed = groupOrderedKeys.map((key) => ({ key, rows: byKey.get(key) ?? [] }));
      const rest = order.filter((key) => !groupOrderedKeys.includes(key)).map((key) => ({ key, rows: byKey.get(key)! }));
      return [...fixed, ...rest];
    }
    return order.map((key) => ({ key, rows: byKey.get(key)! }));
  }, [groupGetKey, groupOrderedKeys, pageRows]);

  const selectedRows = useMemo(
    () => rows.filter((r) => selected.has(rowKey(r))),
    [rows, selected, rowKey],
  );
  const pageAllSelected = pageRows.length > 0 && pageRows.every((r) => selected.has(rowKey(r)));
  const pageOnlySelected =
    pageAllSelected && selected.size === pageRows.length && sortedRows.length > pageRows.length;

  // BULK-SELECTION-SCOPE-01 — clear when the visible row set changes (page / sort / filter).
  const selectionScopeKey = `${safePage}|${sortKey}|${sortDirection}|${toolbarSearch}|${toolbarRange ? JSON.stringify(toolbarRange) : ""}`;
  const prevSelectionScopeRef = useRef<string | null>(null);
  useEffect(() => {
    if (prevSelectionScopeRef.current === null) {
      prevSelectionScopeRef.current = selectionScopeKey;
      return;
    }
    if (prevSelectionScopeRef.current === selectionScopeKey) return;
    prevSelectionScopeRef.current = selectionScopeKey;
    if (isSelectionControlled) {
      if ((controlledSelectedKeys?.length ?? 0) > 0) onSelectionChange?.([]);
      return;
    }
    setInternalSelected((prev) => (prev.size === 0 ? prev : new Set()));
  }, [selectionScopeKey, isSelectionControlled, controlledSelectedKeys, onSelectionChange]);

  // Drag-to-resize: capture the column + start geometry on mousedown, update width on mousemove,
  // U1 (owner, 2026-10-03): "nothing in Accounting resizes — full screen or any width". Every column rendered a fixed
  // pixel width under table-fixed, so a table was the SUM of its widths at any window size (the Expenses list: 2,278 px
  // inside a 2,244 px box on a 2,400 px screen) — it never shrank or grew with the window. The measured / dragged
  // widths are now PROPORTIONS: each column takes its share of the table's width, so the table fits the window at any
  // size and a drag still changes the shares. A floor (MIN_COL_WIDTH_PX per column) stops it crushing below legible;
  // only then does the container scroll. Sticky-left tables keep pixels (their offsets are pixel math).
  const widthFor = (column: ParityColumn<T>): number | undefined => {
    const key = String(column.key);
    const autoFitOrFloor =
      column.minWidth != null ? Math.max(autoFitWidths[key] ?? 0, column.minWidth) || undefined : autoFitWidths[key];
    return colWidths[key] ?? autoFitOrFloor;
  };
  const proportional = columnLayout !== "auto" && !(stickyLeftCount > 0);
  // LEAD 443.156 item 3 — "no truncated money": a money / number column keeps its measured (or dragged) PIXEL width and
  // never takes a shrinking share; only the text columns divide what is left, by content. The table's floor is the
  // money columns' pixels + a legible floor per text column, so below that the container scrolls instead of cutting
  // a figure. scripts/verify-steps/18485 pins it.
  const isFigureColumn = (c: ParityColumn<T>) => c.kind === "money" || c.kind === "number";
  const figurePx = proportional ? visibleColumns.filter(isFigureColumn).reduce((sum, c) => sum + (widthFor(c) ?? 120), 0) : 0;
  const proportionalTotal = proportional
    ? visibleColumns.filter((c) => !isFigureColumn(c)).reduce((sum, c) => sum + (widthFor(c) ?? 120), 0)
    : 0;
  const renderedHeaderFontPx = board ? BOARD_LABEL.fontSize : Math.max(typography.panelHeader ?? 11, d.font + 1);
  const headerLabelFloor = (c: ParityColumn<T>) => Math.max(
    MIN_COL_WIDTH_PX, c.minWidth ?? 0,
    (wrapHeaders
      ? longestWordWidth(c.label, renderedHeaderFontPx, headerWeight ?? (board ? BOARD_LABEL.fontWeight : 700), board ? renderedHeaderFontPx * 0.09 : 0.3)
      : measureHeaderLabelWidth(c.label, renderedHeaderFontPx, headerWeight ?? (board ? BOARD_LABEL.fontWeight : 700), board ? renderedHeaderFontPx * 0.09 : 0.3))
      // fitToWidth: 16 px padding + the sort mark fit in 24 (measured live 2026-11-29: 0 headers clipped at the 86 px floors) — the 4 px a
      // column saves is what lets a 16-column perfume list fit a 1440 px window (1,309 px → under the 1,260 px box).
      + (tableDefaults.fitToWidth === true ? AUTO_FIT_CHROME_PX - 4 : AUTO_FIT_CHROME_PX),
  );
  // fitToWidth (perfume): each text column gets at least its header floor, the rest of the width is shared by content — so the table's
  // floor is the SUM of the floors (a narrow column with a long one-word header no longer multiplies the whole table: Vendors 2,747 px).
  const fitToWidth = proportional && tableDefaults.fitToWidth === true;
  const proportionalMinTable = fitToWidth
    ? Math.ceil(figurePx + visibleColumns.filter((c) => !isFigureColumn(c)).reduce((sum, c) => sum + headerLabelFloor(c), 0))
      + (selectable ? TABLE_SELECT_COLUMN_PX : 0) + (renderExpanded ? 32 : 0)
    : proportional
    ? Math.ceil(Math.max(
        figurePx + visibleColumns.filter((c) => !isFigureColumn(c)).reduce((sum, c) => sum + headerLabelFloor(c), 0),
        ...visibleColumns.filter((c) => !isFigureColumn(c)).map((c) => {
          const labelFloor = headerLabelFloor(c);
          // A total-width floor alone does not protect a small percentage share.
          // Reserve enough table width for EVERY text header at its actual share.
          const share = Number((((widthFor(c) ?? 120) / (proportionalTotal + figurePx)) * 100).toFixed(4)) / 100;
          return labelFloor / Math.max(share, 0.000001);
        }),
      )) + (selectable ? TABLE_SELECT_COLUMN_PX : 0) + (renderExpanded ? 32 : 0)
    : 0;
  const cssWidthFor = (w: number | undefined, column?: ParityColumn<T>): string | number | undefined =>
    !w
      ? undefined
      : proportional && column && isFigureColumn(column)
        ? w
        : fitToWidth && column && proportionalTotal > 0
          ? `max(${Math.ceil(headerLabelFloor(column))}px, ${((w / (proportionalTotal + figurePx)) * 100).toFixed(4)}%)`
        : proportional && proportionalTotal > 0
          ? // a text column's share of the WHOLE content width, so the text shares sum below 100% by exactly the room the
            // pixel figure columns keep.
            `${((w / (proportionalTotal + figurePx)) * 100).toFixed(4)}%`
          : w;

  // persist on mouseup. Widths drive the table-fixed column widths and survive reloads (storageKey).
  function startResize(key: string, e: ReactMouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    const th = (e.currentTarget as HTMLElement).closest("th");
    const startW = colWidths[key] || th?.getBoundingClientRect().width || 120;
    resizing.current = { key, startX: e.clientX, startW };
    const onMove = (ev: MouseEvent) => {
      if (!resizing.current) return;
      const delta = ev.clientX - resizing.current.startX;
      const w = Math.max(MIN_COL_WIDTH_PX, Math.round(resizing.current.startW + delta));
      setColWidths((prev) => ({ ...prev, [resizing.current!.key]: w }));
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      resizing.current = null;
      // Persist the LATEST widths (read via the state setter to avoid a stale closure value).
      setColWidths((cur) => {
        persistTable({ hidden: [...hidden], density, pageSize, colWidths: cur, colOrder });
        return cur;
      });
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }

  // Touch drag mirrors the mouse path so column resize works on tablets. Additive — the mouse
  // drag in startResize is unchanged.
  function startResizeTouch(key: string, e: ReactTouchEvent) {
    e.stopPropagation();
    const th = (e.currentTarget as HTMLElement).closest("th");
    const startX = e.touches[0]?.clientX ?? 0;
    const startW = colWidths[key] || th?.getBoundingClientRect().width || 120;
    const onMove = (ev: TouchEvent) => {
      const delta = (ev.touches[0]?.clientX ?? startX) - startX;
      const w = Math.max(MIN_COL_WIDTH_PX, Math.round(startW + delta));
      setColWidths((prev) => ({ ...prev, [key]: w }));
    };
    const onEnd = () => {
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("touchend", onEnd);
      setColWidths((cur) => {
        persistTable({ hidden: [...hidden], density, pageSize, colWidths: cur, colOrder });
        return cur;
      });
    };
    document.addEventListener("touchmove", onMove, { passive: true });
    document.addEventListener("touchend", onEnd);
  }

  // Keyboard resize: ←/→ nudge the focused column ±8px (Shift = ±32px). Additive a11y path so the
  // resize handle is reachable without a mouse; widths persist exactly like a drag.
  function nudgeWidth(key: string, delta: number, thEl: HTMLElement | null) {
    setColWidths((prev) => {
      const base = prev[key] || thEl?.getBoundingClientRect().width || 120;
      const w = Math.max(MIN_COL_WIDTH_PX, Math.round(base + delta));
      const next = { ...prev, [key]: w };
      persistTable({ hidden: [...hidden], density, pageSize, colWidths: next, colOrder });
      return next;
    });
  }

  function onResizeKey(key: string, e: ReactKeyboardEvent) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    e.stopPropagation();
    const step = (e.shiftKey ? 32 : 8) * (e.key === "ArrowLeft" ? -1 : 1);
    nudgeWidth(key, step, (e.currentTarget as HTMLElement).closest("th"));
  }

  function exportMatrix() {
    const cols = visibleColumns;
    const header = cols.map((c) => String(c.label ?? ""));
    // ROUND 12 — with rows ticked, Export takes exactly those rows (in the table's order); nothing ticked = every row.
    const picked = selectable && selectedRows.length > 0 ? new Set(selectedRows) : null;
    const body = (picked ? sortedRows.filter((r) => picked.has(r)) : sortedRows).map((row) =>
      cols.map((c) => {
        const v = c.exportValue ? c.exportValue(row) : (row as Record<string, unknown>)[String(c.key)];
        return v == null ? "" : typeof v === "number" ? v : String(v);
      })
    );
    return { header, body };
  }

  function exportXlsx() {
    const { header, body } = exportMatrix();
    void downloadXlsx(`${exportFilename}.xlsx`, header, body);
  }

  function exportCsv() {
    const cols = visibleColumns;
    const esc = (v: unknown) => {
      const s = v == null ? "" : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const header = cols.map((c) => esc(c.label)).join(",");
    const body = sortedRows
      .map((row) =>
        cols
          .map((c) => esc(c.exportValue ? c.exportValue(row) : (row as Record<string, unknown>)[String(c.key)]))
          .join(",")
      )
      .join("\n");
    const blob = new Blob([`${header}\n${body}`], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${exportFilename}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function toggleDraftColumn(key: string) {
    setDraftHidden((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function toggleSort(key: string) {
    // Read shift from the ref captured in onMouseDown (guard requires the `() => toggleSort(key)` signature).
    const shift = sortShiftRef.current;
    sortShiftRef.current = false;
    if (isSortControlled) {
      const nextDirection: "asc" | "desc" = sortKey === key && sortDirection === "asc" ? "desc" : "asc";
      onSortChange?.(key, nextDirection);
      return;
    }
    const idx = internalSortKeys.findIndex((e) => e.key === key);
    let newKeys: SortEntry[];
    if (!shift) {
      // Plain click — single primary sort; toggle direction if already the sole primary key.
      const nextDir: "asc" | "desc" =
        internalSortKeys.length === 1 && internalSortKeys[0]?.key === key && internalSortKeys[0]?.dir === "asc"
          ? "desc"
          : "asc";
      newKeys = [{ key, dir: nextDir }];
    } else if (idx >= 0) {
      // Shift+click on existing key — toggle its direction.
      newKeys = [...internalSortKeys];
      newKeys[idx] = { key, dir: internalSortKeys[idx]!.dir === "asc" ? "desc" : "asc" };
    } else {
      // Shift+click on new key — append as next sort level.
      newKeys = [...internalSortKeys, { key, dir: "asc" as const }];
    }
    setInternalSortKeys(newKeys);
    persistTable({ hidden: [...hidden], density, pageSize, colWidths, colOrder, multiSortKeys: newKeys, colFilters });
  }

  function updateColFilter(key: string, value: string) {
    const newFilters = { ...colFilters, [key]: value };
    if (!value) delete newFilters[key];
    setColFilters(newFilters);
    persistTable({ hidden: [...hidden], density, pageSize, colWidths, colOrder, multiSortKeys: internalSortKeys, colFilters: newFilters });
  }

  function changePage(next: number) {
    // Controlled (A3): notify the owner, never mutate internal page state — the `page` prop drives render.
    if (isPageControlled) {
      onPageChange?.(next);
      return;
    }
    setInternalPage(next);
  }

  function changePageSize(next: number) {
    onPageSizeChange?.(next);
    if (!isPageSizeControlled) setInternalPageSize(next);
    // Reset to page 1 (pre-A3 behavior); in controlled page mode this notifies onPageChange(1).
    changePage(1);
  }

  function toggleRow(id: string) {
    const applyToggle = (prev: Set<string>): Set<string> => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
        return next;
      }
      next.add(id);
      if (maxSelectable != null && next.size > maxSelectable) {
        onSelectionCapExceeded?.(next.size);
        return prev;
      }
      return next;
    };
    if (isSelectionControlled) {
      const prev = new Set(controlledSelectedKeys ?? []);
      const next = applyToggle(prev);
      // Cap no-op returns the same Set reference — do not notify (mirrors uncontrolled setState bail).
      if (next === prev) return;
      onSelectionChange?.([...next]);
      return;
    }
    setInternalSelected((prev) => applyToggle(prev));
  }

  function toggleExpanded(id: string) {
    // Shared toggle math for both modes: collapse if open; expand (alone in "single" mode) if closed.
    const computeNext = (prev: Set<string>): Set<string> => {
      if (prev.has(id)) {
        const next = new Set(prev);
        next.delete(id);
        return next;
      }
      if (expandMode === "single") return new Set([id]);
      const next = new Set(prev);
      next.add(id);
      return next;
    };
    if (isExpandControlled) {
      onExpandedChange?.([...computeNext(new Set(controlledExpandedKeys ?? []))]);
      return;
    }
    setInternalExpanded(computeNext);
  }

  function toggleGroupCollapsed(key: string) {
    const computeNext = (prev: Set<string>): Set<string> => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    };
    if (isCollapseControlled) {
      groupBy?.onCollapsedChange?.([...computeNext(new Set(controlledCollapsedKeys ?? []))]);
      return;
    }
    setInternalCollapsed(computeNext);
  }

  function togglePageAll() {
    // SEL-01 — page header unions this page into the existing selection (cross-page accumulation).
    // Deselecting the header removes only this page's rows. selectAllMatching still selects the full filtered set.
    const applyPageAll = (prev: Set<string>): Set<string> => {
      if (pageAllSelected) {
        const next = new Set(prev);
        pageRows.forEach((r) => next.delete(rowKey(r)));
        return next;
      }
      const next = new Set(prev);
      for (const row of pageRows) next.add(rowKey(row));
      if (maxSelectable != null && next.size > maxSelectable) {
        onSelectionCapExceeded?.(next.size);
        return prev;
      }
      return next;
    };
    if (isSelectionControlled) {
      const prev = new Set(controlledSelectedKeys ?? []);
      const next = applyPageAll(prev);
      if (next === prev) return;
      onSelectionChange?.([...next]);
      return;
    }
    setInternalSelected((prev) => applyPageAll(prev));
  }

  function selectAllMatching() {
    const ids = sortedRows.map((r) => rowKey(r));
    if (maxSelectable != null && ids.length > maxSelectable) {
      onSelectionCapExceeded?.(ids.length);
      return;
    }
    if (isSelectionControlled) {
      onSelectionChange?.(ids);
      return;
    }
    setInternalSelected(new Set(ids));
  }

  function clearSelection() {
    if (isSelectionControlled) {
      onSelectionChange?.([]);
      return;
    }
    setInternalSelected(new Set());
  }

  // Windowed numbered pages (max 7 buttons).
  const pageButtons = useMemo(() => {
    const out: number[] = [];
    const span = 7;
    let start = Math.max(1, safePage - 3);
    const end = Math.min(pageCount, start + span - 1);
    start = Math.max(1, end - span + 1);
    for (let p = start; p <= end; p += 1) out.push(p);
    return out;
  }, [safePage, pageCount]);

  const colSpan =
    visibleColumns.length + (selectable ? 1 : 0) + (rowActions ? 1 : 0) + (renderExpanded ? 1 : 0);

  // Shared per-row renderer so the grouped (A2) and ungrouped paths emit IDENTICAL row markup —
  // selection, expansion (incl. A1 controlled expansion), density, and row actions all compose.
  // `rowIndex` drives zebra striping (COLUMNS-MUST-DISTINGUISH LAW) — set per data-td explicitly
  // (not relied on via <tr> background) since a grouped column's own tint must win per-cell.
  // D50 / QBO-ROWS-NOT-COLUMNS (owner ruling 2026-09-30): body = horizontal row rule only.
  // COMPLETE-OUTLINE stays on header/group bands (unchanged). No vertical body column rules.
  const renderDataRow = (row: T, rowIndex = 0) => {
    const id = rowKey(row);
    const isExpanded = expanded.has(id);
    const isEvenRow = rowIndex % 2 === 1;
    return (
      <Fragment key={id}>
      <tr
        data-testid={rowTestId ? rowTestId(row) : undefined}
        className={`border-t ${QBO_SURFACE_CLASS.rowHover} ${
          onRowClick || (expandOnRowClick && renderExpanded) ? "cursor-pointer" : "[&:has(a[href])]:cursor-pointer"
        } ${rowClassName ? rowClassName(row) : ""}`}
        data-c04-row="true"
        style={{
          height: d.rowH,
          borderTopColor: board ? effectiveRule : QBO_SURFACE.divider,
          ...(selected.has(id) ? { backgroundColor: board ? "var(--ih-row-selected)" : QBO_SURFACE.rowSelected } : {}),
          ...(virtualizeRows ? { contentVisibility: "auto", containIntrinsicSize: `${d.rowH}px` } : {}),
        }}
        onClick={onRowClick ? (event) => {
          if (isParityTableInteractiveTarget(event.target)) return;
          onRowClick(row);
        } : (expandOnRowClick && renderExpanded) ? (event) => {
          if (isParityTableInteractiveTarget(event.target)) return;
          toggleExpanded(id);
        } : (event) => {
          openParityRowPrimaryLink(event.currentTarget, event.target);
        }}
        onContextMenu={onRowContextMenu ? (event) => onRowContextMenu(row, event) : undefined}
      >
        {renderExpanded ? (
          <td className="px-2 align-top" onClick={(e: { stopPropagation(): void }) => e.stopPropagation()}>
            <button
              type="button"
              aria-label={isExpanded ? "Collapse row" : "Expand row"}
              aria-expanded={isExpanded}
              className="parity-expand-toggle-box flex items-center justify-center text-gray-500 hover:text-gray-800"
              data-testid="parity-expand-toggle"
              onClick={() => toggleExpanded(id)}
            >
              {isExpanded ? "▾" : "▸"}
            </button>
          </td>
        ) : null}
        {selectable ? (
          <td className="px-2" style={{ width: TABLE_SELECT_COLUMN_PX, ...(v3 ? V3_SELECT_TD : {}) }} onClick={(e: { stopPropagation(): void }) => e.stopPropagation()}>
            {/* UI CONTROL LAW — wrapper = clickable area (>=24px); V3: see V3_SELECT_HIT. */}
            <span style={v3 ? V3_SELECT_HIT : undefined} className={v3 ? MIN_HIT_TARGET_CLASS : selectHitClass}>
              <input
                type="checkbox"
                className={TABLE_SELECT_CHECKBOX_CLASS}
                aria-label="Select row"
                checked={selected.has(id)}
                onChange={() => toggleRow(id)}
              />
            </span>
          </td>
        ) : null}
        {visibleColumns.map((column) => {
          // COLUMNS-MUST-DISTINGUISH LAW (owner ruling 2026-09-04) — a grouped column's own tint
          // always wins over plain zebra striping (ungrouped columns still zebra-stripe); selection
          // wins over both.
          const group = columnBg?.get(String(column.key));
          // DESIGN-CONTRACT even/odd group tints (--rev/--rev2 etc): a grouped column paints its own
          // odd tint on odd rows and its darker even variant on even rows; ungrouped columns fall
          // back to plain zebra. Selection wins over both.
          const groupBg = group ? (isEvenRow ? group.bgEven ?? group.bg : group.bg) : undefined;
          const cellBg = selected.has(id)
            ? QBO_SURFACE.rowSelected
            : groupBg
              ? groupBg
              : isEvenRow
                ? QBO_SURFACE.rowStripe
                : undefined;
          // board: the boards' zebra / selection tokens (group tints still win per cell).
          const resolvedCellBg = board && cellBg === QBO_SURFACE.rowStripe ? "var(--ih-zebra)" : board && cellBg === QBO_SURFACE.rowSelected ? "var(--ih-row-selected)" : cellBg;
          return (
          <td
            key={String(column.key)}
            title={
              !column.allowWrap && column.render == null
                ? String((row as Record<string, unknown>)[String(column.key)] ?? "")
                : undefined
            }
            className={`${column.overflowVisible || isParityMoneyColumn(column) ? "overflow-visible" : "overflow-hidden"} px-2 align-top text-gray-800 ${
              // COMPLETE-DESIGN-BUILD-LAW / ROUND 8.5 B1 — moneyNeverEllipsis: kind:"money" (and *_cents)
              // cells must show full amounts. Ellipsis on money is a board FAIL.
              // V3 boards: cells stay on one line like the board (docs/design/v3: 2,900+ of 3,050 standard td are white-space:nowrap;
              // measured 11-15) — only an allowWrap column wraps. No ellipsis.
              v3
                ? column.allowWrap ? "" : "whitespace-nowrap"
                : column.allowWrap
                  ? "wrap-break-word"
                  : isParityMoneyColumn(column)
                    ? "whitespace-nowrap"
                    : "whitespace-nowrap text-ellipsis"
            } ${parityMergedCellClass(column)}`}
            style={{
              paddingTop: d.padY,
              paddingBottom: d.padY,
              // QBO-ROWS-NOT-COLUMNS (owner ruling 2026-09-30, SUPERSEDES the vertical body rule in
              // DESIGN-CONTRACT-LOAD-COSTS-BOARD-2026-09-05.md). Owner, measuring our tables against
              // QuickBooks side by side: "there should be distinction between rows, but there should
              // NOT be lines between columns." QuickBooks separates rows and never draws a vertical
              // rule between data cells — the grid of boxes is what made our lists read as a
              // spreadsheet instead of a register. The ROW rule stays and is the whole point of the
              // ruling; only the COLUMN rule goes. Header and group bands keep their own outline
              // (COMPLETE-OUTLINE LAW, untouched) — the owner's ruling is about the BODY.
              // C-18: tableBodyRule is the locked #D8DEE6 divider (QBO_SURFACE.divider).
              borderBottom: `1px solid ${colors.tableBodyRule}`,
              // v3 boards use a lighter row divider (#ECEEF2) — overrides tableBodyRule only in v3 mode.
              ...(v3 ? { borderBottom: "1px solid #ECEEF2" } : {}),
              // R9.3 v3 mode: 7px top/bottom; left/right is the board's own (v3CellPadX: 12, report family 10).
              ...(v3 ? { paddingTop: 7, paddingBottom: 7, paddingLeft: v3CellPadX, paddingRight: v3CellPadX } : {}),
              // R9.3 board parity: boardTdStyle spreads after borderBottom — wins when appearance="board".
              ...(board && boardTdStyle ? boardTdStyle : {}),
              ...(resolvedCellBg ? { backgroundColor: resolvedCellBg } : {}),
              // V3 boards: the cell is transparent over its row (the board draws no zebra) — only a group /
              // selection tint shows.
              ...(v3 ? { ...V3_TD, paddingLeft: v3CellPadX, paddingRight: v3CellPadX, whiteSpace: column.allowWrap && !isParityMoneyColumn(column) ? "normal" : "nowrap", ...(!resolvedCellBg || cellBg === QBO_SURFACE.rowStripe ? { backgroundColor: "transparent" } : {}), ...(boardTdStyle ?? {}) } : {}),
              ...(String(column.key) in stickyLeftPx
                ? {
                    position: "sticky" as const,
                    left: stickyLeftPx[String(column.key)],
                    zIndex: 1,
                    // A sticky body cell needs its OWN opaque background (it renders over rows
                    // scrolling past underneath it) — fall back to white when no zebra/group/
                    // selection tint applies, same as every other cell would show as its row bg.
                    backgroundColor: resolvedCellBg ?? (board ? "var(--ih-card)" : "#FFFFFF"),
                  }
                : {}),
            }}
          >
            {column.render
              ? column.render(row)
              : defaultParityCellContent(column, row)}
          </td>
          );
        })}
        {rowActions ? (
          <td
            className="whitespace-nowrap px-2 text-right"
            style={{ width: rowActionsWidth }}
            onClick={(e: { stopPropagation(): void }) => e.stopPropagation()}
          >
            {rowActions(row)}
          </td>
        ) : null}
      </tr>
      {renderExpanded && isExpanded ? (
        <tr className="bg-gray-50/60">
          <td colSpan={colSpan} className="px-3 py-2">
            {renderExpanded(row)}
          </td>
        </tr>
      ) : null}
      </Fragment>
    );
  };

  const shellClass = embedded
    ? "min-w-0 max-w-full overflow-visible bg-white"
    : "min-w-0 max-w-full overflow-visible rounded-md border border-gray-200 bg-white";

  // Per-instance header re-theme (see headerBg/headerInk prop doc) -- falls back to the shared
  // token unchanged when the caller passes neither, so every existing consumer is byte-identical.
  const resolvedHeaderBg = headerBg ?? (v3 ? "#F7F8FA" : board ? "var(--ih-thead)" : colors.tableHeaderBg);
  const resolvedHeaderInk = headerInk ?? (v3 ? "#5B6576" : board ? "var(--ih-muted)" : colors.tableHeaderText);

  return (
    <div className={shellClass} style={frameColor ? { borderColor: frameColor } : undefined} data-testid={tableTestId}>
      {/* Canonical list toolbar: search + applied range filter + optional slot + gear. A design-board panel has none. */}
      {!suppressToolbar && !panel && (<div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-2 py-1.5">
        {title ? (
          <div className="flex min-w-0 max-w-full items-center gap-1">
            <h2 className="min-w-0 break-words" data-testid="parity-table-title" style={v3 && !cardTitle ? { fontSize: 13, letterSpacing: "normal" } : undefined}>
              {/* The heading always wraps (verify-responsive-layout); its size is the card title or the section header. */}
              <span className={cardTitle ? "text-card-title" : "text-section-header font-bold uppercase tracking-wide text-[#4B5563]"}>{title}</span>
            </h2>
            {titleInfo}
          </div>
        ) : null}
        <UniversalListToolbar
          search={toolbarSearch}
          onSearchChange={(value) => { setToolbarSearch(value); changePage(1); }}
          columns={columns.map((column) => ({ key: String(column.key), label: column.label }))}
          range={toolbarRange}
          onRangeApply={(value) => { setToolbarRange(value); changePage(1); }}
          resultCount={rows.length}
          totalCount={sourceRows.length}
          hideSearch={suppressToolbarSearch}
          hideRange={suppressToolbarRange}
          className="min-w-0 flex-1"
        />
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 text-section-header text-gray-600">
          {selectable && selected.size > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="rounded-sm bg-[#1F2A44] px-2 py-1 text-xs font-bold tracking-wide text-white"
                data-testid="parity-selection-count"
                title={`${selected.size} row(s) selected for bulk action`}
              >
                {selected.size} selected
              </span>
              {batchActions ? batchActions(selectedRows) : null}
              <button
                type="button"
                className="rounded-sm border border-gray-300 bg-white px-1.5 py-0.5 font-semibold text-[#1F2A44] underline-offset-2 hover:underline"
                onClick={clearSelection}
              >
                Clear selection
              </button>
              {pageOnlySelected ? (
                <button
                  type="button"
                  className="rounded-sm border border-[#6B7280] bg-[#F7F8FA] px-2 py-1 text-section-header font-semibold text-[#0F1219]"
                  data-testid="parity-select-all-matching"
                  onClick={selectAllMatching}
                >
                  {`All ${pageRows.length} on this page are selected. Select all ${sortedRows.length} matching?`}
                </button>
              ) : null}
            </div>
          ) : (
            <span className="text-gray-400">{toolbar ? null : ""}</span>
          )}
        </div>
        <div className={`flex items-center gap-2 ${QBO_TOOLBAR_ICON_SLOT}`} style={{ boxSizing: "content-box" }} data-qbo-toolbar-icons="true">
          {toolbar}
          {/* D53 — Print + Export in QuickBooks toolbar position (right of pager chrome, beside gear). */}
          <button
            type="button"
            aria-label="Print"
            data-testid="parity-table-print"
            style={{
              display: "flex",
              height: 28,
              alignItems: "center",
              borderRadius: 6,
              border: "1px solid #DDE1E7",
              background: "#FFFFFF",
              padding: "0 12px",
              fontSize: 12,
              fontWeight: 600,
              color: "#111827",
              cursor: "pointer",
              boxSizing: "content-box",
              fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
            }}
            onClick={() => {
              if (typeof window !== "undefined") window.print();
            }}
          >
            Print
          </button>
          {exportFilename ? (
            // UI CONTROL LAW — this used to be a hand-rolled <button> with its own ad-hoc,
            // smaller fixed size, a THIRD button size alongside Button.tsx's own two. Now the
            // real shared Button primitive, matching every other toolbar action's size.
            <Button type="button" variant="tertiary" size="sm" aria-label="Export CSV" data-testid="parity-table-export" onClick={exportCsv}>
              ⤓ Export
            </Button>
          ) : null}
          {serverView.persistError ? (
            <span className="flex items-center gap-1 text-xs text-[#B91C1C]" role="status" data-column-width-save-error data-testid="parity-table-view-save-error">
              {serverView.persistError}
              <Button type="button" variant="tertiary" size="sm" onClick={serverView.retryPersist}>
                Retry save
              </Button>
            </span>
          ) : null}
          {exportFilename && exportExcel ? (
            <Button type="button" variant="tertiary" size="sm" aria-label="Export Excel" data-testid="parity-table-export-xlsx" onClick={exportXlsx}>
              ⤓ Excel
            </Button>
          ) : null}
          <div className="relative" ref={gearRef}>
            <Button
              type="button"
              variant="tertiary"
              size="icon"
              aria-label="Table settings"
              data-testid={gearButtonTestId}
              onClick={() => { if (gearOpen) cancelGear(); else openGear(); }}
            >
              {/* UI CONTROL LAW — was a bare ⚙ Unicode glyph inheriting the button's own
               * ambient font-size; now a real icon at the app's one toolbar-icon size, so the
               * gear stops being smaller than the icons next to it. */}
              <GearIcon className={TOOLBAR_ICON_SIZE_CLASS} aria-hidden />
            </Button>
            {gearOpen && typeof document !== "undefined"
              ? createPortal(
              <div ref={gearPanelRef} className="w-60 rounded-md border border-gray-200 bg-white p-2 shadow-lg" style={gearPanelStyle}>
                <div className="mb-2">
                  <label htmlFor="parity-gear-page-size" className="mb-1 block text-section-header font-semibold uppercase tracking-wide text-gray-500">
                    Rows per page
                  </label>
                  <select
                    id="parity-gear-page-size"
                    aria-label="Rows per page"
                    className="h-8 w-full rounded-sm border border-gray-300 px-1 text-xs"
                    value={draftPageSize}
                    onChange={(e) => {
                      const next = Number(e.target.value);
                      setDraftPageSize(next);
                      changePageSize(next);
                      persistTable({ hidden: [...draftHidden], density: draftDensity, pageSize: next, colWidths, colOrder });
                    }}
                  >
                    {renderedPageSizeOptions.map((opt) => (
                      <option key={opt} value={opt}>
                        {pageSizeOptionLabel(opt)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="mb-1 text-section-header font-semibold uppercase tracking-wide text-gray-500">
                  Density
                </div>
                <div className="mb-2 flex flex-col gap-0.5">
                  {(Object.keys(DENSITY) as ParityDensity[]).map((opt) => (
                    <label key={opt} className="flex items-center gap-2 text-xs text-gray-700">
                      <input
                        type="radio"
                        name="parity-density"
                        checked={draftDensity === opt}
                        onChange={() => setDraftDensity(opt)}
                      />
                      {DENSITY_LABEL[opt]}
                    </label>
                  ))}
                </div>
                <div className="mb-1 text-section-header font-semibold uppercase tracking-wide text-gray-500">
                  Columns
                </div>
                <div className="max-h-48 overflow-auto">
                  {columns
                    .filter((c) => !c.alwaysVisible)
                    .map((c) => {
                      const key = String(c.key);
                      return (
                        <label
                          key={key}
                          className="flex items-center gap-2 py-0.5 text-xs text-gray-700"
                        >
                          <input
                            type="checkbox"
                            checked={!draftHidden.has(key)}
                            onChange={() => toggleDraftColumn(key)}
                          />
                          {c.label}
                        </label>
                      );
                    })}
                </div>
                {gearExtra ? (
                  <div className="mt-2 border-t border-gray-200 pt-2" data-testid="parity-gear-extra">
                    {gearExtra}
                  </div>
                ) : null}
                <div className="mt-2 flex items-center justify-end gap-2 border-t border-gray-200 pt-2">
                  <button type="button" className="rounded-sm px-2 py-1 text-xs font-semibold text-gray-600 hover:bg-gray-100" onClick={resetGear}>Reset</button>
                  <button type="button" className="rounded-sm border border-gray-300 bg-white px-2 py-1 text-xs font-semibold text-gray-700 hover:bg-gray-50" onClick={cancelGear}>Cancel</button>
                  <button type="button" className="rounded-sm bg-[#1F2A44] px-2 py-1 text-xs font-semibold text-white hover:bg-[#172036]" onClick={applyGear}>Apply</button>
                </div>
              </div>,
              document.body,
            )
            : null}
          </div>
        </div>
      </div>)}

      {filterBar ? (
        <div className="border-b border-gray-200 px-2 py-1.5">{filterBar}</div>
      ) : null}

      <div className="min-w-0 max-w-full overflow-x-auto" style={scrollMaxHeight ? { maxHeight: scrollMaxHeight, overflowY: "auto" } : undefined} data-testid={scrollMaxHeight ? "parity-table-scrollbox" : undefined}>
      {/* CENTER-EVERYTHING LAW (owner ruling 2026-09-04) — text-align is inherited, so this is the
          one place that flips every header/column that doesn't declare its own alignment. A column
          with an explicit text-right/text-left in its own className (money columns, etc.) still
          wins on its own <td>/<th> — direct declarations beat inheritance regardless of source
          order, so deliberately right-aligned numeric columns are unaffected.
          ROUND 326.2 item 3 — tabular-nums on the table root: font-variant-numeric inherits, so every
          money / number cell aligns its digits even when its column key escapes PARITY_NUMERIC_KEY. */}
      <table
        className={`w-full ${columnLayout === "auto" ? "table-auto" : "table-fixed"} ${board ? "text-left" : "text-center"} tabular-nums`}
        style={{ fontSize: d.font, ...(board ? { fontSize: 12.5, fontFamily: "var(--ih-font)", color: "var(--ih-ink)" } : {}), ...(v3 ? { fontSize: 12, fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif", color: "#111827", lineHeight: "normal" } : {}), ...(minWidthPx ? { minWidth: Math.max(minWidthPx, proportionalMinTable) } : proportionalMinTable ? { minWidth: proportionalMinTable } : {}) }}
        data-table-appearance={appearance}
      >
        {/* GROUPED-WIDTH FIX (owner 2026-11-12, perfume desk: every column rendered 117px): under table-layout:fixed
            the browser sizes columns from the FIRST row. With columnGroups that row is the colSpan'd group band,
            whose cells carry no widths, so every column split evenly and the leaf <th> widths below were ignored.
            A <colgroup> carries the same per-column widths the leaf headers use, so auto-fit and drag-resize apply. */}
        {columnGroups && columnLayout !== "auto" ? (
          <colgroup data-testid="parity-table-colgroup">
            {renderExpanded ? <col style={{ width: 32 }} /> : null}
            {selectable ? <col style={{ width: TABLE_SELECT_COLUMN_PX }} /> : null}
            {visibleColumns.map((column) => {
              const w = widthFor(column);
              return <col key={String(column.key)} style={w ? { width: cssWidthFor(w, column) } : undefined} />;
            })}
            {rowActions ? <col style={{ width: rowActionsWidth }} /> : null}
          </colgroup>
        ) : null}
        <thead
          className={stickyHeader ? "sticky top-0 z-10" : ""}
          style={{ backgroundColor: resolvedHeaderBg, color: resolvedHeaderInk }}
          data-table-header="locked"
        >
          {columnGroups ? (
            <tr data-testid="parity-table-column-groups" style={{ height: 24 }}>
              {renderExpanded || selectable ? (
                <th
                  colSpan={(renderExpanded ? 1 : 0) + (selectable ? 1 : 0)}
                  style={{ backgroundColor: colors.tableGroupBandBg, borderBottom: `1px solid ${colors.tableColumnRule}`, ...(board ? { backgroundColor: "var(--ih-thead)", borderBottom: `1px solid ${effectiveRule}` } : {}) }}
                />
              ) : null}
              {(() => {
                const visibleKeys = visibleColumns.map((c) => String(c.key));
                const cells: Array<{ label: string; span: number; bg?: string; sublabel?: string }> = [];
                for (const key of visibleKeys) {
                  const owningGroup = columnGroups.find((g) => g.keys.includes(key));
                  const last = cells[cells.length - 1];
                  // Coalesce consecutive visible columns belonging to the SAME group into one cell;
                  // an ungrouped column always gets its own untinted cell. Reordering/hiding columns
                  // recomputes this every render (visibleColumns, not a static layout), so a column
                  // dragged out of its group's run just yields more, narrower band cells — never a
                  // stale colspan.
                  if (owningGroup && last && last.label === owningGroup.label) {
                    last.span += 1;
                  } else if (owningGroup) {
                    cells.push({ label: owningGroup.label, span: 1, bg: owningGroup.bg, sublabel: owningGroup.sublabel });
                  } else {
                    cells.push({ label: "", span: 1 });
                  }
                }
                return cells.map((cell, index) => (
                  <th
                    key={`${cell.label || "ungrouped"}-${index}`}
                    colSpan={cell.span}
                    className="text-center font-bold uppercase"
                    style={{
                      fontSize: 10,
                      fontWeight: 700,
                      letterSpacing: 0.9,
                      // DESIGN-CONTRACT: the group band row is one uniform --grp-bg shade (in the
                      // approved reference the per-group b-* classes on band cells are overridden by
                      // the more-specific `thead tr.grp th` rule). Per-group colour lives on BODY tds.
                      backgroundColor: colors.tableGroupBandBg,
                      color: colors.mutedText,
                      borderBottom: `1px solid ${colors.tableColumnRule}`,
                      ...(board ? { backgroundColor: "var(--ih-thead)", color: "var(--ih-muted)", borderBottom: `1px solid ${effectiveRule}`, fontWeight: 600, letterSpacing: "0.09em" } : {}),
                    }}
                  >
                    {cell.label}
                    {cell.sublabel ? (
                      <div data-testid="parity-group-sublabel" style={{ fontWeight: 400, letterSpacing: 0, textTransform: "none" }}>{cell.sublabel}</div>
                    ) : null}
                  </th>
                ));
              })()}
              {rowActions ? (
                <th
                  className="px-2"
                  style={{ width: rowActionsWidth, backgroundColor: colors.tableGroupBandBg, borderBottom: `1px solid ${colors.tableColumnRule}`, ...(board ? { backgroundColor: "var(--ih-thead)", borderBottom: `1px solid ${effectiveRule}` } : {}) }}
                />
              ) : null}
            </tr>
          ) : null}
          <tr style={{ height: v3 ? 28.5 : DENSITY[density].rowH }}>
            {renderExpanded ? <th className="w-8 px-2" style={{ backgroundColor: resolvedHeaderBg }} /> : null}
            {selectable ? (
              <th className="px-2" style={{ backgroundColor: resolvedHeaderBg, width: TABLE_SELECT_COLUMN_PX, ...(v3 ? V3_SELECT_TD : {}) }}>
                {/* UI CONTROL LAW — same hit-target wrap as the row checkbox. */}
                <span style={v3 ? V3_SELECT_HIT_HEAD : undefined} className={v3 ? MIN_HIT_TARGET_CLASS : selectHitClass}>
                  <input
                    type="checkbox"
                    className={TABLE_SELECT_CHECKBOX_CLASS}
                    aria-label="Select all on page"
                    checked={pageAllSelected}
                    onChange={togglePageAll}
                  />
                </span>
              </th>
            ) : null}
            {visibleColumns.map((column) => {
              const key = String(column.key);
              // AUTO-FIT — manual resize (colWidths) always wins once the user has dragged a
              // column; until then, size to the column's own content (autoFitWidths) instead of
              // silently truncating under table-fixed's own no-remeasure default. (U1: rendered as a share.)
              const w = widthFor(column);
              return (
                <th
                  key={key}
                  data-testid={column.testId}
                  data-col-width-px={w ?? undefined}
                  title={column.headerTitle}
                  // REORDER — draggable on the whole <th>, not a separate handle: the sort button
                  // (a click, no movement) and the resize grip (its own onMouseDown + stopPropagation)
                  // both already coexist fine with a draggable ancestor; a real drag gesture bubbles
                  // to dragstart here regardless of which child the pointer started on.
                  // V3 boards (docs/design/v3/*.dc.html): the column label is the <th>'s OWN text — no inner
                  // button box — so the cell itself carries the board's padding / colour / rule (measured by the
                  // parity reader 11-14: "Report" text on a 0-padding inline-flex button inside the th). The whole
                  // <th> is the sort control: click, Enter or Space.
                  {...(v3 && column.sortable !== false
                    ? {
                        role: "columnheader",
                        tabIndex: 0,
                        "aria-sort": sortKey === key ? (sortDirection === "asc" ? "ascending" : "descending") : "none",
                        onMouseDown: (e: React.MouseEvent) => { sortShiftRef.current = e.shiftKey; },
                        onClick: () => toggleSort(key),
                        onKeyDown: (e: { key: string; preventDefault(): void }) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleSort(key); } },
                      }
                    : {})}
                  draggable={enableColumnReorder}
                  onDragStart={enableColumnReorder ? () => setDragKey(key) : undefined}
                  onDragOver={
                    enableColumnReorder
                      ? (e) => {
                          e.preventDefault();
                          if (dragKey && dragKey !== key) setDragOverKey(key);
                        }
                      : undefined
                  }
                  onDragLeave={enableColumnReorder ? () => setDragOverKey((cur) => (cur === key ? null : cur)) : undefined}
                  onDrop={
                    enableColumnReorder
                      ? (e) => {
                          e.preventDefault();
                          if (dragKey) moveColumn(dragKey, key);
                          setDragKey(null);
                          setDragOverKey(null);
                        }
                      : undefined
                  }
                  onDragEnd={enableColumnReorder ? () => { setDragKey(null); setDragOverKey(null); } : undefined}
                  className={`relative whitespace-nowrap px-2 font-semibold uppercase ${
                    enableColumnReorder ? "cursor-grab active:cursor-grabbing" : ""
                  } ${dragOverKey === key ? "outline outline-2 -outline-offset-2" : ""} ${column.className ?? ""}`}
                  style={{
                    // ONE-HEIGHT LAW (owner ruling 2026-09-04, ORCH-measured): 30px everywhere a
                    // ParityTable header renders — was emergent from padding/line-height alone, so
                    // two live instances (Dispatch 30px, Load Costs 34px) silently drifted apart.
                    // wrapHeaders: inline style overrides whitespace-nowrap Tailwind class.
                    ...(wrapHeaders ? { whiteSpace: "normal", wordBreak: "break-word", verticalAlign: "bottom", minHeight: spacing.tableHeaderHeight, height: "auto", lineHeight: 1.15, paddingTop: 4, paddingBottom: 4 } : { height: spacing.tableHeaderHeight }),
                    // QBO-HEADER-OUTRANKS-ROW (owner ruling 2026-09-30) / D51: "the size of the text in
                    // the row headers should be a little bit larger than the text in the rows. FOR
                    // ALL." We shipped the inverse — header 11px sitting over a 12px body — so the
                    // column labels read as a footnote to their own data. QuickBooks sizes the
                    // header above the row. Take whichever is larger so a denser table cannot
                    // silently invert it again: ultra (11px body) lands 12, regular/compact
                    // (12px body) land 13.
                    fontSize: Math.max(typography.panelHeader ?? 11, d.font + 1),
                    fontWeight: headerWeight ?? 700,
                    letterSpacing: 0.3,
                    backgroundColor: dragOverKey === key ? colors.accentTint : resolvedHeaderBg,
                    color: resolvedHeaderInk,
                    // C-37 (Round 300 #3) — LINES FOR ROWS, NEVER FOR COLUMNS. Header cells carry
                    // horizontal rules only (top + bottom). No borderLeft/borderRight anywhere.
                    borderTop: `1px solid ${colors.tableColumnRule}`,
                    borderBottom: `1px solid ${colors.tableColumnRule}`,
                    // board: the boards' column label (.hd) and rules -- overrides the defaults above.
                    ...(board ? { ...BOARD_LABEL, fontWeight: headerWeight ?? BOARD_LABEL.fontWeight, borderTop: `1px solid ${effectiveRule}`, borderBottom: `1px solid ${effectiveRule}` } : {}),
                    ...(v3 ? { ...V3_TH, paddingLeft: v3CellPadX, paddingRight: v3CellPadX } : {}),
                    ...(w ? (columnLayout === "auto" ? { minWidth: w } : { width: cssWidthFor(w, column) }) : {}),
                    ...(dragOverKey === key ? { outlineColor: colors.navy } : {}),
                    // R9.3 board parity: thStyle spreads LAST — wins over every computed value above.
                    ...(thStyle ?? {}),
                    ...(key in stickyLeftPx
                      ? {
                          position: "sticky" as const,
                          left: stickyLeftPx[key],
                          zIndex: 3,
                          backgroundColor: dragOverKey === key ? colors.accentTint : resolvedHeaderBg,
                        }
                      : {}),
                  }}
                >
                  {v3 ? (
                    <>
                      {column.label}
                      {column.sortable !== false && (() => {
                        if (isSortControlled) return sortKey === key ? <span aria-hidden="true">{sortDirection === "asc" ? " ▲" : " ▼"}</span> : null;
                        const idx = internalSortKeys.findIndex((e) => e.key === key);
                        if (idx < 0) return null;
                        const badge = internalSortKeys.length > 1 ? String(idx + 1) : "";
                        return <span aria-hidden="true"> {badge}{internalSortKeys[idx]!.dir === "asc" ? "▲" : "▼"}</span>;
                      })()}
                    </>
                  ) : column.sortable !== false ? (
                    <button
                      type="button"
                      // GLOBAL-SORT / Cascade 2026-08-31: hit target must be the full <th> cell
                      // (DataTable already uses w-full). Label-only inline-flex left most of the
                      // header dead; enableColumnResize grip still owns the right w-2 edge.
                      // (CC-3 note: this SORT-01 fix landed via Cursor's own parallel branch first
                      // — per owner coordination, my own equivalent hunk was dropped in favor of
                      // this one rather than double-editing ParityTable's sort button.)
                      className={`inline-flex h-full w-full items-center gap-1 ${
                        /\btext-right\b/.test(column.className ?? "")
                          ? "justify-end"
                          : /\btext-left\b/.test(column.className ?? "") || board
                            ? "justify-start"
                            : "justify-center"
                      }`}
                      onMouseDown={(e) => { sortShiftRef.current = e.shiftKey; }}
                      onClick={() => toggleSort(key)}
                    >
                      {column.label}
                      {(() => {
                        if (isSortControlled) return sortKey === key ? (sortDirection === "asc" ? "▲" : "▼") : null;
                        const idx = internalSortKeys.findIndex((e) => e.key === key);
                        if (idx < 0) return null;
                        const badge = internalSortKeys.length > 1 ? String(idx + 1) : "";
                        return <>{badge}{internalSortKeys[idx]!.dir === "asc" ? "▲" : "▼"}</>;
                      })()}
                    </button>
                  ) : (
                    column.label
                  )}
                  {enableColumnResize ? (
                    // CUST-CHROME-03: discoverable QBO-style column grip — opaque slate strip +
                    // 8px hit target (was 4–6px near-transparent). Keyboard ←/→ still works.
                    <span
                      role="separator"
                      aria-orientation="vertical"
                      aria-label={`Resize ${column.label}`}
                      title={`Drag to resize ${column.label}`}
                      aria-valuenow={w ? Math.round(w) : undefined}
                      tabIndex={0}
                      data-testid="parity-table-col-resize"
                      onMouseDown={(e) => startResize(key, e)}
                      onTouchStart={(e) => startResizeTouch(key, e)}
                      onKeyDown={(e) => onResizeKey(key, e)}
                      onClick={(e: { stopPropagation(): void }) => e.stopPropagation()}
                      className="absolute right-0 top-0 flex h-full w-2 cursor-col-resize touch-none select-none items-center justify-center bg-[#E5E7EB]/90 hover:bg-[#E5E7EB] focus:bg-[#6B7280] focus:outline-hidden"
                    >
                      <span aria-hidden className="block h-3 w-px bg-[#F7F8FA]0" />
                    </span>
                  ) : null}
                </th>
              );
            })}
            {rowActions ? <th className="px-2" style={{ width: rowActionsWidth, backgroundColor: resolvedHeaderBg }} /> : null}
          </tr>
          {/* Per-column filter row — only rendered when at least one column has filterable set. */}
          {visibleColumns.some((c) => colFilterMode(c)) ? (
            <tr data-testid="parity-col-filter-row">
              {renderExpanded ? <th style={{ backgroundColor: resolvedHeaderBg, padding: "2px 4px", borderBottom: `1px solid ${colors.tableColumnRule}` }} /> : null}
              {selectable ? <th style={{ backgroundColor: resolvedHeaderBg, padding: "2px 4px", borderBottom: `1px solid ${colors.tableColumnRule}` }} /> : null}
              {visibleColumns.map((column) => {
                const fKey = String(column.key);
                const filterVal = colFilters[fKey] ?? "";
                const fMode = colFilterMode(column);
                if (!fMode) {
                  return <th key={fKey} style={{ backgroundColor: resolvedHeaderBg, padding: "2px 4px", borderBottom: `1px solid ${colors.tableColumnRule}` }} />;
                }
                const sharedStyle: React.CSSProperties = { fontSize: 10, width: "100%", border: "1px solid #E5E7EB", borderRadius: 2, padding: "1px 4px", background: "#fff", boxSizing: "border-box" as const };
                if (fMode === "picklist") {
                  const opts = Array.from(
                    new Set(
                      rows.map((r) => {
                        const col = columns.find((c) => String(c.key) === fKey);
                        const raw = col?.exportValue?.(r) ?? col?.sortValue?.(r) ?? (r as Record<string, unknown>)[fKey];
                        return raw == null ? "" : String(raw);
                      }).filter(Boolean),
                    ),
                  ).sort();
                  return (
                    <th key={fKey} style={{ backgroundColor: resolvedHeaderBg, padding: "2px 4px", borderBottom: `1px solid ${colors.tableColumnRule}` }}>
                      <select value={filterVal} onChange={(e) => updateColFilter(fKey, e.target.value)} style={sharedStyle} aria-label={`Filter ${column.label}`}>
                        <option value="">All</option>
                        {opts.map((o) => <option key={o} value={o}>{o}</option>)}
                      </select>
                    </th>
                  );
                }
                return (
                  <th key={fKey} style={{ backgroundColor: resolvedHeaderBg, padding: "2px 4px", borderBottom: `1px solid ${colors.tableColumnRule}` }}>
                    <input type="text" value={filterVal} onChange={(e) => updateColFilter(fKey, e.target.value)} placeholder="Filter…" style={sharedStyle} aria-label={`Filter ${column.label}`} />
                  </th>
                );
              })}
              {rowActions ? <th style={{ backgroundColor: resolvedHeaderBg, padding: "2px 4px", borderBottom: `1px solid ${colors.tableColumnRule}` }} /> : null}
            </tr>
          ) : null}
        </thead>
        <tbody>
          {loading ? (
            <tr>
              <td colSpan={colSpan} className="px-2 py-3 text-center text-section-header text-gray-500">
                Loading…
              </td>
            </tr>
          ) : pageRows.length === 0 ? (
            <tr>
              <td
                colSpan={colSpan}
                className={v3 ? undefined : "px-2 py-3 text-center text-section-header text-gray-500"}
                style={v3 ? {
                  paddingTop: 7, paddingBottom: 7, paddingLeft: v3CellPadX, paddingRight: v3CellPadX,
                  fontSize: 12, color: "#111827",
                  borderBottom: "1px solid #ECEEF2",
                  whiteSpace: "nowrap",
                  height: 30,
                  boxSizing: "border-box",
                } : undefined}
              >
                {emptyText}
              </td>
            </tr>
          ) : groupBy && groupedPageRows ? (
            // Phase A2 group bands: one full-width band <tr> above each group, rows in their
            // current order. Collapsed groups hide their rows (band stays visible).
            groupedPageRows.map((group) => {
              const isCollapsed = collapsedGroups.has(group.key);
              return (
                <Fragment key={`parity-group:${group.key}`}>
                  <tr
                    className={v3 ? undefined : "border-t border-gray-200 bg-gray-50"}
                    data-parity-group={group.key}
                    style={v3 ? { height: 30 } : undefined}
                  >
                    <td
                      colSpan={colSpan}
                      className={v3 ? undefined : "px-2 font-semibold text-gray-800"}
                      // v3: the boards' group band (CashFlow-Manual.dc.html): #F3F5F8 · 7px 12px · 700 11px uppercase ink.
                      style={v3 ? V3_BAND : { paddingTop: d.padY, paddingBottom: d.padY }}
                    >
                      {groupBy.collapsible ? (
                        <>
                          <button
                            type="button"
                            aria-label={isCollapsed ? `Expand group ${group.key}` : `Collapse group ${group.key}`}
                            aria-expanded={!isCollapsed}
                            className="text-gray-500 hover:text-gray-800"
                            style={{ marginRight: 6 }}
                            onClick={() => toggleGroupCollapsed(group.key)}
                          >
                            {isCollapsed ? "▸" : "▾"}
                          </button>
                          {groupBy.renderHeader(group.key, group.rows)}
                        </>
                      ) : groupBy.renderHeader(group.key, group.rows)}
                    </td>
                  </tr>
                  {isCollapsed ? null : group.rows.map((row, i) => renderDataRow(row, i))}
                </Fragment>
              );
            })
          ) : (
            pageRows.map((row, i) => renderDataRow(row, i))
          )}
        </tbody>
        {footerCells ? (
          <tfoot
            data-testid="parity-table-footer"
            data-c37-pinned-footer="true"
            className="sticky bottom-0 z-[5]"
          >
            <tr
              className={v3 ? "font-bold" : "border-t-2 border-[#1F2A44] font-semibold"}
              // Same shade as the group-band row (colors.tableGroupBandBg, --grp-bg) — a totals
              // row reads as its own "band" of the same visual language, not a plain data row.
              style={{ backgroundColor: colors.tableGroupBandBg, ...(board ? { backgroundColor: "var(--ih-thead)", borderTop: "2px solid var(--ih-border)" } : {}), ...(v3 ? { backgroundColor: "transparent" } : {}) }}
            >
              {renderExpanded ? <td className="w-8 px-2" /> : null}
              {selectable ? <td className="px-2" style={{ width: TABLE_SELECT_COLUMN_PX }} /> : null}
              {visibleColumns.map((column) => {
                const key = String(column.key);
                const entry = footerCells[key];
                const content = typeof entry === "function" ? entry(sortedRows) : entry;
                return (
                  <td
                    key={key}
                    data-testid={column.testId ? `${column.testId}-footer` : undefined}
                    // Same alignment class as this column's own body cells — money/right-aligned totals
                    // inherit C-37 tabular-nums + text-right without extra config.
                    className={v3 ? parityMergedCellClass(column) : `px-2 py-1.5 font-mono ${parityMergedCellClass(column)}`}
                    // Every .dc.html totals row: each <td> is 8px 12px · 700 12px Inter · #F7F8FA · 1px #DDE1E7 rule on top.
                    // The shorthand font (700 12px Inter) sets line-height normal and the cell carries no white-space (reader 11-16:
                    // Insurance / Accounting / TB total rows read 32px nowrap against the design's 31.5px).
                    style={v3 ? { padding: "8px 12px", fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif", fontSize: 12, fontWeight: 700, lineHeight: "normal", whiteSpace: "normal", backgroundColor: "#F7F8FA", borderTop: "1px solid #DDE1E7", color: "#111827" } : undefined}
                  >
                    {content ?? null}
                  </td>
                );
              })}
              {rowActions ? <td className="px-2" style={{ width: rowActionsWidth }} /> : null}
            </tr>
          </tfoot>
        ) : footer ? (
          <tfoot data-testid="parity-table-footer">
            <tr className="border-t-2 border-[#1F2A44] bg-[#F7F8FA] font-semibold">{footer}</tr>
          </tfoot>
        ) : null}
      </table>
      </div>

      {/* Advanced pager — hidePager (A3) suppresses the built-in chrome so an external pager can own the UI. */}
      {hidePager ? null : suppressPager ? null : (
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 px-2 py-1.5 text-section-header"
        style={{ color: colors.mutedText }}
      >
        <div className="flex items-center gap-2">
          <span>{total === 0 ? "0 of 0" : `${offset + 1}–${Math.min(offset + pageSize, total)} of ${total}`}</span>
          <label className="flex items-center gap-1">
            <span>Per page</span>
            <select
              className="h-6 rounded-sm border border-gray-300 px-1"
              value={pageSize}
              onChange={(e) => changePageSize(Number(e.target.value))}
            >
              {renderedPageSizeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {pageSizeOptionLabel(opt)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            className="h-6 rounded-sm border border-gray-300 px-1.5 disabled:opacity-40"
            onClick={() => changePage(1)}
            disabled={safePage <= 1}
          >
            «
          </button>
          <button
            type="button"
            className="h-6 rounded-sm border border-gray-300 px-1.5 disabled:opacity-40"
            onClick={() => changePage(Math.max(1, safePage - 1))}
            disabled={safePage <= 1}
          >
            ‹
          </button>
          {pageButtons.map((p) => (
            <button
              key={p}
              type="button"
              className={`h-6 min-w-6 rounded border px-1.5 ${
                p === safePage ? "text-white" : "border-gray-300 text-gray-700 hover:bg-gray-50"
              }`}
              style={p === safePage ? { backgroundColor: colors.navy, borderColor: colors.navy } : undefined}
              onClick={() => changePage(p)}
            >
              {p}
            </button>
          ))}
          <button
            type="button"
            className="h-6 rounded-sm border border-gray-300 px-1.5 disabled:opacity-40"
            onClick={() => changePage(Math.min(pageCount, safePage + 1))}
            disabled={safePage >= pageCount}
          >
            ›
          </button>
          <button
            type="button"
            className="h-6 rounded-sm border border-gray-300 px-1.5 disabled:opacity-40"
            onClick={() => changePage(pageCount)}
            disabled={safePage >= pageCount}
          >
            »
          </button>
          <span className="ml-1 flex items-center gap-1" data-parity-goto-page="1">
            Go to page
            <input
              className="h-6 w-12 rounded-sm border border-gray-300 px-1 text-center"
              value={pageInput}
              placeholder={String(safePage)}
              // ARIA-COMBOBOX-NO-NAME: the "Go to page"/"of N" text around this input is plain sibling
              // text, not linked via htmlFor/aria-labelledby — this backs 33+ list pages app-wide.
              aria-label="Go to page"
              onChange={(e) => setPageInput(e.target.value.replace(/[^0-9]/g, ""))}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  const n = Number(pageInput);
                  if (n >= 1 && n <= pageCount) changePage(n);
                  setPageInput("");
                }
              }}
            />
            of {pageCount}
          </span>
        </div>
      </div>
      )}
    </div>
  );
}
