// The `census_lookup` tool (census-mcp design.md "tools/census-lookup.ts"; Requirements 18.1–18.4).
//
// Guard → `companies.json` (missing or unparsable gives the `census-unavailable` Friendly_Error,
// which says to run `npm run census`) → rows whose normalized company name equals the normalized
// input (when non-empty) or whose board equals the input case-insensitively → the formatter with
// the census `generatedAt`. No match is a normal result with `found: false` (18.3). No fetch.
import { normalizeCompanyName, type CompanyFileRow } from "@apparition/census";

import type { Context } from "../context.js";
import { friendlyError, type ToolResult } from "../errors.js";
import { formatCensusLookup } from "../format/census-lookup.js";
import { toToolResult } from "../format/common.js";
import { guardCensusLookup } from "../guards.js";

/** The rows matching `company` by normalized name or by board token (18.2), in file order. */
export function matchCensusRows(rows: readonly CompanyFileRow[], company: string): CompanyFileRow[] {
  const name = normalizeCompanyName(company);
  const board = company.toLowerCase();
  return rows.filter(
    (row) => (name !== "" && normalizeCompanyName(row.companyName) === name) || row.board.toLowerCase() === board,
  );
}

/** Handles one `census_lookup` call. */
export async function censusLookup(args: unknown, ctx: Context): Promise<ToolResult> {
  const guarded = guardCensusLookup(args);
  if (!guarded.ok) return friendlyError("invalid-arguments", { expected: guarded.expected });
  const now = ctx.clock();

  const companies = await ctx.data.companies();
  if (companies === undefined) return friendlyError("census-unavailable");
  const summary = await ctx.data.summary();

  const { company } = guarded.value;
  const rows = matchCensusRows(companies, company);
  return toToolResult(
    formatCensusLookup(
      { company, rows, ...(summary?.generatedAt !== undefined ? { generatedAt: summary.generatedAt } : {}) },
      now,
    ),
  );
}
