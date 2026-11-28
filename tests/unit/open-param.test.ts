import { describe, expect, it } from "vitest";
import { parseOpenId, withOpenId } from "@/lib/utils/open-param";

const ID = "3f2b8c4e-1a2b-4c3d-8e9f-0a1b2c3d4e5f";

describe("parseOpenId", () => {
  it("accepts a UUID (any case) and lower-cases it", () => {
    expect(parseOpenId(ID)).toBe(ID);
    expect(parseOpenId(ID.toUpperCase())).toBe(ID);
  });
  it("rejects anything that is not a UUID", () => {
    for (const v of [null, undefined, "", "123", "demo-admin", `${ID} `, `${ID}x`, "../../etc/passwd", "3f2b8c4e-1a2b-4c3d-8e9f-0a1b2c3d4e5g", "<script>alert(1)</script>".padEnd(36, "x")]) {
      expect(parseOpenId(v)).toBeNull();
    }
  });
});

describe("withOpenId", () => {
  it("sets the id and keeps other params such as the tab", () => {
    expect(withOpenId("tab=notes", ID)).toBe(`?tab=notes&open=${ID}`);
  });
  it("replaces an existing id", () => {
    expect(withOpenId(`open=${ID}`, "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee")).toBe("?open=aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee");
  });
  it("removes the id on close or when the new id is invalid", () => {
    expect(withOpenId(`tab=notes&open=${ID}`, null)).toBe("?tab=notes");
    expect(withOpenId(`open=${ID}`, "not-an-id")).toBe("");
  });
});
