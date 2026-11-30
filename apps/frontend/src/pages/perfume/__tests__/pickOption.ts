/**
 * Owner 2026-11-28 21:13 CT: every perfume box is a filter combobox (SelectCombobox), never a native <select>.
 *   changeOrPick(el, { target: { value } }) — on a combobox: open the list and click the option with that value (the real
 *     user path); no such option → the text is typed (search boxes). Any other input: fireEvent.change, unchanged.
 *   optionValues(el) / optionLabels(el) — what the open list offers. selectedValue(el) — the value picked.
 */
import { act, fireEvent } from "@testing-library/react";

const comboOf = (el: Element) => (el.getAttribute("role") === "combobox" ? el : el.querySelector('[role="combobox"]')) as HTMLInputElement | null;
function openList(input: HTMLInputElement) {
  act(() => { fireEvent.focus(input); fireEvent.click(input); fireEvent.keyDown(input, { key: "ArrowDown" }); });
}
function closeList(input: HTMLInputElement) { act(() => { fireEvent.keyDown(input, { key: "Escape" }); }); }
const listed = () => Array.from(document.querySelectorAll('[role="option"][data-value]')) as HTMLElement[];

export function changeOrPick(el: Element, init: { target: { value: unknown } }) {
  const input = comboOf(el);
  if (!input) return fireEvent.change(el, init);
  const value = String(init.target.value ?? "");
  openList(input);
  const opt = listed().find((o) => o.getAttribute("data-value") === value);
  if (!opt) { closeList(input); return fireEvent.change(input, { target: { value } }); }
  act(() => { fireEvent.click(opt); });
  return true;
}
export function optionValues(el: Element): string[] {
  const input = comboOf(el); if (!input) throw new Error("optionValues: not a combobox");
  openList(input); const v = listed().map((o) => o.getAttribute("data-value") ?? ""); closeList(input); return v;
}
export function optionLabels(el: Element): string[] {
  const input = comboOf(el); if (!input) throw new Error("optionLabels: not a combobox");
  openList(input); const v = listed().map((o) => (o.textContent ?? "").trim()); closeList(input); return v;
}
export const selectedValue = (el: Element) => comboOf(el)?.getAttribute("data-selected-value") ?? "";

/**
 * Wait until the combobox offers what `check` expects. NEVER call optionValues/optionLabels inside waitFor(): they open and close
 * the list, which mutates the DOM, and waitFor re-runs its callback on every DOM mutation — an endless synchronous loop that froze
 * the whole test file (why 14 perfume tests were it.skip'ed after the 11-28 combobox move). This polls on a timer instead.
 */
async function waitForList(el: Element, read: (el: Element) => string[], check: (v: string[]) => void, timeoutMs = 3000): Promise<string[]> {
  const start = Date.now();
  for (;;) {
    const v = read(el);
    try { check(v); return v; } catch (e) { if (Date.now() - start > timeoutMs) throw e; }
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
  }
}
export const waitForOptionValues = (el: Element, check: (v: string[]) => void, timeoutMs?: number) => waitForList(el, optionValues, check, timeoutMs);
export const waitForOptionLabels = (el: Element, check: (v: string[]) => void, timeoutMs?: number) => waitForList(el, optionLabels, check, timeoutMs);
