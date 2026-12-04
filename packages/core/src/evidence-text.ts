// Evidence-text templates, as builder/reader pairs (verdict-specifics design, "Fix
// Implementation"). Each Signal calls a builder to write an Evidence_Item `text`; the Describer
// calls the matching reader to get the measured values back out, so every number in the prose
// comes from the evidence (bugfix.md 2.12). Internal module: not exported from index.ts.
// Pure_Module: no I/O, no clock, no randomness.
//
// Readers never throw and return only closed kinds of value (the premise of Property 7, voice):
// - whole numbers, as digit strings matching ^(0|[1-9][0-9]*)$;
// - calendar dates, as { y, m, d } that pass a Date.UTC round trip, years 0000–9999;
// - Weights_Config entries, returned by identity from the list passed in (never evidence text);
// - enumerated tags.
// No reader returns any other substring of `text` or `quote`.

import { phraseMatch } from "./text.js";

/** A calendar date read from evidence. Year 0–9999, month 1–12, day valid for the month. */
export interface CalendarDate {
  readonly y: number;
  readonly m: number;
  readonly d: number;
}

/** A whole number: no sign, no leading zeros, no exponent. */
const WHOLE = "(0|[1-9][0-9]*)";
/** A UTC_Date as written by `toUtcDate`; expanded years (`+275760-…`) do not match. */
const DATE = "([0-9]{4})-([0-9]{2})-([0-9]{2})";
/** Any non-space run, used where a template wrote a UTC_Date that may be in expanded form. */
const TOKEN = "([^ ]+)";

const MONTHS: readonly string[] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DATE_RE = new RegExp(`^${DATE}$`);

/** Parses a `YYYY-MM-DD` UTC_Date into a checked calendar date; `undefined` otherwise. */
export function parseUtcDate(value: unknown): CalendarDate | undefined {
  if (typeof value !== "string") return undefined;
  const m = DATE_RE.exec(value);
  if (m === null) return undefined;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1) return undefined;
  const probe = new Date(0);
  probe.setUTCFullYear(y, mo - 1, d);
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return undefined;
  return { y, m: mo, d };
}

/** Display_Date: day without a leading zero, three-letter English month, four-digit year ("12 Nov 2024"). */
export function displayDate(date: CalendarDate): string {
  return `${String(date.d)} ${MONTHS[date.m - 1] ?? ""} ${String(date.y).padStart(4, "0")}`;
}

/** Orders two calendar dates (negative when `a` is earlier). */
export function compareDates(a: CalendarDate, b: CalendarDate): number {
  return a.y - b.y || a.m - b.m || a.d - b.d;
}

/** Runs an anchored pattern on `text` when it is a string; never throws. */
function exec(re: RegExp, text: unknown): RegExpExecArray | null {
  return typeof text === "string" ? re.exec(text) : null;
}

// --- age ------------------------------------------------------------------------------------

/** `age` evidence. `date` is the first-published UTC_Date, left out when it is not `YYYY-MM-DD`. */
export function ageText(days: string, date?: string): string {
  return date === undefined
    ? `This posting has been open for ${days} days since it was first published.`
    : `This posting has been open for ${days} days since it was first published on ${date}.`;
}

const AGE_RE = new RegExp(`^This posting has been open for ${WHOLE} days since it was first published(?: on ${DATE})?\\.$`);

/** Reads `ageText` back: the days, and the date when it is a valid calendar date. */
export function readAge(text: unknown): { days: string; date?: CalendarDate } | undefined {
  const m = exec(AGE_RE, text);
  if (m === null || m[1] === undefined) return undefined;
  const date = m[2] === undefined ? undefined : parseUtcDate(`${m[2]}-${m[3] ?? ""}-${m[4] ?? ""}`);
  return date === undefined ? { days: m[1] } : { days: m[1], date };
}

// --- refreshed ------------------------------------------------------------------------------

/** `refreshed` evidence. */
export function refreshedText(updated: string, published: string): string {
  return (
    `The board lists an update on ${updated} for a posting first published on ${published}, ` +
    `so the recent date does not reflect how long it has been open.`
  );
}

