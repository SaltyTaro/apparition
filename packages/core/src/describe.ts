// The Describer (requirements.md, Requirement 25): plain-language prose and a citation list for
// one Verdict. Pure_Module: no I/O, no clock, no randomness, and the Verdict is never modified.
//
// Voice (correctness property 7): every prose sentence is an Apparition-authored template from
// this file or from the Weights_Config. Templates are filled in only with values of four closed
// kinds, read from the evidence by the readers in evidence-text.ts (verdict-specifics fix):
// whole numbers as digit strings, calendar dates formatted here as Display_Dates, entries of the
// Weights_Config lists (evergreen phrases, Ontario markers, US state codes) returned by identity,
// and enumerated tags mapped to wording written here. No other string read from the Verdict
// (signal ids and labels, evidence text and quotes, board tokens, URLs) is ever copied into the
// prose. A signal `id` is only compared against the known ids to pick a template. Every read of the Verdict goes through `read`/`listOf`, which never throw, so a
// malformed Verdict (null entries, non-array `signals`, throwing getters) still gets a
// description.

import {
  type AliveReason,
  type CalendarDate,
  compareDates,
  displayDate,
  type LayoffValues,
  readAge,
  readAlive,
  readClones,
  readEvergreenPhrase,
  readLayoff,
  readOntarioMarker,
  readRefreshed,
  readRepostCapture,
  readRepostSpan,
} from "./evidence-text.js";
import type { Band, Verdict } from "./types.js";
import { WEIGHTS } from "./weights.js";

/** One citation: a distinct Valid_Source URL and when its first-seen evidence was retrieved. */
export interface Citation {
  /** The evidence `sourceUrl`, exactly as given. */
  url: string;
  /** The retrieval time of the first-seen Evidence_Item with this URL, as ISO 8601 UTC (`…Z`). */
  retrievedAtIso: string;
}

/** The Describer's output. */
export interface VerdictDescription {
  /** Sentences, in reading order. Built only from templates and numbers. */
  prose: string[];
  /** One entry per distinct Valid_Source `sourceUrl`, in first-seen order. */
  citations: Citation[];
}

/** Display names of the four bands (Requirement 25.1, glossary "Band"). */
const BAND_NAMES: ReadonlyMap<string, string> = new Map<Band, string>([
  ["alive", "Alive"],
  ["restless", "Restless"],
  ["haunted", "Haunted"],
  ["likely-ghost", "Likely ghost"],
]);

/** Bands that get the Next_Step_Sentence (Requirement 25.5). */
const NEXT_STEP_BANDS: ReadonlySet<string> = new Set<Band>(["haunted", "likely-ghost"]);

/** Sentence used when no Signal_Result has nonzero points (Requirement 25.6). */
const NO_SIGNALS_SENTENCE = "No signals were found in the available records.";

/**
 * Sentence templates for the Signal_Order ids. Each is a sentence start describing what the
 * records show; the point phrase and the full stop are appended by {@link signalSentence}.
 */
const SIGNAL_TEMPLATES: ReadonlyMap<string, string> = new Map([
  ["age", "The board's records show this posting has been open for a long time"],
  ["refreshed", "The board shows a recent update to a posting that has been open for months"],
  ["clones", "The board lists several postings that share this posting's requisition ID or wording"],
  ["evergreen", "The description uses talent-pool wording rather than describing a single opening"],
  ["ontario", "No existing-vacancy statement was found in this Ontario posting"],
  ["reposted", "Internet Archive records show this posting was reposted or listed for a long time"],
  ["layoffs", "A recent state layoff notice was found for this employer"],
  [
    "alive",
    "The records show signs of life, such as a recent first publication, an existing-vacancy statement or a published pay range",
  ],
]);

/** Start of the sentence for a nonzero signal whose id is outside Signal_Order (Requirement 25.2). */
const GENERIC_TEMPLATE = "Another signal in the evidence";

/** Largest |Epoch_Ms| a JavaScript Date can hold. */
const DATE_LIMIT = 8.64e15;
/** One Day, in milliseconds. */
const DAY = 86_400_000n;

/** Reads `obj[key]`, returning `undefined` for a non-object or when the read throws. */
function read(obj: unknown, key: string | number): unknown {
  if ((typeof obj !== "object" && typeof obj !== "function") || obj === null) return undefined;
  try {
    return (obj as Record<string | number, unknown>)[key];
  } catch {
    return undefined;
  }
}

