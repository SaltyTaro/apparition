// Property test for the Scorer's bounds (design.md, Property 4; task 11.6).

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { score } from "../src/score.js";
import type { Band, Verdict } from "../src/types.js";
import { arbitraryScoringInput } from "./arbitraries.js";

/** The band for a score by the documented thresholds (Requirement 21.4). */
function expectedBand(s: number): Band {
  if (s >= 75) return "likely-ghost";
  if (s >= 50) return "haunted";
  if (s >= 25) return "restless";
  return "alive";
}

describe("bounds", () => {
  // Feature: core-engine, Property 4: For all inputs — including empty strings, Unknown_Values, non-finite numbers, future dates, invalid Pay_Ranges, and Boards with up to 5,000 Postings — the Scorer returns a `score` that is an integer from 0 to 100 inclusive and a `band` that matches the `score` (alive 0–24, restless 25–49, haunted 50–74, likely-ghost 75–100).
  it("Property 4: Bounds", () => {
    fc.assert(
      // The full-range generator emits empty strings, Unknown_Values, NaN/±Infinity, far-future
      // and far-past dates and invalid Pay_Ranges by default; `large` adds a board of 1 to 5,000
      // postings in about 1 run in 50 (templates copied, so memory stays small).
      fc.property(arbitraryScoringInput({ large: true }), (input) => {
        // Requirement 21.7: the Scorer returns without throwing.
        let verdict: Verdict | undefined;
        expect(() => {
          verdict = score(input.posting, input.board, input.external, input.now);
        }).not.toThrow();
        if (verdict === undefined) throw new Error("score returned undefined");

        // Requirement 21.3: an integer from 0 to 100 inclusive.
        expect(Number.isInteger(verdict.score), `score ${verdict.score}`).toBe(true);
        expect(verdict.score).toBeGreaterThanOrEqual(0);
        expect(verdict.score).toBeLessThanOrEqual(100);

        // Requirement 21.4: the band matches the score.
        expect(verdict.band).toBe(expectedBand(verdict.score));
      }),
      { numRuns: 200 },
    );
  });
});
