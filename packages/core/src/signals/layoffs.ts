// The `layoffs` Signal (requirements.md, Requirement 19): a recent WARN layoff notice that the
// caller matched to the posting's employer. Pure_Module: no I/O, no clock (`now` is an
// argument), no randomness, inputs are never modified.

import { layoffText } from "../evidence-text.js";
import { toUtcDate } from "../text.js";
import type {
  Board,
  EvidenceItem,
  ExternalData,
  LayoffNotice,
  Posting,
  Signal,
  SignalResult,
} from "../types.js";
import type { WeightsConfig } from "../weights.js";

/** Stable id of this signal. */
const ID = "layoffs";
/** Short human-readable label. */
const LABEL = "Recent layoff notice";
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

/** Code_Unit_Order comparison (plain `<`, not `localeCompare`), total over strings. */
function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Prints a non-negative integer with every digit (no exponent form for huge values). */
function formatWholeNumber(n: number): string {
  return Number.isSafeInteger(n) ? String(n) : BigInt(n).toString();
}

/** A notice that passed validation, with its UTC_Date already formatted. */
interface Qualifying {
  notice: LayoffNotice;
  date: string;
}

/**
 * Builds the evidence text from the Requirement 19.3 template: the notice's US state code when
 * it is one of `stateCodes` (written as the config's entry, never the notice's own string), the
 * notice date as a UTC_Date, plus the affected-worker count when it is a positive finite integer.
 */
function evidenceText(date: string, affectedCount: unknown, state: unknown, stateCodes: readonly string[]): string {
  const count =
    isFiniteNumber(affectedCount) && Number.isInteger(affectedCount) && affectedCount > 0
      ? formatWholeNumber(affectedCount)
      : undefined;
  const code = typeof state === "string" ? stateCodes.find((c) => c === state) : undefined;
  return layoffText(date, count, code);
}

/** The string entries of a list; `[]` when it is not an array. */
function stringList(list: unknown): string[] {
  return Array.isArray(list) ? list.filter((s): s is string => typeof s === "string") : [];
}

/**
 * `layoffs`: gives `config.layoffs.points` when `external.layoffs` holds at least one valid
 * Layoff_Notice whose `noticeDate` is from `now − windowDays × Day` to `now` inclusive. Returns
 * one evidence item per qualifying notice, ordered by ascending `noticeDate` and then
 * `sourceUrl` in Code_Unit_Order, cited to the notice's own `sourceUrl` and `retrievedAt`, with
 * the notice's `employer` (source-derived text) in `quote`. Notices without a Valid_Source or
 * with a non-finite `noticeDate` are ignored. An absent or empty list, a non-finite `now`, a
 * non-integer or zero `points` weight, or no qualifying notice gives 0 points and no evidence.
 */
export const layoffsSignal: Signal = (
  _posting: Posting,
  _board: Board,
  external: ExternalData,
  now: number,
  config: WeightsConfig,
): SignalResult => {
  const { points, windowDays } = config.layoffs;
  // Requirement 12.4: points are integers; a zero weight means the signal never fires.
  if (!Number.isSafeInteger(points) || points === 0) return none();

  const notices: unknown = (external as ExternalData | undefined)?.layoffs;
  if (!isFiniteNumber(now) || !Array.isArray(notices) || notices.length === 0) return none();

  const windowStart = now - windowDays * DAY;
  const qualifying: Qualifying[] = [];
  for (const candidate of notices as readonly unknown[]) {
    if (typeof candidate !== "object" || candidate === null) continue;
    const notice = candidate as LayoffNotice;
    const { noticeDate, sourceUrl, retrievedAt } = notice;
    if (!isFiniteNumber(noticeDate)) continue;
    if (!(noticeDate >= windowStart && noticeDate <= now)) continue;
    if (!isValidSource(sourceUrl, retrievedAt)) continue;
    const date = toUtcDate(noticeDate);
    // A time outside the Date range has no UTC_Date; the evidence could not state it.
    if (date === "") continue;
    qualifying.push({ notice, date });
  }
  if (qualifying.length === 0) return none();

  qualifying.sort(
    (a, b) =>
      a.notice.noticeDate - b.notice.noticeDate ||
      compareCodeUnits(a.notice.sourceUrl, b.notice.sourceUrl),
  );

  const stateCodes = stringList(config.ontario.usStateCodes);
  const evidence: EvidenceItem[] = qualifying.map(({ notice, date }) => {
    const item: EvidenceItem = {
      text: evidenceText(date, notice.affectedCount, notice.state, stateCodes),
      sourceUrl: notice.sourceUrl,
      retrievedAt: notice.retrievedAt,
    };
    if (typeof notice.employer === "string" && notice.employer !== "") {
      item.quote = notice.employer;
    }
    return item;
  });
  return { id: ID, label: LABEL, points, evidence };
};
