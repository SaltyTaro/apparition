import { defineConfig } from "vitest/config";

// apps/mcp test config. Runs standalone (`npm test --workspace apparition-mcp`) and as a project
// of the root vitest config. test/setup.ts makes any call to the global fetch fail the current
// test (Requirement 24.4): MCP tests use recorded fixtures and injected fakes only.
export default defineConfig({
  test: {
    name: "mcp",
    environment: "node",
    include: ["test/**/*.test.ts"],
    setupFiles: ["./test/setup.ts"],
    // Rebuilds dist/server.mjs for test/stdio.test.ts, only when it is missing or stale.
    globalSetup: ["./test/global-setup.ts"],
    // Memory cap for standalone runs. When run as a project of the root config, vitest 3.2
    // uses the root's maxWorkers/minWorkers instead.
    maxWorkers: 4,
    minWorkers: 1,
  },
});
