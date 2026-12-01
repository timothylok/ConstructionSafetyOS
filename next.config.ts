import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // PGlite loads its WASM via file URLs, which the bundler breaks; let Node load it directly.
  serverExternalPackages: ["@electric-sql/pglite"],
  /* config options here */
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
