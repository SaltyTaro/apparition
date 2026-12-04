// The Web_App's Fetch_Stack (design.md "Fetch stack", Requirement 23), outermost first:
//
//   allowlistedFetch(API_HOSTS, createPoliteFetch({ fetch: recordRetrieval(baseFetch, retrievals, now),
//                                                   now, sleep, cache }))
//
// Rate limiting (1 request per second per host), the Apparition User-Agent, cache-first reads,
// the 2xx cache write and backoff all come from core's `createPoliteFetch` (Requirement 23.5).
// This module adds only the host allowlist, the Retrieval_Log and the disk-backed HTTP_Cache.
//
// server/ is the Web_App's I/O layer, so this file may touch the disk.

import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createPoliteFetch } from "@apparition/core";
import type { ResponseCache, ResponseCacheEntry } from "@apparition/core";

/** The only hosts the server may fetch: the board APIs `fetchBoard` builds URLs for. */
export const API_HOSTS = [
  "boards-api.greenhouse.io",
  "api.lever.co",
  "api.eu.lever.co",
  "api.ashbyhq.com",
] as const;

/** HTTP_Cache entry lifetime: older entries are misses, so the board is fetched again (23.6). */
export const HTTP_CACHE_TTL_MS = 60 * 60 * 1000;

/** The error every refused request rejects with (Requirement 23.2). */
const HOST_NOT_ALLOWED = "host not allowed";

// ---------------------------------------------------------------------------------------------
// Host allowlist
// ---------------------------------------------------------------------------------------------

/** The URL `fetch(input)` would request, or `undefined` when it does not parse. */
function requestUrl(input: string | URL | Request): URL | undefined {
  let href: string;
  if (typeof input === "string") href = input;
  else if (input instanceof URL) href = input.href;
  else href = input.url;
  try {
    return new URL(href);
  } catch {
    return undefined;
  }
}

/** True for an IPv4 dotted literal (as the URL parser normalizes it) or a bracketed IPv6 one. */
function isIpLiteral(hostname: string): boolean {
  return hostname.startsWith("[") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname);
}

/**
 * True when `url` is `https:`, on the default port, with no userinfo, not an IP literal, and
 * with a host name exactly equal to one of `hosts`.
 */
export function isAllowedUrl(url: URL, hosts: readonly string[]): boolean {
  if (url.protocol !== "https:") return false;
  // The URL parser drops a default port, so any non-empty port is a non-default one.
  if (url.port !== "") return false;
  if (url.username !== "" || url.password !== "") return false;
  const host = url.hostname.toLowerCase();
  if (isIpLiteral(host)) return false;
  return hosts.includes(host);
}

/**
 * Wraps `inner` so a request whose URL is not allowed rejects with
 * `TypeError("host not allowed")` before `inner` is called (no I/O at all).
 */
export function allowlistedFetch(hosts: readonly string[], inner: typeof fetch): typeof fetch {
  return async function allowlisted(
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> {
    const url = requestUrl(input);
    if (url === undefined || !isAllowedUrl(url, hosts)) throw new TypeError(HOST_NOT_ALLOWED);
    return inner(input, init);
  };
}

// ---------------------------------------------------------------------------------------------
// Retrieval_Log
// ---------------------------------------------------------------------------------------------

/** The real network retrieval time (Epoch_Ms) per upstream URL (Retrieval_Log). */
export interface RetrievalLog {
  /** The logged retrieval time for `url`, or `undefined` when none is known. */
  get(url: string): number | undefined;
  /** Records `retrievedAt` for `url`, replacing any earlier time. Non-finite times are ignored. */
  record(url: string, retrievedAt: number): void;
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
    record(url, retrievedAt) {
      if (Number.isFinite(retrievedAt)) times.set(urlKey(url), retrievedAt);
    },
  };
}

/**
 * Wraps the real network fetch: every 2xx response it returns is logged in `log` with
 * `now()` as its retrieval time. Only 2xx responses are cached by Polite_Fetch, so only those
 * need a retrieval time. Rejections and the response itself pass through unchanged.
 */
