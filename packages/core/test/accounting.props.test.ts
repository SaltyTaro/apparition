// Property test for the Scorer's accounting (design.md, Property 3; task 11.5).

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { score } from "../src/score.js";
import type { EvidenceItem } from "../src/types.js";
import { arbitraryScoringInput, type ScoringInput } from "./arbitraries.js";

/**
 * Mostly biased inputs (old dates, injected evergreen phrases, clone-heavy boards, populated
 * External_Data), so that most runs have Signals with nonzero points and evidence to check, mixed
 * with full-range inputs (Unknown_Values, empty strings, non-finite numbers) where Signals must
 * fall back to 0 points rather than cite a record without a Valid_Source. Large boards are left
 * to Property 4 (bounds).
 */
const scoringInput: fc.Arbitrary<ScoringInput> = fc.oneof(
  { arbitrary: arbitraryScoringInput({ biased: true }), weight: 3 },
  { arbitrary: arbitraryScoringInput(), weight: 1 },
);

/** Valid_Source: an `https:` URL and a finite Epoch_Ms `retrievedAt`. */
function hasValidSource(item: EvidenceItem): boolean {
  return (
    typeof item.sourceUrl === "string" &&
    URL.canParse(item.sourceUrl) &&
    new URL(item.sourceUrl).protocol === "https:" &&
    Number.isFinite(item.retrievedAt)
  );
}

describe("accounting", () => {
  // Feature: core-engine, Property 3: For all inputs, the Verdict's `rawScore` equals the sum of its Signal_Result `points`, and every Signal_Result with nonzero points has at least one Evidence_Item, with every Evidence_Item carrying a Valid_Source (an `https` `sourceUrl` and a finite Epoch_Ms `retrievedAt`).
  it("Property 3: Accounting", () => {
    fc.assert(
      fc.property(scoringInput, (input) => {
        const verdict = score(input.posting, input.board, input.external, input.now);

        // Requirement 21.2: rawScore is the sum of every Signal_Result's points.
        const sum = verdict.signals.reduce((total, s) => total + s.points, 0);
        expect(verdict.rawScore).toBe(sum);

        for (const signal of verdict.signals) {
          // Requirement 12.8: nonzero points come with at least one Evidence_Item.
          if (signal.points !== 0) {
            expect(signal.evidence.length, `${signal.id} has ${signal.points} points`).toBeGreaterThanOrEqual(1);
          }
          // Requirement 12.8 / 23.3: every Evidence_Item has a Valid_Source.
          for (const item of signal.evidence) {
            expect(hasValidSource(item), `${signal.id} evidence ${JSON.stringify(item)}`).toBe(true);
          }
        }
      }),
      { numRuns: 300 },
    );
  });
});
