// The census command (census-mcp design.md "cli.ts"; Requirements 14.1–14.3, 5.3, 5.4).
//
// `npm run census` bundles this file to packages/census/dist/cli.mjs and runs it from the
// repository root. It wires the Node dependencies into `runCensus` and reports to stderr only.
//
// Secrets (14.3): this file reads no environment variable at all, and nothing it prints holds a
// header, a response body or an environment value. RunReport messages are already free of them.

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { nodeCensusFs } from "./census-fs.js";
import { createFetchStack, PIPELINE_HOSTS } from "./fetch-stack.js";
import { runCensus, type RunDeps, type RunOptions, type RunReport } from "./run.js";

export const USAGE = [
  "usage: npm run census -- [--now <ISO 8601>] [--offline] [--root <dir>]",
  "",
  "  --now <iso>    snapshot time, e.g. 2026-12-03T18:00:00Z (default: latest probed_at in seeds.csv)",
  "  --offline      no network; a board without a raw file is skipped as missing-raw",
  "  --root <dir>   repository root (default: the current directory)",
  "  --help         show this message",
].join("\n");

export type ParsedArgs =
  | { ok: true; help: true }
  | { ok: true; help: false; options: RunOptions }
  | { ok: false; message: string };

/**
 * Parses `--now <iso>` (or `--now=<iso>`), `--offline` and `--root <dir>` (or `--root=<dir>`).
 * `--root` is resolved against `cwd`. The `--now` value is checked by `runCensus` (5.3, 5.4),
 * so an unparseable one still fails before any output is written.
 */
export function parseArgs(argv: readonly string[], cwd: string): ParsedArgs {
  let now: string | undefined;
  let root: string | undefined;
  let offline = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    const eq = arg.indexOf("=");
    const name = arg.startsWith("--") && eq !== -1 ? arg.slice(0, eq) : arg;
    const inline = arg.startsWith("--") && eq !== -1 ? arg.slice(eq + 1) : undefined;

    if (name === "--help" || name === "-h") {
      if (inline !== undefined) return { ok: false, message: `census: ${name} takes no value` };
      return { ok: true, help: true };
    }
    if (name === "--offline") {
      if (inline !== undefined) return { ok: false, message: "census: --offline takes no value" };
      offline = true;
      continue;
    }
    if (name === "--now" || name === "--root") {
      let value = inline;
      if (value === undefined) {
        const next = argv[i + 1];
        if (next === undefined || next.startsWith("--")) {
          return { ok: false, message: `census: ${name} needs a value` };
        }
        value = next;
        i++;
      }
      if (value === "") return { ok: false, message: `census: ${name} needs a value` };
      if (name === "--now") {
        if (now !== undefined) return { ok: false, message: "census: --now was given more than once" };
        now = value;
      } else {
        if (root !== undefined) return { ok: false, message: "census: --root was given more than once" };
        root = value;
      }
      continue;
    }
    // The argument is echoed only when it looks like an option name, never as a free value.
    return {
      ok: false,
      message: arg.startsWith("-")
        ? `census: unknown option ${name}`
        : "census: unexpected argument (options are --now, --offline, --root, --help)",
    };
  }

  return {
    ok: true,
    help: false,
    options: { root: resolve(cwd, root ?? "."), offline, ...(now === undefined ? {} : { now }) },
  };
}

/** The `version` of packages/core/package.json under `root` (read-only; 12.1). */
async function readCoreVersion(root: string): Promise<string | { error: string }> {
  const path = join(root, "packages", "core", "package.json");
  let json: unknown;
  try {
    json = JSON.parse(await readFile(path, "utf8"));
  } catch {
    return { error: `census: could not read the version in ${path}` };
  }
  const version = typeof json === "object" && json !== null ? (json as { version?: unknown }).version : undefined;
  if (typeof version !== "string" || version === "") {
    return { error: `census: ${path} has no version` };
  }
  return version;
}

/** The success report: counts and output paths (14.2). */
export function formatReport(report: Extract<RunReport, { ok: true }>): string {
  return [
    "census: done",
    `  included boards:      ${report.boards}`,
    `  skipped seed rows:    ${report.skippedSeeds}`,
    `  skipped boards:       ${report.skippedBoards}`,
    `  counted postings:     ${report.counted}`,
    `  dated postings:       ${report.dated}`,
    `  matched layoff boards: ${report.layoffBoards}`,
    "  wrote:",
    ...report.outputs.map((p) => `    ${p}`),
  ].join("\n");
}

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

function sha256(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Runs the census with Node dependencies. Returns the exit status and also sets
 * `process.exitCode` (1 on any failure, 0 otherwise). Writes to stderr only.
 */
export async function main(argv: readonly string[]): Promise<number> {
  const log = (line: string): void => {
    process.stderr.write(`${line}\n`);
  };
  const finish = (code: number): number => {
    process.exitCode = code;
    return code;
  };

  const parsed = parseArgs(argv, process.cwd());
  if (!parsed.ok) {
    log(parsed.message);
    log(USAGE);
    return finish(1);
  }
  if (parsed.help) {
    log(USAGE);
    return finish(0);
  }
  const { options } = parsed;

  const coreVersion = await readCoreVersion(options.root);
  if (typeof coreVersion !== "string") {
    log(coreVersion.error);
    return finish(1);
  }

  const cacheDir = join(options.root, ".cache");
  const deps: RunDeps = {
    fs: nodeCensusFs(),
    clock: () => Date.now(),
    log,
    sha256,
    coreVersion,
    // Never built with --offline (2.7). run.ts builds it at most once and passes an allowUrl that
    // delegates to the board currently being fetched, so the per-board seed check holds (2.9).
    ...(options.offline
      ? {}
      : {
          fetchStack: (allowUrl: (url: URL) => boolean) =>
            createFetchStack({
              hosts: PIPELINE_HOSTS,
              cacheDir,
              offline: false,
              baseFetch: globalThis.fetch,
              now: () => Date.now(),
              sleep,
              allowUrl,
            }),
        }),
  };

  const report = await runCensus(options, deps);
  if (!report.ok) {
    log(report.message);
    return finish(1);
  }
  log(formatReport(report));
  return finish(0);
}

/** True when this module is the process entry point (the bundled dist/cli.mjs or `node cli.ts`). */
function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return import.meta.url === pathToFileURL(resolve(entry)).href;
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    const name = error instanceof Error ? error.name : "unknown error";
    process.stderr.write(`census: internal error (${name})\n`);
    process.exitCode = 1;
  });
}
