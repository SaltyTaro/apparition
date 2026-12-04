// The Scorer (requirements.md, Requirement 21): a clamped sum of every Signal's points, with a
// named band. Pure_Module: no I/O, no clock (`now` is an argument), no randomness, inputs are
// never modified.

import { SIGNALS } from "./signals/index.js";
import type { Band, Board, ExternalData, Posting, SignalResult, Verdict } from "./types.js";
import { WEIGHTS, type WeightsConfig } from "./weights.js";

/** Lowest possible `score`. */
const MIN_SCORE = 0;
/** Highest possible `score`. */
const MAX_SCORE = 100;
/** Lowest score in the `restless` band (Requirement 21.4). */
const RESTLESS_FROM = 25;
/** Lowest score in the `haunted` band (Requirement 21.4). */
const HAUNTED_FROM = 50;
/** Lowest score in the `likely-ghost` band (Requirement 21.4). */
const LIKELY_GHOST_FROM = 75;

/**
 * `rawScore` clamped to `[0, 100]` (Requirement 21.3). Signal points are integers
 * (Requirement 12.4), so with any valid config this is the plain clamp. The extra steps only
 * keep the result an integer in range for a config that breaks that rule: `NaN` becomes 0,
 * `±Infinity` clamps like any other number, and a fractional value is rounded.
 */
function clampScore(rawScore: number): number {
  if (Number.isNaN(rawScore)) return MIN_SCORE;
  return Math.round(Math.min(MAX_SCORE, Math.max(MIN_SCORE, rawScore)));
}

/** The band for a clamped score (Requirement 21.4). */
function bandFor(score: number): Band {
  if (score >= LIKELY_GHOST_FROM) return "likely-ghost";
  if (score >= HAUNTED_FROM) return "haunted";
  if (score >= RESTLESS_FROM) return "restless";
  return "alive";
}

/**
 * Scores one posting.
 *
 * Evaluates every Signal in Signal_Order, including those that give 0 points, and returns a
 * Verdict with `rawScore` = the sum of their points, `score` = `rawScore` clamped to `[0, 100]`,
 * the matching `band`, `computedAt` = `now` (copied as given, even when not finite) and
 * `ref` = `{ provider, board, id }` of the posting.
 *
 * Pure and total: it never throws and never modifies `posting`, `board`, `external` or
 * `config` (Requirements 21.7, 22.2).
 *
 * @param posting The posting to score.
 * @param board The board the posting was read from (used by the `clones` Signal).
 * @param external Internet Archive history and matched layoff notices, when available.
 * @param now The current time as Epoch_Ms, supplied by the caller.
 * @param config The Weights_Config; defaults to the exported {@link WEIGHTS} (Requirement 21.6).
 */
export function score(
  posting: Posting,
  board: Board,
  external: ExternalData,
  now: number,
  config: WeightsConfig = WEIGHTS,
): Verdict {
  const signals: SignalResult[] = SIGNALS.map((signal) => signal(posting, board, external, now, config));
  let rawScore = 0;
  for (const result of signals) rawScore += result.points;
  const clamped = clampScore(rawScore);
  return {
    ref: { provider: posting.provider, board: posting.board, id: posting.id },
    rawScore,
    score: clamped,
    band: bandFor(clamped),
    signals,
    computedAt: now,
  };
}
