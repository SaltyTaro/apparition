/**
 * Strict ISO 8601 time helpers. Pure: no I/O, no clock reads.
 *
 * `Date.parse` is deliberately not used. It accepts loose forms and reads a string with no
 * zone designator as local time, which would make results depend on the machine
 * (design decision 5, Requirements 1.6, 1.7, 5.3).
 */

export const DAY_MS = 86_400_000;

/** Largest absolute Epoch_Ms a JavaScript Date can hold. */
const MAX_EPOCH_MS = 8.64e15;

const ISO_TIMESTAMP_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,9})?(Z|[+-]\d{2}:?\d{2})$/;

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Epoch_Ms for the given UTC fields, or `undefined` when any field is out of range
 * (Feb 30, hour 24, second 60, ...). Checked by round-tripping through `Date.UTC`.
 */
function utcFields(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
): number | undefined {
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  // Date.UTC maps years 0–99 to 1900–1999; set the real year back.
  if (year < 100) date.setUTCFullYear(year);
  const ms = date.getTime();
  if (!Number.isFinite(ms)) return undefined;
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day ||
    date.getUTCHours() !== hour ||
    date.getUTCMinutes() !== minute ||
    date.getUTCSeconds() !== second
  ) {
    return undefined;
  }
  return ms;
}

/**
 * Offset designator (`Z`, `±hh:mm` or `±hhmm`) as minutes east of UTC, or `undefined`
 * when the hours or minutes are out of range.
 */
function offsetMinutes(zone: string): number | undefined {
  if (zone === "Z") return 0;
  const sign = zone.startsWith("-") ? -1 : 1;
  const digits = zone.slice(1).replace(":", "");
  const hours = Number(digits.slice(0, 2));
  const minutes = Number(digits.slice(2, 4));
  if (hours > 23 || minutes > 59) return undefined;
  return sign * (hours * 60 + minutes);
}

/** Strict ISO 8601 date-time with Z or ±hh:mm / ±hhmm offset, seconds required, optional
 *  fraction; real calendar date; → UTC Epoch_Ms. Anything else → undefined (1.6, 1.7). */
export function parseIsoTimestamp(text: unknown): number | undefined {
  if (typeof text !== "string") return undefined;
  const match = ISO_TIMESTAMP_RE.exec(text);
  if (match === null) return undefined;
  const [, y, mo, d, h, mi, s, fraction, zone] = match;
  if (
    y === undefined ||
    mo === undefined ||
    d === undefined ||
    h === undefined ||
    mi === undefined ||
    s === undefined ||
    zone === undefined
  ) {
    return undefined;
  }
  const local = utcFields(Number(y), Number(mo), Number(d), Number(h), Number(mi), Number(s));
  if (local === undefined) return undefined;
  const offset = offsetMinutes(zone);
  if (offset === undefined) return undefined;
  // Fractions beyond milliseconds are truncated: ".1234567" → 123 ms.
  const millis = fraction === undefined ? 0 : Number(fraction.slice(1, 4).padEnd(3, "0"));
  const ms = local + millis - offset * 60_000;
  if (!Number.isFinite(ms) || Math.abs(ms) > MAX_EPOCH_MS) return undefined;
  return ms;
}

/** YYYY-MM-DD as UTC midnight, real calendar dates only (same rules as warn.ts parseIsoDate). */
export function parseIsoDate(text: unknown): number | undefined {
  if (typeof text !== "string") return undefined;
  const match = ISO_DATE_RE.exec(text);
  if (match === null) return undefined;
  const [, y, mo, d] = match;
  if (y === undefined || mo === undefined || d === undefined) return undefined;
  return utcFields(Number(y), Number(mo), Number(d), 0, 0, 0);
}

/** Epoch_Ms as an ISO 8601 UTC timestamp ending in `Z` (`new Date(ms).toISOString()`). */
export function isoUtc(ms: number): string {
  return new Date(ms).toISOString();
}

/** Epoch_Ms as its UTC calendar date, `YYYY-MM-DD`. */
export function utcDateString(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}
