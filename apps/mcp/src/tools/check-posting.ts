// The `check_posting` tool (census-mcp design.md "tools/check-posting.ts"; Requirements 15.14,
// 15.15, 16.1–16.9).
//
// Guard → parsePostingUrl (no fetch on failure) → clock once → fetchBoard through ctx.fetch →
// retrieval-time correction → find the posting → company name (seed, else board) →
// matchCompany → history status → score on the counted board → formatter.
import { AdapterError, WEIGHTS, fetchBoard, parsePostingUrl, score, type Board } from "@apparition/core";
import { matchCompany, withRetrievalTime } from "@apparition/census";

import type { Context } from "../context.js";
import { adapterErrorResult, friendlyError, type ToolResult } from "../errors.js";
import { formatCheckPosting, type CheckPostingData, type HistoryStatus } from "../format/check-posting.js";
import { toToolResult } from "../format/common.js";
import { guardCheckPosting } from "../guards.js";

/** One stderr line about a failed board request: kind and name only, never a body or header. */
function describeFailure(err: unknown): string {
  if (err instanceof AdapterError) return `AdapterError ${err.kind}`;
  return err instanceof Error ? err.name : typeof err;
}

export async function checkPosting(args: unknown, ctx: Context): Promise<ToolResult> {
  // 1. Arguments and URL, before any fetch (16.1, 16.2, 16.3).
  const guarded = guardCheckPosting(args);
  if (!guarded.ok) return friendlyError("invalid-arguments", { expected: guarded.expected });
  const { url, includeHistory } = guarded.value;

  const ref = parsePostingUrl(url);
  if (ref === null) return friendlyError("unsupported-board");
  if (ref.board === undefined) return friendlyError("need-board-link");

  // 2. One clock reading per call (15.14), then the board (15.15, 15.11).
  const now = ctx.clock();
  let board: Board;
  try {
    board = await fetchBoard(ref.provider, ref.board, { fetch: ctx.fetch, now: () => now });
  } catch (err) {
    ctx.log(`apparition-mcp: check_posting board request failed (${describeFailure(err)}).`);
    return adapterErrorResult(err);
  }

  // 3. The real retrieval time, including cache hits (15.9).
  const retrievedAt = ctx.retrievals.get(board.sourceUrl);
  if (retrievedAt !== undefined) board = withRetrievalTime(board, retrievedAt);

  // 4. The posting itself (16.6).
  const posting = board.postings.find((p) => p.id === ref.id);
  if (posting === undefined) {
    return friendlyError("posting-not-listed", { sourceUrl: board.sourceUrl, retrievedAt: board.retrievedAt });
  }

  // 5. Company name: the census seed for this board, else the board's own name (16.4).
  const token = board.board.toLowerCase();
  const seed = (await ctx.data.seeds()).find(
    (s) => s.provider === board.provider && s.token.toLowerCase() === token && s.company.trim() !== "",
  );
  const company: CheckPostingData["company"] =
    seed !== undefined
      ? { name: seed.company, from: "census-seed" }
      : board.companyName !== undefined && board.companyName.trim() !== ""
        ? { name: board.companyName, from: "board" }
        : undefined;
  const matched = company === undefined ? [] : matchCompany(company.name, (await ctx.data.notices()).index);

  // 6. History (16.9, 23.9). Reading `ctx.history` and its result is wired in tasks.md 16.6.
  // Until then a requested history is reported as unavailable, whether or not a reader is set,
  // so the result never claims history it did not use.
  const historyStatus: HistoryStatus = includeHistory === true ? "unavailable" : "not-requested";

  // 7. Score against the counted board: listed postings plus this one, as boardReport counts.
  const counted: Board = {
    ...board,
    postings: board.postings.filter((p) => p.isListed !== false || p === posting),
  };
  const verdict = score(posting, counted, { layoffs: matched.map((m) => m.notice) }, now, WEIGHTS);

  // 8. Format (16.5, 16.7, 16.8).
  const data: CheckPostingData = {
    posting,
    board,
    verdict,
    notices: matched,
    history: { status: historyStatus },
    ...(company !== undefined ? { company } : {}),
  };
  return toToolResult(formatCheckPosting(data, now));
}
