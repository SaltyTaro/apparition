// Lantern falloff for the Company_Page grid (Requirement 14). Pure: no I/O, no clock, no DOM.

/** Radius of the lantern light in CSS pixels. */
export const LANTERN_RADIUS_PX = 220;

/** A card whose lantern intensity is at or above this value is lit and reveals its whisper. */
export const LIT_THRESHOLD = 0.5;

/** An axis-aligned rectangle in CSS pixels. Precondition: left ≤ right and top ≤ bottom. */
export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** A point in CSS pixels, in the same coordinate space as the rect. */
export interface Point {
  x: number;
  y: number;
}

/**
 * Lantern intensity for one card, in [0, 1].
 *
 * Uses the distance from the point to the nearest point of the rect (0 inside the rect), then a
 * smoothstep of `1 − d/radius`: 1 inside the rect, 0 at or beyond `radius`, non-increasing in the
 * distance. Returns 0 when there is no point, when `radius` is not > 0 (including NaN), or when
 * the distance is not finite (NaN or infinite coordinates).
 */
export function lanternIntensity(
  rect: Rect,
  point: Point | undefined,
  radius: number = LANTERN_RADIUS_PX,
): number {
  if (!point || !(radius > 0)) return 0;
  const dx = Math.max(rect.left - point.x, 0, point.x - rect.right);
  const dy = Math.max(rect.top - point.y, 0, point.y - rect.bottom);
  const d = Math.hypot(dx, dy);
  if (!Number.isFinite(d) || d >= radius) return 0;
  const u = 1 - d / radius;
  return u * u * (3 - 2 * u);
}
