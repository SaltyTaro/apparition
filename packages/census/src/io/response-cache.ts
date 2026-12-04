// The disk Response_Cache shared with the web app (census-mcp design.md "response-cache.ts", D5).
//
// Files are `<dir>/<sha256(new URL(url).href)>.json` holding `{ entry, storedAt, retrievedAt }`,
// byte-compatible with apps/web/server/fetch-stack.ts, so the web app and the MCP server can
// share `.cache/` and each apply its own TTL. Core's `createPoliteFetch` stores only
// `{ status, headers, body }`; the first-received time (`retrievedAt`, from the Retrieval_Log)
// and the TTL are this module's job (Requirements 15.8 to 15.11).
//
// This is the census I/O shell, so it may touch the disk. It never logs URLs' headers, bodies or
// any secret: the one fallback warning names only the directory and the error code.

import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ResponseCache, ResponseCacheEntry } from "@apparition/core";

// ---------------------------------------------------------------------------------------------
// Retrieval_Log
// ---------------------------------------------------------------------------------------------

/** The real network retrieval time (Epoch_Ms) per upstream URL (Retrieval_Log). */
export interface RetrievalLog {
  /** The logged retrieval time for `url`, or `undefined` when none is known. */
  get(url: string): number | undefined;
  /** Records `t` for `url`, replacing any earlier time. Non-finite times are ignored. */
  record(url: string, t: number): void;
}

/** Normalizes a URL the way core's Polite_Fetch keys its cache (`URL.href`). */
function urlKey(url: string): string {
  try {
    return new URL(url).href;
  } catch {
    return url;
  }
}

/** An in-memory Retrieval_Log keyed by normalized URL. */
export function createRetrievalLog(): RetrievalLog {
  const times = new Map<string, number>();
  return {
    get: (url) => times.get(urlKey(url)),
    record(url, t) {
      if (Number.isFinite(t)) times.set(urlKey(url), t);
    },
  };
}

// ---------------------------------------------------------------------------------------------
// File format
// ---------------------------------------------------------------------------------------------

/** What one `<sha256(url)>.json` file holds (same shape as the web app's HTTP_Cache). */
interface StoredEntry {
  entry: ResponseCacheEntry;
  /** Epoch_Ms the entry was written. */
  storedAt: number;
  /** Epoch_Ms of the real network retrieval, from the Retrieval_Log. */
  retrievedAt?: number;
}

function isResponseCacheEntry(value: unknown): value is ResponseCacheEntry {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.status === "number" &&
    typeof v.body === "string" &&
    Array.isArray(v.headers) &&
    v.headers.every(
      (h: unknown) =>
        Array.isArray(h) && h.length === 2 && typeof h[0] === "string" && typeof h[1] === "string",
    )
  );
}

function parseStored(text: string): StoredEntry | undefined {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof json !== "object" || json === null) return undefined;
  const j = json as Record<string, unknown>;
  if (!isResponseCacheEntry(j.entry) || typeof j.storedAt !== "number") return undefined;
  const stored: StoredEntry = { entry: j.entry, storedAt: j.storedAt };
  if (typeof j.retrievedAt === "number") stored.retrievedAt = j.retrievedAt;
  return stored;
}

/** The cache file name for a URL: lower-case hex SHA-256 of the normalized URL, plus `.json`. */
export function cacheFileName(url: string): string {
  return `${createHash("sha256").update(urlKey(url)).digest("hex")}.json`;
}

// ---------------------------------------------------------------------------------------------
// fileResponseCache
// ---------------------------------------------------------------------------------------------

export interface FileResponseCacheOptions {
  /** Current time, Epoch_Ms. */
  now(): number;
  /** Entries older than this are misses. `undefined` = no expiry (pipeline); MCP: hours·3,600,000. */
  ttlMs?: number;
  /** Source of `retrievedAt` on write; receives the stored value on a hit (15.9). */
  retrievals: RetrievalLog;
  /** Offline_Mode: ignore the TTL, so any stored entry is a hit (15.11). */
  offline?: boolean;
  /** Where the single fallback warning goes. Defaults to standard error. */
  warn?(line: string): void;
}

/** A short, secret-free description of an I/O error: its code when it has one. */
function errorCode(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return error instanceof Error ? error.name : "unknown error";
}

/**
 * Core's `ResponseCache` over `<dir>/<sha256(url)>.json`.
 *
 * - `get` returns `undefined` when the file is missing or unreadable, when the entry has no
 *   finite `retrievedAt`, or when `now − storedAt > ttlMs` and the cache is not offline (15.10).
 *   A hit records the stored `retrievedAt` in the Retrieval_Log (15.9).
 * - `set` writes `retrievedAt` from the Retrieval_Log, via a temp file and rename.
 * - Neither method ever rejects. The first failed write logs one warning, and the cache then
 *   keeps new entries in memory for the rest of the process (existing disk files stay readable).
 */
export function fileResponseCache(dir: string, opts: FileResponseCacheOptions): ResponseCache {
  const memory = new Map<string, StoredEntry>();
  const warn = opts.warn ?? ((line: string) => void process.stderr.write(`${line}\n`));
  let useMemory = false;
  let dirReady: Promise<void> | undefined;

  function usable(stored: StoredEntry | undefined): (StoredEntry & { retrievedAt: number }) | undefined {
    if (stored === undefined) return undefined;
    const { retrievedAt } = stored;
    if (retrievedAt === undefined || !Number.isFinite(retrievedAt)) return undefined;
    if (opts.ttlMs !== undefined && opts.offline !== true) {
      const age = opts.now() - stored.storedAt;
      if (!Number.isFinite(age) || age > opts.ttlMs) return undefined;
    }
    return { ...stored, retrievedAt };
  }

  async function readDisk(key: string): Promise<StoredEntry | undefined> {
    try {
      return parseStored(await readFile(join(dir, cacheFileName(key)), "utf8"));
    } catch {
      return undefined;
    }
  }

  async function writeDisk(key: string, stored: StoredEntry): Promise<void> {
    dirReady ??= mkdir(dir, { recursive: true }).then(() => undefined);
    await dirReady;
    const file = join(dir, cacheFileName(key));
    // Write then rename, so a concurrent reader (another process sharing .cache/) never sees a
    // half-written file. The random part keeps two writers in one process apart.
    const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
    await writeFile(tmp, JSON.stringify(stored), "utf8");
    await rename(tmp, file);
  }

  return {
    async get(url) {
      try {
        const key = urlKey(url);
        const stored = usable(memory.get(key) ?? (await readDisk(key)));
        if (stored === undefined) return undefined;
        opts.retrievals.record(key, stored.retrievedAt);
        return stored.entry;
      } catch {
        // A throwing clock or log must not turn a cache read into a failed request.
        return undefined;
      }
    },

    async set(url, entry) {
      try {
        const key = urlKey(url);
        const stored: StoredEntry = { entry, storedAt: opts.now() };
        const retrievedAt = opts.retrievals.get(key);
        if (retrievedAt !== undefined) stored.retrievedAt = retrievedAt;

        if (!useMemory) {
          try {
            await writeDisk(key, stored);
            return;
          } catch (error) {
            useMemory = true;
            warn(
              `apparition: response cache directory ${dir} is not writable (${errorCode(error)}); ` +
                "keeping new cache entries in memory for this process",
            );
          }
        }
        memory.set(key, stored);
      } catch {
        // Never reject: a lost cache write only costs a later network request.
      }
    },
  };
}
