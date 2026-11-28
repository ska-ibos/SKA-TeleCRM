import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // NEXT_DIST_DIR lets a check build run (e.g. ".next-check") without touching the .next a running app serves from.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Pages merged into tabs on 2026-11-26; old bookmarks and links keep working.
  async redirects() {
    return [
      { source: "/incoming-queue", destination: "/dashboard#queue", permanent: false },
      { source: "/notes", destination: "/reminders?tab=notes", permanent: false },
      { source: "/departments", destination: "/team?tab=departments", permanent: false },
      { source: "/extensions", destination: "/team?tab=extensions", permanent: false },
      // the call simulator was removed on 2026-11-28
      { source: "/simulator", destination: "/settings", permanent: false },
    ];
  },
  async headers() {
    return [{
      source: "/(.*)",
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      ],
    }];
  },
};

export default nextConfig;
