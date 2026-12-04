// Number formatting for user-facing counts. Fixed to en-US so server and client renders match
// and the output never depends on the environment's locale.

const COUNT = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/** A whole-number count with thousands separators: 30815 → "30,815". */
export function formatCount(n: number): string {
  return COUNT.format(n);
}
