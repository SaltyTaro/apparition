// Read-only data loaders for repository files (design.md "Data Models", "Error Handling",
// "Performance"; Requirements 2.1, 2.3, 2.4, 7.1, 7.8, 10.3, 16.1, 16.3, 16.5, 21.1–21.3, 21.5).
//
// - `loadStats()`          content/stats.json → validated StatsFile, or a data-unavailable UiError.
// - `loadCensusSummary()`  census/data/census-summary.json → CensusSummary, or undefined (empty
//                          state). Valid summaries are kept in `censusLru` (1 h).
// - `loadCensusCsv(name)`  the CSV named by a validated plain basename, read only from census/data/.
// - `loadWarnNotices()`    census/data/warn_notices.json, parsed once per process; [] if absent.
// - `loadContent(name)`    content/ui/<name>.md for a fixed list of names; undefined if absent.
//
// Paths are resolved from the repo root (see `repoRoot`), so they work in dev (cwd apps/web), in
// tests and in the standalone build (outputFileTracingRoot = repo root, server cwd apps/web).
// Every loader takes optional deps so tests can point it at a temporary directory.

import { existsSync, readFileSync, statSync } from "node:fs";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import type { LayoffNotice } from "@apparition/core";
import { isPlainBasename, parseCensusSummary, type CensusSummary } from "../lib/census-schema";
import { DATA_UNAVAILABLE_MESSAGE } from "../lib/messages";
import { parseSeedNames, type SeedNames } from "../lib/seed-names";
import { parseStats, type StatsFile } from "../lib/stats-schema";
import type { Result, UiError } from "../lib/types";
import { toLayoffNotices } from "../lib/warn";
import { routeCaches } from "./caches";

/** Environment variable that overrides repo-root discovery (an absolute path). */
export const ROOT_ENV = "APPARITION_ROOT";

/** The `content/ui/*.md` files the app reads. Nothing outside this list is ever opened. */
export const CONTENT_NAMES = [
  "what-a-ghost-job-is",
  "methodology",
  "caveats",
  "voice-rule",
  "apply-with-eyes-open",
  "ghost-watch",
  "employer-reply",
  "data-sources",
  "limitations",
] as const;

export type ContentName = (typeof CONTENT_NAMES)[number];

const CONTENT_NAME_SET: ReadonlySet<string> = new Set(CONTENT_NAMES);

export function isContentName(value: unknown): value is ContentName {
  return typeof value === "string" && CONTENT_NAME_SET.has(value);
}

/** The slice of an LRU the census loader needs (`censusLru` satisfies it). */
export interface SummaryCache {
  get(key: string): CensusSummary | undefined;
  set(key: string, value: CensusSummary): void;
}

export interface DataDeps {
  /** Repo root to read from. Defaults to `repoRoot()`. */
  root?: string;
  /** Server log. Defaults to `console.warn`. */
  log?: (message: string) => void;
  /** Census summary cache. Defaults to the process-wide `censusLru`. */
  cache?: SummaryCache;
}

const CENSUS_CACHE_KEY = "census-summary";

// ---------------------------------------------------------------------------------------------
// Repo root

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** A directory is the repo root when its package.json declares workspaces, or (in the standalone
 * output, which may not carry the root package.json) when it holds both `content/` and `census/`. */
function looksLikeRoot(dir: string): boolean {
  const pkg = path.join(dir, "package.json");
  if (existsSync(pkg)) {
    try {
      const json: unknown = JSON.parse(readFileSync(pkg, "utf8"));
      if (typeof json === "object" && json !== null && "workspaces" in json) return true;
    } catch {
      // An unreadable package.json is not a root marker; keep walking.
    }
  }
  return isDir(path.join(dir, "content")) && isDir(path.join(dir, "census"));
}

