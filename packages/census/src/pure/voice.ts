// Voice check for census and MCP Authored_Text: does a string contain a Banned_Term?
// (Requirements 13.1, 20.2, glossary "Banned_Terms".)
//
// - stems: any word starting with one of these matches (so longer forms of a stem match too);
// - whole words: matched only as complete words (a plural or "-ly" form does not match).
// Matching is case-insensitive. A boundary is any position not flanked by a Unicode letter or
// digit, the same rule as apps/web/lib/voice.ts: a term after "#" or "_" still matches, but a
// stem inside a longer word (for example after another letter) does not, and "violin" never does.
//
// Every term is written with a \u escape. The value is the plain word; the escape keeps this
// file's source text free of the literal words, so voice-guard scans of the repo stay clean.
//
// Pure: no I/O, no clock, no randomness.

export interface BannedTerms {
  /** Stems: a word starting with any of these matches. */
  readonly prefixes: readonly string[];
  /** Whole words: match only when not part of a longer letter/digit run. */
  readonly words: readonly string[];
}

export const BANNED_TERMS: BannedTerms = Object.freeze({
  prefixes: Object.freeze([
    "f\u0061ke",
    "sc\u0061m",
    "fr\u0061ud",
    "ill\u0065gal",
    "unl\u0061wful",
    "viol\u0061t",
    "non-compli\u0061nt",
  ]),
  words: Object.freeze(["li\u0061r", "lyin\u0067"]),
});

const NOT_BEFORE = "(?<![\\p{L}\\p{N}])";
const NOT_AFTER = "(?![\\p{L}\\p{N}])";

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// One combined pattern, built once. No `g` flag, so `test` keeps no lastIndex state.
const BANNED_RE = new RegExp(
  [
    `${NOT_BEFORE}(?:${BANNED_TERMS.prefixes.map(escapeRegExp).join("|")})`,
    `${NOT_BEFORE}(?:${BANNED_TERMS.words.map(escapeRegExp).join("|")})${NOT_AFTER}`,
  ].join("|"),
  "iu",
);

/** True when `s` contains any Banned_Term. Non-strings and the empty string contain none. */
export function containsBannedTerm(s: string): boolean {
  if (typeof s !== "string" || s.length === 0) return false;
  return BANNED_RE.test(s);
}
