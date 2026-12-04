// The `reposted` Signal (requirements.md, Requirement 18): Internet Archive records show the same
// title under several posting ids, or one long continuous listing. Pure_Module: no I/O, no clock,
// no randomness, inputs are never modified.

import { normalizeText, toUtcDate } from "../text.js";
import type {
  Board,
  EvidenceItem,
  ExternalData,
  HistoryCapture,
  Posting,
  Signal,
  SignalResult,
} from "../types.js";
import type { WeightsConfig } from "../weights.js";

/** Stable id of this signal. */
const ID = "reposted";
/** Short human-readable label. */
const LABEL = "Posted again";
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

/** Code_Unit_Order comparison of two strings. */
function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Evidence order for captures: `capturedAt`, then `archiveUrl`, then `postingId`. */
function compareCaptures(a: HistoryCapture, b: HistoryCapture): number {
  if (a.capturedAt !== b.capturedAt) return a.capturedAt < b.capturedAt ? -1 : 1;
  return compareStrings(a.archiveUrl, b.archiveUrl) || compareStrings(a.postingId, b.postingId);
}

/**
 * A capture that can be used: an object with string `postingId` and `title`, a finite
 * `capturedAt` that has a UTC_Date, and a Valid_Source (`archiveUrl` plus `retrievedAt`).
 */
function isValidCapture(c: unknown): c is HistoryCapture {
  if (typeof c !== "object" || c === null) return false;
  const { postingId, title, capturedAt, archiveUrl, retrievedAt } = c as Partial<HistoryCapture>;
  return (
    typeof postingId === "string" &&
    typeof title === "string" &&
    isFiniteNumber(capturedAt) &&
    toUtcDate(capturedAt) !== "" &&
    isValidSource(archiveUrl, retrievedAt)
  );
}

/** Capture evidence items when criterion 18.1 holds, otherwise an empty array. */
function captureEvidence(
  captures: unknown,
  normalizedTitle: string,
  distinctIdsMin: number,
): EvidenceItem[] {
  if (normalizedTitle === "" || !Array.isArray(captures)) return [];

  // Earliest matching capture (by the evidence order) of each distinct postingId.
  const earliest = new Map<string, HistoryCapture>();
  for (const c of captures as readonly unknown[]) {
    if (!isValidCapture(c) || normalizeText(c.title) !== normalizedTitle) continue;
    const seen = earliest.get(c.postingId);
    if (seen === undefined || compareCaptures(c, seen) < 0) earliest.set(c.postingId, c);
  }
  if (earliest.size < distinctIdsMin) return [];

  const chosen = [...earliest.values()].sort(compareCaptures);
  const count = chosen.length;
  return chosen.map((c) => ({
    text:
      `The Internet Archive captured this title on ${toUtcDate(c.capturedAt)} under a separate ` +
      `posting ID, one of ${count} posting IDs seen with the same title, so the role may have been posted more than once.`,
    sourceUrl: c.archiveUrl,
    retrievedAt: c.retrievedAt,
    quote: c.title,
  }));
}

/** The span evidence item when criterion 18.2 holds, otherwise `undefined`. */
function spanEvidence(span: unknown, continuousDays: number): EvidenceItem | undefined {
  if (typeof span !== "object" || span === null) return undefined;
  const { from, to, archiveUrl, retrievedAt } = span as Partial<
    NonNullable<NonNullable<ExternalData["history"]>["continuousListing"]>
  >;
  if (!isFiniteNumber(from) || !isFiniteNumber(to) || to < from) return undefined;
  if (!isValidSource(archiveUrl, retrievedAt)) return undefined;
  const lengthDays = (to - from) / DAY;
  if (!(lengthDays >= continuousDays)) return undefined;
  const start = toUtcDate(from);
  const end = toUtcDate(to);
  // A time outside the Date range has no UTC_Date; the evidence could not state it.
  if (start === "" || end === "") return undefined;
  return {
    text:
      `Internet Archive records show this posting listed from ${start} to ${end}, ` +
      `${Math.floor(lengthDays)} days without a break.`,
    sourceUrl: archiveUrl as string,
    retrievedAt: retrievedAt as number,
  };
}

/**
 * `reposted`: gives `config.reposted.points` (15, at most once) when valid Internet Archive
 * captures show at least `distinctIdsMin` distinct posting ids with the Posting's non-empty
 * Normalized_Text title, or a valid continuous listing spans at least `continuousDays` Days.
 * Evidence: one item per distinct id (its earliest matching capture), ordered by `capturedAt`,
 * `archiveUrl`, `postingId`, then the span item. Invalid captures and spans are ignored; absent
 * history gives 0 points and no evidence.
 */
export const repostedSignal: Signal = (
  posting: Posting,
  _board: Board,
  external: ExternalData,
  _now: number,
  config: WeightsConfig,
): SignalResult => {
  const { points, distinctIdsMin, continuousDays } = config.reposted;
  if (!Number.isSafeInteger(points) || points === 0) return none();

  const history: unknown = (external as ExternalData | undefined)?.history;
  if (typeof history !== "object" || history === null) return none();
  const { captures, continuousListing } = history as Partial<NonNullable<ExternalData["history"]>>;

  const title = typeof posting?.title === "string" ? normalizeText(posting.title) : "";
  const evidence = captureEvidence(captures, title, distinctIdsMin);
  const span = spanEvidence(continuousListing, continuousDays);
  if (span !== undefined) evidence.push(span);

  if (evidence.length === 0) return none();
  return { id: ID, label: LABEL, points, evidence };
};
