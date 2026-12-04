// The `census://summary` resource (census-mcp design.md "server.ts"; Requirements 15.1, 18.5, 18.6).
//
// A read returns the stored `census-summary.json` text unchanged, as `application/json`, when it
// parses to an object with `edition === "2026"` (the DataStore's `summary()` already checks
// that). Anything else (missing file, not JSON, another edition) is an `McpError` whose message
// says to run `npm run census`.
import { ErrorCode, McpError, type ReadResourceResult, type Resource } from "@modelcontextprotocol/sdk/types.js";

import type { Context } from "../context.js";
import { MESSAGES } from "../messages.js";

export const CENSUS_SUMMARY_URI = "census://summary";
export const CENSUS_SUMMARY_MIME = "application/json";

/** The resource as listed in `ListResources`. */
export const CENSUS_SUMMARY_RESOURCE: Resource = {
  uri: CENSUS_SUMMARY_URI,
  name: "census-summary",
  title: "Ghost Census 2026 summary",
  description: "The Ghost Census 2026 summary (census/data/census-summary.json), as stored.",
  mimeType: CENSUS_SUMMARY_MIME,
};

/** Reads `census://summary`, or throws an `McpError` when the census data is not available (18.6). */
export async function readCensusSummary(ctx: Context): Promise<ReadResourceResult> {
  const summary = await ctx.data.summary();
  if (summary === undefined || summary.value.edition !== "2026") {
    throw new McpError(ErrorCode.InternalError, MESSAGES.errors["census-unavailable"]);
  }
  return { contents: [{ uri: CENSUS_SUMMARY_URI, mimeType: CENSUS_SUMMARY_MIME, text: summary.text }] };
}
