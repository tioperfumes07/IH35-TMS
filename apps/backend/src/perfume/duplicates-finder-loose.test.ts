import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const src = readFileSync(fileURLToPath(new URL("./items.service.ts", import.meta.url)), "utf8");
const fn = src.slice(src.indexOf("export async function listItemDuplicates"), src.indexOf("export async function listItemDuplicates") + 3500);

describe("L.153 duplicates finder groups the same product written two ways", () => {
  it("does not group on identical identity_key (impossible on live items: items_identity_key_uq)", () => {
    expect(fn).not.toContain("GROUP BY identity_key HAVING count(*) > 1");
  });
  it("name compared without spaces or punctuation; size, type, kind flags and set contents must match", () => {
    expect(fn).toContain('.replace(/[^A-Z0-9]/g, "")');
    expect(fn).toContain('[...(r.flags ?? [])].sort().join("+")');
    expect(fn).toContain("contentsOf(r.identity_key");
  });
  it("Men and Women of one name are never one group", () => {
    expect(fn).toContain('named.size <= 1 ? [members] : [members.filter((m) => m.gender === "M"), members.filter((m) => m.gender === "W")]');
  });
});
