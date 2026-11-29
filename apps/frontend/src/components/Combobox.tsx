import {
  Children,
  isValidElement,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
  type SelectHTMLAttributes,
} from "react";
import { createPortal } from "react-dom";
import { singleFrameLayoutClassName } from "../lib/single-frame-classname";
import { FILTER_CONTROL_SIZE_CLASS, FORM_FIELD_CONTROL_SIZE_CLASS } from "../design/tokens";

export type ComboboxOption = {
  value: string;
  label: string;
  sublabel?: string;
  disabled?: boolean;
};

type ComboboxProps = {
  options: ComboboxOption[];
  value: string | null;
  onChange: (value: string | null) => void;
  /**
   * Reference/FK pickers set this: editing the text of a COMMITTED selection clears it, so the visible
   * text and the committed id can never disagree. Filter comboboxes leave it off — see the input's
   * onChange for the measured reason.
   */
  clearCommittedOnEdit?: boolean;
  placeholder?: string;
  loading?: boolean;
  error?: string;
  disabled?: boolean;
  allowClear?: boolean;
  /** Text shown in the closed box for the committed option (default: its label). Search still reads the
   *  label — e.g. a 64px State cell shows "TX" while typing "Texas" still finds it (443.265-A). */
  displayLabel?: (option: ComboboxOption) => string;
  allowAddNew?: { label: string; onAdd: (query: string) => void };
  /**
   * SAF-F31 — server-side type-ahead. Pickers that fetch a capped page (limit 200) silently hide
   * everything past the cap: with 300 units, the 250th could not be selected at all and nothing told
   * the operator. When provided, this fires on every query change so the parent can refetch from the
   * server, and local filtering is skipped (the server already filtered — filtering again would drop
   * server matches whose label does not literally contain the typed text).
   * Optional and additive: every existing call site keeps its current client-side behaviour.
   */
  /**
   * BANK-FILTER-BLUR-01 — set this when the TYPED TEXT ITSELF IS THE VALUE (a list filter), not a
   * typeahead for a picker that commits an id. A picker discards its query on close so the next
   * open starts clean; a filter must not, because the query IS the filter. Measured defect: the
   * Banking register's "Filter by description" is a Combobox with onSearch={setDescriptionFilter}.
   * Typing "faro" narrowed the list, then clicking away ran closeListbox() → setQuery("") → the
   * onSearch effect → setDescriptionFilter("") and the whole register silently reverted — the
   * owner's report, "it shows faro on the filter but if i move from the filter the transactions go
   * back to the order they are in". Default false, so every existing picker behaves exactly as
   * before.
   */
  searchIsValue?: boolean;
  onSearch?: (query: string) => void;
  filterMode?: "contains" | "startsWith" | "fuzzy";
  /** Focus target for form validation (`[data-field="…"]`). */
  dataField?: string;
  /**
   * C1: `data-testid` for the text input. Additive. A call site that REPLACES a plain `<input
   * data-testid="…">` with this picker must be able to keep the exact id its existing tests and any
   * e2e selector already target — converting a control must never silently break a test's handle.
   */
  dataTestId?: string;
  /**
   * C1-A11Y: `id` for the text input. Additive, and the same precedent as `dataTestId` above but for a
   * STRONGER reason: `id` is what `<label htmlFor>` binds to. Without it every call site that renders
   * `<label htmlFor="x"> + <SelectCombobox id="x">` produces a label bound to NOTHING — the control is
   * unlabelled for screen readers, and `getByLabelText` cannot address it in tests (which is how this
   * was found: a DailyTasks picker test could not reach its own Assignee field).
   */
  id?: string;
  className?: string;
  /**
   * "md" (default) is FILTER_CONTROL_SIZE_CLASS (h-8.5, 34px) — the COLUMN LAW/FILTER LAW toolbar-filter
   * scale (matches TableSearch in a list-page toolbar row). "sm" is FORM_FIELD_CONTROL_SIZE_CLASS
   * (h-10, 40px) — for a picker embedded as a FORM field sitting on the same grid row as plain h-10
   * `<input>`s. Every existing call site defaults to "md" (zero behavior change);
   * a wizard/form call site opts into "sm" explicitly. See design/tokens.ts.
   */
  size?: "md" | "sm";
  /**
   * ARIA-COMBOBOX-NO-NAME: a compact filter toolbar (no visible `<label>` beside any of its
   * controls, e.g. Legal Matters' unit filter, Fleet HOS Board's unit filter) has no way to give
   * this input an accessible name at all — `placeholder` is not one (same defect class as the
   * DriversReferenceCatalogPage search-input fix: it disappears once the user types and most
   * screen readers do not announce it as a label). Optional and additive: a call site that already
   * wraps this in a real `<label>` (e.g. HosTrackerSection's "Driver" picker) needs neither this
   * nor `id` — the wrapping label already provides an accessible name via implicit association.
   */
  ariaLabel?: string;
  /**
   * SETL-F441 — optional truncation disclosure rendered INSIDE the open listbox only.
   * EntityPicker used to park CappedListNotice under the field label ("Customer") permanently —
   * "Showing the first 201. Type to search…" — which is wrong for dense forms. Cap honesty stays;
   * it only appears when the operator opens the picker.
   */
  listCapNotice?: ReactNode;
};

