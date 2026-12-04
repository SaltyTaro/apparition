#!/usr/bin/env node
// Starts the built standalone Web_App for the Playwright smoke test (haunted-ui task 11.1,
// Requirement 33.1). Run `npm run build -w apps/web` first.
//
// `output: "standalone"` with `outputFileTracingRoot` at the repo root puts the server at
// `.next/standalone/apps/web/server.js`, but it does not copy `.next/static` or `public/`.
// This script copies both next to the server (overwriting, so a rebuild's assets are always
// current), then runs server.js with:
//
// - PORT (default 3100) and HOSTNAME=127.0.0.1, so it only listens locally;
// - APPARITION_FIXTURES=1, so every board request is served from recorded fixtures.
//
// The server's cwd is the standalone app dir, so `repoRoot()` resolves to `.next/standalone`,
// which holds the traced content/, census/data/ and packages/core/test/fixtures/.

import { spawn } from "node:child_process";
import { cpSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const standaloneApp = path.join(webDir, ".next", "standalone", "apps", "web");
const server = path.join(standaloneApp, "server.js");

if (!existsSync(server)) {
  console.error(
    `start-standalone: ${path.relative(webDir, server)} not found. ` +
      "Build first: npm run build -w apps/web",
  );
  process.exit(1);
}

const copies = [
  [path.join(webDir, ".next", "static"), path.join(standaloneApp, ".next", "static")],
  [path.join(webDir, "public"), path.join(standaloneApp, "public")],
];
for (const [from, to] of copies) {
  if (existsSync(from)) cpSync(from, to, { recursive: true, force: true });
}

const port = process.env.PORT ?? "3100";
const child = spawn(process.execPath, [server], {
  cwd: standaloneApp,
  stdio: "inherit",
  env: { ...process.env, PORT: port, HOSTNAME: "127.0.0.1", APPARITION_FIXTURES: "1" },
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}
child.on("exit", (code, signal) => {
  process.exit(code ?? (signal ? 1 : 0));
});
