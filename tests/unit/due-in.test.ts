import { describe, expect, it } from "vitest";
import { dueIn } from "@/lib/utils/date";

/** Dashboard callback chips (2026-11-28). */
describe("dueIn", () => {
  const now = new Date("2026-11-28T10:00:00Z").getTime();
  it("overdue and upcoming spans", () => {
    expect(dueIn("2026-11-28T08:30:00Z", now)).toEqual({ overdue: true, label: "overdue 1h" });
    expect(dueIn("2026-11-28T10:25:00Z", now)).toEqual({ overdue: false, label: "due in 25m" });
    expect(dueIn("2026-11-25T10:00:00Z", now)).toEqual({ overdue: true, label: "overdue 3d" });
  });
  it("within a minute is 'due now'; a bad date gives no label", () => {
    expect(dueIn("2026-11-28T10:00:20Z", now).label).toBe("due now");
    expect(dueIn("2026-11-28T09:59:30Z", now)).toEqual({ overdue: true, label: "due now" });
    expect(dueIn("not a date", now)).toEqual({ overdue: false, label: "" });
  });
});
