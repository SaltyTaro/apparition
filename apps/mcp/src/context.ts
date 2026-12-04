// The MCP server's environment and shared dependencies (census-mcp design.md, "context.ts").
//
// - `readEnv` turns the four APPARITION_* variables into a Config (Requirements 15.8, 15.10,
//   15.11, 15.12). It takes the env object as a parameter, so tests never read `process.env`.
// - `createContext` builds the process's single Fetch_Stack (15.8): the MCP host allowlist
//   (15.13), core's Polite_Fetch, the disk Response_Cache with the TTL, the Retrieval_Log and
//   Offline_Mode. `server.ts` calls it once per process. The clock is read by each tool once per
//   call (15.14); nothing here caches "now".
// - Every log line goes to standard error (15.3). None of the variables is a secret, and no
//   header or response body is ever logged.

import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Provider } from "@apparition/core";
import { createFetchStack, MCP_HOSTS, type RetrievalLog } from "@apparition/census/io";
import { createDataStore, type DataFiles, type DataStore } from "./data.js";

/** Cache entry lifetime when `APPARITION_CACHE_TTL_HOURS` is unset or invalid (15.10). */
export const DEFAULT_TTL_HOURS = 6;

const HOUR_MS = 3_600_000;

/** A plain decimal number such as `6`, `0.5` or `12.25` (no sign, exponent or hex). */
const DECIMAL_RE = /^\d+(?:\.\d+)?$/;

export interface Config {
  /** Census data directory: `APPARITION_DATA_DIR`, default `<repoRoot>/census/data` (15.12). */
  dataDir: string;
  /** Response_Cache directory: `APPARITION_CACHE_DIR`, default `<repoRoot>/.cache` (15.8). */
  cacheDir: string;
  /** Cache entry lifetime in ms, from `APPARITION_CACHE_TTL_HOURS` (15.10). */
  ttlMs: number;
  /** Offline_Mode: `APPARITION_OFFLINE=1` (15.11). */
  offline: boolean;
  /** Absolute repository root; relative directory variables resolve against it. */
  repoRoot: string;
}

/** Writes one line to standard error. stdout carries only the MCP protocol (15.3). */
export function stderrLog(line: string): void {
  process.stderr.write(`${line}\n`);
}

/**
 * The repository root, three levels up from this module's URL. That is the root both for the
 * bundle (`apps/mcp/dist/server.mjs`) and for the source (`apps/mcp/src/context.ts`).
 */
export function defaultRepoRoot(moduleUrl: string = import.meta.url): string {
  return fileURLToPath(new URL("../../../", moduleUrl));
}

/** The variable's value trimmed, or `undefined` when unset or blank. */
function setting(env: Readonly<Record<string, string | undefined>>, name: string): string | undefined {
  const value = env[name]?.trim();
  return value === undefined || value === "" ? undefined : value;
}

function directory(value: string | undefined, repoRoot: string, fallback: string): string {
  if (value === undefined) return resolve(repoRoot, fallback);
  return isAbsolute(value) ? resolve(value) : resolve(repoRoot, value);
}

/**
 * Reads the server's Config from `env` (pass `process.env` in production, a plain object in
 * tests). Blank values count as unset. A `APPARITION_CACHE_TTL_HOURS` that is not a positive
 * decimal number falls back to {@link DEFAULT_TTL_HOURS} and logs one warning through `warn`
 * (15.10). Only the exact value `1` turns on Offline_Mode (15.11).
 */
export function readEnv(
  env: Readonly<Record<string, string | undefined>>,
  repoRoot: string,
  warn: (line: string) => void = stderrLog,
): Config {
  const root = resolve(repoRoot);

  let ttlHours = DEFAULT_TTL_HOURS;
  const ttlRaw = setting(env, "APPARITION_CACHE_TTL_HOURS");
  if (ttlRaw !== undefined) {
    const hours = DECIMAL_RE.test(ttlRaw) ? Number(ttlRaw) : Number.NaN;
    if (Number.isFinite(hours) && hours > 0) {
      ttlHours = hours;
    } else {
      // The value is not a secret, but it is cut short so a pasted blob cannot flood the log.
      warn(
        `apparition-mcp: APPARITION_CACHE_TTL_HOURS=${JSON.stringify(ttlRaw.slice(0, 40))} ` +
          `is not a positive number of hours; using ${DEFAULT_TTL_HOURS}.`,
      );
    }
  }

  return {
    dataDir: directory(setting(env, "APPARITION_DATA_DIR"), root, "census/data"),
    cacheDir: directory(setting(env, "APPARITION_CACHE_DIR"), root, ".cache"),
    ttlMs: ttlHours * HOUR_MS,
    offline: setting(env, "APPARITION_OFFLINE") === "1",
    repoRoot: root,
  };
}

/**
 * Reads a board's Internet Archive history through the Context's fetch (Archive_Reader,
 * Requirement 23). Unset until tasks.md 16.6 wires `fetchBoardHistory`, which also narrows the
 * result type to `BoardHistory`; tools treat an unset reader as "history unavailable".
 */
export type HistoryReader = (provider: Provider, board: string) => Promise<unknown>;

export interface Context {
  /** Current time, Epoch_Ms. Each tool reads it once per call and passes it on (15.14). */
  clock(): number;
  /** The process's single Fetch_Stack (15.8, 15.10, 15.11, 15.13). */
  fetch: typeof fetch;
  /** Real retrieval time per upstream URL, including cache hits (15.9). */
  retrievals: RetrievalLog;
  /** Writes one line to standard error (15.3). */
  log(line: string): void;
  /** Seeds, companies.json, census-summary text and WARN notices, all read lazily. */
  data: DataStore;
  /** Optional Archive_Reader; see {@link HistoryReader}. */
  history?: HistoryReader;
  /** The Config this Context was built from. */
  config: Config;
}

/** Injectable dependencies of {@link createContext}; production uses the defaults. */
export interface ContextDeps {
  /** The real network under the Fetch_Stack. Default: `globalThis.fetch` at creation time. */
  baseFetch?: typeof fetch;
  /** Default: `Date.now`. */
  now?(): number;
  /** Default: a `setTimeout`-based sleep. */
  sleep?(ms: number): Promise<void>;
  /** Default: {@link stderrLog}. */
  log?(line: string): void;
  /** File access for the DataStore. Default: `node:fs/promises`. */
  files?: DataFiles;
  /** Archive_Reader. Default: unset. */
  history?: HistoryReader;
}

function realSleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

/** Builds the Context. Call it once per process: it owns the one Fetch_Stack (15.8). */
export function createContext(config: Config, deps: ContextDeps = {}): Context {
  const now = deps.now ?? (() => Date.now());
  const log = deps.log ?? stderrLog;
  const stack = createFetchStack({
    hosts: MCP_HOSTS,
    cacheDir: config.cacheDir,
    ttlMs: config.ttlMs,
    offline: config.offline,
    baseFetch: deps.baseFetch ?? globalThis.fetch,
    now,
    sleep: deps.sleep ?? realSleep,
  });
  const context: Context = {
    clock: () => now(),
    fetch: stack.fetch,
    retrievals: stack.retrievals,
    log: (line) => log(line),
    data: createDataStore(config.dataDir, {
      log: (line) => log(line),
      ...(deps.files === undefined ? {} : { files: deps.files }),
    }),
    config,
  };
  if (deps.history !== undefined) context.history = deps.history;
  return context;
}