const MAX_VISIBLE_OPTIONS = 50;
const LISTBOX_MAX_HEIGHT = 256;

function scoreOption(label: string, query: string, filterMode: NonNullable<ComboboxProps["filterMode"]>) {
  const normalizedLabel = label.trim().toLowerCase();
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return 0;

  if (filterMode === "startsWith") {
    return normalizedLabel.startsWith(normalizedQuery) ? 0 : null;
  }
  if (filterMode === "fuzzy") {
    let score = 0;
    let position = 0;
    for (const character of normalizedQuery) {
      const nextPosition = normalizedLabel.indexOf(character, position);
      if (nextPosition === -1) return null;
      score += nextPosition === position ? 1 : 2;
      position = nextPosition + 1;
    }
    return score;
  }

  if (normalizedLabel.startsWith(normalizedQuery)) return 0;
  const containsAt = normalizedLabel.indexOf(normalizedQuery);
  if (containsAt >= 0) return 100 + containsAt;
  return null;
}

function measureListboxStyle(anchor: HTMLElement): CSSProperties {
  const rect = anchor.getBoundingClientRect();
  const gap = 4;
  const spaceBelow = window.innerHeight - rect.bottom - gap;
  const spaceAbove = rect.top - gap;
  const openUp = spaceBelow < 180 && spaceAbove > spaceBelow;
  const maxHeight = Math.min(LISTBOX_MAX_HEIGHT, Math.max(120, openUp ? spaceAbove : spaceBelow));
  const width = Math.max(rect.width, 200);

  // Two independent z-index tiers exist in this codebase: the ParityDrawer/Modal scale tops out at
  // z-[70] (see Modal.tsx), and a separate, higher slide-over tier used by full-record detail drawers
  // (e.g. LoadDetailDrawer's backdrop/panel) runs z-[200]/z-[210]. This portal's zIndex used to be 80 —
  // correctly above the first tier, but a full tier BELOW the second one, so any Combobox/ReferenceSelect
  // opened inside a z-[200]+ drawer (e.g. MultiStopEditor's "Pickup / appointment type" picker) rendered
  // its listbox with real, matching options — confirmed reachable and clickable in the accessibility
  // tree, with the underlying catalog fetch returning 200 — but the drawer's own opaque panel painted
  // over it, so the dropdown was invisible and unusable to an actual user. 220 sits above every explicit
  // z-index in the codebase (DatePicker / SaveDropdown at z-[1000]) so no known drawer/modal
  // or peer portaled picker can occlude it again.
  const LISTBOX_Z_INDEX = 1100;
  if (openUp) {
    return {
      position: "fixed",
      left: rect.left,
      width,
      bottom: window.innerHeight - rect.top + gap,
      maxHeight,
      zIndex: LISTBOX_Z_INDEX,
    };
  }
  return {
    position: "fixed",
    left: rect.left,
    width,
    top: rect.bottom + gap,
    maxHeight,
    zIndex: LISTBOX_Z_INDEX,
  };
}

