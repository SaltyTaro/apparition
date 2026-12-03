#!/usr/bin/env node
// PostToolUse (write tools): after a write under packages/core/src/, run the property tests.
// Skips quietly when packages/core or its test:props script does not exist yet.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { readHookInput, readPackageJson, repoRoot, tail, targetPath } from "./lib.mjs";

const input = await readHookInput();
const root = repoRoot(input);
const rel = targetPath(input, root);

if (!rel || !rel.startsWith("packages/core/src/")) process.exit(0);

const pkg = readPackageJson(path.join(root, "packages/core/package.json"));
if (!pkg?.scripts?.["test:props"]) process.exit(0);

const started = Date.now();
const res = spawnSync("npm", ["run", "-s", "test:props", "--workspace", "packages/core"], {
  cwd: root,
  encoding: "utf8",
  timeout: 120_000,
  env: { ...process.env, CI: "1", FORCE_COLOR: "0" },
});
const secs = ((Date.now() - started) / 1000).toFixed(1);

if (res.error?.code === "ETIMEDOUT" || res.signal === "SIGTERM") {
  console.log(`props-on-change: property tests TIMED OUT after 120 s (changed: ${rel}).`);
} else if (res.status === 0) {
  console.log(`props-on-change: property tests PASSED in ${secs} s (changed: ${rel}).`);
  const summary = tail(res.stdout, 3);
  if (summary) console.log(summary);
} else {
  console.log(`props-on-change: property tests FAILED in ${secs} s (changed: ${rel}).`);
  console.log(tail(`${res.stdout ?? ""}\n${res.stderr ?? ""}`, 25));
}
process.exit(0);
