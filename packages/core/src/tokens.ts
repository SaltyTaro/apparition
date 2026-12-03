// Token_Generator: candidate job-board tokens (slugs) for a company name, used by the census
// crawler to probe Greenhouse, Lever and Ashby (requirements.md, Requirement 11).
//
// Pure_Module: no I/O, no clock, no randomness. Total: accepts any input, never throws, and
// returns equal arrays for equal inputs. Every regular expression here is linear.

import { WEIGHTS } from "./weights.js";

/** A candidate must match this to be returned (Requirement 11.5). */
const CANDIDATE_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Longest candidate returned, in characters (Requirement 11.5). */
const MAX_CANDIDATE_LENGTH = 100;

/** Combining marks, removed after NFKD so "é" becomes "e" (Requirement 11.1). */
const COMBINING_MARKS_RE = /\p{M}/gu;

/** Everything other than ASCII letters, digits, spaces and hyphens (Requirement 11.1). */
const NOT_ALLOWED_RE = /[^a-z0-9 -]/g;

/** Runs of spaces and hyphens, the word separators (Requirement 11.1). */
const SEPARATOR_RE = /[ -]+/;

/**
 * Words of a company name (Requirement 11.1): NFKD, combining marks removed, lower-cased, every
 * character other than ASCII letters, digits, spaces and hyphens removed, then split on runs of
 * spaces and hyphens with empty parts dropped. Removed characters do not split words, so
 * "AT&T" gives the single word "att".
 */
function wordsOf(name: string): string[] {
  const cleaned = name
    .normalize("NFKD")
    .replace(COMBINING_MARKS_RE, "")
    .toLowerCase()
    .replace(NOT_ALLOWED_RE, "");
  return cleaned.split(SEPARATOR_RE).filter((part) => part.length > 0);
}

/**
 * Words with trailing corporate suffixes removed, repeatedly, never removing the last word
 * (Requirement 11.2): ["acme", "corp", "inc"] gives ["acme"], ["company"] stays ["company"].
 */
function stripSuffixes(words: readonly string[], suffixes: readonly string[]): string[] {
  let end = words.length;
  while (end > 1 && suffixes.includes(words[end - 1] as string)) {
    end -= 1;
  }
  return words.slice(0, end);
}

/**
 * Candidate board tokens for `companyName` (Requirement 11), in this order with later duplicates
 * removed: words joined with no separator, words joined with "-", stripped words joined with no
 * separator, stripped words joined with "-". Candidates that don't match
 * `^[a-z0-9]+(-[a-z0-9]+)*$` or are longer than 100 characters are dropped, so at most 4 remain.
 * Returns `[]` for a non-string or a name with no words.
 */
export function candidateBoardTokens(companyName: unknown): string[] {
  if (typeof companyName !== "string") return [];
  const words = wordsOf(companyName);
  if (words.length === 0) return [];
  const stripped = stripSuffixes(words, WEIGHTS.companySuffixes);

  const ordered = [words.join(""), words.join("-"), stripped.join(""), stripped.join("-")];
  const result: string[] = [];
  for (const candidate of ordered) {
    if (
      candidate.length <= MAX_CANDIDATE_LENGTH &&
      CANDIDATE_RE.test(candidate) &&
      !result.includes(candidate)
    ) {
      result.push(candidate);
    }
  }
  return result;
}
