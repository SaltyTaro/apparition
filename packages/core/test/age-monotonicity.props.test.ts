// Property test for age monotonicity (design.md, Property 2; task 11.4).

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { score } from "../src/score.js";
import type { Board, ExternalData, Posting } from "../src/types.js";
import { arbitraryBoard, arbitraryExternal, arbitraryNow, arbitraryPosting, DAY, msBetween } from "./arbitraries.js";

/** Largest |Epoch_Ms| a JavaScript Date can hold. */
const DATE_LIMIT = 8.64e15;

/** Ages (Days) at and around the thresholds of the Signals that read `firstPublishedAt`. */
const THRESHOLD_AGES = [0, 7, 13.99, 14, 14.01, 29.99, 30, 30.01, 59.99, 60, 60.01, 179.99, 180, 180.01, 364.99, 365, 365.01];

/**
 * A finite time: near `now` (threshold ages, any past age, the future), anywhere in the Date
 * range, or extreme finite values outside it (±MAX_VALUE, MIN_VALUE, any finite double).
 */
function finiteTime(now: number): fc.Arbitrary<number> {
  return fc.oneof(
    { weight: 4, arbitrary: fc.constantFrom(...THRESHOLD_AGES).map((d) => now - d * DAY) },
    { weight: 4, arbitrary: fc.double({ min: 0, max: 2000, noNaN: true }).map((d) => now - d * DAY) },
    { weight: 1, arbitrary: fc.double({ min: 0, max: 3650, noNaN: true }).map((d) => now + d * DAY) },
    { weight: 1, arbitrary: msBetween(-DATE_LIMIT, DATE_LIMIT) },
    {
      weight: 1,
      arbitrary: fc.constantFrom(
        Number.MAX_VALUE,
        -Number.MAX_VALUE,
        Number.MIN_VALUE,
        -Number.MIN_VALUE,
        0,
        DATE_LIMIT,
        -DATE_LIMIT,
        DATE_LIMIT + 1,
        -DATE_LIMIT - 1,
        Number.MAX_SAFE_INTEGER,
        -Number.MAX_SAFE_INTEGER,
      ),
    },
    { weight: 1, arbitrary: fc.double({ noNaN: true, noDefaultInfinity: true }) },
  ).filter((t) => Number.isFinite(t));
}

interface AgeInput {
  posting: Posting;
  board: Board;
  external: ExternalData;
  now: number;
  /** The later `firstPublishedAt`. */
  later: number;
  /** The earlier `firstPublishedAt` (≤ `later`). */
  earlier: number;
}

/**
 * A coherent input with a finite `now` and two finite `firstPublishedAt` values. The posting is
 * either one of the board's postings or a new one on the same board; the later time is often the
 * posting's own finite `firstPublishedAt`. Full-range and signal-triggering (biased) inputs are
 * mixed so `refreshed` and `alive` fire in many runs. Ordinary boards only (no `large`).
 */
const ageInput: fc.Arbitrary<AgeInput> = fc
  .tuple(arbitraryNow({ finite: true }), fc.boolean())
  .chain(([now, biased]) =>
    arbitraryBoard({ now, biased }).chain((board) => {
      const fresh = arbitraryPosting({ now, biased, provider: board.provider, board: board.board });
      const posting =
        board.postings.length === 0
          ? fresh
          : fc.oneof(fresh, fc.nat({ max: board.postings.length - 1 }).map((i) => board.postings[i] as Posting));
      return posting.chain((p) => {
        const own = p.firstPublishedAt;
        const first =
          own !== undefined && Number.isFinite(own)
            ? fc.oneof(fc.constant(own), finiteTime(now))
            : finiteTime(now);
        return fc
          .record({
            external: arbitraryExternal({ now, biased, title: p.title, postingId: p.id }),
            a: first,
            b: finiteTime(now),
          })
          .map(({ external, a, b }) => ({
            posting: p,
            board,
            external,
            now,
            later: Math.max(a, b),
            earlier: Math.min(a, b),
          }));
      });
    }),
  );

/** A copy of `posting` with `firstPublishedAt` replaced (the original is not modified). */
function withFirstPublished(posting: Posting, firstPublishedAt: number): Posting {
  return { ...posting, firstPublishedAt };
}

/** A copy of `board` in which every entry that is the scored posting gets the same substitution. */
function boardWith(board: Board, scored: Posting, replacement: Posting): Board {
  return { ...board, postings: board.postings.map((q) => (q === scored ? replacement : q)) };
}

describe("age monotonicity", () => {
  // Feature: core-engine, Property 2: For all Postings with a finite `firstPublishedAt`, Boards, External_Data and finite `now` values, and for all finite earlier values of `firstPublishedAt`, the `score` for the earlier `firstPublishedAt` is greater than or equal to the `score` for the later one, with all other inputs equal (using the exported Weights_Config).
  it("Property 2: Age monotonicity", () => {
    fc.assert(
      fc.property(ageInput, ({ posting, board, external, now, later, earlier }) => {
        const laterPosting = withFirstPublished(posting, later);
        const earlierPosting = withFirstPublished(posting, earlier);

        // All other inputs equal: the same Board, External_Data and `now` in both calls.
        const laterScore = score(laterPosting, board, external, now).score;
        const earlierScore = score(earlierPosting, board, external, now).score;
        expect(earlierScore).toBeGreaterThanOrEqual(laterScore);

        // When the scored posting is on the board, also substitute it there, so the board stays
        // consistent with the scored posting; only `firstPublishedAt` differs between the calls.
        if (board.postings.includes(posting)) {
          const laterBoard = score(laterPosting, boardWith(board, posting, laterPosting), external, now).score;
          const earlierBoard = score(earlierPosting, boardWith(board, posting, earlierPosting), external, now).score;
          expect(earlierBoard).toBeGreaterThanOrEqual(laterBoard);
        }
      }),
      { numRuns: 300 },
    );
  });

  // Regression for the first counterexample fast-check found (trimmed to the fields that matter):
  // an earlier `firstPublishedAt` outside the Date range used to switch `refreshed` off (65 < 66).
  it("Property 2: Age monotonicity (regression: earlier date outside the Date range)", () => {
    const now = 1830297599983;
    const posting: Posting = {
      provider: "greenhouse",
      board: "palantir",
      id: "66375",
      title: "",
      locations: [],
      url: "https://job-boards.greenhouse.io/palantir/jobs/66375",
      updatedAt: now,
      descriptionText: "",
      sourceUrl: "https://boards-api.greenhouse.io/v1/boards/palantir/jobs?content=true",
      retrievedAt: 1802868472760,
    };
    const board: Board = {
      provider: "greenhouse",
      board: "palantir",
      postings: [],
      skippedCount: 0,
      sourceUrl: "https://boards-api.greenhouse.io/v1/boards/palantir/jobs?content=true",
      retrievedAt: 1723402695546,
    };
    const run = (firstPublishedAt: number) => score(withFirstPublished(posting, firstPublishedAt), board, {}, now);
    const later = run(1816411885697.2856);
    for (const earlier of [-9007199254740991, -Number.MAX_VALUE, -8.64e15 - 1]) {
      const verdict = run(earlier);
      expect(verdict.score).toBeGreaterThanOrEqual(later.score);
      expect(verdict.signals.find((s) => s.id === "refreshed")?.points).toBe(10);
    }
    // The evidence still states a UTC_Date one millisecond past the Date range edge.
    const edge = run(-8.64e15 - 1).signals.find((s) => s.id === "refreshed");
    expect(edge?.evidence[0]?.text).toContain("first published on -271821-04-19");
  });
});