export function recordRetrieval(
  baseFetch: typeof fetch,
  log: RetrievalLog,
  now: () => number,
): typeof fetch {
  return async function recorded(
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> {
    const response = await baseFetch(input, init);
    if (response.status >= 200 && response.status <= 299) {
      const url = requestUrl(input);
      if (url !== undefined) log.record(url.href, now());
    }
    return response;
  };
}

// ---------------------------------------------------------------------------------------------
// HTTP_Cache over .cache/
// ---------------------------------------------------------------------------------------------

/** What one `.cache/<sha256(url)>.json` file holds. */
interface StoredEntry {
  entry: ResponseCacheEntry;
  /** Epoch_Ms the entry was written. */
  storedAt: number;
  /** Epoch_Ms of the real network retrieval, from the Retrieval_Log. */
  retrievedAt?: number;
}

export interface FileResponseCacheOptions {
  /** Entries older than this are misses. Defaults to HTTP_CACHE_TTL_MS (1 h). */
  ttlMs?: number;
  /** Current time, Epoch_Ms. */
  now(): number;
  /** Source of `retrievedAt` on write; refreshed from the stored value on a hit. */
  retrievals: RetrievalLog;
  /** Called once if the directory turns out not to be writable. */
  onFallback?(error: unknown): void;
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

/** The cache file name for a URL: lower-case hex SHA-256 of the normalized URL. */
export function cacheFileName(url: string): string {
  return `${createHash("sha256").update(urlKey(url)).digest("hex")}.json`;
}

/**
 * Core's `ResponseCache` over `<dir>/<sha256(url)>.json`, storing `{ entry, storedAt, retrievedAt }`.
 *
 * - `get` returns `undefined` when the entry is older than `ttlMs` (Requirement 23.6), or when
 *   it has no finite `retrievedAt` (Requirement 23.9). A hit copies the stored `retrievedAt`
 *   into the Retrieval_Log, so it survives a server restart.
 * - `set` stores the Retrieval_Log time for the URL. If `dir` can't be written (for example a
 *   read-only standalone deploy), the cache switches to an in-memory map for the rest of the
 *   process (Requirement 23.7). Neither method ever rejects.
 */
export function fileResponseCache(dir: string, opts: FileResponseCacheOptions): ResponseCache {
  const ttlMs = opts.ttlMs ?? HTTP_CACHE_TTL_MS;
  const memory = new Map<string, StoredEntry>();
  let useMemory = false;
  let dirReady: Promise<void> | undefined;

  function usable(stored: StoredEntry | undefined): StoredEntry | undefined {
    if (stored === undefined) return undefined;
    const age = opts.now() - stored.storedAt;
    if (!Number.isFinite(age) || age > ttlMs) return undefined;
    if (stored.retrievedAt === undefined || !Number.isFinite(stored.retrievedAt)) return undefined;
    return stored;
  }

  async function readDisk(url: string): Promise<StoredEntry | undefined> {
    try {
      return parseStored(await readFile(join(dir, cacheFileName(url)), "utf8"));
    } catch {
      return undefined;
    }
  }

  async function writeDisk(url: string, stored: StoredEntry): Promise<void> {
    dirReady ??= mkdir(dir, { recursive: true }).then(() => undefined);
    await dirReady;
    const file = join(dir, cacheFileName(url));
    // Write then rename, so a concurrent reader never sees a half-written file.
    const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    await writeFile(tmp, JSON.stringify(stored), "utf8");
    await rename(tmp, file);
  }

  return {
    async get(url) {
      const key = urlKey(url);
      // Memory first (only filled after a fallback), then the disk, which may still hold
      // readable entries even when it can't be written.
      const stored = usable(memory.get(key) ?? (await readDisk(key)));
      if (stored === undefined) return undefined;
      // `usable` guarantees a finite retrievedAt.
      opts.retrievals.record(key, stored.retrievedAt as number);
      return stored.entry;
    },

    async set(url, entry) {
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
          opts.onFallback?.(error);
        }
      }
      memory.set(key, stored);
    },
  };
}

/** An in-memory `ResponseCache` with the same TTL and retrieval-time rules (fixture mode). */
export function memoryResponseCache(
  opts: Omit<FileResponseCacheOptions, "onFallback">,
): ResponseCache {
  const ttlMs = opts.ttlMs ?? HTTP_CACHE_TTL_MS;
  const memory = new Map<string, StoredEntry>();
  return {
    get(url) {
      const key = urlKey(url);
      const stored = memory.get(key);
      if (stored === undefined) return undefined;
      const age = opts.now() - stored.storedAt;
      if (!Number.isFinite(age) || age > ttlMs) return undefined;
      if (stored.retrievedAt === undefined || !Number.isFinite(stored.retrievedAt)) return undefined;
      opts.retrievals.record(key, stored.retrievedAt);
      return stored.entry;
    },
    set(url, entry) {
      const key = urlKey(url);
      const stored: StoredEntry = { entry, storedAt: opts.now() };
      const retrievedAt = opts.retrievals.get(key);
      if (retrievedAt !== undefined) stored.retrievedAt = retrievedAt;
      memory.set(key, stored);
    },
  };
}

// ---------------------------------------------------------------------------------------------
// The whole stack
// ---------------------------------------------------------------------------------------------

export interface FetchStackOptions {
  /** `globalThis.fetch`, or `fixtureFetch` in fixture mode. */
  baseFetch: typeof fetch;
  now(): number;
  sleep(ms: number): Promise<void>;
  /** Normally `fileResponseCache(".cache/", …)`. */
  cache: ResponseCache;
  retrievals: RetrievalLog;
}

/**
 * `allowlistedFetch(API_HOSTS, createPoliteFetch({ fetch: recordRetrieval(baseFetch), now, sleep, cache }))`.
 * Pass the result as `fetch` to every core `fetchBoard` call (Requirement 23.1).
 */
export function createFetchStack(opts: FetchStackOptions): typeof fetch {
  const polite = createPoliteFetch({
    fetch: recordRetrieval(opts.baseFetch, opts.retrievals, opts.now),
    now: opts.now,
    sleep: opts.sleep,
    cache: opts.cache,
  });
  return allowlistedFetch(API_HOSTS, polite);
}