export function Combobox({
  options,
  value,
  onChange,
  clearCommittedOnEdit = false,
  placeholder = "Select...",
  loading = false,
  error,
  disabled = false,
  allowClear = false,
  displayLabel,
  allowAddNew,
  filterMode = "contains",
  dataField,
  dataTestId,
  id,
  className,
  onSearch,
  searchIsValue = false,
  ariaLabel,
  size = "md",
  listCapNotice,
}: ComboboxProps) {
  const controlSizeClass = size === "sm" ? FORM_FIELD_CONTROL_SIZE_CLASS : FILTER_CONTROL_SIZE_CLASS;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);
  const [listboxStyle, setListboxStyle] = useState<CSSProperties>({});
  const containerRef = useRef<HTMLDivElement | null>(null);
  const listboxRef = useRef<HTMLDivElement | null>(null);
  const listboxId = useMemo(() => `combobox-list-${Math.random().toString(36).slice(2, 10)}`, []);

  // FE-COMBOBOX-STALE-LABEL: a valid commit can still render blank. SAF-F31 (below) resets the
  // search query on close, which re-triggers an unfiltered/capped/alphabetically-sorted parent
  // refetch (e.g. BookLoadCustomerSection's 500-row cap over 1,223+ USMCA customers) -- a
  // late-alphabet selection like "Watco Supply Chain Services LLC DBA Watco Logistics" can fall
  // outside that recap and vanish from `options`, even though the committed `value` (the FK) is
  // still correct. Verified live on the human-sequence-replay build (docs/lockdown/Coders-Faro/
  // CC-1/CC-1-HUMAN-SEQUENCE-REPLAY.txt, load 13512): customer_id stayed the right uuid the whole
  // time, only the visible label blanked. Cache the option captured AT the moment of commit and
  // fall back to it only when its own value still matches the current committed `value`, so a
  // stale cache never survives an external clear/change.
  const [committedOption, setCommittedOption] = useState<ComboboxOption | null>(null);
  const selectedOption = useMemo(() => {
    const fromOptions = options.find((option) => option.value === value) ?? null;
    if (fromOptions) return fromOptions;
    if (committedOption && committedOption.value === value) return committedOption;
    return null;
  }, [options, value, committedOption]);
  // Edit/hydrate paths set `value` without going through commitSelection — sync the label cache
  // whenever options (including a parent-seeded committed row) contain the current FK.
  useEffect(() => {
    if (value == null || value === "") {
      setCommittedOption(null);
      return;
    }
    const fromOptions = options.find((option) => option.value === value) ?? null;
    if (fromOptions) setCommittedOption(fromOptions);
  }, [options, value]);
  // WIZ-46 D1: focusing a picker must NOT blank the committed selection. The old rule
  // (`open ? query : label`) showed an empty box the instant the listbox opened — the operator
  // saw "NCC Logistics" vanish to the placeholder on click, read it as the value being lost, and
  // the field ended invalid. Keep the committed label visible whenever the user has not typed
  // (query empty); switch to the typed query only once there is one. onFocus selects the label so
  // the first keystroke cleanly replaces it (see below) — the FK is only dropped on real edit via
  // clearCommittedOnEdit, never on focus.
  // BANK-FILTER-BLUR-01: for a filter the typed text survives close, so it must stay VISIBLE too —
  // a filter that is still applied but shows an empty box is the same lie in the other direction.
  const displayValue =
    (open || searchIsValue) && query.length > 0
      ? query
      : selectedOption
        ? (displayLabel ? displayLabel(selectedOption) : selectedOption.label)
        : "";

  // SAF-F31: tell the parent what was typed so it can refetch server-side. Effect (not inline in the
  // input handler) so a programmatic query reset also reaches the parent and cannot leave the picker
  // showing results for a term the box no longer contains.
  useEffect(() => {
    if (!onSearch) return;
    onSearch(query);
  }, [onSearch, query]);

  const filteredOptions = useMemo(() => {
    const sourceOptions = options.filter((option) => !option.disabled);
    // When the server did the filtering, do not filter OR re-cap — FE-COMBOBOX-50-DISPLAY-CAP:
    // ACCT-F209 returned the full roster from the API, then this slice hid everyone past 50 with
    // no notice (DriverPicker browse: 51 rows = 50 drivers + Create). Server owns the page size.
    if (onSearch) return sourceOptions;
    if (!query.trim()) {
      return sourceOptions.slice(0, MAX_VISIBLE_OPTIONS);
    }
    return sourceOptions
      .map((option) => ({
        option,
        score: scoreOption(option.label, query, filterMode),
      }))
      .filter((entry): entry is { option: ComboboxOption; score: number } => entry.score !== null)
      .sort((a, b) => {
        if (a.score !== b.score) return a.score - b.score;
        return a.option.label.localeCompare(b.option.label);
      })
      .map((entry) => entry.option)
      .slice(0, MAX_VISIBLE_OPTIONS);
  }, [filterMode, onSearch, options, query]);

  // Local (non-server) browse still caps for scroll perf — tell the operator instead of silent hide.
  const localBrowseTruncated = useMemo(() => {
    if (onSearch) return false;
    const enabledCount = options.filter((option) => !option.disabled).length;
    return enabledCount > MAX_VISIBLE_OPTIONS;
  }, [onSearch, options]);

  // QB-STD-1/2: "+ Add new" is always the FIRST row when allowAddNew is configured — visible
  // the moment the dropdown opens, before any keystroke. No typed-query gate.
  const showAddNew = Boolean(allowAddNew);

  // Add row label: generic when no query; includes typed name when the user is creating a new one.
  const hasExactMatch = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    if (!normalizedQuery) return false;
    return options.some((option) => option.label.trim().toLowerCase() === normalizedQuery);
  }, [options, query]);

  const addRowLabel = allowAddNew
    ? query.trim() && !hasExactMatch
      ? `${allowAddNew.label} "${query.trim()}"`
      : allowAddNew.label
    : "";

  // Layout: add row is index 0 (when showAddNew), filtered options are 1..n.
  // totalRows drives ArrowUp/ArrowDown wrap-around.
  const totalRowCount = filteredOptions.length + (showAddNew ? 1 : 0);

  useLayoutEffect(() => {
    if (!open || !containerRef.current) return;
    setListboxStyle(measureListboxStyle(containerRef.current));
  }, [open, filteredOptions.length, loading, showAddNew]);

  useEffect(() => {
    if (!open) return;
    function reposition() {
      if (!containerRef.current) return;
      setListboxStyle(measureListboxStyle(containerRef.current));
    }
    // A fixed-position portal does not follow an anchor moved by a drawer/modal CSS transform.
    // Neither ResizeObserver nor scroll/resize fires for that motion. Re-measure through the opening
    // animation, then once more on transitionend, so a picker opened while a drawer is sliding in
    // cannot remain painted at its pre-transition coordinates.
    let animationFrame = 0;
    let remainingOpeningFrames = 30;
    function followOpeningTransition() {
      reposition();
      remainingOpeningFrames -= 1;
      if (remainingOpeningFrames > 0) animationFrame = window.requestAnimationFrame(followOpeningTransition);
    }
    animationFrame = window.requestAnimationFrame(followOpeningTransition);
    window.addEventListener("resize", reposition);
    // Capture: ParityTable and other overflow-x-auto ancestors scroll without bubbling.
    document.addEventListener("scroll", reposition, true);
    document.addEventListener("transitionend", reposition, true);
    return () => {
      window.cancelAnimationFrame(animationFrame);
      window.removeEventListener("resize", reposition);
      document.removeEventListener("scroll", reposition, true);
      document.removeEventListener("transitionend", reposition, true);
    };
  }, [open]);

  function closeListbox() {
    setOpen(false);
    // BANK-FILTER-BLUR-01: a picker clears its query on close so the next open starts clean and the
    // parent refetches unfiltered (FE-COMBOBOX-STALE-LABEL above). A FILTER must keep it — clearing
    // it fires onSearch("") and silently drops the filter the operator just set.
    if (!searchIsValue) setQuery("");
    setActiveIndex(-1);
  }

  useEffect(() => {
    function onDocumentClick(event: MouseEvent) {
      const target = event.target as Node | null;
      if (!target) return;
      if (containerRef.current?.contains(target)) return;
      if (listboxRef.current?.contains(target)) return;
      closeListbox();
    }
    document.addEventListener("mousedown", onDocumentClick);
    return () => document.removeEventListener("mousedown", onDocumentClick);
  }, []);

  function handleInputBlur() {
    // Tab/click to another control must dismiss the portal listbox — mousedown-only left Payment Terms
    // (and every other Combobox) open until a row was picked. Defer so list option mousedown can commit.
    window.setTimeout(() => {
      const active = document.activeElement;
      if (containerRef.current?.contains(active)) return;
      if (listboxRef.current?.contains(active)) return;
      closeListbox();
    }, 0);
  }

  // Single-open coordinator (app-wide): only one Combobox stays open at a time. When this one
  // opens it broadcasts its id; every other currently-open Combobox (which has a live listener
  // while open) hears it and closes. Complements the outside-click/Escape handlers above.
  useEffect(() => {
    if (!open) return;
    function onOtherOpen(event: Event) {
      const openedId = (event as CustomEvent<string>).detail;
      if (openedId !== listboxId) {
        closeListbox();
      }
    }
    window.addEventListener("ih35:combobox-open", onOtherOpen);
    window.dispatchEvent(new CustomEvent("ih35:combobox-open", { detail: listboxId }));
    return () => window.removeEventListener("ih35:combobox-open", onOtherOpen);
  }, [open, listboxId]);

  useEffect(() => {
    if (!open) {
      setActiveIndex(-1);
      return;
    }
    // Start on the add row (index 0) when present (QB-STD-7: reachable as row 0); otherwise on the
    // first option, or -1 when neither is present.
    setActiveIndex(showAddNew ? 0 : filteredOptions.length > 0 ? 0 : -1);
  }, [showAddNew, filteredOptions.length, open]);

  function commitSelection(nextValue: string | null, option?: ComboboxOption | null) {
    setCommittedOption(option ?? null);
    onChange(nextValue);
    closeListbox();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (disabled) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      if (totalRowCount === 0) return;
      setActiveIndex((current) => (current + 1) % totalRowCount);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      if (totalRowCount === 0) return;
      setActiveIndex((current) => (current <= 0 ? totalRowCount - 1 : current - 1));
      return;
    }
    if (event.key === "Enter") {
      if (!open) return;
      event.preventDefault();
      if (activeIndex < 0) return;
      // Add row is index 0 when showAddNew; options are at 1..n.
      if (showAddNew && activeIndex === 0) {
        allowAddNew!.onAdd(query.trim());
        closeListbox();
        return;
      }
      const optionIndex = showAddNew ? activeIndex - 1 : activeIndex;
      if (optionIndex >= 0 && optionIndex < filteredOptions.length) {
        const chosen = filteredOptions[optionIndex] ?? null;
        commitSelection(chosen?.value ?? null, chosen);
      }
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeListbox();
    }
    if (event.key === "Tab" && open) {
      // BUS-HARD-WAKE-COMBOBOX-TAB-F5: handleKeyDown had no Tab case. VERIFIED before writing
      // this: handleInputBlur (above) ALREADY closes the listbox on Tab -- it runs on every blur,
      // deferred one tick (`window.setTimeout(..., 0)`) so a listbox-option mousedown can still
      // commit first. Combobox.test.tsx's new Tab case (added to the existing "Combobox
      // dismissal" describe block) passes identically with this handler present or removed --
      // it does not discriminate a real regression here, so the originally-reported "portal
      // option buttons can trap keyboard" was very likely already prevented by that blur path,
      // not a live, reproduced trap. This handler is a real but narrower improvement: it closes
      // SYNCHRONOUSLY on keydown instead of one tick later on blur, so `aria-expanded` cannot
      // read stale-true for even a frame after Tab. No preventDefault -- the browser still
      // advances focus to the next tabbable element exactly as it would with no listbox at all.
      closeListbox();
    }
  }

  const listbox =
    open && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={listboxRef}
            id={listboxId}
            role="listbox"
            data-combobox-listbox="portal"
            style={listboxStyle}
            className="overflow-auto rounded-sm border border-gray-200 bg-white shadow-md"
          >
            {loading ? (
              <div className="flex items-center gap-2 px-2 py-1.5 text-xs text-gray-600">
                <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-gray-300 border-t-gray-500" />
                Loading...
              </div>
            ) : null}
            {/* QB-STD-1: add row is FIRST — always visible before any typing. */}
            {!loading && showAddNew && allowAddNew ? (
              <button
                type="button"
                role="option"
                aria-selected={activeIndex === 0}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  allowAddNew.onAdd(query.trim());
                  closeListbox();
                }}
                onMouseEnter={() => setActiveIndex(0)}
                className={`w-full border-b border-gray-100 px-2 py-1.5 text-left text-xs font-medium ${
                  activeIndex === 0 ? "bg-[#F7F8FA] text-[#1F2A44]" : "text-[#4B5563] hover:bg-gray-50"
                }`}
              >
                {addRowLabel}
              </button>
            ) : null}
            {!loading && filteredOptions.length === 0 && !showAddNew ? (
              <div className="px-2 py-1.5 text-xs text-gray-500">No matches</div>
            ) : null}
            {!loading && listCapNotice ? (
              <div className="border-b border-[#E5E7EB] bg-[#F7F8FA] px-2 py-1.5" data-testid="combobox-list-cap-notice">
                {listCapNotice}
              </div>
            ) : null}
            {!loading && !listCapNotice && localBrowseTruncated ? (
              <div
                className="border-b border-[#E5E7EB] bg-[#F7F8FA] px-2 py-1.5 text-section-header text-[#4B5563]"
                data-testid="combobox-truncated-notice"
              >
                Showing first {MAX_VISIBLE_OPTIONS} — type to search the rest
              </div>
            ) : null}
            {!loading &&
              filteredOptions.map((option, index) => {
                // Options are at listbox indices 1..n when the add row occupies index 0.
                const listIndex = showAddNew ? index + 1 : index;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="option"
                    data-value={option.value}
                    aria-selected={value === option.value}
                    // Commit on CLICK (not mouseDown) so touch taps, automation, and assistive
                    // interactions all select — mouseDown-only left the field empty on touch/click-only
                    // input (the load-cancel reason couldn't be picked). mouseDown still preventDefaults to
                    // keep the input focused so the dropdown doesn't blur-close before the click lands.
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => commitSelection(option.value, option)}
                    onMouseEnter={() => setActiveIndex(listIndex)}
                    className={`w-full px-2 py-1.5 text-left text-xs ${
                      activeIndex === listIndex ? "bg-[#F7F8FA] text-[#1F2A44]" : "text-gray-800 hover:bg-gray-50"
                    }`}
                  >
                    <div>{option.label}</div>
                    {option.sublabel ? <div className="text-section-header text-gray-500">{option.sublabel}</div> : null}
                  </button>
                );
              })}
          </div>,
          document.body,
        )
      : null;

  const formFieldChrome = size === "sm";

  return (
    <div ref={containerRef} className={`relative w-full min-w-0 ${className ?? ""}`}>
      <div
        // FILTER LAW (COLUMN LAW 2026-09-01) — this is the ONE place the app's canonical filter/
        // combobox control height+font live; TableSearch.tsx now shares the same constant so a
        // filter and the search box sitting next to it in the same toolbar row never drift apart.
        // IH35-347-A: form (size=sm) paints the SAME h-10 (40px, owner design law rule 2) bordered box as all other form primitives.
        className={`flex w-full min-w-0 items-center gap-1 ${
          formFieldChrome
            ? ""
            : `rounded border bg-[var(--surface-unselected)] px-2 ${controlSizeClass}`
        } ${
          disabled
            ? "cursor-not-allowed border-gray-200 bg-gray-100 text-gray-400"
            : error
            ? "border-red-400 focus-within:border-red-500 focus-within:ring-2 focus-within:ring-red-200"
            : formFieldChrome
            ? ""
            : "border-gray-300 focus-within:border-[#E5E7EB] focus-within:ring-2 focus-within:ring-[#9CA3AF]"
        }`}
      >
        {/* Row 241 (live 11-03): a flex-item <input> defaults to min-width:auto = its intrinsic ~20ch (~142px), so in a
            68px Manual JE cell the Account picker drew 142px wide over the Debit field. Both input branches carry
            min-w-0 so the trigger is width:100% of its cell; the popover is sized separately (max(trigger, 200px)). */}
        <input
          type="text"
          data-field={dataField}
          data-testid={dataTestId}
          data-selected-value={value ?? ""}
          value={displayValue}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
            // ★ For REFERENCE pickers, typing over a COMMITTED selection invalidates it. Without this, the
            // input showed the edited text while the parent still held the OLD id: Book Load let a
            // dispatcher pick "LIVE TEST CUSTOMER LLC", type over it, see "LIVE TEST CUSTOMER LLCXYZ" — a
            // customer that does not exist — and book the load against the ORIGINAL customer's FK. Verified
            // live before the fix: after typing, `input[name="customer_id"]` still held 61111111-…
            // Re-selecting commits again via commitSelection, so the only state this drops is the stale one.
            //
            // ★ WHY THIS IS OPT-IN AND NOT THE DEFAULT — I tried it as the default first and MEASURED a
            // regression: the full FE suite went 58 red files → 59 (+5 tests), all in
            // drivers-reference-catalog, which uses this Combobox as a plain ARCHIVE FILTER. Clearing a
            // filter's committed value on edit is wrong; clearing a foreign key's is right. So the flag
            // lives here and `ReferenceSelect` (the FK/reference picker, 96 call sites) turns it on, while
            // the 13 raw-Combobox filter sites keep the old behaviour. Same invariant, correct layer.
            if (clearCommittedOnEdit && value !== null && value !== "") onChange(null);
          }}
          onFocus={(event) => {
            if (!disabled) {
              if (!open) {
                // WIZ-46 D1: select committed label so the first keystroke replaces it rather than
                // appending. setQuery("") is intentionally absent — it would reset an already-typed
                // query if onFocus re-fires mid-input (SAF-B29 / MOD-04: accumulated query lost).
                // closeListbox() already calls setQuery("") on close, so the next open always starts
                // from a clean slate without needing a redundant reset here.
                //
                // SAF-B29 / RAF-GUARD: capture the value at focus time and only select if it
                // hasn't changed. In jsdom/userEvent the rAF fires mid-type (after the first
                // character's act() flush), which would select that char and let the next char
                // replace it instead of appending. Skipping when the value changed preserves
                // accumulated typing while still replacing the committed label on a fresh open.
                const el = event.currentTarget;
                const valueAtFocus = el.value;
                requestAnimationFrame(() => {
                  if (document.activeElement === el && el.value === valueAtFocus) el.select();
                });
              }
              setOpen(true);
            }
          }}
          onBlur={handleInputBlur}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          disabled={disabled}
          id={id}
          aria-label={ariaLabel}
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-invalid={Boolean(error)}
          className={
            formFieldChrome
              ? `h-10 w-full min-w-0 rounded-sm border px-2 text-xs outline-hidden placeholder:text-gray-400 disabled:cursor-not-allowed ${
                  disabled
                    ? "border-gray-200 bg-gray-100 text-gray-400"
                    : error
                      ? "border-red-400 bg-white"
                      : "border-gray-300 bg-white"
                }`
              : "h-full min-h-0 w-full min-w-0 bg-transparent text-xs outline-hidden placeholder:text-gray-400 disabled:cursor-not-allowed"
          }
        />
        {allowClear && value ? (
          <button
            type="button"
            onClick={() => commitSelection(null)}
            disabled={disabled}
            aria-label="Clear selection"
            className="rounded-sm px-1 text-gray-500 hover:bg-gray-100 disabled:hover:bg-transparent"
          >
            ×
          </button>
        ) : null}
      </div>
      {error ? <p className="mt-1 text-section-header text-red-600">{error}</p> : null}
      {listbox}
    </div>
  );
}

