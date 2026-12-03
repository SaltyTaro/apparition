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

  const updated = toUtcDate(updatedAt);
  const published = toUtcDate(firstPublishedAt);
  // A time outside the Date range has no UTC_Date; the evidence could not state it.
  if (updated === "" || published === "") return none();

  const evidence: EvidenceItem = {
    text:
      `The board lists an update on ${updated} for a posting first published on ${published}, ` +
      `so the recent date does not reflect how long it has been open.`,
    sourceUrl,
    retrievedAt,
  };
  return { id: ID, label: LABEL, points: config.refreshed.points, evidence: [evidence] };
};
