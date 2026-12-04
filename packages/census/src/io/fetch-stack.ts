// The census and MCP Fetch_Stack (census-mcp design.md "fetch-stack.ts"), outermost first:
//
//   allowlisted(hosts, allowUrl)
//     → createPoliteFetch({ fetch: recordRetrieval(offline ? refuse : baseFetch), now, sleep, cache })
//
// Rate limiting (1 request per second per host), the Apparition User-Agent, cache-first reads,
// the 2xx cache write and backoff on 429/5xx all come from core's `createPoliteFetch` unchanged.
// This module adds only the host allowlist (Requirements 2.9, 15.13, 23.10), the Retrieval_Log
// (15.9), the disk Response_Cache (15.8, 15.10) and Offline_Mode (15.11).
//
// Every network call goes through the injected `baseFetch`; nothing here reads the global
// `fetch`, the clock or timers. The CLI and MCP wiring pass `globalThis.fetch`, `Date.now` and a
// real `sleep`.

import { createPoliteFetch } from "@apparition/core";
import { createRetrievalLog, fileResponseCache, type RetrievalLog } from "./response-cache.js";

/** The provider API hosts the pipeline may fetch (Requirement 2.9). No Internet Archive (23.10). */
export const PIPELINE_HOSTS = [
  "boards-api.greenhouse.io",
  "api.lever.co",
  "api.eu.lever.co",
  "api.ashbyhq.com",
] as const;

/** The hosts the MCP server may fetch: the provider APIs plus the Archive_Reader's (15.13). */
export const MCP_HOSTS = [...PIPELINE_HOSTS, "web.archive.org"] as const;

/** The message every refused request rejects with, before any I/O. */
const HOST_NOT_ALLOWED = "host not allowed";

/**
 * Rejection of the innermost fetch in Offline_Mode: the Response_Cache had no entry, and no
 * network request may be made (Requirement 15.11). Inside core's `fetchBoard` this becomes
 * `AdapterError("network", { cause: OfflineMissError })`.
 */
export class OfflineMissError extends Error {
  constructor(url?: string) {
    super(url === undefined ? "not available offline" : `not available offline: ${url}`);
    this.name = "OfflineMissError";
  }
}

// ---------------------------------------------------------------------------------------------
// Allowlist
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

/**
 * True for an IPv4 literal as the URL parser normalizes it (it rewrites forms such as `0x7f.1`
 * to dotted decimal) or a bracketed IPv6 literal.
 */
function isIpLiteral(hostname: string): boolean {
  return hostname.startsWith("[") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname);
}

/**
 * True when `url` is `https:`, on the default port, has no userinfo, is not an IP literal, has a
 * host name exactly equal to one of `hosts`, and (when given) passes `allowUrl`.
 */
export function isAllowedUrl(
  url: URL,
  hosts: readonly string[],
  allowUrl?: (url: URL) => boolean,
): boolean {
  if (url.protocol !== "https:") return false;
  // The URL parser drops a default port, so any non-empty port is a non-default one.
  if (url.port !== "") return false;
  if (url.username !== "" || url.password !== "") return false;
  const host = url.hostname.toLowerCase();
  if (isIpLiteral(host)) return false;
  if (!hosts.includes(host)) return false;
  return allowUrl === undefined || allowUrl(url);
}

/** Rejects a disallowed request with `TypeError("host not allowed")` before calling `inner`. */
function allowlisted(
  hosts: readonly string[],
  allowUrl: ((url: URL) => boolean) | undefined,
  inner: typeof fetch,
): typeof fetch {
  return async function allowlistedFetch(input, init) {
    const url = requestUrl(input);
    let allowed = false;
    if (url !== undefined) {
      try {
        allowed = isAllowedUrl(url, hosts, allowUrl);
      } catch {
        // A throwing `allowUrl` refuses the request rather than letting it through.
        allowed = false;
      }
    }
    if (!allowed) throw new TypeError(HOST_NOT_ALLOWED);
    return inner(input, init);
  };
}

