// Property tests for "signs of life never hurt" (design.md, Property 6; tasks 11.7 and 11.8).

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { score } from "../src/score.js";
import { normalizeText } from "../src/text.js";
import type { Board, PayRange, Posting } from "../src/types.js";
import { WEIGHTS } from "../src/weights.js";
import { arbitraryScoringInput, invalidPayRange, validPayRange, type ScoringInput } from "./arbitraries.js";

/** Biased inputs (signals firing, so the score is not already pinned at 0) mixed with full-range ones. */
const scoringInput: fc.Arbitrary<ScoringInput> = fc.oneof(
  { arbitrary: arbitraryScoringInput({ biased: true }), weight: 1 },
  { arbitrary: arbitraryScoringInput(), weight: 1 },
);

/** `posting` with `payRange` set to `pay`, or with the field removed when `pay` is `undefined`. */
function withPayRange(posting: Posting, pay: PayRange | undefined): Posting {
  const rest: Posting = { ...posting };
  delete rest.payRange;
  return pay === undefined ? rest : { ...rest, payRange: pay };
}

/**
 * The board with every entry that is the scored posting (same `id`; provider and token are shared
 * by construction) replaced by `posting`, so the board always agrees with the posting being scored.
 * Boards that do not contain the posting come back with the same postings.
 */
function mirrored(board: Board, posting: Posting): Board {
  return { ...board, postings: board.postings.map((q) => (q.id === posting.id ? posting : q)) };
}

describe("signs of life", () => {
  // Feature: core-engine, Property 6a: For all Postings without a valid `payRange`, Boards, External_Data and `now` values, the `score` after setting a valid Pay_Range as `payRange` is less than or equal to the `score` before the change (using the exported Weights_Config).
  it("Property 6a: Signs of life never hurt (pay range)", () => {
    fc.assert(
      fc.property(
        scoringInput,
        fc.option(invalidPayRange, { nil: undefined }),
        validPayRange,
        (input, missingPay, pay) => {
          // Precondition: the scored posting has no valid payRange (absent or invalid).
          const before = withPayRange(input.posting, missingPay);
          const after = withPayRange(input.posting, pay);
          // All else equal: when the posting is on its board, the board carries the same change.
          const scoreBefore = score(before, mirrored(input.board, before), input.external, input.now).score;
          const scoreAfter = score(after, mirrored(input.board, after), input.external, input.now).score;
          expect(scoreAfter).toBeLessThanOrEqual(scoreBefore);
        },
      ),
      { numRuns: 300 },
    );
  });

  // Feature: core-engine, Property 6b: For all Postings, External_Data and `now` values, and for all Boards in which no Posting with an `id` different from the scored Posting's `id` has the same Normalized_Text title as the scored Posting, appending a space and the Canonical_Vacancy_Sentence to `descriptionText` (or setting `descriptionText` to the sentence when it is empty), with the Board otherwise unchanged, yields a `score` less than or equal to the `score` before the change (using the exported Weights_Config).
  it("Property 6b: Signs of life never hurt (existing-vacancy statement)", () => {
    fc.assert(
      fc.property(scoringInput, (input) => {
        const before = input.posting;
        // Precondition: relabel every other-id posting that shares the scored posting's title.
        const board = withoutTitleTwins(input.board, before);
        const after = withVacancySentence(before);
        // All else equal: when the posting is on its board, the board carries the same change.
        const scoreBefore = score(before, mirrored(board, before), input.external, input.now).score;
        const scoreAfter = score(after, mirrored(board, after), input.external, input.now).score;
        expect(scoreAfter).toBeLessThanOrEqual(scoreBefore);
      }),
      { numRuns: 300 },
    );
  });
});

/**
 * `posting` with a space and the Canonical_Vacancy_Sentence appended to `descriptionText`, or
 * with `descriptionText` set to the sentence when it is empty.
 */
function withVacancySentence(posting: Posting): Posting {
  const sentence = WEIGHTS.canonicalVacancySentence;
  const description = posting.descriptionText === "" ? sentence : `${posting.descriptionText} ${sentence}`;
  return { ...posting, descriptionText: description };
}

/**
 * The board with every posting whose `id` differs from `posting.id` but whose Normalized_Text
 * title equals the scored posting's retitled "Other team" (or "Another team" when the scored
 * title itself normalizes to "other team"), so no other-id posting shares the scored title.
 * Other postings are unchanged.
 */
function withoutTitleTwins(board: Board, posting: Posting): Board {
  const title = normalizeText(posting.title);
  const relabel = title === "other team" ? "Another team" : "Other team";
  return {
    ...board,
    postings: board.postings.map((q) =>
      q.id !== posting.id && normalizeText(q.title) === title ? { ...q, title: relabel } : q,
    ),
  };
}
