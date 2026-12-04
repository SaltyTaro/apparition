// Determinism property tests for the census (census-mcp design.md, Properties 10 and 11).
//
// Property 10 runs the whole offline pipeline (runCensus) twice on fresh memoryCensusFs
// instances holding the same generated input files, and once more with only the seeds'
// open_postings column changed. The outputs must be byte-identical (except, for the changed
// seeds, `inputs.seedsSha256`).
//
// Property 11 runs generated boards through boardReport → summarizeBoard (with notices matched
// by company name) and adds the summaries to createAccumulator in two orders: the generated
// order and a random permutation. buildSummary, buildCompaniesFile and serializeJson must give
// byte-identical output for both.

import { createHash } from "node:crypto";
import { join } from "node:path";

import fc from "fast-check";
import { WEIGHTS, boardReport } from "@apparition/core";
import { describe, expect, it } from "vitest";

import { memoryCensusFs } from "../src/io/census-fs.js";
import { censusPaths, runCensus, type RunReport } from "../src/io/run.js";
import { createAccumulator, type Aggregate } from "../src/pure/aggregate.js";
import { summarizeBoard, type BoardSummary } from "../src/pure/board-summary.js";
import { calibrateEvergreen } from "../src/pure/probes.js";
import { buildCompaniesFile, buildSummary, serializeJson, type SummaryMeta } from "../src/pure/summary.js";
import { buildNoticeIndex, matchCompany, type WarnRead } from "../src/pure/warn.js";
import { arbBoardSet, arbCensusInput, seedsCsvText, CENSUS_PATHS, type BoardSet } from "./arbitraries.js";

// ---------------------------------------------------------------------------------------------
// Property 10 helpers
// ---------------------------------------------------------------------------------------------

const ROOT = "/repo";
const PATHS = censusPaths(ROOT);
const OUTPUTS = [PATHS.summary, PATHS.companies, PATHS.postings, PATHS.license] as const;

// CENSUS_PATHS (repository-relative) must name the same inputs as censusPaths(root).
const INPUT_PATHS_AGREE =
  join(ROOT, CENSUS_PATHS.seeds) === PATHS.seeds &&
  join(ROOT, CENSUS_PATHS.warn) === PATHS.warn &&
  join(ROOT, CENSUS_PATHS.raw("lever", "t")) === join(PATHS.rawDir, "lever", "t.json");

interface RunResult {
  report: RunReport;
  logs: string[];
  /** Output path → text; absent outputs are missing from the map. */
  outputs: Record<string, string>;
}

/** One offline run on a fresh in-memory file system holding `files` (repository-relative). */
async function runOffline(files: Record<string, string>, nowIso: string): Promise<RunResult> {
  const rooted: Record<string, string> = {};
  for (const [path, text] of Object.entries(files)) rooted[join(ROOT, path)] = text;
  const fs = memoryCensusFs(rooted);
  const logs: string[] = [];
  const report = await runCensus(
    { root: ROOT, now: nowIso, offline: true },
    {
      fs,
      clock: () => 0,
      log: (line) => logs.push(line),
      sha256: (bytes) => createHash("sha256").update(bytes).digest("hex"),
      coreVersion: "0.1.0",
    },
  );
  const snap = fs.snapshot();
  const outputs: Record<string, string> = {};
  for (const path of OUTPUTS) {
    const text = snap[path];
    if (text !== undefined) outputs[path] = text;
  }
  return { report, logs, outputs };
}

