// The `age` Signal (requirements.md, Requirement 13): older postings score higher.
// Pure_Module: no I/O, no clock (`now` is an argument), no randomness, inputs are never modified.

import { ageText } from "../evidence-text.js";
import { toUtcDate } from "../text.js";
import type { Board, EvidenceItem, ExternalData, Posting, Signal, SignalResult } from "../types.js";
import type { WeightsConfig } from "../weights.js";

/** Stable id of this signal. */
const ID = "age";
/** Short human-readable label. */
const LABEL = "Posting age";
/** One Day, in milliseconds. */
const DAY = 86_400_000;

/** A zero-point result with no evidence. */
function none(): SignalResult {
  return { id: ID, label: LABEL, points: 0, evidence: [] };
}

/** True when `value` is a finite number (anything else is an Unknown_Value). */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Valid_Source: `sourceUrl` parses as an `https:` URL and `retrievedAt` is a finite Epoch_Ms. */
function isValidSource(sourceUrl: unknown, retrievedAt: unknown): boolean {
  if (typeof sourceUrl !== "string" || !isFiniteNumber(retrievedAt)) return false;
  if (!Number.isInteger(retrievedAt)) return false;
  try {
    return new URL(sourceUrl).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Posting_Age in Days: `max(0, (now − firstPublishedAt) / Day)`, or `undefined` when either
 * input is not a finite number. When the difference of two finite numbers overflows to
 * Infinity, the age is computed as `now / Day − firstPublishedAt / Day`, which stays finite, so
 * a finite pair of inputs always gives a finite age.
 */
function postingAgeDays(firstPublishedAt: unknown, now: unknown): number | undefined {
  if (!isFiniteNumber(firstPublishedAt) || !isFiniteNumber(now)) return undefined;
  const deltaMs = now - firstPublishedAt;
  const age = Number.isFinite(deltaMs) ? deltaMs / DAY : now / DAY - firstPublishedAt / DAY;
  return Math.max(0, age);
}

/**
 * Rounds a non-negative finite number to an integer, halves up. Uses the exact fractional part
 * rather than `Math.floor(x + 0.5)`, which rounds 0.49999999999999994 up to 1.
 */
function roundHalfUp(x: number): number {
  const floor = Math.floor(x);
  return x - floor >= 0.5 ? floor + 1 : floor;
}

/** Points for a known Posting_Age, by the piecewise rule of Requirement 13.1–13.4. */
function agePoints(age: number, w: WeightsConfig["age"]): number {
  if (age < w.noneUnderDays) return 0;
  if (age <= w.midDays) {
    return roundHalfUp((w.midPoints * (age - w.noneUnderDays)) / (w.midDays - w.noneUnderDays));
  }
  if (age < w.maxDays) {
    return roundHalfUp(
      w.midPoints + ((w.maxPoints - w.midPoints) * (age - w.midDays)) / (w.maxDays - w.midDays),
    );
  }
  return w.maxPoints;
}

/** Prints a non-negative integer with every digit (no exponent form for huge values). */
function formatWholeNumber(n: number): string {
  return Number.isSafeInteger(n) ? String(n) : BigInt(n).toString();
}

/**
 * `age`: 0 points under `noneUnderDays`; a ramp from 0 to `midPoints` up to `midDays`
 * (inclusive); a ramp from `midPoints` towards `maxPoints` below `maxDays`; `maxPoints` at or
 * above `maxDays`. Ramps round halves up. A future `firstPublishedAt` is an age of 0 Days.
 * Nonzero points carry one evidence item, "open for N days" with `N = floor(Posting_Age)` and
 * the first-published UTC_Date when it has the `YYYY-MM-DD` form, cited to the Posting's
 * `sourceUrl` and `retrievedAt`. An unknown Posting_Age (including a
 * non-finite `now`) or an invalid source gives 0 points and no evidence.
 */
export const ageSignal: Signal = (
  posting: Posting,
  _board: Board,
  _external: ExternalData,
  now: number,
  config: WeightsConfig,
): SignalResult => {
  const { firstPublishedAt, sourceUrl, retrievedAt } = posting;
  const age = postingAgeDays(firstPublishedAt, now);
  if (age === undefined) return none();

  const points = agePoints(age, config.age);
  if (points === 0) return none();
  if (!isValidSource(sourceUrl, retrievedAt)) return none();

  const days = formatWholeNumber(Math.floor(age));
  // firstPublishedAt is finite here. An expanded year (outside 0000–9999) is left out.
  const date = toUtcDate(firstPublishedAt as number);
  const evidence: EvidenceItem = {
    text: /^\d{4}-\d{2}-\d{2}$/.test(date) ? ageText(days, date) : ageText(days),
    sourceUrl,
    retrievedAt,
  };
  return { id: ID, label: LABEL, points, evidence: [evidence] };
};
