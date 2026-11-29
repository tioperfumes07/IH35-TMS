/** Owner 2026-11-28 19:28 CT: "in customer and vendor profiles we need to have for facebook profiles, linkedin profiles etc." */
import { render, screen, fireEvent } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { CompanyFields, EMPTY_COMPANY_FORM, SOCIAL_FIELDS, socialHref, type CompanyFormValues } from "../PerfumeCompanyForm";

describe("company social links", () => {
  it("the form has one box per network, typed values kept", () => {
    let last: CompanyFormValues = EMPTY_COMPANY_FORM;
    function Host() {
      const [v, setV] = useState<CompanyFormValues>({ ...EMPTY_COMPANY_FORM });
      last = v;
      return <CompanyFields v={v} set={setV} lists={{ category: [], segment: [], industry: [], review_tag: [] }} testPrefix="t" />;
    }
    render(<Host />);
    expect(SOCIAL_FIELDS.map((f) => f.label)).toEqual(["Facebook", "Instagram", "LinkedIn", "TikTok", "X (Twitter)", "WhatsApp", "YouTube"]);
    for (const f of SOCIAL_FIELDS) expect(screen.getByTestId(`t-${f.key}`)).toBeTruthy();
    fireEvent.change(screen.getByTestId("t-facebook"), { target: { value: "facebook.com/tioperfumes" } });
    expect(last.facebook).toBe("facebook.com/tioperfumes");
  });
  it("links open the profile: URL as is, @handle on the network, WhatsApp number on wa.me", () => {
    expect(socialHref("facebook", "https://www.facebook.com/tio")).toBe("https://www.facebook.com/tio");
    expect(socialHref("linkedin", "linkedin.com/company/tio")).toBe("https://linkedin.com/company/tio");
    expect(socialHref("instagram", "@tioperfumes")).toBe("https://www.instagram.com/tioperfumes");
    expect(socialHref("tiktok", "@tio")).toBe("https://www.tiktok.com/@tio");
    expect(socialHref("x_handle", "@tio")).toBe("https://x.com/tio");
    expect(socialHref("whatsapp", "+1 (956) 555-0100")).toBe("https://wa.me/19565550100");
  });
});
