import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import manifest from "@/app/manifest";

/** TeleCRM as an installable phone app (2026-11-30). */
describe("web app manifest", () => {
  const m = manifest();

  it("opens full screen on the dashboard with the TeleCRM name and colours", () => {
    expect(m).toMatchObject({ name: "SKA TeleCRM", short_name: "TeleCRM", start_url: "/dashboard", display: "standalone", theme_color: "#0a211e" });
  });

  it("has 192 and 512 icons plus a maskable one, and every icon file exists", () => {
    const icons = m.icons ?? [];
    expect(icons.map((i) => i.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    expect(icons.some((i) => i.purpose === "maskable")).toBe(true);
    for (const i of [...icons, { src: "/icons/apple-touch-icon.png" }]) expect(existsSync(`public${i.src}`)).toBe(true);
  });

  it("shortcuts point at real pages", () => {
    for (const s of m.shortcuts ?? []) expect(existsSync(`src/app/(dashboard)${s.url}/page.tsx`)).toBe(true);
  });

  it("the manifest and icons are not behind the login (phones read them before sign-in)", () => {
    const proxy = readFileSync("src/proxy.ts", "utf8");
    expect(proxy).toMatch(/matcher:.*manifest\.webmanifest/);
    expect(proxy).toMatch(/matcher:.*icons\//);
  });
});
