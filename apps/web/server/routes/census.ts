// The handler behind `GET /api/census[?format=json|csv][&mask=1]` (design.md "API Routes";
// Requirements 21.1–21.5).
//
// `handleCensus` is the injectable handler; `app/api/census/route.ts` only wires it up. The
// loaders are injectable so tests can pass an in-memory CensusSummary and CSV.
//
//   format absent or `json` → 200 the Census_Summary, unchanged (no `coverage` field added)
//   format `csv`            → 200 `text/csv` read by `loadCensusCsv(summary.csvFile)`
//   no valid summary, or the named CSV is missing → 404 `{ available: false }`
//   any other format        → 400 bad-request
//
// No path comes from the query string: the CSV name is the validated `csvFile` basename from the
// summary, and `loadCensusCsv` reads only from census/data/ (Requirement 21.5).
// Never throws: `guard` turns anything unexpected into a 502 upstream-error.

import type { CensusSummary } from "../../lib/census-schema";
import { parseMask } from "../../lib/intake";
import { uiErrorMessage } from "../../lib/messages";
import type { MaskRegistry } from "../caches";
import { loadCensusCsv, loadCensusSummary } from "../data";
import { guard, respondError, respondJson, respondOk, respondText } from "../http";
import type { ServerLog } from "../types";

/** Test seams: in-memory loaders, a log sink and a private Mask_Registry. */
export interface HandleCensusOptions {
  /** Defaults to `loadCensusSummary()` (census/data/census-summary.json through `censusLru`). */
  loadSummary?: () => Promise<CensusSummary | undefined>;
  /** Defaults to `loadCensusCsv(basename)` (census/data/<basename>). */
  loadCsv?: (basename: string) => Promise<string | undefined>;
  /** Defaults to a console sink. */
  log?: ServerLog;
  /** Defaults to the process-wide Mask_Registry. */
  registry?: MaskRegistry;
}

/** The fixed empty-state body (Requirement 21.3). */
export const CENSUS_UNAVAILABLE_BODY = Object.freeze({ available: false });

const CSV_CONTENT_TYPE = "text/csv; charset=utf-8";

const consoleLog: ServerLog = {
  warn: (message, detail) => console.warn(message, detail ?? ""),
  error: (message, detail) => console.error(message, detail ?? ""),
};

/** Handles one `/api/census` request. Never throws. */
export function handleCensus(request: Request, options: HandleCensusOptions = {}): Promise<Response> {
  const log = options.log ?? consoleLog;
  return guard(async () => {
    const params = new URL(request.url).searchParams;
    const masked = parseMask(params);
    const format = params.get("format");

    if (format !== null && format !== "json" && format !== "csv") {
      return respondError(
        { kind: "bad-request", status: 400, message: uiErrorMessage("bad-request") },
        { log },
      );
    }

    const dataLog = (m: string): void => log.warn(m);
    const loadSummary = options.loadSummary ?? (() => loadCensusSummary({ log: dataLog }));
    const summary = await loadSummary();
    if (summary === undefined) return respondJson(404, CENSUS_UNAVAILABLE_BODY, { log });

    if (format === "csv") {
      const loadCsv = options.loadCsv ?? ((name: string) => loadCensusCsv(name, { log: dataLog }));
      const csv = await loadCsv(summary.csvFile);
      if (csv === undefined) return respondJson(404, CENSUS_UNAVAILABLE_BODY, { log });
      return respondText(csv, { contentType: CSV_CONTENT_TYPE, filename: summary.csvFile, log });
    }

    // Mask_Mode masks the company names and board tokens of the rows; link fields are kept.
    const { registry } = options;
    return respondOk(summary, {
      coverage: false,
      masked,
      boards: summary.companyRows,
      log,
      ...(registry !== undefined ? { registry } : {}),
    });
  }, log);
}
