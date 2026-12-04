import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

// Repo root (apps/web/../..). Tracing from the root lets the standalone build pick up files
// outside apps/web: the workspace package, content/, census/data/ and the core fixtures.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: repoRoot,
  // Globs are relative to apps/web. Every route may read these data files at runtime.
  outputFileTracingIncludes: {
    "/**": [
      "../../content/**/*",
      "../../census/data/**/*",
      // Fixture mode (APPARITION_FIXTURES=1) serves recorded board responses from here, read-only.
      "../../packages/core/test/fixtures/**/*",
    ],
  },
  // @apparition/core ships TypeScript sources (its "exports" point at src/index.ts).
  transpilePackages: ["@apparition/core"],
  // Core's sources use NodeNext-style relative imports ("./weights.js" for weights.ts). Turbopack
  // (Next 16.5) does not map a ".js" specifier to a ".ts" file and has no extensionAlias option,
  // so `dev` and `build` run with `--webpack`, and webpack tries .ts/.tsx before .js here.
  webpack: (config: { resolve?: { extensionAlias?: Record<string, string[]> } }) => {
    config.resolve ??= {};
    config.resolve.extensionAlias = {
      ...config.resolve.extensionAlias,
      ".js": [".ts", ".tsx", ".js"],
      ".mjs": [".mts", ".mjs"],
    };
    return config;
  },
};

export default nextConfig;
