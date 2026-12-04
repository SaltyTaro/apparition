import { defineConfig } from "vitest/config";

// Root vitest config: run each workspace as its own project so per-package configs
// (for example packages/core/vitest.config.ts and its setup file) apply.
// scripts/hooks/*.test.mjs use node:test and are run with `node --test`, not vitest.
export default defineConfig({
  test: {
    projects: ["packages/*", "apps/*"],
    // Memory cap: a full run once exhausted RAM. In vitest 3.2 maxWorkers/minWorkers are
    // global (non-project) options, so this root value is the one that applies to all projects.
    maxWorkers: 4,
    minWorkers: 1,
  },
});
