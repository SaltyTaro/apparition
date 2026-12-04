// Response helpers for the API routes (design.md "API Routes"; Requirements 22.1–22.4, 23.3,
// 24.8, 27.2).
//
// Every route handler builds its Response through these helpers, so headers, status codes,
// coverage and masking are the same everywhere:
//
// - `Cache-Control` by status: 200/400/404/422 → Standard_Cache_Header; 502/503 →
//   Short_Cache_Header; 429 → `no-store` (a shared cache keys on URL, not client IP).
// - `X-Content-Type-Options: nosniff` on every response.
// - Success bodies get `coverage: WEIGHTS.coverageStatement` (Requirement 27.2).
// - With `masked`, `maskDeep` runs on the result body (link-valued keys kept, Requirement 24.8).
// - Error bodies are `{ error: { kind, message, detail? }, ...extra }`. `kind`, `message` and
//   `detail` are Apparition-authored text from `lib/messages.ts` or core; they never carry
//   upstream bodies or stack traces.
// - The helpers never throw. Anything unexpected (a bad status, a body that won't serialize, a
//   masking failure) becomes a 502 upstream-error with the generic message, logged server-side.
//
// Usage from a route (tasks 7.2–7.5):
//
//   const outcome = await checkPosting(url, deps);
//   if (!outcome.ok) {
//     return respondError(outcome.error, {
//       masked, boards: outcome.error.board ? [outcome.error.board] : [],
//       extra: outcome.error.board ? { board: outcome.error.board } : undefined, log: deps.log,
//     });
//   }
//   const { verdict, posting, description, board } = outcome.value;
//   return respondOk({ verdict, posting, description, board }, { masked, boards: [board], log: deps.log });
//
// or in one call: `respond(result, { masked, boards, log })`. Census: `respondOk(summary,
// { coverage: false })`, `respondJson(404, { available: false })` and
// `respondText(csv, { contentType: "text/csv; charset=utf-8", filename })`.

import { WEIGHTS } from "@apparition/core";
import type { Provider } from "@apparition/core";
import { buildMask, collectMaskEntities, HREF_KEYS, maskDeep } from "../lib/mask";
import { UPSTREAM_ERROR_MESSAGE } from "../lib/messages";
import type { Result, UiError } from "../lib/types";
import { maskRegistry as defaultMaskRegistry, type MaskRegistry } from "./caches";
import type { ServerLog } from "./types";

/** Requirement 22.1: sent with 200, 400, 404 and 422 responses. */
export const STANDARD_CACHE_HEADER = "s-maxage=3600, stale-while-revalidate=86400";
/** Requirement 22.2: sent with 502 and 503 responses. */
export const SHORT_CACHE_HEADER = "s-maxage=60";
/** Requirement 22.3: sent with 429 responses. */
export const NO_STORE = "no-store";

/** Every status an API route may send (Requirement 23.3). */
export const API_STATUSES: ReadonlySet<number> = new Set([200, 400, 404, 422, 429, 502, 503]);

/**
 * Keys `maskDeep` copies verbatim in API bodies: link targets (`href`, `sourceUrl`, `url`) and the
 * Internet Archive `archiveUrl`, plus the census row link `boardSourceUrl`, so every evidence link
 * in a masked body still works.
 */
export const API_LINK_KEYS: ReadonlySet<string> = new Set([...HREF_KEYS, "archiveUrl", "boardSourceUrl"]);

/** A board whose company name and token are masked (BoardMeta and core Board both fit). */
export interface MaskBoard {
  provider: Provider;
  board: string;
  companyName?: string;
}

/** Options shared by the JSON helpers. */
export interface RespondOptions {
  /** Mask_Mode (`mask=1`). When false or absent, nothing is masked. */
  masked?: boolean;
  /**
   * The boards whose names appear in the body. Their entities are collected with
   * `collectMaskEntities`, labelled with the registry order, and their keys appended to the
   * registry, so labels match the pages. Ignored unless `masked`.
   */
  boards?: readonly MaskBoard[];
  /** The Mask_Registry; defaults to the process-wide one. */
  registry?: MaskRegistry;
  /** Server log for masking warnings and internal failures. */
  log?: ServerLog;
}

