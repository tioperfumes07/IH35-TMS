import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { BackButton } from "../PerfumeDeskPage";

const mockNavigate = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-router-dom")>()),
  useNavigate: () => mockNavigate,
}));

const qc = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
function wrap(firstTab: string) {
  return render(
    <MemoryRouter>
      <QueryClientProvider client={qc()}>
        <BackButton firstTab={firstTab} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe("BackButton", () => {
  it("renders with data-testid and aria-label", () => {
    wrap("buy");
    const btn = screen.getByTestId("perfume-back-btn");
    expect(btn).toBeTruthy();
    expect(btn.getAttribute("aria-label")).toBeTruthy();
  });

  it("navigates -1 when history.state.idx > 0 (in-app history)", () => {
    // Simulate React Router having navigated before (idx > 0)
    Object.defineProperty(window, "history", {
      value: { ...window.history, state: { idx: 2, key: "abc123" } },
      writable: true,
    });
    wrap("buy");
    fireEvent.click(screen.getByTestId("perfume-back-btn"));
    expect(mockNavigate).toHaveBeenCalledWith(-1);
    mockNavigate.mockClear();
  });

  it("navigates to firstTab when at the start of history (idx === 0)", () => {
    Object.defineProperty(window, "history", {
      value: { ...window.history, state: { idx: 0 } },
      writable: true,
    });
    wrap("contacts");
    fireEvent.click(screen.getByTestId("perfume-back-btn"));
    expect(mockNavigate).toHaveBeenCalledWith("/perfume?tab=contacts");
    mockNavigate.mockClear();
  });

  it("navigates to firstTab when history.state is null (direct URL entry)", () => {
    Object.defineProperty(window, "history", {
      value: { ...window.history, state: null },
      writable: true,
    });
    wrap("books");
    fireEvent.click(screen.getByTestId("perfume-back-btn"));
    expect(mockNavigate).toHaveBeenCalledWith("/perfume?tab=books");
    mockNavigate.mockClear();
  });
});
