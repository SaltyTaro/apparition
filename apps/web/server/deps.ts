// The process-wide ServerDeps (design.md "Server services", Requirements 23.1, 30.5, 33.1).
//
// `serverDeps()` reads `APPARITION_FIXTURES` once and builds one Fetch_Stack for the whole
// process, so the 1 request per second per host limit is shared by every request:
//
// - Live mode: `globalThis.fetch`, `Date.now`, real `setTimeout` sleeps and the disk-backed
//   HTTP_Cache under `<repo>/.cache/`.
// - Fixture_Mode (`APPARITION_FIXTURES=1`): `fixtureFetch` (recorded responses, 404 otherwise),
//   an in-memory HTTP_Cache, and a fixed `now` equal to the latest fixture sidecar `retrievedAt`.
//   `sleep` resolves at once: with a fixed clock a real wait would only slow tests down, and no
//   upstream host is contacted, so there is nobody to be polite to. The Retrieval_Log records
//   each fixture's own sidecar `retrievedAt`, so citations show when the response was recorded.
//
// Either way the requests go through `createFetchStack` (allowlist + core Polite_Fetch), so the
// end-to-end path in fixture mode is the real path.
//
// The deps live on `globalThis` so Next.js dev-mode module reloads reuse the same stack.

import path from "node:path";
import { repoRoot } from "./data";
import {
  createFetchStack,
  createRetrievalLog,
  fileResponseCache,
  memoryResponseCache,
  type RetrievalLog,
} from "./fetch-stack";
import { createFixtureFetch, fixtureIndex, type FixtureIndex } from "./fixture-fetch";
import type { ServerDeps, ServerLog } from "./types";

/** The environment variable that turns on Fixture_Mode (documented in `.env.example`). */
export const FIXTURES_ENV = "APPARITION_FIXTURES";

/** True when `value` (an environment variable) turns Fixture_Mode on: `1` or `true`. */
export function isFixtureMode(value: string | undefined): boolean {
  const v = value?.trim().toLowerCase();
  return v === "1" || v === "true";
}

// ---------------------------------------------------------------------------------------------
// Server log

/** Detail keys whose values are never logged. */
const SECRET_KEY = /secret|password|passwd|api[-_]?key|auth|cookie|credential|bearer|session/i;
const MAX_STRING = 300;

function safeValue(value: unknown, depth: number): unknown {
  if (value instanceof Error) {
    // Name and message only: no stack, no `cause` chains that may carry request objects.
    return { name: value.name, message: value.message.slice(0, MAX_STRING) };
  }
  if (typeof value === "string") return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
  if (value === null || typeof value !== "object") return value;
  if (depth >= 2) return "[object]";
  if (Array.isArray(value)) return value.slice(0, 10).map((v) => safeValue(v, depth + 1));
  return safeDetail(value as Record<string, unknown>, depth + 1);
}

function safeDetail(detail: Record<string, unknown>, depth = 0): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(detail)) {
    out[key] = SECRET_KEY.test(key) ? "[redacted]" : safeValue(value, depth);
  }
  return out;
}

/**
 * A console-backed ServerLog. Detail values are shallow-copied with secret-looking keys
 * redacted, errors reduced to name and message, and long strings cut, so no secret, header or
 * upstream response body reaches the log.
 */
export function consoleServerLog(sink: Pick<Console, "warn" | "error"> = console): ServerLog {
  return {
    warn(message, detail) {
      if (detail === undefined) sink.warn(`[apparition] ${message}`);
      else sink.warn(`[apparition] ${message}`, safeDetail(detail));
    },
    error(message, detail) {
      if (detail === undefined) sink.error(`[apparition] ${message}`);
      else sink.error(`[apparition] ${message}`, safeDetail(detail));
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Building the deps

const realSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

const immediateSleep = (): Promise<void> => Promise.resolve();

/** A Retrieval_Log that records a fixture URL's sidecar `retrievedAt` instead of the clock. */
function fixtureRetrievalLog(index: FixtureIndex): RetrievalLog {
  const inner = createRetrievalLog();
  return {
    get: (url) => inner.get(url),
    record(url, retrievedAt) {
      let recorded = retrievedAt;
      try {
        recorded = index.byUrl.get(new URL(url).href)?.retrievedAt ?? retrievedAt;
      } catch {
        // Not a URL: keep the given time.
      }
      inner.record(url, recorded);
    },
  };
}

export interface CreateServerDepsOptions {
  /** The value of `APPARITION_FIXTURES`. */
  fixtures?: string | undefined;
  /** Repo root for `.cache/`. Defaults to `repoRoot()`. */
  root?: string;
  /** Fixture index. Defaults to the repo's `packages/core/test/fixtures/`. */
  index?: FixtureIndex;
  log?: ServerLog;
}

/** Builds a fresh ServerDeps. `serverDeps()` calls this once per process. */
export function createServerDeps(opts: CreateServerDepsOptions = {}): ServerDeps {
  const log = opts.log ?? consoleServerLog();

  if (isFixtureMode(opts.fixtures)) {
    const index = opts.index ?? fixtureIndex();
    let fixed = index.latestRetrievedAt;
    if (fixed === undefined) {
      fixed = Date.now();
      log.warn("Fixture mode: no fixture boards found; using the start time as now");
    }
    const at = fixed;
    const now = (): number => at;
    const retrievals = fixtureRetrievalLog(index);
    const fetch = createFetchStack({
      baseFetch: createFixtureFetch(index),
      now,
      sleep: immediateSleep,
      cache: memoryResponseCache({ now, retrievals }),
      retrievals,
    });
    return { fetch, now, retrievals, log };
  }

  const now = (): number => Date.now();
  const retrievals = createRetrievalLog();
  const cacheDir = path.join(opts.root ?? repoRoot(), ".cache");
  const fetch = createFetchStack({
    // Late-bound so a test or runtime that replaces globalThis.fetch is honoured.
    baseFetch: (input, init) => globalThis.fetch(input, init),
    now,
    sleep: realSleep,
    cache: fileResponseCache(cacheDir, {
      now,
      retrievals,
      onFallback: (error) =>
        log.warn("HTTP cache directory is not writable; keeping entries in memory", { error }),
    }),
    retrievals,
  });
  return { fetch, now, retrievals, log };
}

const GLOBAL_KEY = Symbol.for("apparition.serverDeps");
type DepsHolder = { [GLOBAL_KEY]?: ServerDeps };

/**
 * The process-wide ServerDeps: built on first call from `APPARITION_FIXTURES` (read once) and
 * kept on `globalThis`, so every request and every dev reload shares one Fetch_Stack.
 */
export function serverDeps(): ServerDeps {
  const holder = globalThis as DepsHolder;
  holder[GLOBAL_KEY] ??= createServerDeps({ fixtures: process.env[FIXTURES_ENV] });
  return holder[GLOBAL_KEY];
}
