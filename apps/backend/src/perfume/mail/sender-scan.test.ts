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

import { GMAIL_LIST_SUBJECT_Q, GMAIL_PRICE_FILE_Q, OUTLOOK_SUBJECT_WORDS, parseFrom } from "./sender-scan.js";
describe("L.167 every mailbox, every list email", () => {
  it("reads the sender from a Gmail From header", () => {
    expect(parseFrom('"Bobby Bhasin" <bobby@polartradingnyc.com>')).toEqual({ name: "Bobby Bhasin", from: "bobby@polartradingnyc.com" });
    expect(parseFrom("Perfumes of the World <sales-perfumesoftheworldus.com@shared1.ccsend.com>").from).toBe("sales-perfumesoftheworldus.com@shared1.ccsend.com");
    expect(parseFrom("kanak@perfume-center.com")).toEqual({ name: "", from: "kanak@perfume-center.com" });
  });
  it("searches price-file attachments AND list subjects (link-only vendors), never sent mail", () => {
    expect(GMAIL_PRICE_FILE_Q).toMatch(/filename:xlsx/); expect(GMAIL_PRICE_FILE_Q).toMatch(/-in:sent/);
    expect(GMAIL_LIST_SUBJECT_Q).toMatch(/"price list"/); expect(GMAIL_LIST_SUBJECT_Q).toMatch(/-in:sent/);
    expect(OUTLOOK_SUBJECT_WORDS).toContain("stock list");
  });
});

import { firstStep, stepAfter } from "./sender-scan.js";
describe("L.167b the scan runs one page per request and walks every step", () => {
  it("Hotmail: attachments, then every list-subject word; Gmail: attachments, then list subjects", () => {
    let s = firstStep("tio-perfumes@hotmail.com"); const seen = [s.step];
    for (let n = stepAfter("microsoft", s); n; n = stepAfter("microsoft", n)) seen.push(n.step);
    expect(seen).toEqual(["files", ...OUTLOOK_SUBJECT_WORDS.map((_, i) => `subject:${i}`)]);
    s = firstStep("jpm@tioperfumes.com");
    expect(stepAfter("google", s)?.step).toBe("subjects");
    expect(stepAfter("google", { ...s, step: "subjects" })).toBeNull();
  });
});

describe("L.167c the Gmail scan reads file names, never message bodies", () => {
  it("asks Gmail for the part tree only (no body data) and still finds nested attachment names", async () => {
    const { Gmail, GMAIL_FILE_NAMES_FIELDS, attachmentsOf } = await import("./gmail.js");
    const urls: string[] = [];
    const msg = { id: "m1", internalDate: "1734450000000", payload: { headers: [{ name: "From", value: "A <a@b.com>" }],
      parts: [{ filename: "", parts: [{ filename: "", parts: [{ filename: "PRICE LIST 12-17.xlsx", body: { attachmentId: "x", size: 9 } }] }] }] } };
    const g = new Gmail("t", (async (u: string) => { urls.push(u); return new Response(JSON.stringify(msg), { status: 200 }); }) as never);
    const m = await g.fileNames("m1");
    expect(urls[0]).toContain("fields=");
    expect(decodeURIComponent(urls[0]!)).not.toMatch(/\bdata\b/);
    expect(GMAIL_FILE_NAMES_FIELDS).not.toMatch(/\bdata\b/);
    expect(attachmentsOf(m).map((a) => a.fileName)).toEqual(["PRICE LIST 12-17.xlsx"]);
  });
  it("reads many messages at once per page", async () => {
    const { GMAIL_SCAN_CONCURRENCY } = await import("./sender-scan.js");
    expect(GMAIL_SCAN_CONCURRENCY).toBeGreaterThanOrEqual(16);
  });
});

describe("L.167d an interrupted scan resumes from a date", () => {
  it("carries `before` through every step so the whole walk stays bounded", async () => {
    const { firstStep, stepAfter } = await import("./sender-scan.js");
    const s = { ...firstStep("jpm@tioperfumes.com"), before: "2022-06-01" };
    expect(stepAfter("google", s)).toEqual({ mailbox: "jpm@tioperfumes.com", step: "subjects", cursor: null, before: "2022-06-01" });
    expect(stepAfter("google", firstStep("jpm@tioperfumes.com"))).toEqual({ mailbox: "jpm@tioperfumes.com", step: "subjects", cursor: null });
  });
});

describe("L.169 the people walk reads every message's sender and recipients", () => {
  it("returns From, To and Cc for each message and stops on its own", async () => {
    const { Outlook } = await import("./outlook.js");
    const { stepAfter } = await import("./sender-scan.js");
    const urls: string[] = [];
    const body = { value: [{ id: "1", subject: "Lista de precios", receivedDateTime: "2008-03-01T10:00:00Z", hasAttachments: true,
      from: { emailAddress: { address: "Tio-Perfumes@hotmail.com", name: "Jorge" } },
      toRecipients: [{ emailAddress: { address: "Cliente@Ejemplo.com", name: "Cliente" } }], ccRecipients: [{ emailAddress: { address: "otro@x.com", name: "" } }] }] };
    const o = new Outlook("t", "tio-perfumes@hotmail.com", (async (u: string) => { urls.push(u); return new Response(JSON.stringify(body), { status: 200 }); }) as never);
    const p = await o.peoplePage();
    expect(urls[0]).toContain("toRecipients");
    expect(urls[0]).not.toContain("receivedDateTime ge");
    expect(p.rows[0]).toMatchObject({ from: "tio-perfumes@hotmail.com", has_files: true,
      to: [{ address: "cliente@ejemplo.com", name: "Cliente" }, { address: "otro@x.com", name: "" }] });
    expect(stepAfter("microsoft", { mailbox: "tio-perfumes@hotmail.com", step: "people", cursor: null })).toBeNull();
  });
});

describe("L.171 the Gmail customer read", () => {
  it("reads To and Cc into addresses with names", async () => {
    const { parseAddressList, GMAIL_PEOPLE_Q } = await import("./sender-scan.js");
    expect(parseAddressList('"Perez, Ana" <Ana@X.com>, b@y.com, Luis <luis@z.mx>')).toEqual([
      { address: "ana@x.com", name: "Perez, Ana" }, { address: "b@y.com", name: "" }, { address: "luis@z.mx", name: "Luis" }]);
    expect(GMAIL_PEOPLE_Q).toContain("-category:promotions");
    expect(GMAIL_PEOPLE_Q).not.toContain("-in:sent");
  });
  it("asks Gmail for the To and Cc headers, never the body", async () => {
    const { Gmail } = await import("./gmail.js");
    const urls: string[] = [];
    const g = new Gmail("t", (async (u: string) => { urls.push(u); return new Response(JSON.stringify({ id: "1", internalDate: "1" }), { status: 200 }); }) as never);
    await g.people("1");
    expect(urls[0]).toContain("format=metadata");
    expect(urls[0]).toContain("metadataHeaders=To");
    expect(urls[0]).toContain("metadataHeaders=Cc");
  });
});

describe("L.171b the narrowed Gmail customer read", () => {
  it("searches perfume business words and stops on its own", async () => {
    const { GMAIL_PEOPLE_PERFUME_Q, stepAfter } = await import("./sender-scan.js");
    expect(GMAIL_PEOPLE_PERFUME_Q).toContain("pedido");
    expect(GMAIL_PEOPLE_PERFUME_Q).toContain("-category:promotions");
    expect(stepAfter("google", { mailbox: "jpm@tioperfumes.com", step: "people-perfume", cursor: null })).toBeNull();
  });
});
