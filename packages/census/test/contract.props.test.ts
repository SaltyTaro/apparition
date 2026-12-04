// Property test: generated census summaries pass the real web parser (census-mcp design.md,
// Property 16).
//
// The pipeline is the census's own: core `boardReport` → `summarizeBoard` → `createAccumulator`
// → `buildSummary` → `serializeJson` → `JSON.parse` → the unchanged `parseCensusSummary` from
// apps/web (imported read-only by relative path, Requirement 6.9).

import fc from "fast-check";
import { WEIGHTS, boardReport } from "@apparition/core";
import { describe, expect, it } from "vitest";
import { createAccumulator } from "../src/pure/aggregate.js";
import { summarizeBoard } from "../src/pure/board-summary.js";
import { validateCensusContract } from "../src/pure/contract.js";
import { calibrateEvergreen } from "../src/pure/probes.js";
import { buildSummary, serializeJson, type CensusSummaryOut, type SummaryMeta } from "../src/pure/summary.js";
import { buildNoticeIndex, matchCompany, type WarnRead } from "../src/pure/warn.js";
// Read-only reference: the real web parser the summary must satisfy (Requirement 6.9).
import { parseCensusSummary } from "../../../apps/web/lib/census-schema.js";
import { arbBoardSet, type BoardSet } from "./arbitraries.js";

/** Core's evergreen calibration, built once (it only depends on `WEIGHTS`). */
const CALIBRATION = calibrateEvergreen(WEIGHTS);

/** The Census_Contract keys `parseCensusSummary` reads and returns. */
const CONTRACT_KEYS = [
  "edition",
  "generatedAt",
  "sourceNote",
  "companies",
  "postings",
  "headline",
  "ageHistogram",
  "byProvider",
  "evergreenPhrases",
  "ontario",
  "companyRows",
  "csvFile",
  "license",
] as const;

/** Runs the census pipeline over a generated board set and returns the summary. */
function summaryOf(set: BoardSet): CensusSummaryOut {
  const index = buildNoticeIndex(set.notices);
  const acc = createAccumulator(set.now);
  for (const { census, board } of set.entries) {
    const report = boardReport(board, {}, set.now, WEIGHTS);
    const matched = matchCompany(census.company, index);
    acc.add(summarizeBoard({ census, board, report, matched, now: set.now, calibration: CALIBRATION }).summary);
  }
  const warn: WarnRead = { notices: set.notices, dropped: 0, states: [], available: true };
  const meta: SummaryMeta = {
    now: set.now,
    skippedSeeds: [],
    skippedBoards: [],
    warn,
    inputs: { seedsSha256: "a".repeat(64), rawSha256: "b".repeat(64), coreVersion: "0.1.0" },
  };
  return buildSummary(acc.result(), meta);
}

/** True when `value` holds a `null` anywhere. */
function containsNull(value: unknown): boolean {
  if (value === null) return true;
  if (Array.isArray(value)) return value.some(containsNull);
  if (typeof value === "object") return Object.values(value as Record<string, unknown>).some(containsNull);
  return false;
}

describe("census summary contract (property)", () => {
  // Feature: census-mcp, Property 16: Generated summaries pass the real web parser without losing rows
  it("Property 16: Generated summaries pass the real web parser without losing rows", () => {
    fc.assert(
      fc.property(arbBoardSet({ requireDated: true }), (set) => {
        const summary = summaryOf(set);

        expect(validateCensusContract(summary)).toStrictEqual({ ok: true });

        const text = serializeJson(summary);
        const json = JSON.parse(text) as Record<string, unknown>;
        expect(containsNull(json)).toBe(false);

        const logged: string[] = [];
        const parsed = parseCensusSummary(json, (m) => logged.push(m));
        expect(parsed).toBeDefined();
        expect(logged).toStrictEqual([]);
        expect(parsed?.companyRows.length).toBe(set.entries.length);
        expect(parsed?.companyRows.length).toBe(summary.companies);

        const expected = Object.fromEntries(CONTRACT_KEYS.map((k) => [k, json[k]]));
        expect(parsed).toStrictEqual(expected);
      }),
      { numRuns: 100 },
    );
  });
});
