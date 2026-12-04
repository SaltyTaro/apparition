/**
 * Number helpers for census statistics. Pure: no I/O.
 * Integer arithmetic keeps percentages identical on every machine (Requirement 7.8).
 */

/** Percentage of integers part/whole: 100·part/whole rounded to 1 dp, half away from zero,
 *  computed exactly as floor((2000·part + whole) / (2·whole)) / 10. whole = 0 → undefined.
 *  Also undefined for inputs outside its domain (non-integers, negative part or whole). */
export function percentage(part: number, whole: number): number | undefined {
  if (!Number.isSafeInteger(part) || !Number.isSafeInteger(whole)) return undefined;
  if (whole <= 0 || part < 0) return undefined;
  const numerator = 2000 * part + whole;
  const denominator = 2 * whole;
  // Exact integer floor division: subtract the remainder first, so the final division is exact.
  const tenths = (numerator - (numerator % denominator)) / denominator;
  return tenths / 10;
}

/** Round a non-negative finite number to 1 dp, half away from zero. */
export function round1(x: number): number {
  const scaled = Math.floor(Math.abs(x) * 10 + 0.5) / 10;
  return x < 0 && scaled !== 0 ? -scaled : scaled;
}

/** Median of a Float64Array (mean of middle two for even length); empty → undefined.
 *  Sorts a copy, so the caller's array is left unchanged. */
export function median(values: Float64Array): number | undefined {
  const n = values.length;
  if (n === 0) return undefined;
  const sorted = values.slice().sort();
  const mid = n >> 1;
  const upper = sorted[mid]; // mid < n, so the index is in range
  if (n % 2 === 1) return upper;
  const lower = sorted[mid - 1]; // n ≥ 2 here, so mid - 1 ≥ 0
  return (lower + upper) / 2;
}
