/** ROUND 171.3 — Perfume Price: every person carries the company's two numbers; Ajay Singh's cell from his phone contacts comes first. */
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { labelledPhones, PersonPhones } from "../perfumePhoneLabels";

const labels = { "9545812227": { label: "company main", source: "company" }, "9546029540": { label: "company main", source: "company" }, "3055550101": { label: "cell", source: "phone_contacts" } };
describe("phone source labels", () => {
  it("the cell from his phone contacts is first; company numbers are kept but not the person's", () => {
    const r = labelledPhones(["+1 954 581-2227", "954-602-9540", "(305) 555-0101"], labels);
    expect(r.own.map((p) => p.number)).toEqual(["(305) 555-0101"]);
    expect(r.own[0]!.label).toBe("cell");
    expect(r.company.map((p) => p.number)).toEqual(["+1 954 581-2227", "954-602-9540"]);
  });
  it("direct before an unlabelled number; nothing is dropped", () => {
    const r = labelledPhones(["111 222 3333", "786 555 0199"], { "7865550199": { label: "direct", source: "signature" } });
    expect(r.own.map((p) => p.number)).toEqual(["786 555 0199", "111 222 3333"]);
  });
  it("shows the label and the company number apart", () => {
    render(<PersonPhones phones={["+1 954 581-2227", "(305) 555-0101"]} labels={labels} />);
    expect(screen.getByText("cell")).toBeTruthy();
    expect(screen.getByText("company main: +1 954 581-2227")).toBeTruthy();
  });
});
