// The resolve service (task 5.9; design.md "Resolve service"; Requirements 20.1–20.4, 22.5, 22.8).
//
// Turns a company name into the job boards we can read for it: every Provider is tried with each
// token from `candidateBoardTokens(q)`. Providers run in parallel (their API hosts differ, so the
// per-host limiter lets them overlap) and tokens run in series within a provider, so a cold
// resolve takes about 4 s and makes at most 12 `fetchBoard` calls.

import { AdapterError, candidateBoardTokens, fetchBoard } from "@apparition/core";
import type { Board, Provider } from "@apparition/core";
import { uiErrorMessage } from "../lib/messages";
import type { Lru } from "../lib/lru";
import type { Result, UiError } from "../lib/types";
import { routeCaches } from "./caches";
import type { ServerDeps } from "./types";

/** One board found for a company name. */
export interface ResolvedBoard {
  provider: Provider;
  /** The Board_Token. */
  board: string;
  /** The company name, when the provider reports one. */
  companyName?: string;
  /** Postings that normalized successfully. */
  postingCount: number;
  /** The board API URL the count comes from. */
  sourceUrl: string;
  /** When that response was retrieved from the network, as Epoch_Ms (UTC). */
  retrievedAt: number;
}

export interface ResolveOptions {
  /** The route cache for resolve results. Defaults to the process-wide `resolveLru`. */
  resolveLru?: Lru<ResolvedBoard[]>;
}

/** Providers in the order their results are listed. */
export const RESOLVE_PROVIDERS: readonly Provider[] = ["greenhouse", "lever", "ashby"];

/** Most `fetchBoard` calls one resolve may make (Requirement 20.2). */
export const MAX_RESOLVE_CALLS = 12;

/** Longest `q` accepted, after trimming (Requirement 20.3). */
export const MAX_QUERY_LENGTH = 100;

/** The cache key for `q`: trimmed, whitespace collapsed, lower-cased. */
export function resolveCacheKey(q: string): string {
  return "resolve:" + q.trim().replace(/\s+/g, " ").toLowerCase();
}

function badRequest(): UiError {
  return { kind: "bad-request", status: 400, message: uiErrorMessage("bad-request") };
}

function upstreamBusy(): UiError {
  return { kind: "upstream-busy", status: 503, message: uiErrorMessage("upstream-busy") };
}

function summary(board: Board, deps: ServerDeps): ResolvedBoard {
  // A board served from the HTTP_Cache carries the cache-read time; the Retrieval_Log has the
  // real network time, which is what a citation must show.
  const logged = deps.retrievals.get(board.sourceUrl);
  return {
    provider: board.provider,
    board: board.board,
    ...(board.companyName !== undefined ? { companyName: board.companyName } : {}),
    postingCount: board.postings.length,
    sourceUrl: board.sourceUrl,
    retrievedAt: logged ?? board.retrievedAt,
  };
}

/** True for failures that only mean "no board under this token". */
function isMiss(err: unknown): boolean {
  return err instanceof AdapterError && (err.kind === "not-found" || err.kind === "invalid-board");
}

/**
 * Finds the boards for company name `q`.
 *
 * - `q` not a string, or not 1–100 characters after trimming → 400 bad-request.
 * - A cached result for the same normalized `q` is returned without any `fetchBoard` call.
 * - Boards are listed by provider (greenhouse, lever, ashby), then token order.
 * - `not-found` / `invalid-board` failures are skipped. When nothing is found and some other
 *   failure occurred → 503 upstream-busy (not cached). Otherwise the list (possibly empty) is
 *   cached and returned.
 */
export async function resolveCompany(
  q: unknown,
  deps: ServerDeps,
  options: ResolveOptions = {},
): Promise<Result<ResolvedBoard[], UiError>> {
  if (typeof q !== "string") return { ok: false, error: badRequest() };
  const trimmed = q.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_QUERY_LENGTH) {
    return { ok: false, error: badRequest() };
  }

  const lru = options.resolveLru ?? routeCaches<unknown, unknown, ResolvedBoard[]>().resolveLru;
  const key = resolveCacheKey(trimmed);
  const cached = lru.get(key);
  if (cached !== undefined) return { ok: true, value: cached };

  const perProvider = Math.floor(MAX_RESOLVE_CALLS / RESOLVE_PROVIDERS.length);
  const tokens = candidateBoardTokens(trimmed).slice(0, perProvider);
  if (tokens.length === 0) {
    lru.set(key, []);
    return { ok: true, value: [] };
  }

  const adapterDeps = { fetch: deps.fetch, now: () => deps.now() };

  const results = await Promise.all(
    RESOLVE_PROVIDERS.map(async (provider) => {
      const found: ResolvedBoard[] = [];
      let failed = false;
      for (const token of tokens) {
        try {
          found.push(summary(await fetchBoard(provider, token, adapterDeps), deps));
        } catch (err) {
          if (isMiss(err)) continue;
          failed = true;
          deps.log.warn("resolve: board fetch failed", {
            provider,
            board: token,
            kind: err instanceof AdapterError ? err.kind : "unknown",
          });
        }
      }
      return { found, failed };
    }),
  );

  const found = results.flatMap((r) => r.found);
  const otherFailure = results.some((r) => r.failed);
  if (found.length === 0 && otherFailure) return { ok: false, error: upstreamBusy() };

  lru.set(key, found);
  return { ok: true, value: found };
}
