import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Para app/web/Dockerfile: .next/standalone lleva solo lo que se usa.
  output: "standalone",
  cacheComponents: true,
  partialPrefetching: true,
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
