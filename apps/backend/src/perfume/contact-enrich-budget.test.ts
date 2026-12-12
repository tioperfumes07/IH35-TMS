// L.166 (live 12-12: 21 research batches in a row ended "Failed to fetch", 0 written): a website is read with every page at once under
// one deadline, and a batch never runs past its time budget.
import { describe, expect, it } from "vitest";
import { ENRICH_BUDGET_MS, readWebsite } from "./contact-enrich.service.js";

describe("L.166 research time budget", () => {
  it("reads the contact pages in parallel", async () => {
    let inFlight = 0, peak = 0;
    const fetchImpl = (async () => {
      inFlight++; peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 50));
      inFlight--;
      return new Response("<html>call +1 (631) 667-6500</html>", { headers: { "content-type": "text/html" } });
    }) as unknown as typeof fetch;
    const t = Date.now();
    const r = await readWebsite("https://www.sheralven.com", fetchImpl);
    expect(peak).toBeGreaterThan(1);
    expect(Date.now() - t).toBeLessThan(400);
    expect(r.phone).toBeTruthy();
  });
  it("a batch stops starting lookups well before a proxy timeout", () => { expect(ENRICH_BUDGET_MS).toBeLessThanOrEqual(45_000); });
});
