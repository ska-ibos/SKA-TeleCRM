import { describe, expect, it } from "vitest";
import { planExtensions } from "@/components/team/ExtensionsPanel";
import { filterMembers } from "@/components/team/TeamManager";

/** 2026-12-01: one Save for all extensions; search on the Members tab. */
const m = (id: string, full_name: string, extension: string | null) => ({ id, full_name, extension });

describe("Extensions: one Save for every change", () => {
  const team = [m("a", "Drashti", "11"), m("b", "Harsh", "12"), m("c", "Prachi", "13"), m("d", "Sakshi", null)];

  it("lists only the rows that changed; an emptied box clears the extension", () => {
    const p = planExtensions(team, { a: "11", b: "", d: "14" });
    expect(p.changed.map((c) => [c.member.id, c.extension])).toEqual([["b", null], ["d", "14"]]);
    expect(p.errors).toEqual({});
  });

  it("a swap is allowed; a clash with someone else is not", () => {
    expect(planExtensions(team, { a: "12", b: "11" }).errors).toEqual({});
    expect(planExtensions(team, { d: "13" }).errors).toEqual({ d: "Also given to Prachi" });
    expect(planExtensions(team, { c: "15", d: "15" }).errors).toMatchObject({ c: "Also given to Sakshi", d: "Also given to Prachi" });
  });

  it("only 2–6 digits", () => {
    expect(planExtensions(team, { d: "7" }).errors).toEqual({ d: "2–6 digits" });
    expect(planExtensions(team, { d: "1234567" }).errors).toEqual({ d: "2–6 digits" });
  });
});

describe("Members: search", () => {
  const rows = [
    { full_name: "Drashti Parmar", email: "drashti@example.com", phone: "+919811100001", extension: "11", role: "agent" as const, status: "available" as const, departments: [{ id: "1", name: "MIS", ivr_key: 5 }] },
    { full_name: "Harsh Khalasi", email: null, phone: "+919811100002", extension: "12", role: "crm_desk" as const, status: "offline" as const, departments: [{ id: "2", name: "GST", ivr_key: 6 }] },
  ];
  it("matches name, email, extension, department, status and 3+ digits of the phone", () => {
    expect(filterMembers(rows, "").length).toBe(2);
    expect(filterMembers(rows, "harsh").map((r) => r.extension)).toEqual(["12"]);
    expect(filterMembers(rows, "example.com").map((r) => r.extension)).toEqual(["11"]);
    expect(filterMembers(rows, "12").map((r) => r.full_name)).toEqual(["Harsh Khalasi"]);
    expect(filterMembers(rows, "gst").map((r) => r.full_name)).toEqual(["Harsh Khalasi"]);
    expect(filterMembers(rows, "offline").map((r) => r.full_name)).toEqual(["Harsh Khalasi"]);
    expect(filterMembers(rows, "00001").map((r) => r.full_name)).toEqual(["Drashti Parmar"]);
    expect(filterMembers(rows, "nobody")).toEqual([]);
  });
});
