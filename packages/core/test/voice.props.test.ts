// Property test for the Describer's voice (design.md, Property 7; task 13.5).

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { describeVerdict } from "../src/describe.js";
import { score } from "../src/score.js";
import type { Verdict } from "../src/types.js";
import { arbitraryScoringInput, arbitraryVerdict, BANNED_SAMPLES } from "./arbitraries.js";

/**
 * Banned_Terms (requirements.md glossary), case-insensitive: words starting with one of the
 * prefixes (anchored at a word boundary), the whole words `liar`, `lying`, `lie`, `lies` (so
 * "familiar" and "client" are allowed), and the phrase "too good to be true" (any run of
 * whitespace between its words, which is stricter than a single space).
 */
const BANNED_PATTERNS: readonly RegExp[] = [
  /\b(?:fake|scam|fraud|illegal|unlawful|violat|non-compliant|trick)/i,
  /\b(?:liar|lying|lie|lies)\b/i,
  /\btoo\s+good\s+to\s+be\s+true\b/i,
];

function bannedMatches(text: string): string[] {
  return BANNED_PATTERNS.flatMap((re) => {
    const m = re.exec(text);
    return m === null ? [] : [m[0]];
  });
}

/**
 * Verdicts for the property:
 * - adversarial Verdicts from `arbitraryVerdict` (banned words in signal `id`, `label`, evidence
 *   `text` and `quote`; non-finite `score`, `points`, `retrievedAt`; invalid sources and bands);
 * - the same with a banned word as the board token, since the Describer must not echo it;
 * - real Verdicts from `score` on biased inputs, so every signal's template is exercised with the
 *   evidence (and quotes copied from postings) that the Signals actually produce.
 */
const verdictArb: fc.Arbitrary<Verdict> = fc.oneof(
  { weight: 2, arbitrary: arbitraryVerdict() },
  {
    weight: 1,
    arbitrary: fc
      .tuple(arbitraryVerdict(), fc.constantFrom(...BANNED_SAMPLES))
      .map(([v, banned]): Verdict => ({ ...v, ref: { ...v.ref, board: banned } })),
  },
  {
    weight: 2,
    arbitrary: arbitraryScoringInput({ biased: true }).map((input) =>
      score(input.posting, input.board, input.external, input.now),
    ),
  },
);

describe("voice", () => {
  it("Banned_Terms patterns match every banned sample and allow look-alike words", () => {
    for (const sample of BANNED_SAMPLES) expect(bannedMatches(sample)).not.toEqual([]);
    for (const ok of ["familiar", "client", "believes", "contrick", "the signals"]) {
      expect(bannedMatches(ok)).toEqual([]);
    }
  });

  // Feature: core-engine, Property 7: For all Verdicts — including Verdicts with non-finite numbers and invalid sources, and evidence whose `quote`/`text` contains banned words copied from adversarial postings — `describeVerdict` returns without throwing and returns prose containing no Banned_Terms.
  it("Property 7: Voice", () => {
    fc.assert(
      fc.property(verdictArb, (verdict) => {
        let prose: string[] = [];
        expect(() => {
          prose = describeVerdict(verdict).prose;
        }).not.toThrow();
        expect(bannedMatches(prose.join(" "))).toEqual([]);
      }),
      { numRuns: 300 },
    );
  });
});
