// Company-name normalization and the "matchable name" test for the Ghost Census and the MCP
// server (design.md "names.ts", requirements 3.1, 3.2, 3.6, 3.7, 4.5, 4.7).
//
// Pure: no I/O, no clock. The algorithm is the same as `normalizeEmployer` in
// `apps/web/lib/warn.ts`, called with exactly `WEIGHTS.companySuffixes`, so the census, the MCP
// server and the web company page compare names identically (Requirement 3.7).

import { WEIGHTS } from "@apparition/core";

/**
 * The trailing words removed by {@link normalizeCompanyName}: exactly `WEIGHTS.companySuffixes`,
 * with no additions. `technology`, `technologies`, `lab` and `labs` are not suffixes, so
 * "Acme Labs" and "Acme" stay different names.
 */
export const CENSUS_SUFFIXES: readonly string[] = WEIGHTS.companySuffixes;

/**
 * Normalized names too common to attribute a layoff notice to. A normalized name in this set is
 * never a matchable name (Requirements 4.5, 4.7).
 */
export const GENERIC_NAMES: ReadonlySet<string> = new Set([
  "labs",
  "lab",
  "technologies",
  "technology",
  "group",
  "solutions",
  "services",
  "systems",
  "health",
  "software",
  "data",
  "digital",
  "global",
  "partners",
  "holdings",
  "ai",
  "company",
  "corporation",
  "consulting",
  "capital",
  "network",
  "networks",
  "media",
  "energy",
  "bank",
  "inc",
  "llc",
]);

/** Combining marks, removed after NFKD so "é" becomes "e". */
const COMBINING_MARKS_RE = /\p{M}/gu;

/** Everything other than letters, digits, whitespace and hyphens (the punctuation removed). */
const PUNCTUATION_RE = /[^\p{L}\p{N}\s-]/gu;

/** Runs of whitespace and hyphens, the word separators. */
const SEPARATOR_RE = /[\s-]+/u;

/** Whitespace, ignored when counting a name's characters. */
const WHITESPACE_RE = /\s/gu;

/** Minimum number of non-space characters in a matchable name. */
const MIN_MATCHABLE_CHARS = 4;

/**
 * The normalized company name (Requirement 3.1): NFKD with combining marks removed, lower-cased,
 * every character other than letters, digits, whitespace and hyphens removed (a removed character
 * doesn't split a word, so "AT&T" is "att"), split on runs of whitespace and hyphens, then
 * trailing words in {@link CENSUS_SUFFIXES} removed while more than one word remains (so
 * "Company" stays "company"). Words are joined with one space.
 *
 * Returns `""` for a non-string or a name with no words (Requirement 3.2).
 *
 * "Acme Corp, Inc." → "acme"; "ACME Technologies LLC" → "acme technologies";
 * "Acme Labs" → "acme labs".
 */
export function normalizeCompanyName(name: unknown): string {
  if (typeof name !== "string") return "";
  const words = name
    .normalize("NFKD")
    .replace(COMBINING_MARKS_RE, "")
    .toLowerCase()
    .replace(PUNCTUATION_RE, "")
    .split(SEPARATOR_RE)
    .filter((word) => word.length > 0);
  let end = words.length;
  while (end > 1 && CENSUS_SUFFIXES.includes(words[end - 1] as string)) end -= 1;
  return words.slice(0, end).join(" ");
}

/**
 * Whether a normalized name is specific enough to attribute a layoff notice to: at least 4
 * characters other than spaces, and not in {@link GENERIC_NAMES}. Expects the output of
 * {@link normalizeCompanyName}; `""` is never matchable.
 */
export function isMatchableName(normalized: string): boolean {
  if (normalized.replace(WHITESPACE_RE, "").length < MIN_MATCHABLE_CHARS) return false;
  return !GENERIC_NAMES.has(normalized);
}
