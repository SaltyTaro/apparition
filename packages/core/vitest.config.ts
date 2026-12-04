import { defineConfig } from "vitest/config";

// packages/core test config. Runs standalone (`npm test --workspace packages/core`) and as a
// project of the root vitest config. test/setup.ts makes any call to the global fetch fail the
// current test (Requirement 10.8): adapter tests must inject a fake fetch instead.
export default defineConfig({
  test: {
    name: "core",
    environment: "node",
    include: ["test/**/*.test.ts"],
    setupFiles: ["./test/setup.ts"],
    // Memory cap for standalone runs (a full run once exhausted RAM). When run as a project
    // of the root config, vitest 3.2 uses the root's maxWorkers/minWorkers instead.
    maxWorkers: 4,
    minWorkers: 1,
  },
});
