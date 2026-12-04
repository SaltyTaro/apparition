import { describe, expect, it } from "vitest";
import { artStyleVars, FLICKER_MAX_HZ, ghostStyle } from "../lib/ghost-style";

// Copied literally from design.md "Ghost intensity mapping". Deliberately not read from
// GHOST_ANCHORS, so a change to the implementation's table that drifts from the design fails here.
const DESIGN_TABLE = [
  { score: 0, artOpacity: 1.0, blurPx: 0, driftPx: 0, driftPeriodS: 20, flickerPerMin: 0 },
  { score: 24, artOpacity: 1.0, blurPx: 0, driftPx: 0, driftPeriodS: 20, flickerPerMin: 0 },
  { score: 25, artOpacity: 0.8, blurPx: 1, driftPx: 4, driftPeriodS: 18, flickerPerMin: 0 },
  { score: 49, artOpacity: 0.7, blurPx: 2, driftPx: 8, driftPeriodS: 15, flickerPerMin: 0 },
  { score: 50, artOpacity: 0.55, blurPx: 3, driftPx: 10, driftPeriodS: 14, flickerPerMin: 2 },
  { score: 74, artOpacity: 0.45, blurPx: 5, driftPx: 16, driftPeriodS: 11, flickerPerMin: 4 },
  { score: 75, artOpacity: 0.35, blurPx: 6, driftPx: 18, driftPeriodS: 10, flickerPerMin: 8 },
  { score: 100, artOpacity: 0.25, blurPx: 8, driftPx: 24, driftPeriodS: 8, flickerPerMin: 20 },
] as const;

describe("ghostStyle: anchor values from the design table", () => {
  it.each(DESIGN_TABLE)("score $score matches the table exactly", (row) => {
    const { score, ...expected } = row;
    expect(ghostStyle(score, { reducedMotion: false })).toEqual({
      ...expected,
      flickerMaxHz: 2,
    });
  });

  it.each(DESIGN_TABLE)("score $score with reduced motion zeroes drift and flicker only", (row) => {
    const { score, ...expected } = row;
    expect(ghostStyle(score, { reducedMotion: true })).toEqual({
      ...expected,
      driftPx: 0,
      flickerPerMin: 0,
      flickerMaxHz: 2,
    });
  });

  it("keeps the flicker frequency below 3 flashes per second", () => {
    expect(FLICKER_MAX_HZ).toBe(2);
  });
});

describe("ghostStyle: non-finite and out-of-range scores", () => {
  const atZero = ghostStyle(0, { reducedMotion: false });

  it("treats NaN as 0", () => {
    expect(ghostStyle(Number.NaN, { reducedMotion: false })).toEqual(atZero);
  });

  it("treats Infinity and -Infinity as 0", () => {
    expect(ghostStyle(Number.POSITIVE_INFINITY, { reducedMotion: false })).toEqual(atZero);
    expect(ghostStyle(Number.NEGATIVE_INFINITY, { reducedMotion: false })).toEqual(atZero);
  });

  it("clamps scores to [0, 100]", () => {
    expect(ghostStyle(-5, { reducedMotion: false })).toEqual(atZero);
    expect(ghostStyle(250, { reducedMotion: false })).toEqual(
      ghostStyle(100, { reducedMotion: false }),
    );
  });
});

describe("artStyleVars", () => {
  it("emits the Art_Layer variables at score 0 with no flicker", () => {
    expect(artStyleVars(ghostStyle(0, { reducedMotion: false }))).toEqual({
      "--art-opacity": "1",
      "--art-blur": "0px",
      "--drift": "0px",
      "--drift-period": "20s",
      "--flicker-delay": "none",
    });
  });

  it("emits 60 / flickerPerMin seconds as the flicker delay at score 50", () => {
    expect(artStyleVars(ghostStyle(50, { reducedMotion: false }))).toEqual({
      "--art-opacity": "0.55",
      "--art-blur": "3px",
      "--drift": "10px",
      "--drift-period": "14s",
      "--flicker-delay": "30s",
    });
  });

  it("emits the full-ghost variables at score 100", () => {
    expect(artStyleVars(ghostStyle(100, { reducedMotion: false }))).toEqual({
      "--art-opacity": "0.25",
      "--art-blur": "8px",
      "--drift": "24px",
      "--drift-period": "8s",
      "--flicker-delay": "3s",
    });
  });

  it("emits no drift and no flicker under reduced motion", () => {
    expect(artStyleVars(ghostStyle(100, { reducedMotion: true }))).toEqual({
      "--art-opacity": "0.25",
      "--art-blur": "8px",
      "--drift": "0px",
      "--drift-period": "8s",
      "--flicker-delay": "none",
    });
  });

  it("emits the score-0 variables for a NaN score", () => {
    expect(artStyleVars(ghostStyle(Number.NaN, { reducedMotion: false }))).toEqual(
      artStyleVars(ghostStyle(0, { reducedMotion: false })),
    );
  });
});
