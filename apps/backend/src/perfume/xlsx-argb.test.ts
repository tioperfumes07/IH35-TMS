// L.136 guard: every ARGB color written by the perfume Excel builders is exactly 8 hex digits (Excel / openpyxl reject others).
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const dir = dirname(fileURLToPath(import.meta.url));
const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));

describe("perfume xlsx colors", () => {
  it("every argb literal is 8 hex digits", () => {
    const bad: string[] = [];
    for (const f of files) {
      const src = readFileSync(join(dir, f), "utf8");
      for (const m of src.matchAll(/argb:\s*"([^"]*)"/g)) if (!/^[0-9A-Fa-f]{8}$/.test(m[1])) bad.push(`${f}: ${m[1]}`);
    }
    expect(bad).toEqual([]);
  });
});
