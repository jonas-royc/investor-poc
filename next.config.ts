import path from "node:path";
import type { NextConfig } from "next";

// Serve under a sub-path, e.g. BASE_PATH=/apps/investor-portal npm run build (must be set at build time).
const basePath = process.env.BASE_PATH?.replace(/\/$/, "") || "";

const nextConfig: NextConfig = {
  basePath: basePath || undefined,
  // Several dev servers can run side by side in this folder: give each its own build dir (NEXT_DIST_DIR=.next-a).
  distDir: process.env.NEXT_DIST_DIR || ".next",
  env: { NEXT_PUBLIC_BASE_PATH: basePath },
  // MCP stdio transport spawns child processes; keep it out of the bundle.
  serverExternalPackages: ["@ai-sdk/mcp"],
  turbopack: { root: path.resolve(".") },
  // The proxy buffers request bodies (default 10 MB); PDF uploads go up to 32 MB per file (one file per request).
  experimental: { proxyClientMaxBodySize: "40mb" },
};

export default nextConfig;