/** The summary text with its `inputs.seedsSha256` value replaced by a placeholder. */
function withoutSeedsSha(summaryText: string | undefined): string | undefined {
  if (summaryText === undefined) return undefined;
  return summaryText.replace(/("seedsSha256":\s*")[0-9a-f]{64}"/, '$1<seeds>"');
}

const CALIBRATION = calibrateEvergreen(WEIGHTS);

/** One BoardSummary per generated entry, in generated order, with WARN matches by company. */
function summariesOf({ now, entries, notices }: BoardSet): BoardSummary[] {
  const index = buildNoticeIndex(notices);
  return entries.map((entry) => {
    const report = boardReport(entry.board, {}, now, WEIGHTS);
    const matched = matchCompany(entry.census.company, index);
    return summarizeBoard({ census: entry.census, board: entry.board, report, matched, now, calibration: CALIBRATION }).summary;
  });
}

function aggregateOf(now: number, summaries: readonly BoardSummary[]): Aggregate {
  const acc = createAccumulator(now);
  for (const s of summaries) acc.add(s);
  return acc.result();
}

/** Fixed run metadata: only the board order varies between the two runs. */
function metaOf({ now, notices }: BoardSet): SummaryMeta {
  const warn: WarnRead = { notices, dropped: 0, states: ["CA", "NY"], available: true };
  return {
    now,
    skippedSeeds: [{ row: 2, reason: "duplicate" }],
    skippedBoards: [],
    warn,
    inputs: { seedsSha256: "a".repeat(64), rawSha256: "b".repeat(64), coreVersion: "0.1.0" },
  };
}

/** A board set with at least one Dated_Posting, plus a permutation of its entry indices. */
const arbInput = arbBoardSet({ requireDated: true, maxBoards: 6, maxPostings: 10 }).chain((set) =>
  fc
    .shuffledSubarray(
      set.entries.map((_, i) => i),
      { minLength: set.entries.length, maxLength: set.entries.length },
    )
    .map((order) => ({ set, order })),
);

describe("census determinism", () => {
  // Feature: census-mcp, Property 10: Identical inputs give byte-identical outputs
  it("Property 10: Identical inputs give byte-identical outputs", async () => {
    expect(INPUT_PATHS_AGREE).toBe(true);
    const arb = arbCensusInput({ maxBoards: 4, maxPostings: 8 }).chain((input) =>
      fc
        .array(fc.nat(1000), { minLength: input.boards.length, maxLength: input.boards.length })
        .map((opens) => ({ input, opens })),
    );
    await fc.assert(
      fc.asyncProperty(arb, async ({ input, opens }) => {
        const first = await runOffline(input.files, input.nowIso);
        const second = await runOffline(input.files, input.nowIso);

        expect(second.report).toEqual(first.report);
        expect(second.logs).toEqual(first.logs);
        expect(Object.keys(second.outputs)).toEqual(Object.keys(first.outputs));
        for (const path of OUTPUTS) expect(second.outputs[path]).toBe(first.outputs[path]);

        // Only open_postings changed (on the valid rows, which come first): no other byte moves.
        const seedRows = input.seedRows.map((row, i) => {
          const open = opens[i];
          if (open === undefined) return row;
          const copy = [...row];
          copy[input.openPostingsColumn] = String(open);
          return copy;
        });
        const changed = await runOffline(
          { ...input.files, [CENSUS_PATHS.seeds]: seedsCsvText(seedRows) },
          input.nowIso,
        );
        expect(changed.report).toEqual(first.report);
        expect(Object.keys(changed.outputs)).toEqual(Object.keys(first.outputs));
        expect(withoutSeedsSha(changed.outputs[PATHS.summary])).toBe(withoutSeedsSha(first.outputs[PATHS.summary]));
        expect(changed.outputs[PATHS.companies]).toBe(first.outputs[PATHS.companies]);
        expect(changed.outputs[PATHS.postings]).toBe(first.outputs[PATHS.postings]);
        expect(changed.outputs[PATHS.license]).toBe(first.outputs[PATHS.license]);
      }),
      { numRuns: 100 },
    );
  });

  // Feature: census-mcp, Property 11: Aggregation does not depend on board processing order
  it("Property 11: Aggregation does not depend on board processing order", () => {
    fc.assert(
      fc.property(arbInput, ({ set, order }) => {
        const meta = metaOf(set);

        const inOrder = aggregateOf(set.now, summariesOf(set));
        // Fresh summaries for the second run, so the two runs share no mutable state.
        const fresh = summariesOf(set);
        const shuffled = aggregateOf(
          set.now,
          order.map((i) => fresh[i] as BoardSummary),
        );

        expect(serializeJson(buildSummary(shuffled, meta))).toBe(serializeJson(buildSummary(inOrder, meta)));
        expect(serializeJson(buildCompaniesFile(shuffled))).toBe(serializeJson(buildCompaniesFile(inOrder)));
      }),
      { numRuns: 150 },
    );
  });
});
