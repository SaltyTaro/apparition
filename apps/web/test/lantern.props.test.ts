// Feature: haunted-ui, Property 8: For all rects (non-negative size), points and radii > 0,
// lanternIntensity is in [0, 1], equals 1 when the point lies inside the rect, equals 0 when the
// distance to the rect is at least the radius, and for any two points p, q with
// dist(p, rect) ≤ dist(q, rect), lanternIntensity(rect, p) ≥ lanternIntensity(rect, q).
//
// Task 2.4. Validates: Requirements 14.1, 14.2, 14.3, 14.4.
//
// Generators: coordinates mix a pixel-scale range (±1e5, where the falloff curve is exercised)
// with any finite double. With huge finite doubles the differences in the distance can overflow
// to Infinity; the implementation returns 0 for a non-finite distance, which is consistent with
// "0 at or beyond the radius", so those values stay in the generator rather than being filtered.
// The reference distance below uses the same Infinity semantics.

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { lanternIntensity, type Point, type Rect } from "../lib/lantern";

const NUM_RUNS = 300;

const coordArb: fc.Arbitrary<number> = fc.oneof(
  { weight: 4, arbitrary: fc.double({ min: -1e5, max: 1e5, noNaN: true }) },
  { weight: 1, arbitrary: fc.double({ noNaN: true, noDefaultInfinity: true }) },
);

/** Rects from four finite doubles, normalised so left ≤ right and top ≤ bottom. */
const rectArb: fc.Arbitrary<Rect> = fc
  .tuple(coordArb, coordArb, coordArb, coordArb)
  .map(([a, b, c, d]) => ({
    left: Math.min(a, b),
    right: Math.max(a, b),
    top: Math.min(c, d),
    bottom: Math.max(c, d),
  }));

const radiusArb = fc.double({ min: 1, max: 2000, noNaN: true });

/** A point inside (or on the edge of) the rect. */
const insidePointArb = (r: Rect): fc.Arbitrary<Point> =>
  fc.record({
    x: fc.double({ min: r.left, max: r.right, noNaN: true }),
    y: fc.double({ min: r.top, max: r.bottom, noNaN: true }),
  });

/** A point near the rect: within a few radii of its edges, on any side. */
const nearPointArb = (r: Rect): fc.Arbitrary<Point> =>
  fc
    .record({
      ox: fc.double({ min: -4000, max: 4000, noNaN: true }),
      oy: fc.double({ min: -4000, max: 4000, noNaN: true }),
      sx: fc.constantFrom<"left" | "right">("left", "right"),
      sy: fc.constantFrom<"top" | "bottom">("top", "bottom"),
    })
    .map(({ ox, oy, sx, sy }) => ({ x: r[sx] + ox, y: r[sy] + oy }));

/** A point anywhere (including far outside). */
const anyPointArb: fc.Arbitrary<Point> = fc.record({ x: coordArb, y: coordArb });

const pointFor = (r: Rect): fc.Arbitrary<Point> =>
  fc.oneof(insidePointArb(r), nearPointArb(r), anyPointArb);

/** Reference Euclidean distance from a point to the nearest point of the rect (0 inside). */
function dist(r: Rect, p: Point): number {
  const dx = p.x < r.left ? r.left - p.x : p.x > r.right ? p.x - r.right : 0;
  const dy = p.y < r.top ? r.top - p.y : p.y > r.bottom ? p.y - r.bottom : 0;
  return Math.hypot(dx, dy);
}

describe("lanternIntensity", () => {
  it("Property 8: Lantern falloff (range [0, 1] and 1 inside the rect)", () => {
    fc.assert(
      fc.property(
        rectArb.chain((r) =>
          fc.tuple(fc.constant(r), pointFor(r), insidePointArb(r), radiusArb),
        ),
        ([rect, point, inside, radius]) => {
          const i = lanternIntensity(rect, point, radius);
          expect(i).toBeGreaterThanOrEqual(0);
          expect(i).toBeLessThanOrEqual(1);
          expect(lanternIntensity(rect, inside, radius)).toBe(1);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it("Property 8: Lantern falloff (0 at or beyond the radius)", () => {
    fc.assert(
      fc.property(
        rectArb.chain((r) =>
          fc.tuple(
            fc.constant(r),
            radiusArb,
            fc.double({ min: 0, max: 1e6, noNaN: true }),
            fc.constantFrom<"left" | "right" | "top" | "bottom">("left", "right", "top", "bottom"),
            pointFor(r),
          ),
        ),
        ([rect, radius, extra, side, other]) => {
          // A point straight out from one side at distance radius + extra.
          const off = radius + extra;
          const midX = rect.left + (rect.right - rect.left) / 2;
          const midY = rect.top + (rect.bottom - rect.top) / 2;
          const cx = Number.isFinite(midX) ? midX : rect.left;
          const cy = Number.isFinite(midY) ? midY : rect.top;
          const far: Point =
            side === "left"
              ? { x: rect.left - off, y: cy }
              : side === "right"
                ? { x: rect.right + off, y: cy }
                : side === "top"
                  ? { x: cx, y: rect.top - off }
                  : { x: cx, y: rect.bottom + off };
          // Rounding at huge magnitudes can absorb the offset, so test against the actual distance.
          if (dist(rect, far) >= radius) {
            expect(lanternIntensity(rect, far, radius)).toBe(0);
          }
          if (dist(rect, other) >= radius) {
            expect(lanternIntensity(rect, other, radius)).toBe(0);
          }
          // No point present gives 0 too (Requirement 14.3).
          expect(lanternIntensity(rect, undefined, radius)).toBe(0);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it("Property 8: Lantern falloff (non-increasing in distance)", () => {
    fc.assert(
      fc.property(
        rectArb.chain((r) => fc.tuple(fc.constant(r), pointFor(r), pointFor(r), radiusArb)),
        ([rect, a, b, radius]) => {
          const [p, q] = dist(rect, a) <= dist(rect, b) ? [a, b] : [b, a];
          expect(lanternIntensity(rect, p, radius)).toBeGreaterThanOrEqual(
            lanternIntensity(rect, q, radius),
          );
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
