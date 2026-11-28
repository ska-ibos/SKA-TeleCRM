import { describe, expect, it } from "vitest";
import { REMEMBER_KEY, cleanRemembered, greetingFor, loadRememberedUsername, saveRememberedUsername } from "@/lib/utils/login-prefs";

const memStore = () => {
  const m = new Map<string, string>();
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
const throwingStore = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => { throw new Error("blocked"); } };

describe("greetingFor", () => {
  it("follows the hour", () => {
    expect(greetingFor(0)).toBe("Good morning");
    expect(greetingFor(11)).toBe("Good morning");
    expect(greetingFor(12)).toBe("Good afternoon");
    expect(greetingFor(17)).toBe("Good evening");
    expect(greetingFor(23)).toBe("Good evening");
  });
  it("falls back for invalid hours", () => {
    for (const h of [-1, 24, NaN, Infinity]) expect(greetingFor(h)).toBe("Welcome back");
  });
});

describe("remembered username", () => {
  it("accepts usernames and emails, trims them", () => {
    expect(cleanRemembered(" rishab.k ")).toBe("rishab.k");
    expect(cleanRemembered("a@b.co")).toBe("a@b.co");
  });
  it("rejects invalid or tampered values", () => {
    for (const v of [null, undefined, 42, "", "  ", "ab", "has space", "<script>", "x".repeat(21), `${"a".repeat(250)}@b.co`, "no@tld"]) {
      expect(cleanRemembered(v)).toBeNull();
    }
  });
  it("saves only when remember is on, forgets otherwise", () => {
    const s = memStore();
    saveRememberedUsername("harsh", true, s);
    expect(loadRememberedUsername(s)).toBe("harsh");
    saveRememberedUsername("harsh", false, s);
    expect(s.m.has(REMEMBER_KEY)).toBe(false);
  });
  it("never stores an invalid identifier", () => {
    const s = memStore();
    saveRememberedUsername("bad value!", true, s);
    expect(s.m.size).toBe(0);
  });
  it("ignores a tampered stored value", () => {
    const s = memStore();
    s.m.set(REMEMBER_KEY, "<img onerror=x>");
    expect(loadRememberedUsername(s)).toBeNull();
  });
  it("survives missing or throwing storage", () => {
    expect(loadRememberedUsername(null)).toBeNull();
    expect(loadRememberedUsername(throwingStore)).toBeNull();
    expect(() => saveRememberedUsername("harsh", true, throwingStore)).not.toThrow();
  });
});

