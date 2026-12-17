import { describe, expect, it } from "vitest";
import { upsertVendor, VendorNameTaken } from "./desk.service.js";

// L.163: a duplicate vendor name is the owner's answer to give, never a bare 500.
const dupClient = (constraint: string | undefined) => ({
  query: async () => { throw Object.assign(new Error("duplicate key value violates unique constraint"), { code: "23505", constraint }); },
});

describe("L.163 duplicate vendor name", () => {
  it("raises VendorNameTaken on vendors_name_uq (create and update)", async () => {
    await expect(upsertVendor(dupClient("vendors_name_uq") as never, "u", { name: "Avi Enterprises", kind: "buy" })).rejects.toBeInstanceOf(VendorNameTaken);
    await expect(upsertVendor(dupClient("vendors_name_uq") as never, "u", { id: "00000000-0000-0000-0000-000000000001", name: "Avi Enterprises", kind: "buy" }))
      .rejects.toThrow('A vendor named "Avi Enterprises" already exists');
  });
  it("leaves any other database error as it is", async () => {
    await expect(upsertVendor(dupClient("some_other_uq") as never, "u", { name: "X", kind: "buy" })).rejects.not.toBeInstanceOf(VendorNameTaken);
  });
});