const REFRESHED_RE = new RegExp(
  `^The board lists an update on ${TOKEN} for a posting first published on ${TOKEN}, ` +
    `so the recent date does not reflect how long it has been open\\.$`,
);

/** Reads `refreshedText` back; `undefined` unless both dates are valid calendar dates. */
export function readRefreshed(text: unknown): { updated: CalendarDate; published: CalendarDate } | undefined {
  const m = exec(REFRESHED_RE, text);
  if (m === null) return undefined;
  const updated = parseUtcDate(m[1]);
  const published = parseUtcDate(m[2]);
  return updated === undefined || published === undefined ? undefined : { updated, published };
}

// --- clones ---------------------------------------------------------------------------------

/** How clone postings are grouped. */
export type CloneKind = "requisition" | "content";

/** `clones` evidence. */
export function clonesText(count: string, kind: CloneKind): string {
  const shared = kind === "requisition" ? "the same requisition ID" : "the same title and description";
  return `This posting is one of ${count} postings on this board that share ${shared}, so each copy may not be a separate opening.`;
}

const CLONES_RE = new RegExp(
  `^This posting is one of ${WHOLE} postings on this board that share the same (requisition ID|title and description), ` +
    `so each copy may not be a separate opening\\.$`,
);

/** Reads `clonesText` back. */
export function readClones(text: unknown): { count: string; kind: CloneKind } | undefined {
  const m = exec(CLONES_RE, text);
  if (m === null || m[1] === undefined) return undefined;
  return { count: m[1], kind: m[2] === "requisition ID" ? "requisition" : "content" };
}

// --- evergreen ------------------------------------------------------------------------------

/** `evergreen` evidence for one matched phrase. */
export function evergreenText(phrase: string): string {
  return `The posting uses the phrase "${phrase}", wording often used for a pool of future candidates rather than one open role.`;
}

/** The entry of `phrases` whose `evergreenText` is exactly `text` (by identity), or `undefined`. */
export function readEvergreenPhrase(text: unknown, phrases: readonly string[]): string | undefined {
  if (typeof text !== "string") return undefined;
  return phrases.find((p) => typeof p === "string" && text === evergreenText(p));
}

// --- ontario --------------------------------------------------------------------------------

/**
 * The Ontario marker (an entry of `markers`, by identity) found in an `ontario` evidence `quote`:
 * the one whose Phrase_Match starts earliest, the longest on a tie. The quote itself is never
 * returned, so source text cannot reach the prose.
 */
export function readOntarioMarker(quote: unknown, markers: readonly string[]): string | undefined {
  if (typeof quote !== "string") return undefined;
  let best: { marker: string; index: number; length: number } | undefined;
  for (const marker of markers) {
    if (typeof marker !== "string") continue;
    const m = phraseMatch(quote, marker);
    if (m === null) continue;
    if (best === undefined || m.index < best.index || (m.index === best.index && m.length > best.length)) {
      best = { marker, index: m.index, length: m.length };
    }
  }
  return best?.marker;
}

// --- reposted -------------------------------------------------------------------------------

/** `reposted` evidence for one archive capture. */
export function repostCaptureText(date: string, count: string): string {
  return (
    `The Internet Archive captured this title on ${date} under a separate ` +
    `posting ID, one of ${count} posting IDs seen with the same title, so the role may have been posted more than once.`
  );
}

const REPOST_CAPTURE_RE = new RegExp(
  `^The Internet Archive captured this title on ${TOKEN} under a separate posting ID, one of ${WHOLE} ` +
    `posting IDs seen with the same title, so the role may have been posted more than once\\.$`,
);

/** Reads `repostCaptureText` back; `date` is left out when it is not a valid calendar date. */
export function readRepostCapture(text: unknown): { count: string; date?: CalendarDate } | undefined {
  const m = exec(REPOST_CAPTURE_RE, text);
  if (m === null || m[2] === undefined) return undefined;
  const date = parseUtcDate(m[1]);
  return date === undefined ? { count: m[2] } : { count: m[2], date };
}

