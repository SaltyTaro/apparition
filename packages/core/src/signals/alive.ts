// The `alive` Signal (requirements.md, Requirement 20): signs of life lower the score. A fresh
// posting, an existing-vacancy statement and a listed pay range each subtract points.
// Pure_Module: no I/O, no clock (`now` is an argument), no randomness, inputs are never modified.

import { normalizeText } from "../text.js";
import type { Board, EvidenceItem, ExternalData, Posting, Signal, SignalResult } from "../types.js";
import type { WeightsConfig } from "../weights.js";
import { findVacancyStatements } from "./vacancy.js";

/** Stable id of this signal. */
const ID = "alive";
/** Short human-readable label. */
const LABEL = "Signs of life";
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
 * A usable subtraction weight: a negative safe integer. Zero, positive or non-integer weights
 * are not applied, so this signal can only lower the score and always returns integer points.
 */
function isSubtraction(points: unknown): points is number {
  return Number.isSafeInteger(points) && (points as number) < 0;
}

/**
 * Posting_Age in Days: `max(0, (now − firstPublishedAt) / Day)`, or `undefined` when either
 * input is not a finite number. Same rule as the `age` Signal, so a future `firstPublishedAt`
 * is an age of 0 Days and a finite pair of inputs always gives a finite age.
 */
function postingAgeDays(firstPublishedAt: unknown, now: unknown): number | undefined {
  if (!isFiniteNumber(firstPublishedAt) || !isFiniteNumber(now)) return undefined;
  const deltaMs = now - firstPublishedAt;
  const age = Number.isFinite(deltaMs) ? deltaMs / DAY : now / DAY - firstPublishedAt / DAY;
  return Math.max(0, age);
}

/** Whether `value` satisfies the Pay_Range constraints: finite `0 < min ≤ max`, non-empty currency. */
function isValidPayRange(value: unknown): value is { min: number; max: number; currency: string } {
  if (typeof value !== "object" || value === null) return false;
  const { min, max, currency } = value as Record<string, unknown>;
  return (
    isFiniteNumber(min) &&
    isFiniteNumber(max) &&
    min > 0 &&
    min <= max &&
    typeof currency === "string" &&
    currency.length > 0
  );
}

/** Prints a non-negative integer with every digit (no exponent form for huge values). */
function formatWholeNumber(n: number): string {
  return Number.isSafeInteger(n) ? String(n) : BigInt(n).toString();
}

/**
 * The first Affirmative_Vacancy_Statement, as the matched slice of its field's Normalized_Text,
 * or `undefined` when there is none. Title matches come before description matches.
 */
function firstAffirmativeQuote(
  text: { title: string; descriptionText: string },
  config: WeightsConfig,
): string | undefined {
  const span = findVacancyStatements(text, config).find((s) => s.kind === "affirmative");
  if (span === undefined) return undefined;
  return normalizeText(text[span.field]).slice(span.index, span.index + span.length);
}

/**
 * `alive`: the sum of up to three subtractions, in this order (Requirement 20):
 * 1. `freshPoints` when Posting_Age is under `freshUnderDays` Days (a future `firstPublishedAt`
 *    is age 0; skipped when Posting_Age is unknown, including a non-finite `now`);
 * 2. `vacancyPoints`, once, when the title or description holds an Affirmative_Vacancy_Statement;
 * 3. `payPoints` when `payRange` satisfies the Pay_Range constraints.
 * Each applied subtraction adds one evidence item, in that order, cited to the Posting's
 * `sourceUrl` and `retrievedAt`. An invalid Posting source gives 0 points and no evidence.
 * Only negative integer weights are applied, so the result is never positive.
 */
export const aliveSignal: Signal = (
  posting: Posting,
  _board: Board,
  _external: ExternalData,
  now: number,
  config: WeightsConfig,
): SignalResult => {
  const p = posting as Partial<Posting> | undefined;
  if (p === undefined || p === null) return none();
  if (!isValidSource(p.sourceUrl, p.retrievedAt)) return none();
  const sourceUrl = p.sourceUrl as string;
  const retrievedAt = p.retrievedAt as number;
  const weights = config.alive;

  let points = 0;
  const evidence: EvidenceItem[] = [];

  // Criterion 1: a fresh posting.
  const age = postingAgeDays(p.firstPublishedAt, now);
  if (
    age !== undefined &&
    isSubtraction(weights.freshPoints) &&
    isFiniteNumber(weights.freshUnderDays) &&
    age < weights.freshUnderDays
  ) {
    points += weights.freshPoints;
    const days = formatWholeNumber(Math.floor(age));
    evidence.push({
      text:
        `This posting has been open for ${days} days, under ${String(weights.freshUnderDays)} ` +
        `days since it was first published.`,
      sourceUrl,
      retrievedAt,
    });
  }

  // Criterion 2: an existing-vacancy statement (vacancy.ts treats non-string fields as empty).
  if (isSubtraction(weights.vacancyPoints)) {
    const text = { title: p.title as string, descriptionText: p.descriptionText as string };
    const quote = firstAffirmativeQuote(text, config);
    if (quote !== undefined) {
      points += weights.vacancyPoints;
      evidence.push({
        text: "The posting states that it is for an existing vacancy.",
        sourceUrl,
        retrievedAt,
        quote,
      });
    }
  }

  // Criterion 3: a listed pay range. The currency is source-derived, so it goes in `quote`.
  const pay = p.payRange;
  if (isSubtraction(weights.payPoints) && isValidPayRange(pay)) {
    points += weights.payPoints;
    evidence.push({
      text: "The posting lists a pay range.",
      sourceUrl,
      retrievedAt,
      quote: `${String(pay.min)}–${String(pay.max)} ${pay.currency}`,
    });
  }

  if (points === 0) return none();
  return { id: ID, label: LABEL, points, evidence };
};