// K2 (GO-23 Wave 4, 2026-09-02): SimpleCombobox was components/shared/Combobox.tsx, a thin
// friendlier-prop-shape adapter (allowAddNew as a boolean + separate onAddNew callback, instead of
// the base Combobox's single {label,onAdd} object) that already delegated to the Combobox above --
// it was never actually "trapping" (outside-click dismiss always ran through the engine here).
// Relocated into this file per the owner's K2 ruling (KEEP components/Combobox.tsx; retire the
// three adapters) so every importer converges on ONE module. Logic is verbatim unchanged.
export type SimpleComboboxOption = {
  value: string;
  label: string;
};

type SimpleComboboxProps = {
  options: SimpleComboboxOption[];
  value: string | null | undefined;
  onChange: (value: string | null) => void;
  placeholder?: string;
  allowAddNew?: boolean;
  onAddNew?: (typedText: string) => void;
  disabled?: boolean;
  required?: boolean;
  className?: string;
  /** Engine loading spinner. FuelPlannerHome passes loading=; omitting it is SPA TS2322. */
  loading?: boolean;
  /** SAF-F31 — pass-through for server-side type-ahead (see Combobox above). */
  onSearch?: (query: string) => void;
  /** C1-A11Y — forwarded to the input so `<label htmlFor>` actually binds. See Combobox above. */
  id?: string;
  ariaLabel?: string;
  dataTestId?: string;
  /** Forwarded to Combobox `size`: "sm" = FORM_FIELD_CONTROL_SIZE_CLASS (40px form field), default "md" = 34px filter. */
  size?: "md" | "sm";
};

