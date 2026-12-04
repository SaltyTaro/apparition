// Property test for the census Authored_Text (census-mcp design.md, Property 22).
//
// The Aggregate comes from generated boards run through boardReport → summarizeBoard →
// createAccumulator, and the WARN read from generated state lists, so the rendered texts see
// arbitrary counts, dates and states.

import fc from "fast-check";
import { WEIGHTS, boardReport } from "@apparition/core";
import { describe, expect, it } from "vitest";

import { createAccumulator, type Aggregate } from "../src/pure/aggregate.js";
import { summarizeBoard } from "../src/pure/board-summary.js";
import { calibrateEvergreen } from "../src/pure/probes.js";
import { CORRECTIONS_URL, renderDataLicense, renderMethodology, renderSourceNote } from "../src/pure/text.js";
import { isoUtc } from "../src/pure/time.js";
import { containsBannedTerm } from "../src/pure/voice.js";
import type { WarnRead } from "../src/pure/warn.js";
import { arbBoardSet, arbNow, arbWarnStates, type BoardSet } from "./arbitraries.js";

const CALIBRATION = calibrateEvergreen(WEIGHTS);
const ONTARIO_SENTENCE = "Applies to Ontario employers with 25+ employees.";
const BAND_NAMES = "Alive (0–24), Restless (25–49), Haunted (50–74) and Likely ghost (75–100)";

/** The Aggregate of a generated board set at its own Census_Now. */
function aggregateOf({ now, entries }: BoardSet): Aggregate {
  const acc = createAccumulator(now);
  for (const entry of entries) {
    const report = boardReport(entry.board, {}, now, WEIGHTS);
    acc.add(summarizeBoard({ census: entry.census, board: entry.board, report, matched: [], now, calibration: CALIBRATION }).summary);
  }
  return acc.result();
}

/** A WarnRead with generated states, dropped count and availability (no notices needed here). */
const arbWarnRead: fc.Arbitrary<WarnRead> = fc.record({
  notices: fc.constant([]),
  dropped: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 1_000_000 })),
  states: arbWarnStates,
  available: fc.boolean(),
});

/** Aggregates either at the board set's own now, or at an unrelated now (dates the board set never saw). */
const arbInput = fc.record({
  boardSet: arbBoardSet({ maxBoards: 4, maxPostings: 10 }),
  otherNow: fc.option(arbNow, { nil: undefined }),
  warn: arbWarnRead,
});

function checkCommon(text: string): void {
  expect(containsBannedTerm(text)).toBe(false);
  expect(text).toContain(WEIGHTS.coverageStatement);
  // No unfilled placeholder and no band ids in prose.
  expect(text).not.toMatch(/\{[^}]*\}/);
  expect(text).not.toMatch(/likely[-_]ghost/i);
}

describe("census text", () => {
  // Feature: census-mcp, Property 22: Generated census text follows the voice and coverage rules
  it("Property 22: Generated census text follows the voice and coverage rules", () => {
    fc.assert(
      fc.property(arbInput, ({ boardSet, otherNow, warn }) => {
        const agg = aggregateOf(boardSet);
        const now = otherNow ?? boardSet.now;

        const note = renderSourceNote(now);
        expect(note.length).toBeGreaterThan(0);
        checkCommon(note);
        expect(note).toContain(isoUtc(now));
        for (const p of ["Greenhouse", "Lever", "Ashby"]) expect(note).toContain(p);

        const methodology = renderMethodology(agg, warn, now);
        for (const paragraph of methodology) expect(paragraph.length).toBeGreaterThan(0);
        const methodologyText = methodology.join("\n");
        checkCommon(methodologyText);
        expect(methodologyText).toContain(BAND_NAMES);
        expect(methodologyText).toContain(ONTARIO_SENTENCE);
        expect(methodologyText).toContain(WEIGHTS.ontario.sourceUrl);
        expect(methodologyText).toContain(CORRECTIONS_URL);

        const license = renderDataLicense(agg, warn, now);
        checkCommon(license);
        expect(license).toContain(isoUtc(now));
        expect(license).toContain(BAND_NAMES);
        expect(license).toContain(ONTARIO_SENTENCE);
        expect(license).toContain(WEIGHTS.ontario.sourceUrl);
        expect(license).toContain(CORRECTIONS_URL);
        expect(license.endsWith("\n")).toBe(true);
        expect(license).not.toContain("\r");
      }),
      { numRuns: 100 },
    );
  });
});