/** `reposted` evidence for a continuous listing span. */
export function repostSpanText(start: string, end: string, days: string): string {
  return `Internet Archive records show this posting listed from ${start} to ${end}, ${days} days without a break.`;
}

const REPOST_SPAN_RE = new RegExp(
  `^Internet Archive records show this posting listed from ${TOKEN} to ${TOKEN}, ${WHOLE} days without a break\\.$`,
);

/** Reads `repostSpanText` back; the dates are left out unless both are valid calendar dates. */
export function readRepostSpan(text: unknown): { days: string; start?: CalendarDate; end?: CalendarDate } | undefined {
  const m = exec(REPOST_SPAN_RE, text);
  if (m === null || m[3] === undefined) return undefined;
  const start = parseUtcDate(m[1]);
  const end = parseUtcDate(m[2]);
  return start === undefined || end === undefined ? { days: m[3] } : { days: m[3], start, end };
}

// --- layoffs --------------------------------------------------------------------------------

/** `layoffs` evidence. `state` is a US state code from the Weights_Config, or absent. */
export function layoffText(date: string, count?: string, state?: string): string {
  const from = state === undefined ? "" : ` from ${state}`;
  const lists = count === undefined ? "" : ` It lists ${count} affected workers.`;
  return `A WARN layoff notice${from} dated ${date} was matched to this employer.${lists}`;
}

const LAYOFF_RE = new RegExp(
  `^A WARN layoff notice(?: from ([A-Z]{2}))? dated ${TOKEN} was matched to this employer\\.` +
    `(?: It lists ${WHOLE} affected workers\\.)?$`,
);

/** What a layoff evidence item states. At least one field is present. */
export interface LayoffValues {
  state?: string;
  date?: CalendarDate;
  count?: string;
}

/**
 * Reads `layoffText` back. `state` is the matching entry of `codes` (by identity), left out when
 * the code is not in `codes`; `date` is left out when it is not a valid calendar date.
 * `undefined` when the text is not this template or states nothing readable.
 */
export function readLayoff(text: unknown, codes: readonly string[]): LayoffValues | undefined {
  const m = exec(LAYOFF_RE, text);
  if (m === null) return undefined;
  const out: LayoffValues = {};
  const state = m[1] === undefined ? undefined : codes.find((c) => c === m[1]);
  if (state !== undefined) out.state = state;
  const date = parseUtcDate(m[2]);
  if (date !== undefined) out.date = date;
  if (m[3] !== undefined) out.count = m[3];
  return out.state === undefined && out.date === undefined && out.count === undefined ? undefined : out;
}

// --- alive ----------------------------------------------------------------------------------

/** `alive` evidence for a fresh posting. */
export function aliveFreshText(days: string, freshUnderDays: string): string {
  return `This posting has been open for ${days} days, under ${freshUnderDays} days since it was first published.`;
}

/** `alive` evidence for an Affirmative_Vacancy_Statement. */
export const ALIVE_VACANCY_TEXT = "The posting states that it is for an existing vacancy.";
/** `alive` evidence for a valid Pay_Range. */
export const ALIVE_PAY_TEXT = "The posting lists a pay range.";

const ALIVE_FRESH_RE = new RegExp(`^This posting has been open for ${WHOLE} days, under ${WHOLE} days since it was first published\\.$`);

/** One sign of life read from an `alive` evidence item. */
export type AliveReason = { kind: "fresh"; days: string } | { kind: "vacancy" } | { kind: "pay" };

/** Reads one `alive` evidence text back. */
export function readAlive(text: unknown): AliveReason | undefined {
  if (text === ALIVE_VACANCY_TEXT) return { kind: "vacancy" };
  if (text === ALIVE_PAY_TEXT) return { kind: "pay" };
  const m = exec(ALIVE_FRESH_RE, text);
  return m === null || m[1] === undefined ? undefined : { kind: "fresh", days: m[1] };
}
