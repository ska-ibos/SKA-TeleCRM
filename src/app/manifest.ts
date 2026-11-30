import type { MetadataRoute } from "next";

/**
 * Install TeleCRM on a phone (2026-11-30): Chrome on Android offers "Install app", Safari on
 * iPhone has Share → Add to Home Screen. It then opens full screen from its own icon, on the
 * dashboard. Served at /manifest.webmanifest without login (see the matcher in src/proxy.ts).
 * Icons: public/icons, made from public/logo/logo.svg.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "SKA TeleCRM",
    short_name: "TeleCRM",
    description: "Operations calls, clients and callbacks — Single Key Advisory",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#f5f4ee",
    theme_color: "#0a211e",
    categories: ["business", "productivity"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Call History", url: "/calls", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Reminders", url: "/reminders", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Clients", url: "/clients", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
    ],
  };
}
