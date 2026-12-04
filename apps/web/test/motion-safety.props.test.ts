// Feature: haunted-ui, Property 5: For all scores in [0, 100], ghostStyle(score, { reducedMotion: true })
// has driftPx = 0 and flickerPerMin = 0, and its artOpacity and blurPx equal those of
// ghostStyle(score, { reducedMotion: false }); and for all scores and both settings, flickerMaxHz < 3.
// For non-finite scores (NaN, ±Infinity) the style equals ghostStyle(0, opts), and out-of-range
// finite scores return the style of the score clamped to [0, 100].

import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { ghostStyle } from "../lib/ghost-style";

const inRange = fc.double({ min: 0, max: 100, noNaN: true });
const edge = fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -5, 140);
const anyScore = fc.oneof(inRange, edge);
const reducedMotion = fc.boolean();

describe("ghostStyle", () => {
  it("Property 5: Motion safety", () => {
    /** Validates: Requirements 15.1, 15.3, 12.5 */
    fc.assert(
      fc.property(anyScore, reducedMotion, (score, rm) => {
        const opts = { reducedMotion: rm };
        const style = ghostStyle(score, opts);

        // Flashes stay below 3 per second for every score and setting.
        expect(style.flickerMaxHz).toBeLessThan(3);

        // Totality: non-finite scores map to 0; out-of-range finite scores are clamped.
        if (!Number.isFinite(score)) {
          expect(style).toEqual(ghostStyle(0, opts));
        } else if (score < 0 || score > 100) {
          expect(style).toEqual(ghostStyle(Math.min(100, Math.max(0, score)), opts));
        }

        // Reduced motion removes movement but keeps the visual intensity.
        const still = ghostStyle(score, { reducedMotion: true });
        const moving = ghostStyle(score, { reducedMotion: false });
        expect(still.driftPx).toBe(0);
        expect(still.flickerPerMin).toBe(0);
        expect(still.artOpacity).toBe(moving.artOpacity);
        expect(still.blurPx).toBe(moving.blurPx);
      }),
      { numRuns: 200 },
    );
  });
});
