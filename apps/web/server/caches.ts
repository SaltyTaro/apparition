// Route caches and process-wide registries (design.md "LRU cache", "Masking", "Security").
//
// - Route caches: `checkLru` (500), `companyLru` (100), `resolveLru` (200), `censusLru` (2),
//   each with a 1 h TTL (Requirements 22.5, 22.6, 22.7). Callers store only successful results
//   and 404/422 results (Requirement 22.8).
// - Mask_Registry: an append-only list of entity keys in first-seen order, so a key keeps its
//   Mask_Label on every page for the life of the process (Requirement 24.5).
// - Resolve limiter: more than 10 requests from one client IP within 60 s → limited
//   (Requirement 20.5).
//
// Everything is built by factory functions with an injected `now`, so tests and routes can pass
// their own deps. The process-wide default instances live on `globalThis` so they survive
// Next.js dev-mode module reloads.

import { createLru, type Lru } from "../lib/lru";

/** One hour in milliseconds: the TTL of every route cache. */
export const ROUTE_CACHE_TTL_MS = 60 * 60 * 1000;

/** Maximum entries per route cache. */
export const ROUTE_CACHE_MAX = {
  check: 500,
  company: 100,
  resolve: 200,
  census: 2,
} as const;

/** The four route caches. Value types are generic so routes can supply their result types. */
export interface RouteCaches<
  TCheck = unknown,
  TCompany = unknown,
  TResolve = unknown,
  TCensus = unknown,
> {
  checkLru: Lru<TCheck>;
  companyLru: Lru<TCompany>;
  resolveLru: Lru<TResolve>;
  censusLru: Lru<TCensus>;
}

/** Builds a fresh set of route caches reading time from `now` (UTC epoch ms). */
export function createRouteCaches<
  TCheck = unknown,
  TCompany = unknown,
  TResolve = unknown,
  TCensus = unknown,
>(deps: { now(): number }): RouteCaches<TCheck, TCompany, TResolve, TCensus> {
  const now = (): number => deps.now();
  return {
    checkLru: createLru<TCheck>({ max: ROUTE_CACHE_MAX.check, ttlMs: ROUTE_CACHE_TTL_MS, now }),
    companyLru: createLru<TCompany>({
      max: ROUTE_CACHE_MAX.company,
      ttlMs: ROUTE_CACHE_TTL_MS,
      now,
    }),
    resolveLru: createLru<TResolve>({
      max: ROUTE_CACHE_MAX.resolve,
      ttlMs: ROUTE_CACHE_TTL_MS,
      now,
    }),
    censusLru: createLru<TCensus>({ max: ROUTE_CACHE_MAX.census, ttlMs: ROUTE_CACHE_TTL_MS, now }),
  };
}

// ---------------------------------------------------------------------------------------------
// Mask_Registry

/** Append-only registry of mask entity keys (lower-cased), in first-seen order. */
export interface MaskRegistry {
  /** Every registered key in first-seen order. Pass this to `buildMask` as `registryOrder`. */
  order(): readonly string[];
  /**
   * Appends the keys not yet registered (compared lower-cased), keeping their order.
   * Returns the keys that were newly added. Existing keys never move or disappear.
   */
  append(keys: readonly string[]): readonly string[];
}

