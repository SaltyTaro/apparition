// Feature: haunted-ui, Property 1: For all real scores s1 ≤ s2 in [0, 100] and for all
// reducedMotion ∈ {true, false}, ghostStyle(s1, opts).artOpacity ≥ ghostStyle(s2, opts).artOpacity
// and ghostStyle(s1, opts).blurPx ≤ ghostStyle(s2, opts).blurPx; likewise driftPx and flickerPerMin
// are non-decreasing and driftPeriodS is non-increasing, so a higher score never gives a less
// ghostly style on any axis. For every score, 0.25 ≤ artOpacity ≤ 1 and 0 ≤ blurPx ≤ 8.
// Additionally, for all scores 0–24 the style is fully solid (artOpacity = 1, blurPx = 0,
// driftPx = 0, flickerPerMin = 0).

import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { ghostStyle, type GhostStyle } from "../lib/ghost-style";

const NUM_RUNS = 200;

const score = fc.double({ min: 0, max: 100, noNaN: true });

/** Integer scores biased towards the band edges so 24/25, 49/50 and 74/75 are hit often. */
const edge = fc.constantFrom(23, 24, 25, 26, 48, 49, 50, 51, 73, 74, 75, 76);
const intScore = fc.oneof(fc.integer({ min: 0, max: 100 }), edge);

const sortedPair = (arb: fc.Arbitrary<number>): fc.Arbitrary<[number, number]> =>
  fc.tuple(arb, arb).map(([a, b]) => (a <= b ? [a, b] : [b, a]));

const pairs = fc.oneof(
  sortedPair(score),
  sortedPair(intScore),
  // Explicit adjacent band-edge pairs.
  fc.constantFrom<[number, number]>([24, 25], [49, 50], [74, 75]),
);

function checkMonotone(lo: GhostStyle, hi: GhostStyle): void {
  expect(hi.artOpacity).toBeLessThanOrEqual(lo.artOpacity);
  expect(hi.blurPx).toBeGreaterThanOrEqual(lo.blurPx);
  expect(hi.driftPx).toBeGreaterThanOrEqual(lo.driftPx);
  expect(hi.flickerPerMin).toBeGreaterThanOrEqual(lo.flickerPerMin);
  expect(hi.driftPeriodS).toBeLessThanOrEqual(lo.driftPeriodS);
}

function checkBounds(style: GhostStyle): void {
  expect(style.artOpacity).toBeGreaterThanOrEqual(0.25);
  expect(style.artOpacity).toBeLessThanOrEqual(1);
  expect(style.blurPx).toBeGreaterThanOrEqual(0);
  expect(style.blurPx).toBeLessThanOrEqual(8);
}

describe("ghostStyle", () => {
  it("Property 1: Intensity monotonicity", () => {
    fc.assert(
      fc.property(pairs, fc.boolean(), ([s1, s2], reducedMotion) => {
        const opts = { reducedMotion };
        const lo = ghostStyle(s1, opts);
        const hi = ghostStyle(s2, opts);
        checkMonotone(lo, hi);
        checkBounds(lo);
        checkBounds(hi);
        for (const [s, style] of [
          [s1, lo],
          [s2, hi],
        ] as const) {
          if (s <= 24) {
            expect(style.artOpacity).toBe(1);
            expect(style.blurPx).toBe(0);
            expect(style.driftPx).toBe(0);
            expect(style.flickerPerMin).toBe(0);
          }
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("Property 1: Intensity monotonicity (fully solid for every score 0–24)", () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 24, noNaN: true }), fc.boolean(), (s, reducedMotion) => {
        const style = ghostStyle(s, { reducedMotion });
        expect(style.artOpacity).toBe(1);
        expect(style.blurPx).toBe(0);
        expect(style.driftPx).toBe(0);
        expect(style.flickerPerMin).toBe(0);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
