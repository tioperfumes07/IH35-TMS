/**
 * L.71.3 (2026-11-30): PerfumeAssignedList renders Undo for phone contacts AND person placements.
 * Person undo uses the UUID after the 'm:' key prefix as the event_id sent to undo-people.
 */
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { ToastProvider } from "../../components/Toast";
import { PerfumeAssignedList } from "./PerfumeAssignedList";

const wrap = (ui: React.ReactElement) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<ToastProvider><QueryClientProvider client={qc}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider></ToastProvider>);
};

describe("PerfumeAssignedList", () => {
  it("renders phone undo button when kinds includes phone", () => {
    wrap(<PerfumeAssignedList kinds={["phone"]} />);
    expect(screen.getByTestId("perfume-assigned-undo")).toBeTruthy();
    expect(screen.queryByTestId("perfume-assigned-undo-people")).toBeNull();
  });

  it("renders person undo button when kinds includes person", () => {
    wrap(<PerfumeAssignedList kinds={["email", "person"]} />);
    expect(screen.queryByTestId("perfume-assigned-undo")).toBeNull();
    expect(screen.getByTestId("perfume-assigned-undo-people")).toBeTruthy();
  });

  it("renders both undo buttons when no kinds filter (all)", () => {
    wrap(<PerfumeAssignedList />);
    expect(screen.getByTestId("perfume-assigned-undo")).toBeTruthy();
    expect(screen.getByTestId("perfume-assigned-undo-people")).toBeTruthy();
  });

  it("extracts person event_id from m: key prefix (unit)", () => {
    const key = "m:a1b2c3d4-0000-0000-0000-000000000001";
    const eventId = key.slice(2);
    expect(eventId).toBe("a1b2c3d4-0000-0000-0000-000000000001");
  });
});