/** The elements of `value` when it is an array, else `[]`. Never throws. */
function listOf(value: unknown): unknown[] {
  try {
    if (!Array.isArray(value)) return [];
    const length = value.length;
    const out: unknown[] = [];
    for (let i = 0; i < length; i++) out.push(read(value, i));
    return out;
  } catch {
    return [];
  }
}

/**
 * A finite number written with digits only (`String` of a finite number: digits, `.`, `-`, and
 * `e+`/`e-` for very large or small values), or `undefined` for anything else.
 */
function numberText(value: unknown): string | undefined {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : undefined;
}

/** "1 point" or "N points". */
function pointsText(n: number): string {
  const text = String(n);
  return `${text} ${text === "1" ? "point" : "points"}`;
}

/** The point phrase appended to a signal sentence, for any nonzero, non-NaN `points`. */
function pointsPhrase(points: number): string {
  if (!Number.isFinite(points)) return "with a point value that could not be read";
  return points > 0 ? `adding ${pointsText(points)}` : `lowering the score by ${pointsText(-points)}`;
}

/** The first sentence: the score and the band display name (Requirement 25.1). */
function openingSentence(scoreValue: unknown, band: string | undefined): string {
  const scoreText = numberText(scoreValue);
  const scorePart =
    scoreText === undefined ? "This posting has a score that could not be read" : `This posting scores ${scoreText} out of 100`;
  const bandName = band === undefined ? undefined : BAND_NAMES.get(band);
  const bandPart = bandName === undefined ? "and its band could not be read" : `which puts it in the ${bandName} band`;
  return `${scorePart}, ${bandPart}, based on the signals in the cited evidence.`;
}

/** The sentence for one nonzero signal (Requirements 25.1, 25.2). */
function signalSentence(id: unknown, points: number): string {
  const template = typeof id === "string" ? SIGNAL_TEMPLATES.get(id) : undefined;
  if (template === undefined) {
    if (!Number.isFinite(points)) return `${GENERIC_TEMPLATE} has a point value that could not be read.`;
    return points > 0
      ? `${GENERIC_TEMPLATE} adds ${pointsText(points)}.`
      : `${GENERIC_TEMPLATE} lowers the score by ${pointsText(-points)}.`;
  }
  return `${template}, ${pointsPhrase(points)}.`;
}

/** Joins clauses as "a", "a and b", or "a, b and c". */
function joinAnd(parts: readonly string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1] ?? ""}`;
}

/** "N day" or "N days" for a digit string. */
function daysText(days: string): string {
  return `${days} ${days === "1" ? "day" : "days"}`;
}

/** The values of `read(text)` for each evidence item's `text`, in evidence order, skipping misses. */
function readAll<T>(evidence: readonly unknown[], reader: (text: unknown) => T | undefined): T[] {
  const out: T[] = [];
  for (const item of evidence) {
    const value = reader(read(item, "text"));
    if (value !== undefined) out.push(value);
  }
  return out;
}

/** Earliest and latest of some calendar dates, or `undefined` when there are none. */
function dateRange(dates: readonly CalendarDate[]): { first: CalendarDate; last: CalendarDate } | undefined {
  let first: CalendarDate | undefined;
  let last: CalendarDate | undefined;
  for (const d of dates) {
    if (first === undefined || compareDates(d, first) < 0) first = d;
    if (last === undefined || compareDates(d, last) > 0) last = d;
  }
  return first === undefined || last === undefined ? undefined : { first, last };
}

/** "from D1 to D2", or "on D" when both are the same day. */
function rangeText(range: { first: CalendarDate; last: CalendarDate }): string {
  return compareDates(range.first, range.last) === 0
    ? `on ${displayDate(range.first)}`
    : `from ${displayDate(range.first)} to ${displayDate(range.last)}`;
}

function ageStart(evidence: readonly unknown[]): string | undefined {
  const age = readAll(evidence, readAge)[0];
  if (age === undefined) return undefined;
  const published = age.date === undefined ? "" : ` (first published ${displayDate(age.date)})`;
  return `The board's records show this posting has been open for ${daysText(age.days)}${published}`;
}

function refreshedStart(evidence: readonly unknown[]): string | undefined {
  const r = readAll(evidence, readRefreshed)[0];
  if (r === undefined) return undefined;
  return `The board shows an update on ${displayDate(r.updated)} to a posting first published on ${displayDate(r.published)}`;
}

function clonesStart(evidence: readonly unknown[]): string | undefined {
  const c = readAll(evidence, readClones)[0];
  if (c === undefined) return undefined;
  const shared = c.kind === "requisition" ? "the same requisition ID" : "the same title and description";
  return `The board lists ${c.count} postings, including this one, that share ${shared}`;
}

