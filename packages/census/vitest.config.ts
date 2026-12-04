import { defineConfig } from "vitest/config";

// packages/census test config. Runs standalone (`npm test --workspace @apparition/census`) and as
// a project of the root vitest config. test/setup.ts makes any call to the global fetch fail the
// current test (Requirement 24.4): census tests use recorded fixtures and injected fakes only.
export default defineConfig({
  test: {
    name: "census",
    environment: "node",
    include: ["test/**/*.test.ts"],
    setupFiles: ["./test/setup.ts"],
    // Memory cap for standalone runs. When run as a project of the root config, vitest 3.2
    // uses the root's maxWorkers/minWorkers instead.
    maxWorkers: 4,
    minWorkers: 1,
  },
});
