import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// apps/web test config. Runs standalone (`npm test --workspace apps/web`) and as a project of the
// root vitest config.
//
// Environment: node by default. Component tests (`*.test.tsx`) run in jsdom and must start with
// the docblock `// @vitest-environment jsdom`; test/setup.ts fails any .tsx test that forgets it.
// (vitest 3.2 deprecates environmentMatchGlobs, so the per-file docblock is the supported way.)
export default defineConfig({
  plugins: [react()],
  test: {
    name: "web",
    environment: "node",
    include: ["test/**/*.test.ts", "test/**/*.test.tsx"],
    exclude: ["e2e/**", "node_modules/**", ".next/**"],
    setupFiles: ["./test/setup.ts"],
    // Memory cap for standalone runs. When run as a project of the root config, vitest 3.2 uses
    // the root's maxWorkers/minWorkers instead.
    maxWorkers: 4,
    minWorkers: 1,
  },
});
