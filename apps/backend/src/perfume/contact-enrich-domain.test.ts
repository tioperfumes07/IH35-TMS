// L.155 (owner 12-12-2026 14:51 CT): a company's own email domain identifies its Google place and its website.
import { describe, expect, it } from "vitest";
import { domainFitsName, placeOnDomain, senderDomain } from "./contact-enrich.service.js";

describe("L.155 place on the company's domain", () => {
  it("same host or a sub-host counts; another host or free mail does not", () => {
    expect(placeOnDomain("https://www.sheralven.com/contact", "sheralven.com")).toBe(true);
    expect(placeOnDomain("https://shop.sheralven.com", "sheralven.com")).toBe(true);
    expect(placeOnDomain("https://notsheralven.com", "sheralven.com")).toBe(false);
    expect(placeOnDomain("https://gmail.com", "gmail.com")).toBe(false);
    expect(placeOnDomain(null, "sheralven.com")).toBe(false);
    expect(placeOnDomain("https://sheralven.com", null)).toBe(false);
  });
  it("L.155b a sending service is never the company's domain; a website from the domain only when it fits the name", () => {
    expect(senderDomain("ccsend.com")).toBe(true);
    expect(senderDomain("mcsv.net")).toBe(true);
    expect(placeOnDomain("https://ccsend.com", "ccsend.com")).toBe(false);
    expect(domainFitsName("ccsend.com", "French Perfumes Int'l Inc.")).toBe(false);
    expect(domainFitsName("sheralven.com", "Sheralven Enterprises LTD")).toBe(true);
    expect(domainFitsName("grandlux-intl.com", "Grandlux Intl")).toBe(true);
  });
});

import { cleanWebsite, nameIsMailProvider } from "./contact-enrich.service.js";
describe("L.162 website hygiene", () => {
  it("strips Google tracking tags", () => {
    expect(cleanWebsite("https://albertocortes.com/?utm_source=google&utm_medium=organic&utm_campaign=gbp_listing")).toBe("https://albertocortes.com/");
    expect(cleanWebsite("https://x.com/shop?id=4&utm_source=g")).toBe("https://x.com/shop?id=4");
  });
  it("a company named Yahoo / Gmail is not researched", () => {
    expect(nameIsMailProvider("Yahoo")).toBe(true);
    expect(nameIsMailProvider("Gmail")).toBe(true);
    expect(nameIsMailProvider("Sheralven")).toBe(false);
  });
});