/** Walks up from `start` to the first directory that looks like the repo root. */
export function findRepoRoot(start: string): string | undefined {
  let dir = path.resolve(start);
  for (;;) {
    if (looksLikeRoot(dir)) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

let cachedRoot: string | undefined;

/**
 * The repo root: `$APPARITION_ROOT` when set, else found by walking up from `process.cwd()`,
 * else `process.cwd()`. Resolved once per process.
 */
export function repoRoot(): string {
  if (cachedRoot !== undefined) return cachedRoot;
  const fromEnv = process.env[ROOT_ENV];
  cachedRoot =
    fromEnv !== undefined && fromEnv.trim().length > 0
      ? path.resolve(fromEnv)
      : (findRepoRoot(process.cwd()) ?? process.cwd());
  return cachedRoot;
}

// ---------------------------------------------------------------------------------------------
// Helpers

function defaultLog(message: string): void {
  console.warn(message);
}

function isMissing(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

/** Reads a UTF-8 file; undefined when it doesn't exist. Other errors are logged, then undefined. */
async function readText(file: string, log: (m: string) => void): Promise<string | undefined> {
  try {
    return await readFile(file, "utf8");
  } catch (err) {
    if (!isMissing(err)) log(`data: could not read ${path.basename(file)}`);
    return undefined;
  }
}

/** Reads and parses a JSON file. `missing` when absent, `invalid` when it isn't JSON. */
async function readJson(
  file: string,
  log: (m: string) => void,
): Promise<{ kind: "ok"; value: unknown } | { kind: "missing" } | { kind: "invalid" }> {
  const text = await readText(file, log);
  if (text === undefined) return { kind: "missing" };
  try {
    return { kind: "ok", value: JSON.parse(text) as unknown };
  } catch {
    return { kind: "invalid" };
  }
}

/** True when `child` is `parent` itself or inside it (both absolute, normalized). */
function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function dataUnavailable(): UiError {
  return { kind: "data-unavailable", status: 404, message: DATA_UNAVAILABLE_MESSAGE };
}

// ---------------------------------------------------------------------------------------------
// Loaders

/** content/stats.json, validated. Missing or invalid → data-unavailable (logged). */
export async function loadStats(deps: DataDeps = {}): Promise<Result<StatsFile, UiError>> {
  const log = deps.log ?? defaultLog;
  const read = await readJson(path.join(deps.root ?? repoRoot(), "content", "stats.json"), log);
  if (read.kind === "ok") {
    const stats = parseStats(read.value, log);
    if (stats !== undefined) return { ok: true, value: stats };
  }
  log(read.kind === "missing" ? "stats: content/stats.json is missing" : "stats: content/stats.json failed validation");
  return { ok: false, error: dataUnavailable() };
}

/**
 * census/data/census-summary.json, validated, or undefined (the empty state). A missing file is
 * the expected state before the census is published and is not logged. Only valid summaries are
 * cached, so a newly published file shows up on the next request.
 */
export async function loadCensusSummary(deps: DataDeps = {}): Promise<CensusSummary | undefined> {
  const cache = deps.cache ?? routeCaches<unknown, unknown, unknown, CensusSummary>().censusLru;
  const hit = cache.get(CENSUS_CACHE_KEY);
  if (hit !== undefined) return hit;

  const log = deps.log ?? defaultLog;
  const file = path.join(deps.root ?? repoRoot(), "census", "data", "census-summary.json");
  const read = await readJson(file, log);
  if (read.kind === "missing") return undefined;
  const summary = read.kind === "ok" ? parseCensusSummary(read.value, log) : undefined;
  if (summary === undefined) {
    log("census: census/data/census-summary.json failed validation");
    return undefined;
  }
  cache.set(CENSUS_CACHE_KEY, summary);
  return summary;
}

/**
 * The CSV in census/data/ named by `basename`, or undefined when the name isn't a plain `.csv`
 * basename, the file is missing, or it resolves (e.g. through a symlink) outside census/data/.
 */
export async function loadCensusCsv(basename: unknown, deps: DataDeps = {}): Promise<string | undefined> {
  if (!isPlainBasename(basename) || !basename.toLowerCase().endsWith(".csv")) return undefined;
  const log = deps.log ?? defaultLog;
  const dataDir = path.join(deps.root ?? repoRoot(), "census", "data");
  const file = path.join(dataDir, basename);
  if (path.dirname(file) !== dataDir) return undefined;
  try {
    const [realDir, realFile] = await Promise.all([realpath(dataDir), realpath(file)]);
    if (!isInside(realDir, realFile) || path.dirname(realFile) !== realDir) return undefined;
    return await readFile(realFile, "utf8");
  } catch (err) {
    if (!isMissing(err)) log("census: could not read the census CSV");
    return undefined;
  }
}

const warnByRoot = new Map<string, Promise<LayoffNotice[]>>();

/** census/data/warn_notices.json as Layoff_Notices, parsed once per process (per root); [] if absent. */
export function loadWarnNotices(deps: DataDeps = {}): Promise<LayoffNotice[]> {
  const root = deps.root ?? repoRoot();
  let pending = warnByRoot.get(root);
  if (pending === undefined) {
    const log = deps.log ?? defaultLog;
    pending = readJson(path.join(root, "census", "data", "warn_notices.json"), log).then((read) => {
      if (read.kind === "invalid") log("warn: census/data/warn_notices.json is not valid JSON");
      return read.kind === "ok" ? toLayoffNotices(read.value) : [];
    });
    warnByRoot.set(root, pending);
  }
  return pending;
}

const seedsByRoot = new Map<string, Promise<SeedNames>>();

/**
 * Company display names from census/data/seeds.csv (column `company`, keyed by provider + token),
 * parsed once per process (per root). An empty map when the file is absent or unreadable.
 */
export function loadSeedNames(deps: DataDeps = {}): Promise<SeedNames> {
  const root = deps.root ?? repoRoot();
  let pending = seedsByRoot.get(root);
  if (pending === undefined) {
    const log = deps.log ?? defaultLog;
    pending = readText(path.join(root, "census", "data", "seeds.csv"), log).then((text) =>
      text === undefined ? new Map<string, string>() : parseSeedNames(text),
    );
    seedsByRoot.set(root, pending);
  }
  return pending;
}

/** content/ui/<name>.md for a name in CONTENT_NAMES; undefined for any other name or a missing file. */
export async function loadContent(name: unknown, deps: DataDeps = {}): Promise<string | undefined> {
  if (!isContentName(name)) return undefined;
  const file = path.join(deps.root ?? repoRoot(), "content", "ui", `${name}.md`);
  return readText(file, deps.log ?? defaultLog);
}
