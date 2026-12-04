// The check service behind /check and /api/check (design.md "Check service"; Requirements 4.1,
// 9.1–9.3, 9.5, 18.1–18.4, 22.5, 22.8, 23.4, 23.8).
//
// Only `classifyIntake`'s `{ provider, board, id }` reaches `fetchBoard`, so no user input ever
// becomes a fetch URL (Requirement 23.4). Results are cached in `checkLru`: successes and 404
// results only (Requirement 22.8). Intake 400/422 errors are computed without I/O, so they are
// returned directly and never need a cache entry; 502/503 are never cached.

import { AdapterError, WEIGHTS, describeVerdict, fetchBoard, score } from "@apparition/core";
import type { Board, ExternalData, LayoffNotice } from "@apparition/core";
import { classifyIntake } from "../lib/intake";
import {
  NEEDS_BOARD_MESSAGE,
  PASTE_POSTING_LINK,
  POSTING_NOT_LISTED_MESSAGE,
  UNSUPPORTED_MESSAGE,
} from "../lib/messages";
import type { BoardMeta, CheckResult, Result, UiError } from "../lib/types";
import { matchLayoffs } from "../lib/warn";
import { routeCaches } from "./caches";
import { loadWarnNotices } from "./data";
import { mapAdapterError } from "./errors";
import { withTrueRetrievalTime } from "./retrieval-time";
import type { ServerDeps } from "./types";

/**
 * A check failure. `posting-not-listed` carries the board it was looked up on, so the page can
 * show a Source_Link to `board.sourceUrl` with its `retrievedAt` and link to the Company_Page
 * (Requirement 9.5).
 */
export interface CheckError extends UiError {
  board?: BoardMeta;
}

export type CheckOutcome = Result<CheckResult, CheckError>;

/** What `checkLru` holds: an ok result or a cacheable (404/422) error. */
export interface CheckCache {
  get(key: string): CheckOutcome | undefined;
  set(key: string, value: CheckOutcome): void;
}

/** Optional overrides, so tests can pass fresh caches and fixture notices. */
export interface CheckServiceOptions {
  /** Defaults to the process-wide `routeCaches().checkLru`. */
  cache?: CheckCache;
  /** Defaults to `loadWarnNotices()` (census/data/warn_notices.json). */
  loadNotices?: () => Promise<readonly LayoffNotice[]>;
}

/** Statuses whose results may be stored in a Route_Cache (Requirement 22.8). */
function isCacheable(outcome: CheckOutcome): boolean {
  return outcome.ok || outcome.error.status === 404 || outcome.error.status === 422;
}

function fail(error: CheckError): CheckOutcome {
  return { ok: false, error };
}

/** The route-cache key for a posting: board tokens compare case-insensitively. */
export function checkCacheKey(provider: string, board: string, id: string): string {
  return `check:${provider}:${board.toLowerCase()}:${id}`;
}

/** The BoardMeta sent to the client (no postings). */
export function boardMeta(board: Board): BoardMeta {
  return {
    provider: board.provider,
    board: board.board,
    ...(board.companyName !== undefined ? { companyName: board.companyName } : {}),
    sourceUrl: board.sourceUrl,
    retrievedAt: board.retrievedAt,
  };
}

/**
 * Checks one posting link. Never throws: every failure is a `CheckError` with the HTTP status the
 * route responds with.
 *
 * - `empty` / `company-name` → 400 bad-request ("Paste a posting link")
 * - `unsupported-url` → 422 unsupported-url, Coverage_Statement as `detail`, no score
 * - `posting-needs-board` → 422 needs-board
 * - adapter failures → `mapAdapterError` (404 board-not-found, 400, 502, 503)
 * - posting absent or `isListed === false` → 404 posting-not-listed with the board's BoardMeta
 */
export async function checkPosting(
  url: unknown,
  deps: ServerDeps,
  options: CheckServiceOptions = {},
): Promise<CheckOutcome> {
  const intake = classifyIntake(url);
  switch (intake.kind) {
    case "empty":
    case "company-name":
      return fail({ kind: "bad-request", status: 400, message: PASTE_POSTING_LINK });
    case "unsupported-url":
      return fail({
        kind: "unsupported-url",
        status: 422,
        message: UNSUPPORTED_MESSAGE,
        detail: WEIGHTS.coverageStatement,
      });
    case "posting-needs-board":
      return fail({ kind: "needs-board", status: 422, message: NEEDS_BOARD_MESSAGE });
    case "posting":
      break;
  }

  const { provider, board: token, id } = intake.ref;
  const cache = options.cache ?? routeCaches<CheckOutcome>().checkLru;
  const key = checkCacheKey(provider, token, id);
  const hit = cache.get(key);
  if (hit !== undefined) return hit;

  const outcome = await runCheck(provider, token, id, deps, options);
  if (isCacheable(outcome)) cache.set(key, outcome);
  return outcome;
}

async function runCheck(
  provider: CheckResult["board"]["provider"],
  token: string,
  id: string,
  deps: ServerDeps,
  options: CheckServiceOptions,
): Promise<CheckOutcome> {
  let fetched: Board;
  try {
    fetched = await fetchBoard(provider, token, { fetch: deps.fetch, now: () => deps.now() });
  } catch (err) {
    if (!(err instanceof AdapterError)) {
      deps.log.error("check: fetchBoard threw a non-AdapterError", { provider });
    }
    return fail(mapAdapterError(err, provider, (message, detail) => deps.log.error(message, detail)));
  }

  // Assumption A2: correct cache-hit read times to the real retrieval time before scoring.
  const board = withTrueRetrievalTime(fetched, deps.retrievals);
  const meta = boardMeta(board);

  const posting = board.postings.find((p) => p.id === id);
  if (posting === undefined || posting.isListed === false) {
    return fail({
      kind: "posting-not-listed",
      status: 404,
      message: POSTING_NOT_LISTED_MESSAGE,
      board: meta,
    });
  }

  const now = deps.now();
  let external: ExternalData;
  try {
    const notices = await (options.loadNotices ?? loadWarnNotices)();
    external = { layoffs: matchLayoffs(board, notices, WEIGHTS, now) };
  } catch {
    // Unknown, not "none": without the notices file we can't say whether any match.
    deps.log.warn("check: could not load WARN notices; layoffs unknown");
    external = {};
  }
  const verdict = score(posting, board, external, now);
  return {
    ok: true,
    value: { posting, verdict, description: describeVerdict(verdict), board: meta, external },
  };
}
