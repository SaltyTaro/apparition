// WCAG 2.x contrast maths (Requirement 13.6). Pure: no I/O, no clock, no DOM.
//
// Formulas from WCAG 2.2, "relative luminance" and "contrast ratio":
//   channel c in [0, 1]: c ≤ 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ^ 2.4
//   L = 0.2126 R + 0.7152 G + 0.0722 B
//   ratio = (L_lighter + 0.05) / (L_darker + 0.05), in [1, 21]
// (WCAG 2.x text says 0.03928; 0.04045 is the sRGB-standard value. No 8-bit channel lies between
// the two, so both give identical results for real colours.)

/** An sRGB colour with 0–255 channels. Channels may be fractional (e.g. after compositing). */
export interface Rgb {
  r: number;
  g: number;
  b: number;
}

function clampChannel(c: number): number {
  if (!Number.isFinite(c)) return 0;
  return Math.min(255, Math.max(0, c));
}

function linearise(channel255: number): number {
  const c = clampChannel(channel255) / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance in [0, 1]. Channels are clamped to [0, 255]; non-finite → 0. */
export function relativeLuminance(rgb: Rgb): number {
  return 0.2126 * linearise(rgb.r) + 0.7152 * linearise(rgb.g) + 0.0722 * linearise(rgb.b);
}

/** WCAG contrast ratio between two colours, in [1, 21]. Symmetric in its arguments. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Source-over alpha compositing of an opaque-coloured `top` at `alpha` over an opaque `bottom`,
 * per channel in sRGB space (how browsers blend `rgba()` backgrounds):
 *   out = alpha · top + (1 − alpha) · bottom
 * `alpha` is clamped to [0, 1] (non-finite → 0). The result is not rounded.
 */
export function composite(top: Rgb, alpha: number, bottom: Rgb): Rgb {
  const a = Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 0;
  const mix = (t: number, u: number): number => a * clampChannel(t) + (1 - a) * clampChannel(u);
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b) };
}
