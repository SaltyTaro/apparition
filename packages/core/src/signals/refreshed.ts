// The `refreshed` Signal (requirements.md, Requirement 14): an old posting whose board record
// shows a recent update. Pure_Module: no I/O, no clock (`now` is an argument), no randomness,
// inputs are never modified.

import { toUtcDate } from "../text.js";
import type { Board, EvidenceItem, ExternalData, Posting, Signal, SignalResult } from "../types.js";
import type { WeightsConfig } from "../weights.js";

/** Stable id of this signal. */
const ID = "refreshed";
/** Short human-readable label. */
const LABEL = "Recently refreshed";
/** One Day, in milliseconds. */
const DAY = 86_400_000;

/** Largest |Epoch_Ms| a JavaScript Date can hold. */
const DATE_LIMIT = 8.64e15;

/** Floor division for BigInts (rounds toward −∞). */
function floorDiv(a: bigint, b: bigint): bigint {
  const q = a / b;
  return a % b !== 0n && a < 0n !== b < 0n ? q - 1n : q;
}

/**
 * The UTC_Date of any finite Epoch_Ms. Inside the Date range this is `toUtcDate`. Outside it,
 * the proleptic Gregorian date is computed exactly with BigInts (every finite double beyond
 * ±8.64e15 is an integer), and the year is written in ISO expanded form (`+`/`-` and all digits),
 * so a finite `firstPublishedAt` always has a date the evidence can state (Requirements 14.1,
 * 14.2; correctness property 2). Returns `""` only for a non-finite input.
 */
function utcDateOf(epochMs: number): string {
  if (!Number.isFinite(epochMs)) return "";
  if (Math.abs(epochMs) <= DATE_LIMIT) return toUtcDate(epochMs);
  // Days since 1970-01-01, then Howard Hinnant's civil_from_days.
  const z = floorDiv(BigInt(epochMs), BigInt(DAY)) + 719_468n;
  const era = floorDiv(z, 146_097n);
  const doe = z - era * 146_097n;
  const yoe = (doe - doe / 1_460n + doe / 36_524n - doe / 146_096n) / 365n;
  const doy = doe - (365n * yoe + yoe / 4n - yoe / 100n);
  const mp = (5n * doy + 2n) / 153n;
  const day = doy - (153n * mp + 2n) / 5n + 1n;
  const month = mp < 10n ? mp + 3n : mp - 9n;
  const year = yoe + era * 400n + (month <= 2n ? 1n : 0n);
  const pad2 = (n: bigint): string => n.toString().padStart(2, "0");
  const sign = year < 0n ? "-" : "+";
  const absYear = (year < 0n ? -year : year).toString().padStart(6, "0");
  return `${sign}${absYear}-${pad2(month)}-${pad2(day)}`;
}

/** A zero-point result with no evidence. */
function none(): SignalResult {
  return { id: ID, label: LABEL, points: 0, evidence: [] };
}

/** True when `value` is a finite number (anything else is an Unknown_Value). */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Valid_Source: `sourceUrl` parses as an `https:` URL and `retrievedAt` is finite. */
function isValidSource(sourceUrl: unknown, retrievedAt: unknown): boolean {
  if (typeof sourceUrl !== "string" || !isFiniteNumber(retrievedAt)) return false;
  try {
    return new URL(sourceUrl).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * `refreshed`: gives `config.refreshed.points` when `now − updatedAt` is from 0 to
 * `withinDays` Days inclusive and Posting_Age is greater than `olderThanDays` Days. Returns one
 * evidence item naming both dates as UTC_Dates, cited to the Posting's source. An unknown or
 * future `updatedAt`, an unknown Posting_Age, a non-finite `now` or an invalid source gives 0
 * points and no evidence.
 */
export const refreshedSignal: Signal = (
  posting: Posting,
  _board: Board,
  _external: ExternalData,
  now: number,
  config: WeightsConfig,
): SignalResult => {
  const { updatedAt, firstPublishedAt, sourceUrl, retrievedAt } = posting;
  if (!isFiniteNumber(now) || !isFiniteNumber(updatedAt) || !isFiniteNumber(firstPublishedAt)) {
    return none();
  }

  const sinceUpdateDays = (now - updatedAt) / DAY;
  if (!(sinceUpdateDays >= 0 && sinceUpdateDays <= config.refreshed.withinDays)) return none();

  const postingAgeDays = Math.max(0, (now - firstPublishedAt) / DAY);
  if (!(postingAgeDays > config.refreshed.olderThanDays)) return none();

  if (!isValidSource(sourceUrl, retrievedAt)) return none();

  // Both are finite here, so both have a UTC_Date (even outside the Date range).
  const updated = utcDateOf(updatedAt);
  const published = utcDateOf(firstPublishedAt);

  const evidence: EvidenceItem = {
    text:
      `The board lists an update on ${updated} for a posting first published on ${published}, ` +
      `so the recent date does not reflect how long it has been open.`,
    sourceUrl,
    retrievedAt,
  };
  return { id: ID, label: LABEL, points: config.refreshed.points, evidence: [evidence] };
};
