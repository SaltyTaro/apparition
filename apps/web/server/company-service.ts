// The company service behind /company/[provider]/[board] and /api/company (design.md "Server
// services", "Company service"; Requirements 10.1, 10.3, 10.7–10.9, 19.1–19.3, 22.5, 22.8, 23.8,
// 29.5).
//
// Only `parseCompanyParams`'s validated `{ provider, board }` reaches `fetchBoard`, so no user
// input ever becomes a fetch URL. Results are cached in `companyLru`: successes and 404 results
// only (Requirement 22.8). Invalid params are a 400 computed without I/O, so they are returned
// directly and never cached; 502/503 are never cached.
//
// No posting description reaches the client (Requirement 29.5): every Posting in `postingsById`
// has `descriptionText` set to "". Core types `descriptionText` as a required string that is
// "empty when none", so "" keeps the Posting shape (and the UI code that reads it) type-safe
// without a separate client-side Posting type. Descriptions are still used server-side: scoring
// and clone grouping in `boardReport` run on the full board before stripping.

import { AdapterError, WEIGHTS, boardReport, fetchBoard } from "@apparition/core";
import type { Board, ExternalData, LayoffNotice, Posting, Provider } from "@apparition/core";
import { parseCompanyParams } from "../lib/intake";
import { BAD_REQUEST_MESSAGE } from "../lib/messages";
import { seedNameKey, type SeedNames } from "../lib/seed-names";
import type { CompanyResult, Result, UiError } from "../lib/types";
import { matchLayoffs } from "../lib/warn";
import { routeCaches } from "./caches";
import { boardMeta } from "./check-service";
import { loadSeedNames, loadWarnNotices } from "./data";
import { mapAdapterError } from "./errors";
import { withTrueRetrievalTime } from "./retrieval-time";
import type { ServerDeps } from "./types";

export type CompanyOutcome = Result<CompanyResult, UiError>;

/** What `companyLru` holds: an ok result or a cacheable (404/422) error. */
export interface CompanyCache {
  get(key: string): CompanyOutcome | undefined;
  set(key: string, value: CompanyOutcome): void;
}

/** Optional overrides, so tests can pass fresh caches and fixture notices. */
export interface CompanyServiceOptions {
  /** Defaults to the process-wide `routeCaches().companyLru`. */
  cache?: CompanyCache;
  /** Defaults to `loadWarnNotices()` (census/data/warn_notices.json). */
  loadNotices?: () => Promise<readonly LayoffNotice[]>;
  /** Defaults to `loadSeedNames()` (census/data/seeds.csv). */
  loadSeedNames?: () => Promise<SeedNames>;
}

/** Statuses whose results may be stored in a Route_Cache (Requirement 22.8). */
function isCacheable(outcome: CompanyOutcome): boolean {
  return outcome.ok || outcome.error.status === 404 || outcome.error.status === 422;
}

function fail(error: UiError): CompanyOutcome {
  return { ok: false, error };
}

/** The route-cache key for a board: board tokens compare case-insensitively. */
export function companyCacheKey(provider: string, board: string): string {
  return `company:${provider}:${board.toLowerCase()}`;
}

/** A copy of `posting` with its description blanked, safe to send to the client. */
export function stripDescription(posting: Posting): Posting {
  return { ...posting, descriptionText: "" };
}

/**
 * Builds the report for one board. Never throws: every failure is a `UiError` with the HTTP
 * status the route responds with.
 *
 * - `provider` not a core Provider, or `board` failing board validation → 400 bad-request
 * - adapter failures → `mapAdapterError` (404 board-not-found, 400, 502 upstream-error,
 *   503 upstream-busy)
 *
 * `provider` and `board` are the raw path segments (or query values); non-strings are invalid.
 */
export async function companyReport(
  provider: unknown,
  board: unknown,
  deps: ServerDeps,
  options: CompanyServiceOptions = {},
): Promise<CompanyOutcome> {
  const params = parseCompanyParams({
    provider: typeof provider === "string" ? provider : undefined,
    board: typeof board === "string" ? board : undefined,
  });
  if (params === null) {
    return fail({ kind: "bad-request", status: 400, message: BAD_REQUEST_MESSAGE });
  }

  const cache = options.cache ?? routeCaches<unknown, CompanyOutcome>().companyLru;
  const key = companyCacheKey(params.provider, params.board);
  const hit = cache.get(key);
  if (hit !== undefined) return hit;

  const outcome = await runReport(params.provider, params.board, deps, options);
  if (isCacheable(outcome)) cache.set(key, outcome);
  return outcome;
}

async function runReport(
  provider: Provider,
  token: string,
  deps: ServerDeps,
  options: CompanyServiceOptions,
): Promise<CompanyOutcome> {
  let fetched: Board;
  try {
    fetched = await fetchBoard(provider, token, { fetch: deps.fetch, now: () => deps.now() });
  } catch (err) {
    if (!(err instanceof AdapterError)) {
      deps.log.error("company: fetchBoard threw a non-AdapterError", { provider });
    }
    return fail(mapAdapterError(err, provider, (message, detail) => deps.log.error(message, detail)));
  }

  // Assumption A2: correct cache-hit read times to the real retrieval time before scoring.
  const board = withTrueRetrievalTime(fetched, deps.retrievals);

  const now = deps.now();
  let external: ExternalData;
  let layoffs: LayoffNotice[];
  try {
    const notices = await (options.loadNotices ?? loadWarnNotices)();
    layoffs = matchLayoffs(board, notices, WEIGHTS, now);
    external = { layoffs };
  } catch {
    // Unknown, not "none": the layoff signal gets no data, and the page shows no layoff line.
    deps.log.warn("company: could not load WARN notices; layoffs unknown");
    layoffs = [];
    external = {};
  }

  const report = boardReport(board, external, now);

  // Counted postings only (those `boardReport` scored), descriptions stripped (Requirement 29.5).
  const postingsById: Record<string, Posting> = {};
  for (const posting of board.postings) {
    if (posting.isListed === false) continue;
    postingsById[posting.id] = stripDescription(posting);
  }

  // Display name: the board's own companyName, else the census seed list's name, else the token
  // (the view model falls back to the token). Display only: scoring has already run.
  const meta = boardMeta(board);
  if (meta.companyName === undefined || meta.companyName.trim() === "") {
    try {
      const seeds = await (options.loadSeedNames ?? loadSeedNames)();
      const name = seeds.get(seedNameKey(board.provider, board.board));
      if (name !== undefined) meta.companyName = name;
    } catch {
      deps.log.warn("company: could not load census seed names");
    }
  }

  return { ok: true, value: { board: meta, report, postingsById, layoffs } };
}
