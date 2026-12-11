/**
 * GUARD: ParityTable multi-column sort + per-column filter (CC-1 ROUND 103.2).
 * Spec: sort country asc then name asc on 4 rows gives the exact order;
 *       filter "Mexico" leaves only Mexico rows; reload keeps both (localStorage).
 */
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it, beforeEach } from "vitest";
import { ParityTable, type ParityColumn } from "./ParityTable";

type Row = { id: string; country: string; name: string };
const columns: Array<ParityColumn<Row>> = [
  { key: "country", label: "Country", sortable: true, filterable: "picklist", exportValue: (r) => r.country },
  { key: "name", label: "Company", sortable: true, filterable: true },
];
const rows: Row[] = [
  { id: "1", country: "USA",    name: "Zephyr" },
  { id: "2", country: "Mexico", name: "Alfa" },
  { id: "3", country: "Mexico", name: "Zeta" },
  { id: "4", country: "USA",    name: "Alpha" },
];
const KEY = (r: Row) => r.id;
const STORAGE_KEY = "test-multi-sort-v1";

beforeEach(() => {
  // Clear any stale persisted state between tests.
  localStorage.removeItem(`paritytable:${STORAGE_KEY}`);
});

describe("ParityTable multi-column sort", () => {
  it("sorts by country asc then name asc on Shift+click and produces exact order", () => {
    render(<ParityTable<Row> columns={columns} rows={rows} rowKey={KEY} storageKey={STORAGE_KEY} />);

    // Click Country header → primary sort asc.
    fireEvent.click(screen.getByText("Country"));
    // Shift+click Company header → secondary sort asc.
    // onMouseDown captures shiftKey; onClick fires toggleSort; both are needed.
    fireEvent.mouseDown(screen.getByText("Company"), { shiftKey: true });
    fireEvent.click(screen.getByText("Company"), { shiftKey: true });

    // All 4 rows should appear. Order: Mexico/Alfa, Mexico/Zeta, USA/Alpha, USA/Zephyr.
    const cells = screen.getAllByRole("cell");
    const countryCells = cells.filter((_, i) => i % 2 === 0).map((c) => c.textContent);
    const nameCells    = cells.filter((_, i) => i % 2 === 1).map((c) => c.textContent);
    expect(countryCells[0]).toBe("Mexico");
    expect(nameCells[0]).toBe("Alfa");
    expect(countryCells[1]).toBe("Mexico");
    expect(nameCells[1]).toBe("Zeta");
    expect(countryCells[2]).toBe("USA");
    expect(nameCells[2]).toBe("Alpha");
    expect(countryCells[3]).toBe("USA");
    expect(nameCells[3]).toBe("Zephyr");
  });
});

describe("ParityTable per-column filter", () => {
  it("picklist filter 'Mexico' leaves only the two Mexico rows", () => {
    render(<ParityTable<Row> columns={columns} rows={rows} rowKey={KEY} storageKey={STORAGE_KEY} />);

    const filterRow = screen.getByTestId("parity-col-filter-row");
    const select = filterRow.querySelector("select") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "Mexico" } });

    // Only rows with country === "Mexico" should appear.
    const visibleCells = screen.getAllByRole("cell");
    const countryCells = visibleCells.filter((_, i) => i % 2 === 0).map((c) => c.textContent);
    expect(countryCells.every((v) => v === "Mexico")).toBe(true);
    expect(countryCells.length).toBe(2);
  });

  it("remembers sort and filter in localStorage (reload simulation)", () => {
    const { unmount } = render(<ParityTable<Row> columns={columns} rows={rows} rowKey={KEY} storageKey={STORAGE_KEY} />);

    // Set a sort + filter.
    fireEvent.click(screen.getByText("Country"));
    const filterRow = screen.getByTestId("parity-col-filter-row");
    const select = filterRow.querySelector("select") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "Mexico" } });

    // Verify localStorage was written.
    const raw = localStorage.getItem(`paritytable:${STORAGE_KEY}`);
    expect(raw).toBeTruthy();
    const persisted = JSON.parse(raw!);
    expect(persisted.multiSortKeys).toBeDefined();
    expect(persisted.multiSortKeys[0]?.key).toBe("country");
    expect(persisted.colFilters?.country).toBe("Mexico");

    unmount();

    // Re-render — should restore sort + filter from localStorage.
    render(<ParityTable<Row> columns={columns} rows={rows} rowKey={KEY} storageKey={STORAGE_KEY} />);
    // Only Mexico rows visible after restore.
    const visibleCells = screen.getAllByRole("cell");
    const countryCells = visibleCells.filter((_, i) => i % 2 === 0).map((c) => c.textContent);
    expect(countryCells.every((v) => v === "Mexico")).toBe(true);
  });
});

describe("ParityTable filterColumns default (owner 12-11: filters on every tab)", () => {
  type P = { id: string; country: string; phone: string; computed?: never };
  const pcols: Array<ParityColumn<P>> = [
    { key: "country", label: "Country", sortable: true },
    { key: "phone", label: "Phone", sortable: true },
    { key: "computed", label: "Computed", render: () => "x" },
    { key: "country", label: "Hidden filter", filterable: false } as ParityColumn<P>,
  ];
  const prows: P[] = [
    { id: "1", country: "Mexico", phone: "+5281" },
    { id: "2", country: "USA", phone: "+1305" },
  ];
  it("gives every readable column a filter box inside the provider, none for a render-only column", async () => {
    const { ParityTableDefaults } = await import("./ParityTable");
    render(
      <ParityTableDefaults.Provider value={{ filterColumns: true }}>
        <ParityTable<P> columns={pcols.slice(0, 3)} rows={prows} rowKey={(r) => r.id} storageKey="test-filter-default-v1" />
      </ParityTableDefaults.Provider>,
    );
    const filterRow = screen.getByTestId("parity-col-filter-row");
    expect(filterRow.querySelectorAll("input").length).toBe(2);
    fireEvent.change(screen.getByLabelText("Filter Phone"), { target: { value: "+52" } });
    expect(screen.queryByText("USA")).toBeNull();
    expect(screen.getByText("Mexico")).toBeTruthy();
  });
  it("draws no filter row outside the provider", () => {
    render(<ParityTable<P> columns={pcols.slice(0, 3)} rows={prows} rowKey={(r) => r.id} storageKey="test-filter-default-v2" />);
    expect(screen.queryByTestId("parity-col-filter-row")).toBeNull();
  });
});
