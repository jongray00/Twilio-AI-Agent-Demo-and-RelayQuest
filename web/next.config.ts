import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // The old dashboards moved into each route's Operations page.
  async redirects() {
    return [
      { source: "/twilio/dashboard", destination: "/twilio", permanent: false },
      { source: "/bland/dashboard", destination: "/bland", permanent: false },
    ];
  },
  turbopack: {
    root: import.meta.dirname,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