export function SimpleCombobox({
  options,
  value,
  onChange,
  placeholder,
  allowAddNew = false,
  onAddNew,
  disabled = false,
  className,
  onSearch,
  id,
  loading,
  ariaLabel,
  dataTestId,
  size,
}: SimpleComboboxProps) {
  const mapped: ComboboxOption[] = options.map((option) => ({
    value: option.value,
    label: option.label,
  }));

  return (
    <Combobox
      options={mapped}
      value={value ?? null}
      onChange={onChange}
      placeholder={placeholder}
      disabled={disabled}
      className={className}
      onSearch={onSearch}
      id={id}
      loading={loading}
      ariaLabel={ariaLabel}
      dataTestId={dataTestId}
      size={size}
      allowAddNew={
        allowAddNew && onAddNew
          ? {
              label: "+ Add new",
              onAdd: onAddNew,
            }
          : undefined
      }
    />
  );
}

// K2 (GO-23 Wave 4, 2026-09-02): SelectCombobox was components/shared/SelectCombobox.tsx, a
// native-<select>-drop-in adapter (children-based <option>/<optgroup> API) that already delegated
// through SimpleCombobox above to this file's own Combobox engine -- relocated per the owner's K2
// ruling (KEEP components/Combobox.tsx; retire the three adapters) so every importer converges on
// ONE module. Logic is verbatim unchanged; JSX below calls SimpleCombobox explicitly (not the bare
// Combobox engine -- different, incompatible prop shape) exactly as the original did via its own
// `import { SimpleCombobox as Combobox } from "../Combobox"` aliasing.
type SelectComboboxProps = Omit<SelectHTMLAttributes<HTMLSelectElement>, "onChange" | "value" | "defaultValue" | "size"> & {
  value?: string | number | readonly string[];
  defaultValue?: string | number | readonly string[];
  onChange?: (event: ChangeEvent<HTMLSelectElement>) => void;
  children?: ReactNode;
  // SelectHTMLAttributes does not itself declare data-testid (it is a JSX-level allowance, not a
  // typed HTML attribute) -- declared explicitly so it can be captured and forwarded below.
  "data-testid"?: string;
  /**
   * ROWS 196/204/226 (D018/D028/D050): a SelectCombobox used as a FORM field could never reach the 40px
   * field height — it had no size prop, so it always painted the 34px FILTER box no matter what `h-10`
   * the caller put on the outer wrapper. "sm" = FORM_FIELD_CONTROL_SIZE_CLASS (40px, owner design law
   * rule 2); default "md" keeps every filter-bar call site unchanged.
   */
  size?: "md" | "sm";
};

