import { describe, expect, it } from "vitest";
import { speakable } from "@/lib/utils/speech";
import { connectingTo, redirectAnnouncement } from "@/lib/routing/routing.engine";

/** 2026-12-01: short forms are spelled out for the phone voice; redirect announcements. */
describe("speakable", () => {
  it("spells MIS and ROC letter by letter, as whole words only", () => {
    expect(speakable("For MIS, press 5. For ROC, press 9.")).toBe("For M I S, press 5. For R O C, press 9.");
    expect(speakable("MIS ke liye 5 dabaiye.")).toBe("M I S ke liye 5 dabaiye.");
    expect(speakable("Mission, MISC, missed call, GST")).toBe("Mission, MISC, missed call, GST");
    expect(speakable(undefined)).toBeUndefined();
  });
});

describe("redirect announcement", () => {
  it("names who missed the call and who it goes to, in the caller's language", () => {
    expect(redirectAnnouncement("Hiren", "Prachi", "en")).toBe("Hiren could not take the call. Your call is being transferred to Prachi.");
    expect(redirectAnnouncement("Hiren", "Prachi", "hi")).toBe("Hiren abhi call nahi le paaye. Aapki call Prachi ko transfer ki ja rahi hai.");
    expect(redirectAnnouncement(null, null, "en")).toBe("Your call is being transferred to our team.");
    expect(connectingTo("Prachi", "en")).toBe("We are connecting you to Prachi.");
  });
});
