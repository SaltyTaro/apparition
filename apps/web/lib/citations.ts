// Citation helpers (Requirements 5.5, 25.2, 25.3, 25.5). Pure: no I/O, no clock, no DOM.
// Dates are built from UTC getters only, so output never depends on locale or timezone.

/** The text shown for an absent or non-finite value. Never 0. */
export const UNKNOWN = "unknown";

/** Anything that claims a source: an `https:` URL and a retrieval time in Epoch_Ms. */
export interface CitableLike {
  sourceUrl?: string | undefined;
  retrievedAt?: number | undefined;
}

/** A value with a Citable_Source: both fields present and valid. */
export type Cited<T extends CitableLike> = T & { sourceUrl: string; retrievedAt: number };

/** A `Date` for `ms`, or `undefined` when `ms` is not finite or outside the `Date` range. */
function validDate(ms: number): Date | undefined {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return undefined;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

function pad(n: number, width: number): string {
  const s = String(Math.abs(n)).padStart(width, "0");
  return n < 0 ? `-${s}` : s;
}

/**
 * ISO 8601 UTC string ending in `Z` (for example `2026-01-15T14:03:07.000Z`).
 * Returns "unknown" when `ms` is not a finite Epoch_Ms within the `Date` range.
 */
export function toUtcIso(ms: number): string {
  const d = validDate(ms);
  return d === undefined ? UNKNOWN : d.toISOString();
}

/**
 * Human-readable UTC date-time followed by "UTC" (for example `2026-01-15 14:03 UTC`).
 * Returns "unknown" when `ms` is not a finite Epoch_Ms within the `Date` range.
 */
export function formatUtc(ms: number): string {
  const d = validDate(ms);
  if (d === undefined) return UNKNOWN;
  const date = `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1, 2)}-${pad(d.getUTCDate(), 2)}`;
  const time = `${pad(d.getUTCHours(), 2)}:${pad(d.getUTCMinutes(), 2)}`;
  return `${date} ${time} UTC`;
}

/** True when `sourceUrl` parses as an `https:` URL and `retrievedAt` is a finite Epoch_Ms. */
export function isCitable<T extends CitableLike>(item: T): item is Cited<T> {
  const { sourceUrl, retrievedAt } = item;
  if (typeof retrievedAt !== "number" || !Number.isFinite(retrievedAt)) return false;
  if (typeof sourceUrl !== "string") return false;
  try {
    return new URL(sourceUrl).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Keeps only the items with a Citable_Source, in their original order. When any are dropped, calls
 * `log` with the omitted count (server log only, never shown to visitors). The uncited items are
 * dropped even when `log` throws.
 */
export function keepCitable<T extends CitableLike>(
  items: readonly T[],
  log: (omittedCount: number) => void,
): Cited<T>[] {
  const kept = items.filter(isCitable);
  const omitted = items.length - kept.length;
  if (omitted > 0) {
    try {
      log(omitted);
    } catch {
      // A failed log write must not let an uncited claim through (Requirement 25.3).
    }
  }
  return kept;
}

/**
 * `format(value)`, or "unknown" when `value` is absent (`undefined`/`null`) or a non-finite number.
 * An absent value is never rendered as 0.
 */
export function unknownOr<T>(value: T | null | undefined, format: (v: T) => string): string {
  if (value === undefined || value === null) return UNKNOWN;
  if (typeof value === "number" && !Number.isFinite(value)) return UNKNOWN;
  return format(value);
}
