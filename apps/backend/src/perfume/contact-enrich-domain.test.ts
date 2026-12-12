// L.155 (owner 12-12-2026 14:51 CT): a company's own email domain identifies its Google place and its website.
import { describe, expect, it } from "vitest";
import { placeOnDomain } from "./contact-enrich.service.js";

describe("L.155 place on the company's domain", () => {
  it("same host or a sub-host counts; another host or free mail does not", () => {
    expect(placeOnDomain("https://www.sheralven.com/contact", "sheralven.com")).toBe(true);
    expect(placeOnDomain("https://shop.sheralven.com", "sheralven.com")).toBe(true);
    expect(placeOnDomain("https://notsheralven.com", "sheralven.com")).toBe(false);
    expect(placeOnDomain("https://gmail.com", "gmail.com")).toBe(false);
    expect(placeOnDomain(null, "sheralven.com")).toBe(false);
    expect(placeOnDomain("https://sheralven.com", null)).toBe(false);
  });
});
