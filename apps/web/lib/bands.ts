// Band display names and the UI band oracle (design.md "Data Models", Q3; requirements 13.2,
// 13.3, 11.7, 26.4).
//
// Pure: no I/O, no clock. Core exposes `Verdict.band` but no band names or `bandForScore`, so
// they live here. If core ever exports them, import them instead.

import type { Band, Verdict } from "@apparition/core";

/** The only names for score bands (Requirement 26.4). */
export const BAND_LABEL: Readonly<Record<Band, string>> = {
  alive: "Alive",
  restless: "Restless",
  haunted: "Haunted",
  "likely-ghost": "Likely ghost",
};

/** Bands kept by "Show only the living" (Assumption A4). */
export const LIVING_BANDS: ReadonlySet<Band> = new Set<Band>(["alive", "restless"]);

/** The display name of a band (Requirement 13.2). */
export function bandLabel(band: Band): string {
  return BAND_LABEL[band];
}

/** The Score_Label: `"<Band_Label> · <score>"`, e.g. "Haunted · 62". */
export function scoreLabel(band: Band, score: number): string {
  return `${bandLabel(band)} · ${score}`;
}

/**
 * The band a score implies: 0–24 alive, 25–49 restless, 50–74 haunted, 75+ likely-ghost.
 * Used only as a test oracle and a consistency check against `Verdict.band`. A non-finite
 * score is treated as 0.
 */
export function bandForScore(score: number): Band {
  const s = Number.isFinite(score) ? score : 0;
  if (s >= 75) return "likely-ghost";
  if (s >= 50) return "haunted";
  if (s >= 25) return "restless";
  return "alive";
}

/**
 * Returns `verdict.band`, the band the UI labels with (Requirement 13.3). If it differs from the
 * band its score implies, calls `log` once with a message naming both bands and the score.
 */
export function checkBand(
  verdict: Pick<Verdict, "band" | "score">,
  log: (message: string) => void,
): Band {
  const implied = bandForScore(verdict.score);
  if (implied !== verdict.band) {
    log(
      `band mismatch: Verdict.band is "${verdict.band}" but score ${verdict.score} implies "${implied}"; labelling with Verdict.band`,
    );
  }
  return verdict.band;
}
