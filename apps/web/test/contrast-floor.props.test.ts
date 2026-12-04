// Feature: haunted-ui, Property 4: For all scores in [0, 100], for all lantern intensities in
// [0, 1], for all art-layer colours (any sRGB colour, standing in for the art's brightest possible
// pixel under the lantern), and for all text tokens used on the card plate (--slate-text,
// --candle-amber, --ectoplasm, the title colour), the contrast ratio between the text token and
// composite(plateColour, plateAlpha, artColour) is at least 4.5:1. Because ghostStyle affects only
// .ghost-art, and the lantern light is stacked below .ghost-plate, the text colour and plate do
// not depend on score or intensity.
//
// Task 2.10. Validates: Requirements 13.6, 13.7.
//
// Score and intensity are generated to show independence: they are used to build the pixel the
// art layer could actually show (art at ghostStyle's opacity over --night-ink, then the lantern's
// amber light at up to its 0.3 peak alpha), and the plate is checked over that pixel as well as
// over the raw art colour. Neither input reaches the plate or the text colour.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { composite, contrastRatio, type Rgb } from "../lib/contrast";
import { artStyleVars, ghostStyle } from "../lib/ghost-style";
import {
  MIN_TEXT_CONTRAST,
  NIGHT_INK,
  PALETTE,
  PALETTE_HEX,
  PLATE,
  PLATE_ALPHA,
  PLATE_CSS,
  PLATE_TEXT_TOKENS,
} from "../lib/palette";

const NUM_RUNS = 500;

/** Peak alpha of the lantern gradient in tokens.css (`rgba(244, 184, 96, 0.3) 0%`). */
const LANTERN_PEAK_ALPHA = 0.3;

const channelArb = fc.integer({ min: 0, max: 255 });
const artArb: fc.Arbitrary<Rgb> = fc.record({ r: channelArb, g: channelArb, b: channelArb });
const scoreArb = fc.double({ min: 0, max: 100, noNaN: true });
const intensityArb = fc.double({ min: 0, max: 1, noNaN: true });
const tokenArb = fc.constantFrom(...PLATE_TEXT_TOKENS);

/** The art pixel as rendered: ghost opacity over the page, then the lantern's light on top. */
function litArtPixel(art: Rgb, score: number, intensity: number): Rgb {
  const { artOpacity } = ghostStyle(score, { reducedMotion: false });
  const faded = composite(art, artOpacity, NIGHT_INK);
  return composite(PALETTE["--candle-amber"], LANTERN_PEAK_ALPHA * intensity, faded);
}

describe("contrast floor", () => {
  it("Property 4: Contrast floor", () => {
    fc.assert(
      fc.property(artArb, scoreArb, intensityArb, tokenArb, (art, score, intensity, token) => {
        const text = PALETTE[token];

        // The plate over the raw art colour (any sRGB colour, including pure white).
        const overArt = composite(PLATE.colour, PLATE.alpha, art);
        expect(contrastRatio(text, overArt)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);

        // The plate over the pixel the art layer shows at this score and lantern intensity.
        const overLit = composite(PLATE.colour, PLATE.alpha, litArtPixel(art, score, intensity));
        expect(contrastRatio(text, overLit)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);

        // Score never reaches the plate: ghostStyle only emits art-layer variables.
        const vars = artStyleVars(ghostStyle(score, { reducedMotion: false }));
        expect(Object.keys(vars).every((k) => !/plate|text|color|colour/.test(k))).toBe(true);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("Property 4 (example): tokens.css matches palette.ts", () => {
    const cssPath = fileURLToPath(new URL("../styles/tokens.css", import.meta.url));
    const css = readFileSync(cssPath, "utf8");

    const hex: Record<string, string> = {};
    for (const m of css.matchAll(/^\s*(--[a-z0-9-]+):\s*(#[0-9a-f]{6});/gm)) {
      const [, name, value] = m;
      if (name !== undefined && value !== undefined) hex[name] = value;
    }
    expect(hex).toEqual(PALETTE_HEX);

    const plate = /^\s*--plate:\s*([^;]+);/m.exec(css)?.[1]?.trim();
    expect(plate).toBe(PLATE_CSS);
    const plateAlpha = /^\s*--plate-alpha:\s*([^;]+);/m.exec(css)?.[1]?.trim();
    expect(Number(plateAlpha)).toBe(PLATE_ALPHA);

    // PLATE_CSS itself must be --night-ink at PLATE_ALPHA.
    const { r, g, b } = NIGHT_INK;
    expect(PLATE_CSS).toBe(`rgba(${r}, ${g}, ${b}, ${PLATE_ALPHA})`);
  });
});