type SelectComboboxOptionRow = {
  value: string;
  label: string;
  disabled?: boolean;
};

function normalizeSelectComboboxValue(
  value: SelectComboboxProps["value"] | SelectComboboxProps["defaultValue"],
): string | null {
  if (value == null) return null;
  if (Array.isArray(value)) return String(value[0] ?? "");
  return String(value);
}

function flattenSelectComboboxOptions(children: ReactNode): SelectComboboxOptionRow[] {
  const out: SelectComboboxOptionRow[] = [];
  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return;
    // React 19 types ReactElement.props as `unknown`; narrow to the option/optgroup shape we read.
    const props = child.props as { value?: unknown; children?: ReactNode; disabled?: boolean };
    if (child.type === "option") {
      const val = props.value == null ? "" : String(props.value);
      const raw = props.children;
      const label = typeof raw === "string" ? raw : Array.isArray(raw) ? raw.join(" ") : String(raw ?? "");
      out.push({ value: val, label, disabled: Boolean(props.disabled) });
      return;
    }
    if (child.type === "optgroup") {
      out.push(...flattenSelectComboboxOptions(props.children));
    }
  });
  return out;
}

// CLS-BOX-IN-BOX — SelectCombobox is an adapter around the canonical Combobox, whose input shell
// already owns its border, background, rounding, focus ring, and shadow. Most call sites predate the
// adapter and still pass native-<select> chrome in className. Applying those tokens to Combobox's
// OUTER positioning wrapper draws a second box around the real control (especially obvious inside
// right drawers such as Lists > Accounting > Detail Type). Keep layout/spacing/typography hooks, but
// discard frame chrome at this one shared boundary so every module gets one control frame.
//
// FLT-01-COMBOBOX-SWEEP-ARIA-TESTID-GAP: this adapter's own Props type is `Omit<SelectHTMLAttributes,
// ...>`, which lets TypeScript accept `aria-label` / `data-testid` on a call site silently -- but the
// destructuring below never captured either one, so both were dropped without a type error. A raw
// <select aria-label="…" data-testid="…"> converted to <SelectCombobox aria-label="…"
// data-testid="…"> compiled clean and looked identical in a diff, but lost its accessible name and
// its test hook. Now explicitly captured and forwarded to Combobox's own `ariaLabel`/`dataTestId`
// props (which already existed and already render real `aria-label`/`data-testid` DOM attributes).
export function SelectCombobox({
  value,
  defaultValue,
  onChange,
  children,
  disabled,
  required,
  className,
  name,
  id,
  onBlur,
  "aria-label": ariaLabel,
  "data-testid": dataTestId,
  size,
}: SelectComboboxProps) {
  const controlled = value !== undefined;
  const [internalValue, setInternalValue] = useState<string | null>(() => normalizeSelectComboboxValue(defaultValue));
  const options = useMemo(() => flattenSelectComboboxOptions(children), [children]);
  const selected = controlled ? normalizeSelectComboboxValue(value) : internalValue;
  // A native <select> treats `<option value="">Select X…</option>` as its placeholder row whether or not it
  // is disabled — SelectCombobox exists to be a drop-in for exactly that markup. Requiring `disabled` meant
  // the authored label was silently DROPPED and the generic "Select..." rendered instead, on 80 such options
  // across 47 files. Prefer a disabled empty option (the explicit form), then fall back to any empty-value
  // option, then the generic default.
  const placeholder =
    options.find((opt) => opt.disabled && opt.value === "")?.label ||
    options.find((opt) => opt.value === "")?.label ||
    "Select...";
  const layoutClassName = singleFrameLayoutClassName(className);

  return (
    <div
      onBlur={() => {
        if (!onBlur) return;
        onBlur({
          target: { value: selected ?? "", name: name ?? "", id: id ?? "" },
          currentTarget: { value: selected ?? "", name: name ?? "", id: id ?? "" },
        } as unknown as FocusEvent<HTMLSelectElement>);
      }}
    >
      <SimpleCombobox
        id={id}
        ariaLabel={ariaLabel}
        dataTestId={dataTestId}
        size={size}
        options={options
          .filter((opt) => !opt.disabled)
          .map((opt) => ({
            value: opt.value,
            label: opt.label,
          }))}
        value={selected}
        onChange={(nextValue) => {
          if (!controlled) setInternalValue(nextValue);
          if (!onChange) return;
          onChange({
            target: {
              value: nextValue ?? "",
              name: name ?? "",
              id: id ?? "",
              required: Boolean(required),
              disabled: Boolean(disabled),
            },
            currentTarget: {
              value: nextValue ?? "",
              name: name ?? "",
              id: id ?? "",
              required: Boolean(required),
              disabled: Boolean(disabled),
            },
          } as unknown as ChangeEvent<HTMLSelectElement>);
        }}
        placeholder={placeholder}
        disabled={disabled}
        required={required}
        className={layoutClassName}
      />
    </div>
  );
}
