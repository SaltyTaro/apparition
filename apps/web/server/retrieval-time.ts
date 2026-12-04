// True retrieval times for boards served from the HTTP_Cache (design.md "Check service",
// Assumption A2 / Q2; Requirement 23.8).
//
// Core's `fetchBoard` stamps `deps.now()` after the response arrives. On an HTTP_Cache hit that is
// the read time, not when the job board actually sent the data, so evidence would cite the wrong
// time. The Fetch_Stack's Retrieval_Log records the real network retrieval time per URL; this
// module copies that time onto the Board and its Postings before `score` or `boardReport` runs.

import type { Board, Posting } from "@apparition/core";
import type { RetrievalLog } from "./fetch-stack";

/**
 * A copy of `board` whose `retrievedAt`, and the `retrievedAt` of every posting fetched from the
 * same API URL (`posting.sourceUrl === board.sourceUrl`), equal the Retrieval_Log time for
 * `board.sourceUrl`.
 *
 * Returns `board` unchanged (same object) when the log has no finite time for that URL, or when
 * the logged time already matches. Never mutates `board` or its postings.
 */
export function withTrueRetrievalTime(board: Board, retrievals: Pick<RetrievalLog, "get">): Board {
  const logged = retrievals.get(board.sourceUrl);
  if (logged === undefined || !Number.isFinite(logged)) return board;
  const postingsNeedFix = board.postings.some(
    (p) => p.sourceUrl === board.sourceUrl && p.retrievedAt !== logged,
  );
  if (board.retrievedAt === logged && !postingsNeedFix) return board;
  const postings: Posting[] = board.postings.map((p) =>
    p.sourceUrl === board.sourceUrl && p.retrievedAt !== logged ? { ...p, retrievedAt: logged } : p,
  );
  return { ...board, postings, retrievedAt: logged };
}
