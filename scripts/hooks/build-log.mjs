#!/usr/bin/env node
// PostTaskExec: append one line per completed spec task to docs/BUILD_LOG.md.
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { readHookInput, repoRoot } from "./lib.mjs";

const HEADER = `# Build log

Written by the \`build-log\` hook (\`.kiro/hooks/build-log.json\`) after each spec task Kiro runs.

| time (UTC) | spec | task | success |
|---|---|---|---|
`;

const cell = (v) => String(v ?? "unknown").replace(/\|/g, "\\|").replace(/\s+/g, " ").trim() || "unknown";

const input = await readHookInput();
const root = repoRoot(input);
const file = path.join(root, "docs", "BUILD_LOG.md");

const success =
  input.task_success === true ? "yes" : input.task_success === false ? "no" : "unknown";
const line = `| ${new Date().toISOString()} | ${cell(input.spec_name)} | ${cell(input.task_name)} | ${success} |\n`;

try {
  if (!existsSync(file)) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, HEADER);
  }
  appendFileSync(file, line);
} catch (err) {
  process.stderr.write(`build-log: could not write ${file}: ${err.message}\n`);
}
process.exit(0);
