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

  // #30267 (verify-back-arrow-stays-in-module): the back arrow never leaves the module — even after in-app history it opens the
  // module's first tab, never navigate(-1) (which can land in another module).
  it("opens the module's first tab even with in-app history (never navigate -1)", () => {
    // Simulate React Router having navigated before (idx > 0)
    Object.defineProperty(window, "history", {
      value: { ...window.history, state: { idx: 2, key: "abc123" } },
      writable: true,
    });
    wrap("buy");
    fireEvent.click(screen.getByTestId("perfume-back-btn"));
    expect(mockNavigate).toHaveBeenCalledWith("/perfume?tab=buy");
    expect(mockNavigate).not.toHaveBeenCalledWith(-1);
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