/** Options for `respondOk` and the success branch of `respond`. */
export interface RespondOkOptions extends RespondOptions {
  /**
   * Add `coverage: WEIGHTS.coverageStatement` to the body (default true). Requirement 27.2 needs
   * it on Check_API, Company_API and Resolve_API; the census route may pass false to send the
   * Census_Summary unchanged. Added after masking, so the statement is never altered.
   */
  coverage?: boolean;
}

/** Options for `respondError` and the error branch of `respond`. */
export interface RespondErrorOptions extends RespondOptions {
  /**
   * Extra top-level fields next to `error`, e.g. `{ board }` for posting-not-listed. Masked like
   * a success body when `masked`. Must not contain upstream bodies.
   */
  extra?: Readonly<Record<string, unknown>>;
}

/** The `Cache-Control` value for a status (Requirements 22.1–22.3). */
export function cacheControlFor(status: number): string {
  if (status === 429) return NO_STORE;
  if (status === 502 || status === 503 || status >= 500) return SHORT_CACHE_HEADER;
  return STANDARD_CACHE_HEADER;
}

/** The headers every API response carries, plus `Content-Type`. */
export function apiHeaders(status: number, contentType: string): Headers {
  return new Headers({
    "Content-Type": contentType,
    "Cache-Control": cacheControlFor(status),
    "X-Content-Type-Options": "nosniff",
  });
}

const JSON_TYPE = "application/json; charset=utf-8";

/** The body sent when something unexpected happens; fixed text, no detail. */
const INTERNAL_ERROR_BODY = JSON.stringify({
  error: { kind: "upstream-error", message: UPSTREAM_ERROR_MESSAGE },
});

/** A 502 upstream-error built without anything that could throw. */
function internalError(): Response {
  return new Response(INTERNAL_ERROR_BODY, { status: 502, headers: apiHeaders(502, JSON_TYPE) });
}

function safeLog(log: ServerLog | undefined, message: string, detail?: Record<string, unknown>): void {
  try {
    log?.error(message, detail);
  } catch {
    // A failing log sink must not turn a response into a throw.
  }
}

function errorName(err: unknown): string {
  return err instanceof Error ? err.name : typeof err;
}

/** Masks `value` when `opts.masked`, appending new entity keys to the registry. */
function maybeMask<T>(value: T, opts: RespondOptions): T {
  if (opts.masked !== true) return value;
  const registry = opts.registry ?? defaultMaskRegistry();
  const mask = buildMask(collectMaskEntities({ boards: opts.boards ?? [] }), registry.order(), {
    warn: (m) => {
      try {
        opts.log?.warn(m);
      } catch {
        // ignore a failing log sink
      }
    },
  });
  registry.append(mask.keys);
  return maskDeep(mask, value, API_LINK_KEYS);
}

/**
 * A JSON response with the API headers. `body` is sent as given (no masking, no coverage); use it
 * for fixed bodies such as the census `{ available: false }`. A status outside `API_STATUSES`
 * or a body that can't be serialized gives a 502 upstream-error instead. Never throws.
 */
export function respondJson(status: number, body: unknown, opts: { log?: ServerLog } = {}): Response {
  try {
    if (!API_STATUSES.has(status)) {
      safeLog(opts.log, "http: refused a status outside the API set", { status });
      return internalError();
    }
    const text = JSON.stringify(body);
    if (typeof text !== "string") {
      safeLog(opts.log, "http: body did not serialize to JSON", { status });
      return internalError();
    }
    return new Response(text, { status, headers: apiHeaders(status, JSON_TYPE) });
  } catch (err) {
    safeLog(opts.log, "http: failed to build a JSON response", { status, error: errorName(err) });
    return internalError();
  }
}