function evergreenStart(evidence: readonly unknown[]): string | undefined {
  const phrases: string[] = [];
  for (const p of readAll(evidence, (text) => readEvergreenPhrase(text, WEIGHTS.evergreen.phrases))) {
    if (!phrases.includes(p)) phrases.push(p);
  }
  if (phrases.length === 0) return undefined;
  const quoted = joinAnd(phrases.map((p) => `"${p}"`));
  const noun = phrases.length === 1 ? "phrase" : "phrases";
  return `The description uses the ${noun} ${quoted}, wording often used for a pool of future candidates`;
}

function ontarioStart(evidence: readonly unknown[]): string | undefined {
  for (const item of evidence) {
    const marker = readOntarioMarker(read(item, "quote"), WEIGHTS.ontario.markersOntario);
    if (marker !== undefined) {
      return `No existing-vacancy statement was found in this posting, which lists an Ontario location (${marker})`;
    }
  }
  return undefined;
}

function repostedStart(evidence: readonly unknown[]): string | undefined {
  const parts: string[] = [];
  const captures = readAll(evidence, readRepostCapture);
  const first = captures[0];
  if (first !== undefined) {
    const range = dateRange(captures.flatMap((c) => (c.date === undefined ? [] : [c.date])));
    parts.push(`${first.count} posting IDs with this title${range === undefined ? "" : `, captured ${rangeText(range)}`}`);
  }
  const span = readAll(evidence, readRepostSpan)[0];
  if (span !== undefined) {
    parts.push(
      span.start === undefined || span.end === undefined
        ? `this posting listed for ${daysText(span.days)} without a break`
        : `this posting listed from ${displayDate(span.start)} to ${displayDate(span.end)}, ${daysText(span.days)} without a break`,
    );
  }
  return parts.length === 0 ? undefined : `Internet Archive records show ${parts.join(" and ")}`;
}

function layoffClause(v: LayoffValues): string {
  const from = v.state === undefined ? "" : ` from ${v.state}`;
  const dated = v.date === undefined ? "" : ` dated ${displayDate(v.date)}`;
  const listing = v.count === undefined ? "" : `, listing ${v.count} affected ${v.count === "1" ? "worker" : "workers"}`;
  return `a WARN layoff notice${from}${dated}${listing}`;
}

function layoffsStart(evidence: readonly unknown[]): string | undefined {
  const notices = readAll(evidence, (text) => readLayoff(text, WEIGHTS.ontario.usStateCodes));
  if (notices.length === 0) return undefined;
  return `State layoff records show ${notices.map(layoffClause).join("; ")}, matched to this employer`;
}

function aliveReasonText(r: AliveReason): string {
  if (r.kind === "fresh") return `it has been open for only ${daysText(r.days)}`;
  if (r.kind === "vacancy") return "it states that it is for an existing vacancy";
  return "it lists a pay range";
}

function aliveStart(evidence: readonly unknown[]): string | undefined {
  const reasons = readAll(evidence, readAlive);
  if (reasons.length === 0) return undefined;
  return `The records show signs of life: ${joinAnd(reasons.map(aliveReasonText))}`;
}

/** Measured sentence starts by Signal_Order id (bugfix.md 2.1–2.10). */
const MEASURED: ReadonlyMap<string, (evidence: readonly unknown[]) => string | undefined> = new Map([
  ["age", ageStart],
  ["refreshed", refreshedStart],
  ["clones", clonesStart],
  ["evergreen", evergreenStart],
  ["ontario", ontarioStart],
  ["reposted", repostedStart],
  ["layoffs", layoffsStart],
  ["alive", aliveStart],
]);

/**
 * The sentence for a known-id signal that states the measured values its evidence holds, or
 * `undefined` when the id is unknown or no value can be read (the caller then uses the
 * value-free {@link signalSentence}, bugfix.md 2.11). Reads only the evidence and the
 * Weights_Config lists, never `computedAt`, `score` or `rawScore` (bugfix.md 2.12).
 */
function measuredSentence(id: unknown, evidence: readonly unknown[], points: number): string | undefined {
  const start = typeof id === "string" ? MEASURED.get(id)?.(evidence) : undefined;
  return start === undefined ? undefined : `${start}, ${pointsPhrase(points)}.`;
}

/** Floor division for BigInts (rounds toward −∞). */
function floorDiv(a: bigint, b: bigint): bigint {
  const q = a / b;
  return a % b !== 0n && a < 0n !== b < 0n ? q - 1n : q;
}

