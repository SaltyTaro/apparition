// The night palette (haunted-design.md), as RGB constants. Pure: no I/O, no clock, no DOM.
//
// styles/tokens.css declares the same colours as CSS custom properties, written as lowercase
// 6-digit hex (`--night-ink: #0b0d12;`) so a test can parse the CSS and check it against
// `PALETTE_HEX` here. Change a colour in both places, or the contrast-floor test fails.
//
// Contrast (Requirement 13.6): every token in PLATE_TEXT_TOKENS is checked against the card plate
// (`--night-ink` at alpha 0.82) composited over any art colour. All text tokens are far lighter
// than any possible composite, so the worst case is white art, which composites to about
// rgb(54.9, 56.6, 60.7). Worst-case ratios (computed with lib/contrast.ts):
//   --title-text  #f3ede2   9.98:1
//   --ectoplasm   #d7ffe9  10.73:1
//   --slate-text  #c3cad6   7.06:1
//   --candle-amber #f4b860  6.58:1
//   --mist-text   #a7b0be   5.32:1
// Every one clears the 4.5:1 floor with margin.

import type { Rgb } from "./contrast";

/** Every hex colour token in styles/tokens.css, keyed by its CSS custom property name. */
export const PALETTE_HEX = {
  // Text colours (also used on the card plate; each is ≥ 4.5:1 on the worst-case plate).
  "--title-text": "#f3ede2", // moonlit parchment: headings, card titles
  "--slate-text": "#c3cad6", // body text on dark
  "--mist-text": "#a7b0be", // secondary text: meta lines, captions
  "--candle-amber": "#f4b860", // lantern light, focus rings, primary actions, links
  "--ectoplasm": "#d7ffe9", // ghost glow, highlights
  // Surfaces and decoration (never used as text colours).
  "--night-ink": "#0b0d12", // page background and the plate base
  "--night-ink-deep": "#06070a", // vignette edges, footer
  "--night-ink-raised": "#141822", // raised surfaces: inputs, menus, panels
  "--night-ink-line": "#252b38", // hairlines and dividers
  "--moonlight": "#9fb4d8", // cool rim light in art and fog
  "--candle-ember": "#c9772e", // the deep end of the candle gradient
} as const;

export type PaletteToken = keyof typeof PALETTE_HEX;

/** Parses a `#rrggbb` hex string. Precondition: exactly 6 hex digits after `#`. */
export function hexToRgb(hex: string): Rgb {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m || m[1] === undefined || m[2] === undefined || m[3] === undefined) {
    throw new Error(`hexToRgb: expected #rrggbb, got ${JSON.stringify(hex)}`);
  }
  return { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16) };
}

/** The palette as RGB constants. */
export const PALETTE: { readonly [K in PaletteToken]: Rgb } = Object.freeze(
  Object.fromEntries(
    Object.entries(PALETTE_HEX).map(([name, hex]) => [name, Object.freeze(hexToRgb(hex))]),
  ) as { [K in PaletteToken]: Rgb },
);

export const NIGHT_INK: Rgb = PALETTE["--night-ink"];
export const SLATE_TEXT: Rgb = PALETTE["--slate-text"];
export const CANDLE_AMBER: Rgb = PALETTE["--candle-amber"];
export const ECTOPLASM: Rgb = PALETTE["--ectoplasm"];
export const TITLE_TEXT: Rgb = PALETTE["--title-text"];
export const MIST_TEXT: Rgb = PALETTE["--mist-text"];

/** The card's Text_Plate: `--night-ink` at alpha 0.82 (`--plate` in tokens.css). */
export const PLATE_ALPHA = 0.82;
export const PLATE = Object.freeze({ colour: NIGHT_INK, alpha: PLATE_ALPHA });
/** The exact `--plate` value written in tokens.css. */
export const PLATE_CSS = "rgba(11, 13, 18, 0.82)";

/** Every colour that may be used for text on the card plate (Property 4 checks each one). */
export const PLATE_TEXT_TOKENS = [
  "--title-text",
  "--slate-text",
  "--mist-text",
  "--candle-amber",
  "--ectoplasm",
] as const satisfies readonly PaletteToken[];

/** WCAG AA floor for normal-size text. */
export const MIN_TEXT_CONTRAST = 4.5;
