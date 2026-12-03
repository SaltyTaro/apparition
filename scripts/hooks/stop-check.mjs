#!/usr/bin/env node
// Stop: run `npm run typecheck` if the root package.json defines it, and print the result.
// Always exits 0 so it reports without forcing the agent to keep working.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { readHookInput, readPackageJson, repoRoot, tail } from "./lib.mjs";

const input = await readHookInput();
const root = repoRoot(input);
const pkg = readPackageJson(path.join(root, "package.json"));
if (!pkg?.scripts?.typecheck) process.exit(0);

const res = spawnSync("npm", ["run", "-s", "typecheck"], {
  cwd: root,
  encoding: "utf8",
  timeout: 120_000,
  env: { ...process.env, CI: "1", FORCE_COLOR: "0" },
});

if (res.error?.code === "ETIMEDOUT" || res.signal === "SIGTERM") {
  console.log("stop-check: typecheck TIMED OUT after 120 s.");
} else if (res.status === 0) {
  console.log("stop-check: typecheck passed.");
} else {
  console.log("stop-check: typecheck FAILED.");
  console.log(tail(`${res.stdout ?? ""}\n${res.stderr ?? ""}`, 25));
}
process.exit(0);
