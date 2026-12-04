// Property test for the Scorer's determinism (design.md, Property 1; task 11.3).

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { score } from "../src/score.js";
import type { Verdict } from "../src/types.js";
import { arbitraryScoringInput, type ScoringInput } from "./arbitraries.js";

/**
 * Full-range inputs (Unknown_Values, empty strings, non-finite numbers, future dates, invalid pay
 * ranges) mixed with biased inputs, so that many runs produce Signals with evidence whose order
 * can be compared. Large boards are left to Property 4 (bounds); they add run time here but no
 * extra code paths for determinism.
 */
const scoringInput: fc.Arbitrary<ScoringInput> = fc.oneof(
  arbitraryScoringInput(),
  arbitraryScoringInput({ biased: true }),
);

/** The Signal ids and, per Signal, the evidence texts, in the order the Verdict lists them. */
function orderOf(verdict: Verdict): [string, string[]][] {
  return verdict.signals.map((s) => [s.id, s.evidence.map((e) => `${e.sourceUrl} ${e.text}`)]);
}

describe("determinism", () => {
  // Feature: core-engine, Property 1: For all Postings, Boards, External_Data and `now` values, scoring the same deeply-equal inputs twice returns deeply-equal Verdicts, including the order of every Signal_Result and every Evidence_Item.
  it("Property 1: Determinism", () => {
    fc.assert(
      fc.property(scoringInput, (input) => {
        // Snapshot before scoring, so a mutation by the Scorer shows up (Requirement 22.2).
        const snapshot = structuredClone(input);

        const first = score(input.posting, input.board, input.external, input.now);

        // Deeply equal but separate inputs (structuredClone keeps NaN, ±Infinity and absent keys).
        const clone = structuredClone(input);
        const second = score(clone.posting, clone.board, clone.external, clone.now);

        // toStrictEqual compares numbers with Object.is semantics for NaN and checks array order.
        expect(second).toStrictEqual(first);
        expect(orderOf(second)).toStrictEqual(orderOf(first));

        // Inputs are unmodified by either call.
        expect(input).toStrictEqual(snapshot);
        expect(clone).toStrictEqual(snapshot);
      }),
      { numRuns: 200 },
    );
  });
});
