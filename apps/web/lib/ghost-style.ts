// Ghost intensity mapping: a posting's ghostliness follows its evidence score.
// Pure: no I/O, no clock, no randomness. See design.md "Ghost intensity mapping".

export interface GhostStyle {
  /** 0.25..1, non-increasing in score. */
  artOpacity: number;
  /** 0..8, non-decreasing in score. */
  blurPx: number;
  /** 0..24 translate amplitude; 0 when reducedMotion. */
  driftPx: number;
  /** 8..20 s; slower is calmer (only meaningful when driftPx > 0). */
  driftPeriodS: number;
  /** 0..20 flicker events per minute; 0 when reducedMotion. */
  flickerPerMin: number;
  /** Peak flash frequency during a flicker event, always below 3. */
  flickerMaxHz: number;
}

export interface GhostStyleOptions {
  reducedMotion: boolean;
}

export interface GhostAnchor {
  readonly score: number;
  readonly artOpacity: number;
  readonly blurPx: number;
  readonly driftPx: number;
  readonly driftPeriodS: number;
  readonly flickerPerMin: number;
}

/** Each flicker event is at most two dips within one second, below the 3 flashes/s limit. */
export const FLICKER_MAX_HZ = 2;

/** Anchor table from design.md, in ascending score. Every column is monotone in score. */
export const GHOST_ANCHORS: readonly GhostAnchor[] = Object.freeze([
  { score: 0, artOpacity: 1.0, blurPx: 0, driftPx: 0, driftPeriodS: 20, flickerPerMin: 0 },
  { score: 24, artOpacity: 1.0, blurPx: 0, driftPx: 0, driftPeriodS: 20, flickerPerMin: 0 },
  { score: 25, artOpacity: 0.8, blurPx: 1, driftPx: 4, driftPeriodS: 18, flickerPerMin: 0 },
  { score: 49, artOpacity: 0.7, blurPx: 2, driftPx: 8, driftPeriodS: 15, flickerPerMin: 0 },
  { score: 50, artOpacity: 0.55, blurPx: 3, driftPx: 10, driftPeriodS: 14, flickerPerMin: 2 },
  { score: 74, artOpacity: 0.45, blurPx: 5, driftPx: 16, driftPeriodS: 11, flickerPerMin: 4 },
  { score: 75, artOpacity: 0.35, blurPx: 6, driftPx: 18, driftPeriodS: 10, flickerPerMin: 8 },
  { score: 100, artOpacity: 0.25, blurPx: 8, driftPx: 24, driftPeriodS: 8, flickerPerMin: 20 },
].map((a) => Object.freeze(a)));

/**
 * Returns [a, b] with a.score <= s <= b.score, where a is the last anchor whose score is <= s.
 * At an anchor score this picks that anchor as `a`, so t = 0 and the table value is exact.
 */
function bracket(anchors: readonly GhostAnchor[], s: number): [GhostAnchor, GhostAnchor] {
  let i = 0;
  // Invariant: every anchor before index i + 1 has score <= s.
  for (let next = anchors[1]; next !== undefined && next.score <= s; next = anchors[i + 1]) i++;
  const a = anchors[i];
  if (a === undefined) throw new Error("ghostStyle: the anchor table is empty");
  const b = anchors[i + 1] ?? a;
  return [a, b];
}

export function ghostStyle(score: number, opts: GhostStyleOptions): GhostStyle {
  const s = Number.isFinite(score) ? Math.min(100, Math.max(0, score)) : 0;
  const [a, b] = bracket(GHOST_ANCHORS, s);
  const t = b.score === a.score ? 0 : (s - a.score) / (b.score - a.score);
  // Clamped to the segment's endpoints so floating-point rounding can never step past the next
  // anchor's value; this keeps every column monotone across segment boundaries.
  const lerp = (x: number, y: number): number =>
    Math.min(Math.max(x + (y - x) * t, Math.min(x, y)), Math.max(x, y));
  return {
    artOpacity: lerp(a.artOpacity, b.artOpacity),
    blurPx: lerp(a.blurPx, b.blurPx),
    driftPx: opts.reducedMotion ? 0 : lerp(a.driftPx, b.driftPx),
    driftPeriodS: lerp(a.driftPeriodS, b.driftPeriodS),
    flickerPerMin: opts.reducedMotion ? 0 : lerp(a.flickerPerMin, b.flickerPerMin),
    flickerMaxHz: FLICKER_MAX_HZ,
  };
}

/** CSS custom properties for the Art_Layer (`.ghost-art`) only, never the text plate. */
export interface ArtStyleVars {
  "--art-opacity": string;
  "--art-blur": string;
  "--drift": string;
  "--drift-period": string;
  /** Seconds between flicker events (60 / flickerPerMin), or `none` when there is no flicker. */
  "--flicker-delay": string;
}

export function artStyleVars(style: GhostStyle): ArtStyleVars {
  const flicker = style.flickerPerMin;
  return {
    "--art-opacity": String(style.artOpacity),
    "--art-blur": `${style.blurPx}px`,
    "--drift": `${style.driftPx}px`,
    "--drift-period": `${style.driftPeriodS}s`,
    "--flicker-delay": Number.isFinite(flicker) && flicker > 0 ? `${60 / flicker}s` : "none",
  };
}
