import type { NextConfig } from "next";

const demo = process.env.NEXT_PUBLIC_DEMO === "1";

const nextConfig: NextConfig = {
  // Schlankes Docker-Image: .next/standalone enthält alles, was der Server braucht
  output: demo ? "export" : "standalone",
  ...(demo ? { basePath: "/NextQuest", trailingSlash: true, pageExtensions: ["tsx"], images: { unoptimized: true } } : {}),
  // Next.js 16.4 führt den Content-Type von API-Antworten intern als Liste, die eingebaute gzip-Komprimierung
  // überspringt sie deshalb. Hier vorab gesetzt, werden die beiden großen Antworten gepackt (bei rund 1.900 Spielen 3,4 MB → 0,4 MB).
  ...(demo ? {} : {
    headers: async () => ["/api/library", "/api/stats/year"].map((source) => ({
      source,
      headers: [{ key: "Content-Type", value: "application/json" }],
    })),
  }),
  cacheComponents: !demo,
  partialPrefetching: !demo,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
