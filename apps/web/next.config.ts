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
};

export default nextConfig;