/**
 * A 200 JSON response: `value` (masked when `opts.masked`) with `coverage` added unless
 * `opts.coverage === false`. `value` must be a plain object. Never throws.
 */
export function respondOk(value: object, opts: RespondOkOptions = {}): Response {
  try {
    const masked = maybeMask(value, opts);
    const body = opts.coverage === false ? masked : { ...masked, coverage: WEIGHTS.coverageStatement };
    return respondJson(200, body, opts);
  } catch (err) {
    safeLog(opts.log, "http: failed to build a 200 response", { error: errorName(err) });
    return internalError();
  }
}

/**
 * An error response: status from `error.status`, body `{ error: { kind, message, detail? },
 * ...extra }`. Only `kind`, `message` and a string `detail` are copied from the UiError (fixed
 * Apparition text, left unmasked); `extra` is masked when `opts.masked`. Never throws.
 */
export function respondError(error: UiError, opts: RespondErrorOptions = {}): Response {
  try {
    const status = error.status;
    if (status === 200 || !API_STATUSES.has(status)) {
      safeLog(opts.log, "http: UiError has a status outside the API error set", {
        status,
        kind: error.kind,
      });
      return internalError();
    }
    const errorBody: { kind: string; message: string; detail?: string } = {
      kind: error.kind,
      message: error.message,
    };
    if (typeof error.detail === "string") errorBody.detail = error.detail;
    const extra = opts.extra === undefined ? {} : maybeMask({ ...opts.extra }, opts);
    // `error` last, so an `extra.error` field can never replace it.
    return respondJson(status, { ...extra, error: errorBody }, opts);
  } catch (err) {
    safeLog(opts.log, "http: failed to build an error response", { error: errorName(err) });
    return internalError();
  }
}

/**
 * One call for a service Result: `respondOk(result.value, opts)` or
 * `respondError(result.error, opts)`. Never throws.
 */
export function respond(
  result: Result<object, UiError>,
  opts: RespondOkOptions & RespondErrorOptions = {},
): Response {
  try {
    return result.ok ? respondOk(result.value, opts) : respondError(result.error, opts);
  } catch (err) {
    safeLog(opts.log, "http: failed to build a response", { error: errorName(err) });
    return internalError();
  }
}

/** Options for `respondText`. */
export interface RespondTextOptions {
  /** e.g. `"text/csv; charset=utf-8"`. */
  contentType: string;
  /** Defaults to 200. */
  status?: number;
  /**
   * Sent as `Content-Disposition: attachment; filename="…"`. Characters other than letters,
   * digits, `.`, `_` and `-` are replaced with `_`.
   */
  filename?: string;
  log?: ServerLog;
}

/** A text response (e.g. the census CSV) with the same API headers. Never throws. */
export function respondText(body: string, opts: RespondTextOptions): Response {
  try {
    const status = opts.status ?? 200;
    if (!API_STATUSES.has(status)) {
      safeLog(opts.log, "http: refused a status outside the API set", { status });
      return internalError();
    }
    const headers = apiHeaders(status, opts.contentType);
    if (opts.filename !== undefined) {
      const safe = opts.filename.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 200) || "download";
      headers.set("Content-Disposition", `attachment; filename="${safe}"`);
    }
    return new Response(body, { status, headers });
  } catch (err) {
    safeLog(opts.log, "http: failed to build a text response", { error: errorName(err) });
    return internalError();
  }
}

/**
 * Runs a handler and turns any throw into a 502 upstream-error, so a route never throws
 * (Requirement 23.3). Wrap each route's body: `export const GET = (req) => guard(() => ..., log)`.
 */
export async function guard(run: () => Promise<Response> | Response, log?: ServerLog): Promise<Response> {
  try {
    return await run();
  } catch (err) {
    safeLog(log, "http: route handler threw", { error: errorName(err) });
    return internalError();
  }
}
