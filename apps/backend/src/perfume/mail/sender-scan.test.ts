import { describe, expect, it } from "vitest";
import { summarize, type ScanRow } from "./sender-scan.js";

const row = (o: Partial<ScanRow>): ScanRow => ({ mailbox: "jorges-perfumes@hotmail.com", from: "bobby@polartradingnyc.com", name: "Bobby Bhasin",
  subject: "PERFUME LIST 12-05-2024", received: "2024-12-05T16:50:00Z", files: ["NEW ITEMS PERFUME PRICE LIST 12-05-2024.xlsx"], ...o });

describe("L.162 sender scan summary", () => {
  it("groups by sender, counts price-file mails, keeps first/last dates and the latest subject", () => {
    const s = summarize([
      row({}),
      row({ subject: "PERFUME LIST 09-13-2024", received: "2024-09-13T13:17:00Z", files: ["PERFUME STOCK LIST 09-13-2024.xlsx"] }),
      row({ subject: "hello", received: "2024-10-01T00:00:00Z", files: ["photo.jpg"] }),
    ], [], []);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ from: "bobby@polartradingnyc.com", domain: "polartradingnyc.com", messages: 3, with_price_files: 2, list_like: 2,
      first_received: "2024-09-13T13:17:00Z", last_received: "2024-12-05T16:50:00Z", last_subject: "PERFUME LIST 12-05-2024", set_up: "no" });
  });

  it("marks a sender already set up by address or @domain, and leaves the owner's own mailboxes out", () => {
    const s = summarize([row({}), row({ from: "sales@perfumora.com" }), row({ from: "tio-perfumes@hotmail.com" })],
      [{ from_address: "@perfumora.com", vendor_id: "v1", ignore: false }], ["tio-perfumes@hotmail.com"]);
    expect(s.map((x) => [x.from, x.set_up])).toEqual([["bobby@polartradingnyc.com", "no"], ["sales@perfumora.com", "vendor"]]);
  });

  it("never invents a name: display_names come only from the mail header", () => {
    const s = summarize([row({ name: "" })], [], []);
    expect(s[0].display_names).toEqual([]);
  });
});