export function createMaskRegistry(): MaskRegistry {
  const keys: string[] = [];
  const seen = new Set<string>();
  // A frozen snapshot, rebuilt only when the registry grows, so callers can't mutate it.
  let snapshot: readonly string[] = Object.freeze([]);
  return {
    order: () => snapshot,
    append(incoming) {
      const added: string[] = [];
      for (const raw of incoming) {
        const key = raw.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        keys.push(key);
        added.push(key);
      }
      if (added.length > 0) snapshot = Object.freeze([...keys]);
      return added;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Resolve per-IP limiter

/** Requests allowed per client IP within the window; one more is limited. */
export const RESOLVE_LIMIT = 10;
/** The sliding window, in milliseconds. */
export const RESOLVE_WINDOW_MS = 60 * 1000;
/** Most client IPs tracked at once; the least recently seen is dropped beyond this. */
export const RESOLVE_MAX_TRACKED_IPS = 10_000;

export interface RateLimiter {
  /**
   * Records one request from `ip` at `now()` and reports whether it is limited: true when this
   * request makes more than `limit` requests from that IP within the window. Limited requests
   * count too, so a client that keeps sending stays limited until it slows down.
   */
  hit(ip: string): { limited: boolean };
  /** Number of IPs currently tracked (bounded by `maxTrackedIps`). */
  size(): number;
}

export interface RateLimiterOptions {
  now(): number;
  limit?: number;
  windowMs?: number;
  maxTrackedIps?: number;
}

export function createRateLimiter(opts: RateLimiterOptions): RateLimiter {
  const limit = Math.max(1, Math.floor(opts.limit ?? RESOLVE_LIMIT));
  const windowMs = opts.windowMs ?? RESOLVE_WINDOW_MS;
  const maxIps = Math.max(1, Math.floor(opts.maxTrackedIps ?? RESOLVE_MAX_TRACKED_IPS));
  // Map insertion order = recency of last request (oldest first), like the LRU.
  const byIp = new Map<string, number[]>();

  return {
    hit(ip) {
      const t = opts.now();
      const cutoff = t - windowMs;
      const stamps = (byIp.get(ip) ?? []).filter((s) => s > cutoff);
      stamps.push(t);
      // Only the most recent limit + 1 timestamps matter for the decision.
      if (stamps.length > limit + 1) stamps.splice(0, stamps.length - (limit + 1));
      byIp.delete(ip);
      byIp.set(ip, stamps);
      while (byIp.size > maxIps) {
        const oldest = byIp.keys().next();
        if (oldest.done === true) break;
        byIp.delete(oldest.value);
      }
      return { limited: stamps.length > limit };
    },
    size: () => byIp.size,
  };
}

/** Longest client IP string kept as a limiter key (IPv6 with zone fits well inside this). */
const MAX_IP_LENGTH = 64;

/**
 * The client IP from request headers: the first entry of `x-forwarded-for`, else `x-real-ip`,
 * else "unknown". Values are trimmed and capped in length so they stay small map keys.
 */
export function clientIp(headers: { get(name: string): string | null }): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (forwarded !== undefined && forwarded.length > 0) return forwarded.slice(0, MAX_IP_LENGTH);
  const real = headers.get("x-real-ip")?.trim();
  if (real !== undefined && real.length > 0) return real.slice(0, MAX_IP_LENGTH);
  return "unknown";
}

// ---------------------------------------------------------------------------------------------
// Process-wide defaults

interface ProcessState {
  routeCaches: RouteCaches;
  maskRegistry: MaskRegistry;
  resolveLimiter: RateLimiter;
}

const STATE_KEY = Symbol.for("apparition.web.caches");

function processState(): ProcessState {
  const g = globalThis as typeof globalThis & { [STATE_KEY]?: ProcessState };
  let state = g[STATE_KEY];
  if (state === undefined) {
    // Wall-clock time for the process-wide instances. Fixture mode only fixes the time used for
    // scoring (server/deps.ts); cache freshness and rate limiting follow real time.
    const now = (): number => Date.now();
    state = {
      routeCaches: createRouteCaches({ now }),
      maskRegistry: createMaskRegistry(),
      resolveLimiter: createRateLimiter({ now }),
    };
    g[STATE_KEY] = state;
  }
  return state;
}

/**
 * The process-wide route caches. Pass result types to narrow the value types, e.g.
 * `routeCaches<CheckResult>().checkLru`; values are whatever the routes stored.
 */
export function routeCaches<
  TCheck = unknown,
  TCompany = unknown,
  TResolve = unknown,
  TCensus = unknown,
>(): RouteCaches<TCheck, TCompany, TResolve, TCensus> {
  // The default caches are created untyped; each route owns the types of what it stores.
  return processState().routeCaches as RouteCaches<TCheck, TCompany, TResolve, TCensus>;
}

/** The process-wide Mask_Registry. */
export function maskRegistry(): MaskRegistry {
  return processState().maskRegistry;
}

/** The process-wide resolve per-IP limiter. */
export function resolveLimiter(): RateLimiter {
  return processState().resolveLimiter;
}
