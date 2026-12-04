// Retrieval-time override for a Board (Requirement 15.9).
//
// When the Response_Cache served a board, the time the response was first received differs from
// the `deps.now()` that fetchBoard stamped on it. `withRetrievalTime` re-stamps the copy so every
// citation carries the real retrieval time.
//
// Pure: no I/O, no clock. Never mutates its input.

import type { Board, Posting } from "@apparition/core";

/**
 * A copy of `board` whose `retrievedAt`, and every posting's `retrievedAt`, is `t`. The board,
 * its `postings` array and each Posting are new objects; nested values (for example
 * `locations` and `payRange`) are shared with the input, which is left unchanged.
 */
export function withRetrievalTime(board: Board, t: number): Board {
  const postings: Posting[] = board.postings.map((posting) => ({ ...posting, retrievedAt: t }));
  return { ...board, postings, retrievedAt: t };
}
