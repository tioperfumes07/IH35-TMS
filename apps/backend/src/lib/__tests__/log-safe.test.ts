import { describe, expect, it } from "vitest";
import { logSafe } from "../log-safe.js";

describe("logSafe (CodeQL js/log-injection)", () => {
  it("a value can never start a new log line", () => {
    const forged = "abc\r\n[INFO] admin logged in\n" + String.fromCharCode(0x2028) + "x" + String.fromCharCode(0x2029) + "y";
    const out = logSafe(forged);
    expect(out).not.toMatch(/[\r\n]/);
    expect(out.includes(String.fromCharCode(0x2028)) || out.includes(String.fromCharCode(0x2029))).toBe(false);
    expect(out).toBe("abc [INFO] admin logged in  x y");
  });
  it("logs an Error by its message, caps length, and passes plain ids through unchanged", () => {
    expect(logSafe(new Error("boom\nline2"))).toBe("boom line2");
    expect(logSafe("x".repeat(900)).length).toBe(500);
    expect(logSafe("5c854333-6ea5-4faa-af31-67cb272fef80")).toBe("5c854333-6ea5-4faa-af31-67cb272fef80");
  });
});