/**
 * ISO 8601 UTC string (`…Z`) for any finite Epoch_Ms, truncating fractional milliseconds toward
 * zero as `Date` does. Inside the Date range this is `toISOString()`. Outside it (every such
 * finite double is an integer) the proleptic Gregorian date and time are computed exactly with
 * BigInts (H. Hinnant's `civil_from_days`) and the year is written in ISO expanded form.
 */
function isoOf(epochMs: number): string {
  if (Math.abs(epochMs) <= DATE_LIMIT) return new Date(Math.trunc(epochMs)).toISOString();
  const ms = BigInt(epochMs);
  const days = floorDiv(ms, DAY);
  const msOfDay = ms - days * DAY;
  const z = days + 719_468n;
  const era = floorDiv(z, 146_097n);
  const doe = z - era * 146_097n;
  const yoe = (doe - doe / 1_460n + doe / 36_524n - doe / 146_096n) / 365n;
  const doy = doe - (365n * yoe + yoe / 4n - yoe / 100n);
  const mp = (5n * doy + 2n) / 153n;
  const day = doy - (153n * mp + 2n) / 5n + 1n;
  const month = mp < 10n ? mp + 3n : mp - 9n;
  const year = yoe + era * 400n + (month <= 2n ? 1n : 0n);
  const pad = (n: bigint, width: number): string => n.toString().padStart(width, "0");
  const sign = year < 0n ? "-" : "+";
  const absYear = year < 0n ? -year : year;
  const time =
    `${pad(msOfDay / 3_600_000n, 2)}:${pad((msOfDay / 60_000n) % 60n, 2)}:` +
    `${pad((msOfDay / 1_000n) % 60n, 2)}.${pad(msOfDay % 1_000n, 3)}`;
  return `${sign}${pad(absYear, 6)}-${pad(month, 2)}-${pad(day, 2)}T${time}Z`;
}

/** Whether `url` parses as an `https:` URL (the URL half of a Valid_Source). Never throws. */
function isHttpsUrl(url: string): boolean {
  try {
    return URL.canParse(url) && new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Describes a Verdict in plain language, with citations.
 *
 * `prose` holds, in order: the opening sentence with the score and band display name; one
 * sentence per Signal_Result with nonzero points, in `signals` order, stating the measured
 * values its evidence holds (a value-free sentence when none can be read, and a generic,
 * points-only sentence for ids outside Signal_Order), or the "no signals" sentence when there are none; the
 * Next_Step_Sentence for `haunted` and `likely-ghost`; and the Coverage_Statement.
 *
 * `citations` holds one entry per distinct evidence `sourceUrl` with a Valid_Source (an `https:`
 * URL and a finite `retrievedAt`), in first-seen order across `signals` and then each evidence
 * array, with the first-seen valid item's retrieval time as an ISO 8601 `Z` string.
 *
 * Pure and total: it never throws and never modifies `verdict`, even when the value passed at
 * runtime is not a well-formed Verdict. A signal whose `points` is not a number, is `NaN` or is
 * `0` counts as zero.
 */
export function describeVerdict(verdict: Verdict): VerdictDescription {
  const bandValue = read(verdict, "band");
  const band = typeof bandValue === "string" ? bandValue : undefined;
  const prose: string[] = [openingSentence(read(verdict, "score"), band)];
  const citations: Citation[] = [];
  const cited = new Set<string>();
  let nonzero = 0;

  for (const signal of listOf(read(verdict, "signals"))) {
    const points = read(signal, "points");
    if (typeof points === "number" && !Number.isNaN(points) && points !== 0) {
      const id = read(signal, "id");
      prose.push(measuredSentence(id, listOf(read(signal, "evidence")), points) ?? signalSentence(id, points));
      nonzero++;
    }
    for (const item of listOf(read(signal, "evidence"))) {
      const url = read(item, "sourceUrl");
      const retrievedAt = read(item, "retrievedAt");
      if (typeof url !== "string" || cited.has(url)) continue;
      if (typeof retrievedAt !== "number" || !Number.isFinite(retrievedAt) || !isHttpsUrl(url)) continue;
      cited.add(url);
      citations.push({ url, retrievedAtIso: isoOf(retrievedAt) });
    }
  }

  if (nonzero === 0) prose.push(NO_SIGNALS_SENTENCE);
  if (band !== undefined && NEXT_STEP_BANDS.has(band)) prose.push(WEIGHTS.nextStepSentence);
  prose.push(WEIGHTS.coverageStatement);
  return { prose, citations };
}
