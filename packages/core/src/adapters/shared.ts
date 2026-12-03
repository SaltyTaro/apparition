// Shared helpers for the three provider Normalizers (greenhouse.ts, lever.ts, ashby.ts).
//
// Pure_Module: no I/O, no clock, no randomness. Every function is total: it returns a value for
// every input and never throws. Raw API values arrive as `unknown` and are checked here, so a
// field of the wrong type becomes an Unknown_Value (Requirement 9.4) instead of an error.

import type { Posting, Provider } from "../types.js";

// ---------------------------------------------------------------------------------------------
// Type guards and coercions
// ---------------------------------------------------------------------------------------------

/**
 * True when `value` is a non-null, non-array object, i.e. something a raw job record or a
 * nested raw object (`location`, `categories`, `compensation`, ...) can be read from.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Returns `value` when it is a string, and `""` otherwise (titles and URLs, Req 2.6, 9.3). */
export function stringOrEmpty(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/**
 * Converts a raw id to the string stored on a Posting (Requirement 9.2, 9.3; also used for the
 * Greenhouse `internal_job_id`, Requirement 6.4).
 *
 * - A non-empty string is returned unchanged.
 * - A finite number is returned as its decimal string. Integers are printed with every digit
 *   (`1e21` → `"1000000000000000000000"`, not `"1e+21"`), and `-0` becomes `"0"`.
 * - Anything else (empty string, `NaN`, `±Infinity`, `null`, objects, ...) gives `undefined`.
 */
export function coerceId(value: unknown): string | undefined {
  if (typeof value === "string") return value.length > 0 ? value : undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Number.isInteger(value) ? BigInt(value).toString() : String(value);
}

/**
 * Returns `value` when it is a valid normalized time: a positive integer Epoch_Ms. `0`,
 * negative numbers, non-integers, `NaN`, `±Infinity` and non-numbers give `undefined`
 * (Requirement 2.4).
 */
export function validEpochMs(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined;
}

/**
 * Keeps the non-empty strings of `values` in first-seen order, dropping duplicates and every
 * non-string entry (location lists, Requirements 7.4 and 8.4). A non-array gives `[]`.
 * Strings are compared exactly, without trimming or case folding.
 */
export function dedupeNonEmpty(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    if (typeof v === "string" && v.length > 0 && !seen.has(v)) {
      seen.add(v);
      out.push(v);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Offset_DateTime
// ---------------------------------------------------------------------------------------------

/** `YYYY-MM-DDTHH:mm:ss[.f{1,9}](Z|±HH:MM)`, upper-case `T` and `Z` only, nothing around it. */
const OFFSET_DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(?:(Z)|([+-])(\d{2}):(\d{2}))$/;

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;

function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

function daysInMonth(y: number, m: number): number {
  if (m === 2) return isLeapYear(y) ? 29 : 28;
  return m === 4 || m === 6 || m === 9 || m === 11 ? 30 : 31;
}

/**
 * Days from 1970-01-01 to the given proleptic-Gregorian civil date (H. Hinnant's
 * `days_from_civil`). Used instead of `Date.UTC`, which maps years 0–99 to 1900–1999.
 */
function daysFromCivil(y: number, m: number, d: number): number {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146_097 + doe - 719_468;
}

/**
 * Parses an Offset_DateTime string to Epoch_Ms (Requirements 6.1, 6.2, 6.3, 8.1).
 *
 * Accepts exactly `YYYY-MM-DDTHH:mm:ss`, an optional `.` with 1 to 9 fractional-second digits,
 * then `Z` or `±HH:MM`. The date must exist in the proleptic Gregorian calendar (so
 * `2023-02-29` is rejected), hours are 00–23, minutes and seconds 00–59 (no leap second), and the
 * offset is `±00:00` to `±23:59`. The offset is applied (`…T10:00:00-05:00` is 15:00Z), and
 * fractional seconds past milliseconds are truncated, never rounded.
 *
 * Returns `undefined` for a non-string, an empty string, any other format (including a
 * date-time with no offset or `Z`, a lower-case `t`/`z`, or surrounding whitespace), an invalid
 * calendar date or time, and any instant that is not a valid Epoch_Ms per {@link validEpochMs}
 * (at or before 1970-01-01T00:00:00Z).
 */
export function parseOffsetDateTime(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const m = OFFSET_DATE_TIME.exec(value);
  if (m === null) return undefined;

  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  if (month < 1 || month > 12) return undefined;
  if (day < 1 || day > daysInMonth(year, month)) return undefined;
  if (hour > 23 || minute > 59 || second > 59) return undefined;

  // First three fractional digits, right-padded: ".5" → 500 ms, ".123456789" → 123 ms.
  const fraction = m[7];
  const millis = fraction === undefined ? 0 : Number(fraction.slice(0, 3).padEnd(3, "0"));

  let offsetMinutes = 0;
  if (m[8] === undefined) {
    const offHour = Number(m[10]);
    const offMinute = Number(m[11]);
    if (offHour > 23 || offMinute > 59) return undefined;
    offsetMinutes = (m[9] === "-" ? -1 : 1) * (offHour * 60 + offMinute);
  }

  const localMs =
    daysFromCivil(year, month, day) * MS_PER_DAY +
    ((hour * 60 + minute) * 60 + second) * 1000 +
    millis;
  return validEpochMs(localMs - offsetMinutes * MS_PER_MINUTE);
}

// ---------------------------------------------------------------------------------------------
// Skip-and-count loop
// ---------------------------------------------------------------------------------------------

/** The Board-level values copied onto every Posting (Requirement 9.6). */
export interface PostingContext {
  /** The Board's Provider. */
  provider: Provider;
  /** The Board's Board_Token. */
  board: string;
  /** The API URL the response was fetched from, passed through unchanged. */
  sourceUrl: string;
  /** When the response was received (Epoch_Ms), passed through unchanged. */
  retrievedAt: number;
}

/**
 * The provider-specific part of a Posting: everything a record mapper decides. `provider`,
 * `board`, `id`, `sourceUrl` and `retrievedAt` are filled in by {@link normalizeRecords}.
 * Optional fields may be returned as `undefined`; they are left off the Posting.
 */
export type PostingFields = Omit<Posting, "provider" | "board" | "id" | "sourceUrl" | "retrievedAt">;

/**
 * Maps one raw job record to its {@link PostingFields}. Called only for records that passed the
 * record and id checks. It must be pure, must not throw for any JSON value in any field, and
 * must not mutate `record`.
 */
export type RecordMapper = (record: Readonly<Record<string, unknown>>) => PostingFields;

/** The result of {@link normalizeRecords}: the `postings` and `skippedCount` of a Board. */
export interface NormalizedRecords {
  /** One Posting per accepted record, in the raw response order (duplicate ids kept). */
  postings: Posting[];
  /** How many records were skipped (not an object, or no usable `id`). */
  skippedCount: number;
}

/**
 * The skip-and-count loop shared by all three Normalizers (Requirements 9.2, 9.3, 9.5–9.7).
 *
 * For each entry of `records` in order:
 * - if it is not a record per {@link isRecord}, or its `id` gives `undefined` from
 *   {@link coerceId} (not a non-empty string or a finite number), `skippedCount` goes up by 1;
 * - otherwise `mapRecord(record)` is called and the Posting
 *   `{ provider, board, id, ...fields, sourceUrl, retrievedAt }` is appended, where `id` is the
 *   coerced string id, `provider`/`board`/`sourceUrl`/`retrievedAt` come from `context`, and
 *   each optional field (`requisitionId`, `firstPublishedAt`, `updatedAt`, `payRange`,
 *   `isListed`) is present only when the mapper returned a defined value.
 *
 * Only the known Posting fields are copied from the mapper's result, so a stray key cannot
 * leak onto a Posting or override `id`. A non-array `records` gives no postings and a
 * `skippedCount` of 0. The input is never mutated.
 *
 * @example
 * const { postings, skippedCount } = normalizeRecords(body.jobs, context, (job) => ({
 *   title: stringOrEmpty(job.title),
 *   locations: [],
 *   url: stringOrEmpty(job.absolute_url),
 *   descriptionText: "",
 *   firstPublishedAt: parseOffsetDateTime(job.first_published),
 * }));
 */
export function normalizeRecords(
  records: unknown,
  context: PostingContext,
  mapRecord: RecordMapper,
): NormalizedRecords {
  const postings: Posting[] = [];
  let skippedCount = 0;
  if (!Array.isArray(records)) return { postings, skippedCount };

  for (const record of records as readonly unknown[]) {
    if (!isRecord(record)) {
      skippedCount += 1;
      continue;
    }
    const id = coerceId(record.id);
    if (id === undefined) {
      skippedCount += 1;
      continue;
    }

    const fields = mapRecord(record);
    const posting: Posting = {
      provider: context.provider,
      board: context.board,
      id,
      title: fields.title,
      locations: fields.locations,
      url: fields.url,
      descriptionText: fields.descriptionText,
      sourceUrl: context.sourceUrl,
      retrievedAt: context.retrievedAt,
    };
    if (fields.requisitionId !== undefined) posting.requisitionId = fields.requisitionId;
    if (fields.firstPublishedAt !== undefined) posting.firstPublishedAt = fields.firstPublishedAt;
    if (fields.updatedAt !== undefined) posting.updatedAt = fields.updatedAt;
    if (fields.payRange !== undefined) posting.payRange = fields.payRange;
    if (fields.isListed !== undefined) posting.isListed = fields.isListed;
    postings.push(posting);
  }
  return { postings, skippedCount };
}
