// Vitest globalSetup for apps/mcp: makes sure `dist/server.mjs` is current before the stdio
// integration test spawns it (census-mcp Requirement 21.3).
//
// The bundle is rebuilt only when it is missing or older than one of its inputs (the MCP, core
// and census sources and the MCP package.json), so a normal test run costs a few `stat` calls.
import { execSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MCP_DIR = resolve(fileURLToPath(new URL("..", import.meta.url)));
const REPO_ROOT = resolve(MCP_DIR, "../..");
const BUNDLE = join(MCP_DIR, "dist/server.mjs");

const INPUTS = [
  join(MCP_DIR, "src"),
  join(MCP_DIR, "package.json"),
  join(REPO_ROOT, "packages/core/src"),
  join(REPO_ROOT, "packages/census/src"),
];

/** Newest mtime (ms) under `path`, or 0 when it does not exist. */
function newestMtime(path: string): number {
  let info;
  try {
    info = statSync(path);
  } catch {
    return 0;
  }
  if (!info.isDirectory()) return info.mtimeMs;
  let newest = info.mtimeMs;
  for (const name of readdirSync(path)) newest = Math.max(newest, newestMtime(join(path, name)));
  return newest;
}

export default function setup(): void {
  const bundleMtime = newestMtime(BUNDLE);
  const inputsMtime = Math.max(...INPUTS.map(newestMtime));
  if (bundleMtime > 0 && bundleMtime >= inputsMtime) return;
  execSync("npm run build --workspace apparition-mcp", { cwd: REPO_ROOT, stdio: ["ignore", "ignore", "inherit"] });
}