/**
 * The pipeline's `allowUrl` for one seed (Requirement 2.9): the seed's `api_url` itself or, when
 * that URL is on `api.lever.co`, the same path and query on `api.eu.lever.co` (core's Lever EU
 * fallback after a 404). An `api_url` that does not parse allows nothing.
 */
export function seedUrlAllowed(apiUrl: string): (url: URL) => boolean {
  let seed: URL;
  try {
    seed = new URL(apiUrl);
  } catch {
    return () => false;
  }
  const allowed = new Set([seed.href]);
  if (seed.hostname.toLowerCase() === "api.lever.co") {
    const eu = new URL(seed.href);
    eu.hostname = "api.eu.lever.co";
    allowed.add(eu.href);
  }
  return (url) => allowed.has(url.href);
}

// ---------------------------------------------------------------------------------------------
// Innermost layers
// ---------------------------------------------------------------------------------------------

/** Offline_Mode's network: every call rejects with `OfflineMissError` (15.11). */
const refuse: typeof fetch = async (input) => {
  throw new OfflineMissError(requestUrl(input)?.href);
};

/**
 * Logs `now()` as the retrieval time of every 2xx response `inner` returns. Polite_Fetch caches
 * only 2xx GETs, and the disk cache copies this time into the entry it writes (15.9).
 */
function recordRetrieval(inner: typeof fetch, log: RetrievalLog, now: () => number): typeof fetch {
  return async function recorded(input, init) {
    const response = await inner(input, init);
    if (response.status >= 200 && response.status <= 299) {
      const url = requestUrl(input);
      if (url !== undefined) log.record(url.href, now());
    }
    return response;
  };
}

// ---------------------------------------------------------------------------------------------
// The whole stack
// ---------------------------------------------------------------------------------------------

export interface FetchStackOptions {
  /** Exact host names that may be requested: {@link PIPELINE_HOSTS} or {@link MCP_HOSTS}. */
  hosts: readonly string[];
  /** Response_Cache directory (`.cache/`, or `APPARITION_CACHE_DIR`). */
  cacheDir: string;
  /** Entries older than this are misses. `undefined` = no expiry (pipeline). */
  ttlMs?: number;
  /** Offline_Mode: no network request at all, and the cache ignores the TTL (15.11). */
  offline: boolean;
  /** The real network (injected; `globalThis.fetch` in the CLI and MCP wiring). */
  baseFetch: typeof fetch;
  /** Current time, Epoch_Ms. */
  now(): number;
  /** Resolves after `ms` milliseconds. */
  sleep(ms: number): Promise<void>;
  /** Extra per-URL check after the host check. Pipeline: {@link seedUrlAllowed} (2.9). */
  allowUrl?(url: URL): boolean;
}

/**
 * Builds one Fetch_Stack. Pass `fetch` to core's `fetchBoard`; read real retrieval times for a
 * URL from `retrievals` (a cache hit reports the stored first-received time, 15.9).
 */
export function createFetchStack(opts: FetchStackOptions): {
  fetch: typeof fetch;
  retrievals: RetrievalLog;
} {
  const retrievals = createRetrievalLog();
  const cache = fileResponseCache(opts.cacheDir, {
    now: () => opts.now(),
    retrievals,
    offline: opts.offline,
    ...(opts.ttlMs === undefined ? {} : { ttlMs: opts.ttlMs }),
  });
  const network = opts.offline ? refuse : opts.baseFetch;
  const polite = createPoliteFetch({
    fetch: recordRetrieval(network, retrievals, () => opts.now()),
    now: () => opts.now(),
    sleep: (ms) => opts.sleep(ms),
    cache,
  });
  const allowUrl = opts.allowUrl === undefined ? undefined : (url: URL) => opts.allowUrl?.(url) === true;
  return { fetch: allowlisted(opts.hosts, allowUrl, polite), retrievals };
}
