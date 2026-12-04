// The `layoff_notices` tool (census-mcp design.md "tools/layoff-notices.ts"; Requirements
// 19.1–19.6).
//
// A thin wrapper: guard the arguments (19.1), read the clock once (15.14), read the WARN notices
// through the DataStore, and hand everything to the pure formatter, which runs the Layoff_Matcher
// and builds the newest-first list (≤ 50), `total`, `inWindow`, `states` and the no-match or
// missing-WARN explanations (19.2–19.6).
import type { Context } from "../context.js";
import { friendlyError, type ToolResult } from "../errors.js";
import { toToolResult } from "../format/common.js";
import { formatLayoffNotices } from "../format/layoff-notices.js";
import { guardLayoffNotices } from "../guards.js";

export async function layoffNotices(args: unknown, ctx: Context): Promise<ToolResult> {
  const guard = guardLayoffNotices(args);
  if (!guard.ok) return friendlyError("invalid-arguments", { expected: guard.expected });

  const now = ctx.clock();
  const { read, index } = await ctx.data.notices();
  return toToolResult(
    formatLayoffNotices(
      { company: guard.value.company, index, states: read.states, available: read.available },
      now,
    ),
  );
}
