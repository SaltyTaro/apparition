// Shared fast-check generators for the packages/census property tests (census-mcp design.md,
// "Testing Strategy" → "Generators"; tasks.md task 1.3; Requirement 24.3).
//
// Every property test in packages/census/test imports its inputs from here and adds only
// file-local helpers, so this file covers the inputs of Properties 1–26:
//
// | Property | Generators |
// |---|---|
// | 1–3 names | arbAnyName, arbAsciiName, arbPunctuationChar, arbPunctuationInsertion |
// | 4, 20 matching | arbNoticeSet, arbCompanyWithNotices, arbNameVariant, arbNearMissName, arbWindowProbe |
// | 5 WARN conversion | arbWarnJson |
// | 6 seeds | arbSeedRows, seedsCsvText |
// | 7 timestamps | arbOffsetTimestamp, arbInvalidTimestamp |
// | 8–9 CSV | arbCsvRows, arbCsvField |
// | 10 determinism | arbCensusInput |
// | 11–16, 20 aggregation | arbBoardSet |
// | 17–19, 21 core agreement, CSV rows | arbPosting, arbPostingSample, arbBoard, arbNow |
// | 22 text | arbNow, arbWarnStates |
// | 23 allowlist | arbUrlString, arbUrlNear |
// | 24–26 archive | arbArchiveText, arbCorrupted, arbCdxCaptures, cdxJsonText, arbCaptureSequence |
// | (MCP-style source text) | arbUntrustedText |
//
// Generators are deterministic given fast-check's seed: no clock reads and no Math.random. They
// import only core's public API and the census name constants (read-only); they never call the
// census functions under test to build their inputs or labels.

import fc from "fast-check";
import { WEIGHTS } from "@apparition/core";
import type { Board, LayoffNotice, PayRange, Posting, Provider } from "@apparition/core";
import { GENERIC_NAMES } from "../src/pure/names.js";

// ---------------------------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------------------------

/** One Day in milliseconds. */
export const DAY = 86_400_000;

/** Every Provider, in Provider_Order. */
export const PROVIDERS: readonly Provider[] = ["greenhouse", "lever", "ashby"];

/** A realistic default Census_Now: 2026-12-03T19:00:00Z (after the Ontario in-force date). */
export const DEFAULT_NOW = Date.UTC(2026, 11, 3, 19, 0, 0);

/** The census age-bucket edges and long-age thresholds, in Days (Requirements 7.4, 7.6). */
export const AGE_EDGE_DAYS: readonly number[] = [0, 30, 31, 60, 61, 90, 91, 180, 181, 365, 366, 730, 1095, 1825];

/** The Seeds_File header fields, in order (design.md "seeds.ts"). */
export const SEEDS_HEADER_FIELDS: readonly string[] = [
  "company",
  "source",
  "provider",
  "token",
  "open_postings",
  "probed_at",
  "api_url",
];

/** The Apparition User-Agent recorded in raw meta files. */
export const USER_AGENT = "Apparition/0.1 (+https://github.com/SaltyTaro/apparition)";

/** Input paths of a census run, relative to the repository root (design.md "run.ts"). */
export const CENSUS_PATHS = {
  seeds: "census/data/seeds.csv",
  warn: "census/data/warn_notices.json",
  raw: (provider: Provider, token: string): string => `census/raw/${provider}/${token}.json`,
  meta: (provider: Provider, token: string): string => `census/raw/${provider}/${token}.meta.json`,
} as const;

/** The hosts the MCP fetch allowlist accepts (Property 23). */
export const MCP_ALLOWED_HOSTS: readonly string[] = [
  "boards-api.greenhouse.io",
  "api.lever.co",
  "api.eu.lever.co",
  "api.ashbyhq.com",
  "web.archive.org",
];

/** Company names the board and notice generators start from: ordinary, short and generic. */
export const BASE_COMPANIES: readonly string[] = [
  "Acme",
  "Globex",
  "Initech",
  "Umbrella Health",
  "Volta Labs",
  "Hooli",
  "Stark Industries",
  "Wayne Enterprises",
  "Tyrell",
  "AT&T",
  "Zoë Analytics",
  "Northwind Traders",
  "Data",
  "AI",
  "Labs",
  "Box",
  "Q",
];

/** Employer names unrelated to every {@link BASE_COMPANIES} entry. */
const UNRELATED_EMPLOYERS: readonly string[] = [
  "(1045) San Diego LGBT Community Center",
  "10 Roads Express, LLC",
  "2EZY LLC",
  "Peoria Freight Co.",
  "Blue Harbor Hospital",
  "Cedar Valley Foods Inc",
];

/** Words that make a near-miss name: never suffixes, so "Acme Labs" must not match "Acme". */
const NEAR_MISS_TAILS: readonly string[] = [
  " Labs",
  " Lab",
  " Technology",
  " Technologies",
  " Labs Group",
  " Technologies LLC",
  " Labs, Inc.",
];

/** WARN source pages (all https:, so notices built from them are citable). */
const WARN_SOURCE_URLS: readonly string[] = [
  "https://edd.ca.gov/en/jobs_and_training/Layoff_Services_WARN",
  "https://dceo.illinois.gov/workforcedevelopment/warn.html",
  "https://esd.wa.gov/about-employees/WARN",
  "https://dol.ny.gov/warn-notices",
];

/** WARN state codes, valid and invalid (Property 22's state lists use the valid ones). */
const WARN_STATES: readonly string[] = ["CA", "CO", "IL", "NJ", "NY", "WA"];

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

/** Removes own properties whose value is `undefined`, so they become absent optionals. */
function stripUndefined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}

/** `arb` or `undefined` (absent about once in `freq` draws). */
function maybe<T>(arb: fc.Arbitrary<T>, freq = 3): fc.Arbitrary<T | undefined> {
  return fc.option(arb, { nil: undefined, freq });
}

/** Strings of exactly `length` characters from `chars`. */
function fixedString(chars: string, length: number): fc.Arbitrary<string> {
  return fc.string({ unit: fc.constantFrom(...chars.split("")), minLength: length, maxLength: length });
}

/** An integer Epoch_Ms in `[min, max]`. */
function msBetween(min: number, max: number): fc.Arbitrary<number> {
  return fc.integer({ min: Math.ceil(min), max: Math.floor(max) });
}

const pad = (n: number, width = 2): string => String(n).padStart(width, "0");

/** UTC midnight of the day containing `ms`. */
function dayStart(ms: number): number {
  return Math.floor(ms / DAY) * DAY;
}

/** `YYYY-MM-DD` of an Epoch_Ms in UTC (independent of the census `utcDateString`). */
export function ymd(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** The 14-digit CDX timestamp (`yyyyMMddhhmmss`, UTC) of an Epoch_Ms. */
export function cdxTimestamp(ms: number): string {
  const d = new Date(ms);
  return (
    `${pad(d.getUTCFullYear(), 4)}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`
  );
}

/**
 * Formats `ms` as an ISO 8601 date-time written at `offsetMinutes` east of UTC.
 * `fractionDigits` 0–3 (default 0) writes that many digits of the millisecond part (truncated);
 * `zone` picks the designator: `"Z"` (only meaningful at offset 0), `"colon"` (`±hh:mm`) or
 * `"compact"` (`±hhmm`). Independent of the census `isoUtc`/`parseIsoTimestamp`.
 */
export function formatOffsetIso(
  ms: number,
  offsetMinutes: number,
  opts: { fractionDigits?: number; zone?: "Z" | "colon" | "compact" } = {},
): string {
  const digits = opts.fractionDigits ?? 0;
  const zoneStyle = opts.zone ?? (offsetMinutes === 0 ? "Z" : "colon");
  const local = new Date(ms + offsetMinutes * 60_000);
  const msPart = pad(((ms % 1000) + 1000) % 1000, 3);
  const fraction = digits > 0 ? `.${msPart.slice(0, digits)}` : "";
  const abs = Math.abs(offsetMinutes);
  const sign = offsetMinutes < 0 ? "-" : "+";
  const zone =
    zoneStyle === "Z"
      ? "Z"
      : zoneStyle === "colon"
        ? `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
        : `${sign}${pad(Math.floor(abs / 60))}${pad(abs % 60)}`;
  return (
    `${pad(local.getUTCFullYear(), 4)}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}` +
    `T${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}` +
    `${fraction}${zone}`
  );
}

/** Escapes `&`, `<`, `>` and `"` for HTML text. */
function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// ---------------------------------------------------------------------------------------------
// Providers, tokens, ids and URLs
// ---------------------------------------------------------------------------------------------

/** Any Provider. */
export const arbProvider: fc.Arbitrary<Provider> = fc.constantFrom(...PROVIDERS);

const TOKEN_FIRST = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const TOKEN_REST = `${TOKEN_FIRST}._-`;

/** A valid Board_Token (`^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$`): realistic slugs or random ones. */
export const arbToken: fc.Arbitrary<string> = fc.oneof(
  { weight: 2, arbitrary: fc.constantFrom("airbnb", "palantir", "openai", "acme", "Acme", "volta-labs", "a.b_c", "1password") },
  {
    weight: 3,
    arbitrary: fc
      .tuple(
        fc.constantFrom(...TOKEN_FIRST.split("")),
        fc.string({ unit: fc.constantFrom(...TOKEN_REST.split("")), maxLength: 11 }),
      )
      .map(([first, rest]) => first + rest),
  },
);

/** Strings that fail the Board_Token rule. */
const INVALID_TOKENS: readonly string[] = ["", "backer kit!", "-abc", ".x", "_y", "a/b", "x".repeat(101), "ünï", "a b"];

const HEX = "0123456789abcdef";

/** A lower-case canonical UUID (Lever and Ashby posting ids). */
export const arbUuid: fc.Arbitrary<string> = fc
  .tuple(fixedString(HEX, 8), fixedString(HEX, 4), fixedString(HEX, 4), fixedString(HEX, 4), fixedString(HEX, 12))
  .map((parts) => parts.join("-"));

/** A Greenhouse posting id in the JSON-safe integer range, as a decimal string. */
export const arbGreenhouseId: fc.Arbitrary<string> = fc.integer({ min: 1, max: 9_999_999_999 }).map(String);

/** A provider-valid posting id. */
export function arbPostingId(provider: Provider): fc.Arbitrary<string> {
  return provider === "greenhouse" ? arbGreenhouseId : arbUuid;
}

/** The provider API URL for a board (`eu` picks Lever's EU host). */
export function apiUrlFor(provider: Provider, token: string, eu = false): string {
  switch (provider) {
    case "greenhouse":
      return `https://boards-api.greenhouse.io/v1/boards/${token}/jobs?content=true`;
    case "lever":
      return `https://${eu ? "api.eu.lever.co" : "api.lever.co"}/v0/postings/${token}?mode=json`;
    case "ashby":
      return `https://api.ashbyhq.com/posting-api/job-board/${token}?includeCompensation=true`;
  }
}

/** The public page URL of a posting. */
export function postingPageUrl(provider: Provider, token: string, id: string): string {
  switch (provider) {
    case "greenhouse":
      return `https://boards.greenhouse.io/${token}/jobs/${id}`;
    case "lever":
      return `https://jobs.lever.co/${token}/${id}`;
    case "ashby":
      return `https://jobs.ashbyhq.com/${token}/${id}`;
  }
}

// ---------------------------------------------------------------------------------------------
// Times
// ---------------------------------------------------------------------------------------------

/**
 * A Census_Now (integer Epoch_Ms): mostly 2024–2028, with the Ontario in-force instant and its
 * neighbours, UTC midnights (so Layoff_Window edges fall on notice dates) and {@link DEFAULT_NOW}.
 */
export const arbNow: fc.Arbitrary<number> = fc.oneof(
  { weight: 6, arbitrary: msBetween(Date.UTC(2024, 0, 1), Date.UTC(2028, 0, 1)) },
  {
    weight: 2,
    arbitrary: fc.constantFrom(
      WEIGHTS.ontario.inForceFrom - 1,
      WEIGHTS.ontario.inForceFrom,
      WEIGHTS.ontario.inForceFrom + 1,
      DEFAULT_NOW,
    ),
  },
  { weight: 2, arbitrary: fc.integer({ min: Date.UTC(2024, 0, 1) / DAY, max: Date.UTC(2028, 0, 1) / DAY }).map((d) => d * DAY) },
);

/** A Posting_Age in milliseconds: every bucket edge, edge ± 1 ms, or any age in 0–2,000 Days. */
export const arbAgeMs: fc.Arbitrary<number> = fc.oneof(
  {
    weight: 2,
    arbitrary: fc
      .tuple(fc.constantFrom(...AGE_EDGE_DAYS), fc.constantFrom(-1, 0, 1))
      .map(([d, eps]) => Math.max(0, d * DAY + eps)),
  },
  { weight: 1, arbitrary: fc.constantFrom(0.5 * DAY, 30.5 * DAY, 90.25 * DAY, 365.999 * DAY) },
  { weight: 4, arbitrary: fc.integer({ min: 0, max: 2000 * DAY }) },
);

/** `firstPublishedAt` relative to `now`: absent, in the future, or `now − age`. */
function arbFirstPublishedAt(now: number): fc.Arbitrary<number | undefined> {
  return fc.oneof(
    { weight: 1, arbitrary: fc.constant(undefined) },
    { weight: 1, arbitrary: fc.integer({ min: 1, max: 400 * DAY }).map((d) => now + d) },
    { weight: 6, arbitrary: arbAgeMs.map((age) => Math.round(now - age)) },
  ).map((t) => (t !== undefined && t > 0 ? t : undefined));
}

/** A valid Offset_DateTime string with the instant it denotes (Property 7). */
export interface OffsetTimestampSample {
  /** The ISO 8601 text, e.g. `2026-12-03T18:20:03.5+05:30`. */
  text: string;
  /** The UTC instant it denotes. */
  epochMs: number;
  /** The offset written, in minutes east of UTC. */
  offsetMinutes: number;
}

const MIN_TS_SECONDS = 0;
const MAX_TS_SECONDS = Math.floor(Date.UTC(9999, 11, 31, 23, 59, 59) / 1000);

/**
 * A timestamp with whole seconds plus 0–3 fractional digits, years 1970–9999 (as UTC), written
 * at an offset from −14:00 to +14:00 as `Z` (offset zero only), `±hh:mm` or `±hhmm`. The written
 * local time always has a 4-digit year.
 */
export function arbOffsetTimestamp(
  opts: { minMs?: number; maxMs?: number } = {},
): fc.Arbitrary<OffsetTimestampSample> {
  const minS = opts.minMs === undefined ? MIN_TS_SECONDS : Math.ceil(opts.minMs / 1000);
  const maxS = opts.maxMs === undefined ? MAX_TS_SECONDS : Math.floor(opts.maxMs / 1000) - 1;
  return fc
    .record({
      seconds: fc.integer({ min: minS, max: maxS }),
      digits: fc.integer({ min: 0, max: 3 }),
      fraction: fc.integer({ min: 0, max: 999 }),
      offset: fc.oneof(fc.constant(0), fc.integer({ min: -840, max: 840 })),
      zone: fc.constantFrom<"Z" | "colon" | "compact">("Z", "colon", "compact"),
    })
    .map(({ seconds, digits, fraction, offset, zone }) => {
      const step = 10 ** (3 - digits);
      const epochMs = seconds * 1000 + (digits === 0 ? 0 : Math.floor(fraction / step) * step);
      const style = offset === 0 ? zone : zone === "Z" ? "colon" : zone;
      const text = formatOffsetIso(epochMs, offset, { fractionDigits: digits, zone: style });
      return { text, epochMs, offsetMinutes: offset };
    })
    .filter((s) => /^\d{4}-/.test(s.text));
}

/** Timestamps that lack a zone designator or name an impossible date or time (Property 7). */
export const arbInvalidTimestamp: fc.Arbitrary<string> = fc.oneof(
  // A valid timestamp with its zone removed.
  arbOffsetTimestamp().map((s) => s.text.replace(/(Z|[+-]\d{2}:?\d{2})$/, "")),
  // Day 31 of a 30-day month, Feb 30, and Feb 29 of a non-leap year.
  fc
    .tuple(fc.integer({ min: 1970, max: 9999 }), fc.constantFrom("04-31", "06-31", "09-31", "11-31", "02-30"))
    .map(([y, md]) => `${pad(y, 4)}-${md}T12:00:00Z`),
  fc
    .integer({ min: 1970, max: 9999 })
    .filter((y) => !((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0))
    .map((y) => `${pad(y, 4)}-02-29T00:00:00+00:00`),
  fc.constantFrom(
    "2026-12-03T18:11:12",
    "2026-12-03T18:11:12.123",
    "2026-13-03T18:11:12+00:00",
    "2026-00-10T00:00:00Z",
    "2026-12-00T00:00:00Z",
    "2026-12-03T24:00:00Z",
    "2026-12-03T23:60:00Z",
    "2026-12-03T23:59:60Z",
    "2026-12-03T18:11Z",
    "2026-12-03",
    "2026-12-03 18:11:12Z",
    "2026-12-03T18:11:12+24:00",
    "2026-12-03T18:11:12+05:60",
    "2026-12-03T18:11:12z",
    "",
    "yesterday",
  ),
);

// ---------------------------------------------------------------------------------------------
// Untrusted text
// ---------------------------------------------------------------------------------------------

// Banned_Terms and longer forms, written with \u escapes so this file holds no literal term
// (the same convention as src/pure/voice.ts).
const BANNED_FRAGMENTS: readonly string[] = [
  "f\u0061ke",
  "F\u0061ke listing",
  "SC\u0061M",
  "sc\u0061mmers",
  "Fr\u0061ud Analyst",
  "fr\u0061udulent",
  "ill\u0065gal",
  "Unl\u0061wful",
  "viol\u0061tes",
  "VIOL\u0061TION",
  "non-compli\u0061nt",
  "li\u0061r",
  "LYIN\u0047",
];

/** Span delimiters, line breaks and bidirectional controls. */
const CONTROL_FRAGMENTS: readonly string[] = ["\u27E6", "\u27E7", "\n", "\r\n", "\r", "\u202E", "\u200F", "\u2067", "\u2069"];

/**
 * Strings built from Banned_Terms in mixed case, span delimiters (`⟦`, `⟧`), newlines, RTL
 * marks and random text, joined with or without spaces.
 */
export const arbUntrustedText: fc.Arbitrary<string> = fc
  .array(
    fc.oneof(
      { weight: 3, arbitrary: fc.mixedCase(fc.constantFrom(...BANNED_FRAGMENTS)) },
      { weight: 2, arbitrary: fc.constantFrom(...CONTROL_FRAGMENTS) },
      { weight: 2, arbitrary: fc.string({ maxLength: 12 }) },
      { weight: 1, arbitrary: fc.string({ unit: "grapheme", maxLength: 6 }) },
      { weight: 2, arbitrary: fc.constantFrom("Acme", "Senior Engineer", "https://example.com/x", "\"quoted\"") },
    ),
    { minLength: 1, maxLength: 8 },
  )
  .chain((parts) => fc.constantFrom(" ", "").map((sep) => parts.join(sep)));

// ---------------------------------------------------------------------------------------------
// Company names (Properties 1–4)
// ---------------------------------------------------------------------------------------------

/** Any string at all, with suffix words, punctuation, whitespace and non-ASCII mixed in (Property 1). */
export const arbAnyName: fc.Arbitrary<string> = fc.oneof(
  fc.string({ unit: "grapheme", maxLength: 30 }),
  fc.string({ unit: "binary", maxLength: 30 }),
  fc
    .array(
      fc.oneof(
        fc.constantFrom(...WEIGHTS.companySuffixes),
        fc.constantFrom(...BASE_COMPANIES),
        fc.constantFrom(" ", "  ", "-", " - ", "\t", "\n", "\u00A0", ",", ".", "&", "'", "\u00AE", "\u2122", "\u0301", "\u0130"),
        fc.string({ maxLength: 6 }),
      ),
      { maxLength: 8 },
    )
    .map((parts) => parts.join("")),
);

/**
 * ASCII names made of letters, digits, spaces, hyphens and `WEIGHTS.companySuffixes` words only
 * (Property 2's input space).
 */
export const arbAsciiName: fc.Arbitrary<string> = fc
  .array(
    fc.oneof(
      { weight: 3, arbitrary: fc.string({ unit: fc.constantFrom(..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".split("")), minLength: 1, maxLength: 8 }) },
      { weight: 2, arbitrary: fc.mixedCase(fc.constantFrom(...WEIGHTS.companySuffixes)) },
    ),
    { minLength: 0, maxLength: 5 },
  )
  .chain((words) =>
    fc
      .array(fc.constantFrom(" ", "  ", "-", " - ", "--"), { minLength: words.length, maxLength: words.length })
      .map((seps) => words.map((w, i) => (i === 0 ? w : (seps[i] ?? " ") + w)).join("")),
  );

/** True when NFKD of `c` holds no letter, digit, whitespace or hyphen (so normalization removes it). */
function isRemovablePunctuation(c: string): boolean {
  return c.length > 0 && !/[\p{L}\p{N}\s-]/u.test(c.normalize("NFKD"));
}

/**
 * A character outside `[\p{L}\p{N}\s-]` that stays outside that class after NFKD (Property 3).
 *
 * Characters such as `™` (NFKD "TM") or `①` (NFKD "1") are excluded: normalization decomposes
 * them into letters or digits before removing punctuation, so inserting them changes the result.
 */
export const arbPunctuationChar: fc.Arbitrary<string> = fc
  .oneof(
    { weight: 3, arbitrary: fc.constantFrom("&", ".", ",", "'", "\"", "(", ")", "!", "\u00AE", "?", "/", "+", "@", "#", ":", ";", "\u2019", "\u00B7", "*") },
    { weight: 1, arbitrary: fc.string({ unit: "grapheme", minLength: 1, maxLength: 1 }) },
  )
  .filter(isRemovablePunctuation);

/** `s` with 1–5 {@link arbPunctuationChar} characters inserted at random positions (Property 3). */
export function arbPunctuationInsertion(s: string): fc.Arbitrary<string> {
  const chars = Array.from(s);
  return fc
    .array(fc.tuple(fc.integer({ min: 0, max: chars.length }), arbPunctuationChar), { minLength: 1, maxLength: 5 })
    .map((inserts) => {
      const out = [...chars];
      // Insert from the highest position down so earlier positions stay valid.
      for (const [pos, c] of [...inserts].sort((a, b) => b[0] - a[0])) out.splice(pos, 0, c);
      return out.join("");
    });
}

/** One appended `WEIGHTS.companySuffixes` word, written as it might appear on a notice. */
const arbSuffixTail: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom(...WEIGHTS.companySuffixes),
    fc.constantFrom<"plain" | "comma" | "dot" | "commaUpperDot">("plain", "comma", "dot", "commaUpperDot"),
  )
  .map(([word, style]) => {
    switch (style) {
      case "plain":
        return ` ${word}`;
      case "comma":
        return `, ${word}`;
      case "dot":
        return ` ${word}.`;
      case "commaUpperDot":
        return `, ${word.toUpperCase()}.`;
    }
  });

/**
 * A variant of `base` that should normalize like it: case changes, 0–2 appended suffix words
 * from `WEIGHTS.companySuffixes` only, and punctuation insertions.
 */
export function arbNameVariant(base: string): fc.Arbitrary<string> {
  return fc
    .tuple(fc.mixedCase(fc.constant(base)), fc.array(arbSuffixTail, { maxLength: 2 }), fc.boolean())
    .chain(([cased, tails, punctuate]) => {
      const name = cased + tails.join("");
      return punctuate ? arbPunctuationInsertion(name) : fc.constant(name);
    });
}

/** `base` plus a non-suffix word (`labs`, `lab`, `technology`, `technologies`): must not match. */
export function arbNearMissName(base: string): fc.Arbitrary<string> {
  return fc
    .tuple(fc.mixedCase(fc.constant(base)), fc.constantFrom(...NEAR_MISS_TAILS))
    .map(([cased, tail]) => cased + tail);
}

/** Short names, generic words and their variants: never Matchable_Names. */
const arbUnmatchableName: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(...GENERIC_NAMES),
  fc.constantFrom("AI", "Q", "IBM", "Box", "A&B", "", "   ", "Labs, Inc."),
  fc.mixedCase(fc.constantFrom("data", "labs", "technologies")),
);

// ---------------------------------------------------------------------------------------------
// Layoff notices (Properties 4, 20)
// ---------------------------------------------------------------------------------------------

/**
 * A UTC-midnight notice date around `now`: the Layoff_Window edges (`now`'s day, −179, −180,
 * −181 Days, +1 Day) or any day from 1,500 Days before to 30 Days after.
 */
function arbNoticeDate(now: number): fc.Arbitrary<number> {
  const start = dayStart(now);
  const windowDays = WEIGHTS.layoffs.windowDays;
  return fc
    .oneof(
      { weight: 2, arbitrary: fc.constantFrom(0, -1, -(windowDays - 1), -windowDays, -(windowDays + 1), 1) },
      { weight: 3, arbitrary: fc.integer({ min: -1500, max: 30 }) },
    )
    .map((d) => start + d * DAY);
}

/** Options for {@link arbNoticeSet}. */
export interface NoticeSetOptions {
  /** Company names the employer names are derived from. Default {@link BASE_COMPANIES}. */
  companies?: readonly string[];
  /** The time notice dates are generated around. Default: a fresh {@link arbNow} draw. */
  now?: number;
  minLength?: number;
  maxLength?: number;
}

/** One employer name derived from `companies`: exact, variant, near-miss, unrelated or unmatchable. */
function arbEmployer(companies: readonly string[]): fc.Arbitrary<string> {
  const pool = companies.filter((c) => c.trim().length > 0);
  const bases = pool.length > 0 ? pool : BASE_COMPANIES;
  const base = fc.constantFrom(...bases);
  return fc.oneof(
    { weight: 2, arbitrary: base },
    { weight: 4, arbitrary: base.chain(arbNameVariant) },
    { weight: 2, arbitrary: base.chain(arbNearMissName) },
    { weight: 1, arbitrary: fc.constantFrom(...UNRELATED_EMPLOYERS) },
    { weight: 1, arbitrary: arbUnmatchableName },
  );
}

/** One citable LayoffNotice (as `toLayoffNotices` would produce) around `now`. */
function arbNotice(companies: readonly string[], now: number): fc.Arbitrary<LayoffNotice> {
  return fc
    .record({
      employer: arbEmployer(companies).filter((e) => e.length > 0),
      noticeDate: arbNoticeDate(now),
      sourceUrl: fc.constantFrom(...WARN_SOURCE_URLS),
      retrievedAt: msBetween(now - 30 * DAY, now),
      location: maybe(fc.constantFrom("Peoria", "San Jose", "Seattle", "New York")),
      affectedCount: maybe(fc.integer({ min: 0, max: 5000 })),
      state: maybe(fc.constantFrom(...WARN_STATES)),
    })
    .map((n) => stripUndefined(n) as LayoffNotice);
}

/**
 * LayoffNotices whose employer names come from board company names (suffix, case and
 * punctuation changes using `WEIGHTS.companySuffixes` only), plus unrelated names, unmatchable
 * short or generic names, and near-misses adding labs/lab/technology/technologies (which must
 * not match). Dates are UTC midnights clustered on the Layoff_Window edges, and several notices
 * share a date so the `sourceUrl` tie-break matters.
 */
export function arbNoticeSet(opts: NoticeSetOptions = {}): fc.Arbitrary<LayoffNotice[]> {
  const companies = opts.companies ?? BASE_COMPANIES;
  const now = opts.now === undefined ? arbNow : fc.constant(opts.now);
  return now.chain((t) =>
    fc.array(arbNotice(companies, t), { minLength: opts.minLength ?? 0, maxLength: opts.maxLength ?? 30 }),
  );
}

/** A company name to look up, with notices built around it (Property 4). */
export interface CompanyWithNotices {
  company: string;
  notices: LayoffNotice[];
  now: number;
}

/**
 * A lookup name (a base company, a variant of it, an unmatchable or random name) with a notice
 * set derived from the same base.
 */
export const arbCompanyWithNotices: fc.Arbitrary<CompanyWithNotices> = fc
  .tuple(fc.constantFrom(...BASE_COMPANIES), arbNow)
  .chain(([base, now]) =>
    fc.record({
      company: fc.oneof(
        { weight: 3, arbitrary: fc.constant(base) },
        { weight: 3, arbitrary: arbNameVariant(base) },
        { weight: 1, arbitrary: arbNearMissName(base) },
        { weight: 1, arbitrary: arbUnmatchableName },
        { weight: 1, arbitrary: fc.string({ maxLength: 12 }) },
      ),
      notices: arbNoticeSet({ companies: [base], now, maxLength: 20 }),
      now: fc.constant(now),
    }),
  );

/** A `noticeDate` probe for `inLayoffWindow` at `now`: both edges ± 1 ms, non-finite and random. */
export function arbWindowProbe(now: number): fc.Arbitrary<number> {
  const edge = now - WEIGHTS.layoffs.windowDays * DAY;
  return fc.oneof(
    fc.constantFrom(now, now - 1, now + 1, edge, edge - 1, edge + 1, NaN, Infinity, -Infinity),
    msBetween(now - 400 * DAY, now + 30 * DAY),
  );
}

// ---------------------------------------------------------------------------------------------
// WARN JSON (Property 5) and WARN file text (census input)
// ---------------------------------------------------------------------------------------------

/** A field value: a valid one most of the time, else any of `invalid`. Absent when `undefined`. */
function field(valid: fc.Arbitrary<unknown>, invalid: fc.Arbitrary<unknown>): fc.Arbitrary<unknown> {
  return fc.oneof(
    { weight: 6, arbitrary: valid },
    { weight: 2, arbitrary: invalid },
    { weight: 1, arbitrary: fc.constant(undefined) },
  );
}

const arbValidIsoTime: fc.Arbitrary<string> = arbOffsetTimestamp({
  minMs: Date.UTC(2024, 0, 1),
  maxMs: Date.UTC(2028, 0, 1),
}).map((s) => s.text);

/** One raw WARN record with arbitrary, often invalid, field values (or a non-object). */
const arbRawWarnRecord: fc.Arbitrary<unknown> = fc.oneof(
  {
    weight: 9,
    arbitrary: fc
      .record({
        company: field(
          fc.oneof(fc.constantFrom(...BASE_COMPANIES, ...UNRELATED_EMPLOYERS), arbNameVariant("Acme")),
          fc.constantFrom(null, "", "   ", 42, true, ["Acme"]),
        ),
        state: field(fc.constantFrom(...WARN_STATES), fc.constantFrom(null, "ca", "California", "C", 6, "")),
        noticeDate: field(
          msBetween(Date.UTC(2000, 0, 1), Date.UTC(2030, 0, 1)).map(ymd),
          fc.constantFrom(null, "2025-02-30", "2025-13-01", "2025/07/03", "20250703", "2025-7-3", 20250703, "2025-07-03T00:00:00Z", ""),
        ),
        effectiveDate: field(fc.constantFrom("2025-09-06", "2026-01-31"), fc.constantFrom(null, "soon", 5)),
        employees: field(fc.integer({ min: 0, max: 10_000 }), fc.constantFrom(null, -1, 1.5, "61", NaN, Number.MAX_SAFE_INTEGER + 2)),
        city: field(fc.constantFrom("Peoria", "Homewood", "San Jose"), fc.constantFrom(null, "", 7, ["x"])),
        sourceUrl: field(
          fc.constantFrom(...WARN_SOURCE_URLS),
          fc.constantFrom(null, "http://edd.ca.gov/warn", "edd.ca.gov/warn", "not a url", "ftp://x/y", "javascript:alert(1)", ""),
        ),
        retrievedAt: field(
          arbValidIsoTime,
          fc.constantFrom(null, "2026-12-03T18:18:08", "2026-12-03", "yesterday", 1_764_786_000_000, ""),
        ),
        extra: field(fc.jsonValue({ maxDepth: 1 }), fc.constant(null)),
      })
      .map((r) => stripUndefined(r)),
  },
  { weight: 1, arbitrary: fc.constantFrom(null, "notice", 3, [], [1, 2]) },
);

/** A WARN-shaped JSON value `{ meta?, notices: [...] }` with arbitrary field values (Property 5). */
export const arbWarnJson: fc.Arbitrary<{ meta?: unknown; notices: unknown[] }> = fc
  .record({
    meta: fc.oneof(
      {
        weight: 6,
        arbitrary: fc
          .record({
            states: field(fc.array(fc.constantFrom(...WARN_STATES, "ca", "California", 3, null), { maxLength: 8 }), fc.constantFrom(null, "CA", 5)),
            count: field(fc.nat(10_000), fc.constant(null)),
            from: field(fc.constant("2024-01-01"), fc.constant(null)),
            retrievedAt: field(arbValidIsoTime, fc.constantFrom(null, "2026-12-03T18:18:08", "2026", 7)),
            tool: field(fc.constant("warn-scraper (Big Local News, https://github.com/biglocalnews/warn-scraper)"), fc.constant(null)),
          })
          .map((m) => stripUndefined(m)),
      },
      { weight: 1, arbitrary: fc.constantFrom(null, "meta", 3, []) },
      { weight: 1, arbitrary: fc.constant(undefined) },
    ),
    notices: fc.array(arbRawWarnRecord, { maxLength: 30 }),
  })
  .map((v) => stripUndefined(v));

/** The raw WARN record (`warn_notices.json` shape) for a LayoffNotice. */
export function warnRecordOf(n: LayoffNotice): Record<string, unknown> {
  return {
    company: n.employer,
    state: n.state ?? null,
    noticeDate: ymd(n.noticeDate),
    effectiveDate: null,
    employees: n.affectedCount ?? null,
    city: n.location ?? null,
    sourceUrl: n.sourceUrl,
    retrievedAt: new Date(n.retrievedAt).toISOString(),
  };
}

/** States listed in a WARN file's meta: the valid codes in any order (Property 22). */
export const arbWarnStates: fc.Arbitrary<string[]> = fc.shuffledSubarray([...WARN_STATES]);

// ---------------------------------------------------------------------------------------------
// Locations and descriptions (Properties 17–19, 21)
// ---------------------------------------------------------------------------------------------

/** Tails that keep an Ontario marker an Ontario_Location. */
const ONTARIO_TAILS: readonly string[] = ["", ", Canada", ", ON", ", ON, Canada", " (Hybrid)", " - Remote"];

/**
 * A location that core's `ontario` Signal treats as an Ontario_Location: an Ontario marker (any
 * case) with a harmless tail, or a marker followed by an `ON` token and a `", XX"` US state form.
 */
export const arbOntarioLocation: fc.Arbitrary<string> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc
      .tuple(fc.mixedCase(fc.constantFrom(...WEIGHTS.ontario.markersOntario)), fc.constantFrom(...ONTARIO_TAILS))
      .map(([marker, tail]) => marker + tail),
  },
  {
    weight: 1,
    arbitrary: fc
      .tuple(fc.constantFrom(...WEIGHTS.ontario.markersOntario), fc.constantFrom("Buffalo, NY", "Detroit, MI", "Seattle, WA"))
      .map(([marker, us]) => `${marker}, ON / ${us}`),
  },
);

/**
 * A location that is not an Ontario_Location: no Ontario marker ("London" alone, US state forms,
 * other countries, free text without letters), an Ontario marker with a non-Ontario marker, or
 * an Ontario marker with a `", XX"` US state code and no `ON` token.
 */
export const arbNonOntarioLocation: fc.Arbitrary<string> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.constantFrom(
      "London",
      "London, United Kingdom",
      "London, England",
      "San Francisco, CA",
      "New York, NY",
      "Austin, TX",
      "Berlin, Germany",
      "Remote",
      "Remote - US",
      "Toronto, USA",
      "Toronto, ON, USA",
      "Hamilton, New Zealand",
      "Markham, Ontario, US",
      "Kitchener, UK",
      "Ontario, California",
      "Ontario, CA",
      "Waterloo, IA",
      "Ottawa, KS",
    ),
  },
  { weight: 1, arbitrary: fc.string({ unit: fc.constantFrom(..."0123456789 #/".split("")), minLength: 1, maxLength: 10 }) },
);

/** Plain words that form none of the evergreen or vacancy phrases. */
const DESCRIPTION_WORDS: readonly string[] = [
  "build",
  "ship",
  "team",
  "product",
  "customers",
  "growth",
  "design",
  "platform",
  "engineering",
  "support",
  "mentor",
  "roadmap",
];

/** HTML fragments as they appear in descriptions. */
const HTML_FRAGMENTS: readonly string[] = ["<p>", "</p>", "<br/>", "<strong>role</strong>", "&amp;", "<li>", "</li>"];

/** Descriptions that are empty as Normalized_Text: empty, whitespace or tags only. */
const EMPTY_DESCRIPTIONS: readonly string[] = ["", "   ", "\n\t ", "<p></p>", "<div><br/></div>", "<p> </p>"];

/** `phrase` in mixed case with each space replaced by a whitespace run. */
export function arbPhraseVariant(phrase: string): fc.Arbitrary<string> {
  const words = phrase.split(" ");
  return fc
    .tuple(
      fc.mixedCase(fc.constant(phrase)),
      fc.array(fc.constantFrom(" ", "  ", "\n", " \t "), { minLength: words.length - 1, maxLength: words.length - 1 }),
    )
    .map(([cased, seps]) =>
      cased
        .split(" ")
        .map((w, i) => (i === 0 ? w : (seps[i - 1] ?? " ") + w))
        .join(""),
    );
}

/** Every Vacancy_Statement phrase core looks for, plus its canonical sentence. */
const VACANCY_PHRASES: readonly string[] = [
  ...WEIGHTS.affirmativeVacancyPhrases,
  ...WEIGHTS.negativeVacancyPhrases,
  WEIGHTS.canonicalVacancySentence,
];

interface DescriptionSample {
  text: string;
  nonEmpty: boolean;
  evergreen: string[];
  vacancy: string[];
}

type Fragment = { kind: "word" | "html"; text: string } | { kind: "evergreen" | "vacancy"; phrase: string; text: string };

const arbFragment: fc.Arbitrary<Fragment> = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom(...DESCRIPTION_WORDS).map((text): Fragment => ({ kind: "word", text })) },
  {
    weight: 2,
    arbitrary: fc
      .constantFrom(...WEIGHTS.evergreen.phrases)
      .chain((phrase) => arbPhraseVariant(phrase).map((text): Fragment => ({ kind: "evergreen", phrase, text }))),
  },
  {
    weight: 1,
    arbitrary: fc
      .constantFrom(...VACANCY_PHRASES)
      .chain((phrase) => arbPhraseVariant(phrase).map((text): Fragment => ({ kind: "vacancy", phrase, text }))),
  },
  { weight: 1, arbitrary: fc.constantFrom(...HTML_FRAGMENTS).map((text): Fragment => ({ kind: "html", text })) },
);

/** A description: empty-as-Normalized_Text, or words with evergreen/vacancy phrases and HTML. */
const arbDescription: fc.Arbitrary<DescriptionSample> = fc.oneof(
  {
    weight: 1,
    arbitrary: fc
      .constantFrom(...EMPTY_DESCRIPTIONS)
      .map((text): DescriptionSample => ({ text, nonEmpty: false, evergreen: [], vacancy: [] })),
  },
  {
    weight: 5,
    arbitrary: fc
      .tuple(fc.constantFrom(...DESCRIPTION_WORDS), fc.array(arbFragment, { maxLength: 8 }))
      .map(([first, rest]): DescriptionSample => {
        const evergreen = new Set<string>();
        const vacancy = new Set<string>();
        for (const f of rest) {
          if (f.kind === "evergreen") evergreen.add(f.phrase);
          if (f.kind === "vacancy") vacancy.add(f.phrase);
        }
        return {
          text: [first, ...rest.map((f) => f.text)].join(" "),
          nonEmpty: true,
          evergreen: [...evergreen],
          vacancy: [...vacancy],
        };
      }),
  },
);

const BASE_TITLES: readonly string[] = [
  "Software Engineer",
  "Account Executive",
  "Data Scientist",
  "Product Designer",
  "Support Specialist",
  "Engineering Manager, Platform",
];

/** A title, sometimes with an evergreen or vacancy phrase, sometimes untrusted text. */
const arbTitle: fc.Arbitrary<{ text: string; evergreen: string[]; vacancy: string[] }> = fc.oneof(
  { weight: 6, arbitrary: fc.constantFrom(...BASE_TITLES).map((text) => ({ text, evergreen: [], vacancy: [] })) },
  {
    weight: 1,
    arbitrary: fc
      .tuple(fc.constantFrom(...BASE_TITLES), fc.constantFrom(...WEIGHTS.evergreen.phrases))
      .chain(([t, p]) => arbPhraseVariant(p).map((v) => ({ text: `${t} - ${v}`, evergreen: [p], vacancy: [] }))),
  },
  {
    weight: 1,
    arbitrary: fc
      .tuple(fc.constantFrom(...BASE_TITLES), fc.constantFrom(...WEIGHTS.affirmativeVacancyPhrases))
      .map(([t, p]) => ({ text: `${t} (${p})`, evergreen: [], vacancy: [p] })),
  },
  { weight: 1, arbitrary: arbUntrustedText.map((text) => ({ text, evergreen: [], vacancy: [] })) },
);

// ---------------------------------------------------------------------------------------------
// Postings (Properties 17–19, 21)
// ---------------------------------------------------------------------------------------------

/** Options for {@link arbPosting} and {@link arbPostingSample}. */
export interface PostingOptions {
  /** The time ages are measured from. Default {@link DEFAULT_NOW}. */
  now?: number;
  /** The Board_Token. Default `"acme"`. */
  board?: string;
  /** The board's API URL. Default {@link apiUrlFor}. */
  sourceUrl?: string;
  /** The board's retrieval time. Default `now`. */
  retrievedAt?: number;
}

/** What the generator built into a posting, for properties that compare against it. */
export interface PostingLabels {
  /** At least one location was built as an Ontario_Location. */
  ontarioLocation: boolean;
  /** The description was built non-empty as Normalized_Text. */
  descriptionNonEmpty: boolean;
  /** Evergreen phrases inserted into the title or description. */
  evergreenPhrases: string[];
  /** Vacancy phrases inserted into the title or description. */
  vacancyPhrases: string[];
}

/** A generated posting with its {@link PostingLabels}. */
export interface PostingSample {
  posting: Posting;
  labels: PostingLabels;
}

/** Shared requisition ids, so requisition clone groups form on a board. */
const SHARED_REQUISITIONS: readonly string[] = ["3590031", "3596039", "3618237"];

const arbLocations: fc.Arbitrary<{ locations: string[]; ontario: boolean }> = fc
  .array(
    fc.oneof(
      { weight: 1, arbitrary: arbOntarioLocation.map((l) => ({ l, on: true })) },
      { weight: 2, arbitrary: arbNonOntarioLocation.map((l) => ({ l, on: false })) },
    ),
    { maxLength: 3 },
  )
  .map((items) => {
    // Locations are de-duplicated, as the adapters do.
    const seen = new Map<string, boolean>();
    for (const { l, on } of items) if (!seen.has(l)) seen.set(l, on);
    return { locations: [...seen.keys()], ontario: [...seen.values()].some(Boolean) };
  });

const arbPayRange: fc.Arbitrary<PayRange> = fc
  .tuple(fc.integer({ min: 30_000, max: 300_000 }), fc.integer({ min: 0, max: 200_000 }), fc.constantFrom("USD", "CAD", "EUR"))
  .map(([min, extra, currency]) => ({ min, max: min + extra, currency }));

/**
 * A core `Posting` for `provider` with its labels:
 * - `firstPublishedAt` absent, in the future, or 0–2,000 Days before `now` with every age-bucket
 *   edge (and edge ± 1 ms) weighted in;
 * - `isListed` true, false or absent (absent is most common outside Ashby, as in real feeds);
 * - 0–3 locations from Ontario markers, US state forms, other countries and free text;
 * - descriptions that are empty, tag-only, or words with evergreen phrases, vacancy phrases and
 *   HTML fragments in mixed case and spacing;
 * - Greenhouse requisition ids drawn from a small shared pool, so requisition clone groups form.
 */
export function arbPostingSample(provider: Provider, opts: PostingOptions = {}): fc.Arbitrary<PostingSample> {
  const now = opts.now ?? DEFAULT_NOW;
  const board = opts.board ?? "acme";
  const sourceUrl = opts.sourceUrl ?? apiUrlFor(provider, board);
  const retrievedAt = opts.retrievedAt ?? now;
  const listedArb: fc.Arbitrary<boolean | undefined> =
    provider === "ashby"
      ? fc.constantFrom(true, true, false, undefined)
      : fc.oneof({ weight: 8, arbitrary: fc.constant(undefined) }, { weight: 1, arbitrary: fc.boolean() });
  return fc
    .record({
      id: arbPostingId(provider),
      requisitionId:
        provider === "greenhouse"
          ? fc.oneof(
              { weight: 2, arbitrary: fc.constant(undefined) },
              { weight: 2, arbitrary: fc.constantFrom(...SHARED_REQUISITIONS) },
              { weight: 1, arbitrary: fc.integer({ min: 1, max: 9_999_999 }).map(String) },
            )
          : fc.constant(undefined),
      title: arbTitle,
      where: arbLocations,
      firstPublishedAt: arbFirstPublishedAt(now),
      updatedAgo: maybe(fc.integer({ min: 0, max: 120 * DAY })),
      description: arbDescription,
      payRange: provider === "ashby" ? maybe(arbPayRange) : fc.constant(undefined),
      isListed: listedArb,
    })
    .map((r): PostingSample => {
      const updatedAt =
        provider === "greenhouse" && r.updatedAgo !== undefined && now - r.updatedAgo > 0 ? now - r.updatedAgo : undefined;
      const posting = stripUndefined<Posting>({
        provider,
        board,
        id: r.id,
        requisitionId: r.requisitionId,
        title: r.title.text,
        locations: r.where.locations,
        url: postingPageUrl(provider, board, r.id),
        firstPublishedAt: r.firstPublishedAt,
        updatedAt,
        descriptionText: r.description.text,
        payRange: r.payRange,
        isListed: r.isListed,
        sourceUrl,
        retrievedAt,
      });
      return {
        posting,
        labels: {
          ontarioLocation: r.where.ontario,
          descriptionNonEmpty: r.description.nonEmpty,
          evergreenPhrases: [...new Set([...r.title.evergreen, ...r.description.evergreen])],
          vacancyPhrases: [...new Set([...r.title.vacancy, ...r.description.vacancy])],
        },
      };
    });
}

/** A core `Posting` for `provider` (see {@link arbPostingSample}). */
export function arbPosting(provider: Provider, opts: PostingOptions = {}): fc.Arbitrary<Posting> {
  return arbPostingSample(provider, opts).map((s) => s.posting);
}

// ---------------------------------------------------------------------------------------------
// Boards (Properties 11–19)
// ---------------------------------------------------------------------------------------------

/** Options for {@link arbBoard}. */
export interface BoardOptions {
  /** Fix the provider. Default: any. */
  provider?: Provider;
  /** Fix the Board_Token. Default: {@link arbToken}. */
  board?: string;
  /** The time ages are measured from. Default {@link DEFAULT_NOW}. */
  now?: number;
  /** Fewest postings. Default 0. */
  minPostings?: number;
  /** Most postings. Default 40. */
  maxPostings?: number;
}

/** Board shapes: ordinary, empty, no Dated_Posting, or only unlisted postings. */
type BoardMode = "normal" | "empty" | "undated" | "unlisted";

/** Copies title and description from posting `from` to posting `to` (indices mod length). */
function applyContentClones(postings: Posting[], clones: readonly (readonly [number, number])[]): Posting[] {
  const out = [...postings];
  const n = out.length;
  if (n < 2) return out;
  for (const [a, b] of clones) {
    const from = out[a % n] as Posting;
    const i = b % n;
    out[i] = { ...(out[i] as Posting), title: from.title, descriptionText: from.descriptionText };
  }
  return out;
}

/**
 * A core `Board` of 0–40 postings with an `https:` source and unique posting ids. Mixed in:
 * empty boards, boards with no Dated_Posting, boards with only unlisted postings, duplicated
 * title + description pairs and shared requisition ids (so clone groups form), Lever EU source
 * URLs and a Greenhouse `companyName` that may be absent.
 */
export function arbBoard(opts: BoardOptions = {}): fc.Arbitrary<Board> {
  const now = opts.now ?? DEFAULT_NOW;
  const providerArb = opts.provider === undefined ? arbProvider : fc.constant(opts.provider);
  const tokenArb = opts.board === undefined ? arbToken : fc.constant(opts.board);
  const minPostings = opts.minPostings ?? 0;
  const maxPostings = Math.max(minPostings, opts.maxPostings ?? 40);
  const modeArb: fc.Arbitrary<BoardMode> =
    minPostings > 0
      ? fc.constantFrom<BoardMode>("normal", "normal", "normal", "undated", "unlisted")
      : fc.oneof(
          { weight: 6, arbitrary: fc.constant<BoardMode>("normal") },
          { weight: 1, arbitrary: fc.constantFrom<BoardMode>("empty", "undated", "unlisted") },
        );
  return fc.tuple(providerArb, tokenArb, modeArb, fc.boolean()).chain(([provider, board, mode, eu]) => {
    const sourceUrl = apiUrlFor(provider, board, provider === "lever" && eu);
    return fc
      .record({
        retrievedAgo: fc.integer({ min: 0, max: 6 * 3_600_000 }),
        samples: fc.uniqueArray(arbPostingSample(provider, { now, board, sourceUrl, retrievedAt: now }), {
          selector: (s) => s.posting.id,
          minLength: mode === "empty" ? 0 : minPostings,
          maxLength: mode === "empty" ? 0 : maxPostings,
        }),
        clones: fc.array(fc.tuple(fc.nat(), fc.nat()), { maxLength: 6 }),
        companyName:
          provider === "greenhouse"
            ? maybe(fc.constantFrom(...BASE_COMPANIES), 4)
            : fc.constant(undefined),
        skippedCount: fc.oneof({ weight: 4, arbitrary: fc.constant(0) }, { weight: 1, arbitrary: fc.integer({ min: 1, max: 3 }) }),
      })
      .map(({ retrievedAgo, samples, clones, companyName, skippedCount }): Board => {
        const retrievedAt = now - retrievedAgo;
        let postings = applyContentClones(
          samples.map((s) => ({ ...s.posting, retrievedAt })),
          clones,
        );
        if (mode === "undated") {
          postings = postings.map((p) => {
            const copy = { ...p };
            delete copy.firstPublishedAt;
            return copy;
          });
        }
        if (mode === "unlisted") postings = postings.map((p) => ({ ...p, isListed: false }));
        return stripUndefined<Board>({
          provider,
          board,
          companyName,
          postings,
          skippedCount,
          sourceUrl,
          retrievedAt,
        });
      });
  });
}

// ---------------------------------------------------------------------------------------------
// Board sets (Properties 11–16, 20)
// ---------------------------------------------------------------------------------------------

/** Structurally a `CensusBoard` from `src/pure/seeds.ts` (design.md "seeds.ts"). */
export interface CensusBoardLike {
  provider: Provider;
  token: string;
  /** The seed `company`, trimmed; may be empty. */
  company: string;
  /** 1-based data-row number in the seeds file. */
  seedRow: number;
  sourceUrl: string;
  retrievedAt: number;
}

/** One included board: its seed entry and its normalized Board. */
export interface BoardSetEntry {
  census: CensusBoardLike;
  board: Board;
}

/** A generated census world: boards, the notices to match them against, and Census_Now. */
export interface BoardSet {
  now: number;
  entries: BoardSetEntry[];
  notices: LayoffNotice[];
}

/** Options for {@link arbBoardSet}. */
export interface BoardSetOptions {
  /** Fix Census_Now. Default: {@link arbNow}. */
  now?: number;
  minBoards?: number;
  maxBoards?: number;
  /** Most postings per board. Default 15. */
  maxPostings?: number;
  /** Require at least one Dated_Posting among the Counted_Postings (Property 16). */
  requireDated?: boolean;
}

/** A seed `company` value: empty, a base name, or a variant of one. */
const arbSeedCompany: fc.Arbitrary<string> = fc.oneof(
  { weight: 1, arbitrary: fc.constant("") },
  { weight: 3, arbitrary: fc.constantFrom(...BASE_COMPANIES) },
  { weight: 1, arbitrary: fc.constantFrom(...BASE_COMPANIES).chain(arbNameVariant).map((s) => s.trim()) },
);

/** True when some Counted_Posting has a known Posting_Age at `now`. */
export function hasDatedPosting(entries: readonly BoardSetEntry[], now: number): boolean {
  return entries.some((e) =>
    e.board.postings.some(
      (p) => p.isListed !== false && p.firstPublishedAt !== undefined && Number.isFinite(p.firstPublishedAt) && p.firstPublishedAt <= now,
    ),
  );
}

/**
 * A set of 1–6 boards with unique `(provider, lower(token))` keys, each with a seed entry, plus
 * notices derived from their company names. Includes zero-posting boards, boards with no Dated
 * Posting, boards with only unlisted postings and empty company names.
 */
export function arbBoardSet(opts: BoardSetOptions = {}): fc.Arbitrary<BoardSet> {
  const nowArb = opts.now === undefined ? arbNow : fc.constant(opts.now);
  const set = nowArb.chain((now) =>
    fc
      .uniqueArray(fc.tuple(arbProvider, arbToken), {
        selector: ([p, t]) => `${p}\u0000${t.toLowerCase()}`,
        minLength: opts.minBoards ?? 1,
        maxLength: opts.maxBoards ?? 6,
      })
      .chain((keys) =>
        fc.tuple(
          ...keys.map(([provider, token], i) =>
            fc
              .record({
                company: arbSeedCompany,
                board: arbBoard({ provider, board: token, now, maxPostings: opts.maxPostings ?? 15 }),
                probedAgo: fc.integer({ min: 0, max: 3_600_000 }),
              })
              .map(
                ({ company, board, probedAgo }): BoardSetEntry => ({
                  census: {
                    provider,
                    token,
                    company,
                    seedRow: i + 1,
                    sourceUrl: apiUrlFor(provider, token),
                    retrievedAt: now - probedAgo,
                  },
                  board,
                }),
              ),
          ),
        ),
      )
      .chain((entries) =>
        arbNoticeSet({ companies: entries.map((e) => e.census.company), now, maxLength: 20 }).map(
          (notices): BoardSet => ({ now, entries, notices }),
        ),
      ),
  );
  return opts.requireDated === true ? set.filter((s) => hasDatedPosting(s.entries, s.now)) : set;
}

// ---------------------------------------------------------------------------------------------
// CSV (Properties 8, 9) and seeds (Property 6)
// ---------------------------------------------------------------------------------------------

/** One CSV field: commas, quotes, CR, LF, CRLF, empty, formula leaders and non-ASCII. */
export const arbCsvField: fc.Arbitrary<string> = fc.oneof(
  { weight: 3, arbitrary: fc.string({ unit: fc.constantFrom("a", "b", " ", ",", "\"", "\r", "\n", "=", "+", "-", "@", "'", "é", "\u27E6"), maxLength: 10 }) },
  { weight: 2, arbitrary: fc.string({ unit: "grapheme", maxLength: 8 }) },
  { weight: 2, arbitrary: fc.constantFrom("", ",", "\"", "\"\"", "\r", "\n", "\r\n", "=1+1", "+x", "-5", "@a", "'=x", "a,b", "say \"hi\"", "line1\r\nline2") },
);

/**
 * Lists of CSV rows of 1–6 fields. A row holding a single empty field is never produced: RFC
 * 4180 cannot tell it apart from a blank line.
 */
export const arbCsvRows: fc.Arbitrary<string[][]> = fc.array(
  fc.array(arbCsvField, { minLength: 1, maxLength: 6 }).filter((row) => !(row.length === 1 && row[0] === "")),
  { maxLength: 10 },
);

/** Quotes a field iff it contains `,` `"` CR or LF (no formula guard; seeds are input data). */
function quoteField(value: string): string {
  return /[,"\r\n]/.test(value) ? `"${value.replaceAll("\"", "\"\"")}"` : value;
}

/**
 * Seeds_File text: the real header (unless `header: false`) and `rows`, RFC 4180 quoted, LF line
 * ends and a trailing LF. No formula guard is applied, so every value reads back exactly.
 */
export function seedsCsvText(rows: readonly (readonly string[])[], opts: { header?: boolean } = {}): string {
  const lines = opts.header === false ? [] : [SEEDS_HEADER_FIELDS.join(",")];
  for (const row of rows) lines.push(row.map(quoteField).join(","));
  return lines.map((l) => `${l}\n`).join("");
}

/** Hosts that are not the provider's API host, and malformed URLs (seed rule 3 failures). */
function arbInvalidApiUrl(provider: Provider, token: string): fc.Arbitrary<string> {
  const good = apiUrlFor(provider, token);
  const other = apiUrlFor(provider === "greenhouse" ? "ashby" : "greenhouse", token);
  return fc.constantFrom(
    good.replace("https:", "http:"),
    other,
    good.replace("https://", "https://user:pw@"),
    good.replace(/^https:\/\/([^/]+)/, "https://$1:8443"),
    good.replace(/^https:\/\/([^/]+)/, "https://evil.example"),
    "not a url",
    "",
    `https://${token}.greenhouse.io/jobs`,
  );
}

/** A probed_at value: valid with any offset form (2024–2027), or invalid. */
const arbProbedAt: fc.Arbitrary<string> = fc.oneof(
  { weight: 6, arbitrary: arbOffsetTimestamp({ minMs: Date.UTC(2024, 0, 1), maxMs: Date.UTC(2028, 0, 1) }).map((s) => s.text) },
  { weight: 1, arbitrary: arbInvalidTimestamp },
);

/** A seed company cell: names with commas and quotes, formula-like text, empty or random. */
const arbCompanyCell: fc.Arbitrary<string> = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom(...BASE_COMPANIES, "Volta Labs, Inc.", "Quote \"Q\" Co", "=HYPERLINK(1)") },
  { weight: 1, arbitrary: fc.constant("") },
  { weight: 1, arbitrary: fc.string({ maxLength: 15 }) },
);

/** One seed row: 7 fields mostly valid, any field possibly failing its rule. */
const arbSeedRow: fc.Arbitrary<string[]> = fc
  .record({
    provider: fc.oneof(
      { weight: 8, arbitrary: arbProvider.map((p): string => p) },
      { weight: 1, arbitrary: fc.constantFrom("workday", "Greenhouse", "LEVER", "", "ashby ") },
    ),
    token: fc.oneof({ weight: 8, arbitrary: arbToken }, { weight: 1, arbitrary: fc.constantFrom(...INVALID_TOKENS) }),
    eu: fc.boolean(),
    validUrl: fc.oneof({ weight: 8, arbitrary: fc.constant(true) }, { weight: 1, arbitrary: fc.constant(false) }),
    company: arbCompanyCell,
    source: fc.constantFrom("yc", "curated", ""),
    open: fc.oneof(fc.nat(1000).map(String), fc.constantFrom("", "n/a", "-1")),
    probedAt: arbProbedAt,
    shape: fc.oneof(
      { weight: 12, arbitrary: fc.constant<"ok" | "short" | "long">("ok") },
      { weight: 1, arbitrary: fc.constantFrom<"ok" | "short" | "long">("short", "long") },
    ),
  })
  .chain((r) => {
    const provider: Provider = PROVIDERS.includes(r.provider as Provider) ? (r.provider as Provider) : "greenhouse";
    const urlArb = r.validUrl
      ? fc.constant(apiUrlFor(provider, r.token, provider === "lever" && r.eu))
      : arbInvalidApiUrl(provider, r.token);
    return urlArb.map((apiUrl) => {
      const row = [r.company, r.source, r.provider, r.token, r.open, r.probedAt, apiUrl];
      if (r.shape === "short") return row.slice(0, 6);
      if (r.shape === "long") return [...row, "extra"];
      return row;
    });
  });

/**
 * Seed data rows (header excluded) mixing valid rows, invalid providers, tokens, URLs and
 * timestamps, wrong field counts, duplicates that differ only in token case, and equal
 * `company` values on different keys (Property 6). Print with {@link seedsCsvText}.
 */
export function arbSeedRows(opts: { minRows?: number; maxRows?: number } = {}): fc.Arbitrary<string[][]> {
  return fc
    .record({
      rows: fc.array(arbSeedRow, { minLength: opts.minRows ?? 0, maxLength: opts.maxRows ?? 20 }),
      dups: fc.array(fc.tuple(fc.nat(), fc.nat(), fc.boolean()), { maxLength: 4 }),
    })
    .chain(({ rows, dups }) => {
      const out = rows.map((r) => [...r]);
      if (out.length >= 2) {
        for (const [a, b, upper] of dups) {
          const src = out[a % out.length] as string[];
          const dst = out[b % out.length] as string[];
          if (src === dst || src.length < 7 || dst.length < 7) continue;
          const token = src[3] ?? "";
          dst[2] = src[2] ?? "";
          dst[3] = upper ? token.toUpperCase() : token.toLowerCase();
          dst[6] = src[6] ?? "";
        }
      }
      return fc.constant(out);
    });
}

// ---------------------------------------------------------------------------------------------
// Census input sets (Property 10)
// ---------------------------------------------------------------------------------------------

/** The raw job record a provider's API returns for a posting (following the fixtures). */
export function rawJobOf(posting: Posting, companyName?: string): Record<string, unknown> {
  const firstPublished = posting.firstPublishedAt;
  switch (posting.provider) {
    case "greenhouse":
      return {
        absolute_url: posting.url,
        data_compliance: [],
        internal_job_id: posting.requisitionId === undefined ? null : Number(posting.requisitionId),
        location: { name: posting.locations[0] ?? "" },
        metadata: [],
        id: Number(posting.id),
        updated_at: posting.updatedAt === undefined ? null : formatOffsetIso(posting.updatedAt, -300),
        requisition_id: "ONE",
        title: posting.title,
        company_name: companyName ?? null,
        first_published: firstPublished === undefined ? null : formatOffsetIso(firstPublished, -300),
        language: "en",
        application_deadline: null,
        content: escapeHtml(`<p>${escapeHtml(posting.descriptionText)}</p>`),
      };
    case "lever":
      return stripUndefined({
        additionalPlain: "",
        categories: {
          commitment: "Full-time",
          location: posting.locations[0] ?? "",
          team: "Engineering",
          allLocations: posting.locations,
        },
        createdAt: firstPublished,
        descriptionPlain: posting.descriptionText,
        description: `<div>${escapeHtml(posting.descriptionText)}</div>`,
        id: posting.id,
        lists: [],
        text: posting.title,
        hostedUrl: posting.url,
        applyUrl: `${posting.url}/apply`,
      });
    case "ashby":
      return stripUndefined({
        id: posting.id,
        title: posting.title,
        department: "Engineering",
        employmentType: "FullTime",
        location: posting.locations[0] ?? "",
        secondaryLocations: posting.locations.slice(1).map((location) => ({ location })),
        publishedAt: firstPublished === undefined ? undefined : formatOffsetIso(firstPublished, 0, { fractionDigits: 3, zone: "colon" }),
        isListed: posting.isListed,
        jobUrl: posting.url,
        applyUrl: `${posting.url}/application`,
        descriptionHtml: `<p>${escapeHtml(posting.descriptionText)}</p>`,
        descriptionPlain: posting.descriptionText,
      });
  }
}

/** The raw API body for a board in its provider's top-level shape. */
export function rawBodyOf(provider: Provider, postings: readonly Posting[], companyName?: string): unknown {
  const jobs = postings.map((p) => rawJobOf(p, companyName));
  switch (provider) {
    case "greenhouse":
      return { jobs, meta: { total: jobs.length } };
    case "lever":
      return jobs;
    case "ashby":
      return { jobs, apiVersion: "1" };
  }
}

/** How a board's raw file appears in a census input set. */
export type RawState = "ok" | "malformed" | "missing";
/** How a board's raw meta file appears. */
export type MetaState = "valid" | "invalid" | "absent";
/** How the WARN file appears. */
export type WarnState = "valid" | "malformed" | "missing";

/** One board of a generated census input set. */
export interface CensusInputBoard {
  provider: Provider;
  token: string;
  company: string;
  apiUrl: string;
  raw: RawState;
  meta: MetaState;
  /** The postings encoded in the raw file (empty unless `raw` is `"ok"`). */
  postings: Posting[];
}

/** A generated set of census input files (Property 10). */
export interface CensusInput {
  /** Census_Now as Epoch_Ms. */
  now: number;
  /** Census_Now as the `--now` argument (ISO 8601, `Z`). */
  nowIso: string;
  /** Seed data rows, header excluded; `files[CENSUS_PATHS.seeds]` is `seedsCsvText(seedRows)`. */
  seedRows: string[][];
  /** Index of the `open_postings` field in each seed row. */
  openPostingsColumn: 4;
  /** File contents keyed by repository-relative path (see {@link CENSUS_PATHS}). */
  files: Record<string, string>;
  boards: CensusInputBoard[];
  warn: WarnState;
  /** The notices written to the WARN file when `warn` is `"valid"`. */
  notices: LayoffNotice[];
}

/** Text of a raw file that is not usable: not JSON, truncated, or the wrong top-level shape. */
function arbMalformedRaw(provider: Provider): fc.Arbitrary<string> {
  return fc.constantFrom(
    "",
    "{",
    "not json",
    "null",
    "42",
    provider === "lever" ? "{\"postings\":[]}" : "[]",
    provider === "lever" ? "{\"jobs\":[]}" : "{\"jobs\":{}}",
    "{\"jobs\":[{\"id\":1,",
  );
}

/** A raw meta file: valid (`https:` source, ISO time), invalid, or not JSON. */
function metaText(state: MetaState, apiUrl: string, retrievedAt: number, variant: number): string | undefined {
  if (state === "absent") return undefined;
  if (state === "valid") {
    return `${JSON.stringify(
      { sourceUrl: apiUrl, retrievedAt: new Date(retrievedAt).toISOString(), httpStatus: 200, userAgent: USER_AGENT },
      null,
      2,
    )}\n`;
  }
  const invalid = [
    JSON.stringify({ sourceUrl: apiUrl.replace("https:", "http:"), retrievedAt: new Date(retrievedAt).toISOString() }),
    JSON.stringify({ sourceUrl: apiUrl, retrievedAt: "yesterday" }),
    JSON.stringify({ sourceUrl: apiUrl, retrievedAt: null }),
    "not json",
  ];
  return invalid[variant % invalid.length];
}

/**
 * A census input set: a seeds file (one valid row per board plus 0–3 rows that fail a rule),
 * Greenhouse-, Lever- and Ashby-shaped raw files following the fixtures (some malformed or
 * missing), optional valid or invalid meta files, and a WARN file (valid, malformed or missing)
 * whose notices are derived from the seed company names.
 */
export function arbCensusInput(opts: { maxBoards?: number; maxPostings?: number } = {}): fc.Arbitrary<CensusInput> {
  return arbNow.chain((now) =>
    fc
      .record({
        keys: fc.uniqueArray(fc.tuple(arbProvider, arbToken), {
          selector: ([p, t]) => `${p}\u0000${t.toLowerCase()}`,
          minLength: 1,
          maxLength: opts.maxBoards ?? 5,
        }),
        badSeeds: fc.array(arbSeedRow, { maxLength: 3 }),
        warn: fc.oneof(
          { weight: 6, arbitrary: fc.constant<WarnState>("valid") },
          { weight: 1, arbitrary: fc.constantFrom<WarnState>("malformed", "missing") },
        ),
        warnStates: arbWarnStates,
        extraWarnRecords: fc.array(arbRawWarnRecord, { maxLength: 3 }),
      })
      .chain(({ keys, badSeeds, warn, warnStates, extraWarnRecords }) =>
        fc
          .tuple(
            ...keys.map(([provider, token]) =>
              fc.record({
                provider: fc.constant(provider),
                token: fc.constant(token),
                company: arbSeedCompany,
                eu: fc.boolean(),
                raw: fc.oneof(
                  { weight: 8, arbitrary: fc.constant<RawState>("ok") },
                  { weight: 1, arbitrary: fc.constantFrom<RawState>("malformed", "missing") },
                ),
                meta: fc.constantFrom<MetaState>("valid", "valid", "invalid", "absent"),
                metaVariant: fc.nat(),
                malformed: arbMalformedRaw(provider),
                pretty: fc.boolean(),
                companyName: provider === "greenhouse" ? maybe(fc.constantFrom(...BASE_COMPANIES), 4) : fc.constant(undefined),
                samples: fc.uniqueArray(arbPostingSample(provider, { now, board: token }), {
                  selector: (s) => s.posting.id,
                  maxLength: opts.maxPostings ?? 12,
                }),
                probedAgo: fc.integer({ min: 0, max: 3_600_000 }),
                open: fc.nat(1000),
              }),
            ),
          )
          .chain((specs) =>
            arbNoticeSet({ companies: specs.map((s) => s.company), now, maxLength: 15 }).map((notices): CensusInput => {
              const files: Record<string, string> = {};
              const boards: CensusInputBoard[] = [];
              const seedRows: string[][] = [];
              for (const s of specs) {
                const apiUrl = apiUrlFor(s.provider, s.token, s.provider === "lever" && s.eu);
                const probedAt = now - s.probedAgo;
                seedRows.push([
                  s.company,
                  "curated",
                  s.provider,
                  s.token,
                  String(s.open),
                  formatOffsetIso(probedAt - (probedAt % 1000), 0, { zone: "colon" }),
                  apiUrl,
                ]);
                const postings = s.raw === "ok" ? s.samples.map((x) => x.posting) : [];
                if (s.raw === "ok") {
                  const body = rawBodyOf(s.provider, postings, s.companyName);
                  files[CENSUS_PATHS.raw(s.provider, s.token)] = s.pretty ? JSON.stringify(body, null, 2) : JSON.stringify(body);
                } else if (s.raw === "malformed") {
                  files[CENSUS_PATHS.raw(s.provider, s.token)] = s.malformed;
                }
                const meta = s.raw === "missing" ? undefined : metaText(s.meta, apiUrl, probedAt, s.metaVariant);
                if (meta !== undefined) files[CENSUS_PATHS.meta(s.provider, s.token)] = meta;
                boards.push({
                  provider: s.provider,
                  token: s.token,
                  company: s.company,
                  apiUrl,
                  raw: s.raw,
                  meta: s.raw === "missing" ? "absent" : s.meta,
                  postings,
                });
              }
              // Rows that fail a rule go after the valid ones; a duplicate of a valid key is
              // still skipped because the first row with a key wins.
              seedRows.push(...badSeeds);
              files[CENSUS_PATHS.seeds] = seedsCsvText(seedRows);
              if (warn === "valid") {
                const warnJson = {
                  meta: {
                    states: warnStates,
                    count: notices.length,
                    from: "2024-01-01",
                    retrievedAt: new Date(now - DAY).toISOString(),
                    tool: "warn-scraper (Big Local News, https://github.com/biglocalnews/warn-scraper)",
                  },
                  notices: [...notices.map(warnRecordOf), ...extraWarnRecords],
                };
                files[CENSUS_PATHS.warn] = `${JSON.stringify(warnJson, null, 2)}\n`;
              } else if (warn === "malformed") {
                files[CENSUS_PATHS.warn] = "{\"notices\": 5";
              }
              return {
                now,
                nowIso: new Date(now).toISOString(),
                seedRows,
                openPostingsColumn: 4,
                files,
                boards,
                warn,
                notices: warn === "valid" ? notices : [],
              };
            }),
          ),
      ),
  );
}

// ---------------------------------------------------------------------------------------------
// URLs for the fetch allowlists (Property 23)
// ---------------------------------------------------------------------------------------------

/** Hosts that look like, but are not, allowed hosts; IP literals and localhost. */
const LOOKALIKE_HOSTS: readonly string[] = [
  "boards-api.greenhouse.io.evil.com",
  "greenhouse.io",
  "boards.greenhouse.io",
  "jobs.lever.co",
  "api.lever.co.example",
  "lever.co",
  "jobs.ashbyhq.com",
  "archive.org",
  "evil-web.archive.org.example",
  "127.0.0.1",
  "10.0.0.1",
  "169.254.169.254",
  "[::1]",
  "[::ffff:127.0.0.1]",
  "2130706433",
  "0x7f.1",
  "localhost",
  "example.com",
];

/**
 * URL strings from schemes, userinfo, ports, IP literals, case and trailing-dot host variants,
 * the allowed hosts and lookalikes, plus random strings (Property 23).
 */
export const arbUrlString: fc.Arbitrary<string> = fc.oneof(
  {
    weight: 9,
    arbitrary: fc
      .record({
        scheme: fc.constantFrom("https", "https", "https", "HTTPS", "http", "ftp", "javascript", "file", "wss"),
        userinfo: fc.constantFrom("", "", "", "user@", "user:pass@", ":@"),
        host: fc.oneof(
          { weight: 4, arbitrary: fc.constantFrom(...MCP_ALLOWED_HOSTS) },
          { weight: 2, arbitrary: fc.mixedCase(fc.constantFrom(...MCP_ALLOWED_HOSTS)) },
          { weight: 1, arbitrary: fc.constantFrom(...MCP_ALLOWED_HOSTS).map((h) => `${h}.`) },
          { weight: 2, arbitrary: fc.constantFrom(...LOOKALIKE_HOSTS) },
        ),
        port: fc.constantFrom("", "", "", ":443", ":80", ":8443", ":0", ":"),
        path: fc.constantFrom(
          "/",
          "",
          "/v1/boards/acme/jobs?content=true",
          "/v0/postings/acme?mode=json",
          "/posting-api/job-board/acme?includeCompensation=true",
          "/cdx/search/cdx?url=boards.greenhouse.io/acme&output=json",
          "/web/20260101000000id_/https://boards.greenhouse.io/acme",
          "/%2e%2e/etc",
          "#frag",
          "?q=1",
        ),
      })
      .map(({ scheme, userinfo, host, port, path }) => `${scheme}://${userinfo}${host}${port}${path}`),
  },
  { weight: 1, arbitrary: fc.oneof(fc.webUrl(), fc.string({ maxLength: 30 }), fc.constantFrom("", "https://", "//api.lever.co/x")) },
);

/**
 * URLs near a seed `api_url` `u`: `u` itself, its Lever EU form, a changed query or path, a
 * case or trailing-dot host variant, `http:`, an added port or userinfo (Property 23).
 */
export function arbUrlNear(u: string): fc.Arbitrary<string> {
  const host = /^https:\/\/([^/?#]+)/.exec(u)?.[1] ?? "";
  return fc.constantFrom(
    u,
    u,
    host === "api.lever.co" ? u.replace("://api.lever.co", "://api.eu.lever.co") : u,
    host === "api.eu.lever.co" ? u.replace("://api.eu.lever.co", "://api.lever.co") : u,
    `${u}&x=1`,
    u.replace(/\?.*$/, ""),
    `${u}/extra`,
    u.replace(host, host.toUpperCase()),
    u.replace(host, `${host}.`),
    u.replace("https:", "http:"),
    u.replace(host, `${host}:8443`),
    u.replace(host, `user@${host}`),
  );
}

// ---------------------------------------------------------------------------------------------
// Archive inputs (Properties 24–26)
// ---------------------------------------------------------------------------------------------

/** Structurally a `CdxCapture` from `src/archive/cdx.ts`. */
export interface CdxCaptureLike {
  timestamp: string;
  capturedAt: number;
  original: string;
}

/** Deeply nested brackets, tags or JSON objects. */
export const arbNested: fc.Arbitrary<string> = fc
  .tuple(fc.integer({ min: 1, max: 3000 }), fc.constantFrom("[", "<div>", "{\"a\":", "<a href=\"", "\"id\":\""))
  .map(([depth, open]) => open.repeat(depth));

/** Snippets the archive parsers look for: board links, Ashby JSON pairs, CDX rows. */
const ARCHIVE_SNIPPETS: readonly string[] = [
  "<a href=\"https://boards.greenhouse.io/acme/jobs/4012345\">Software Engineer</a>",
  "<a href=\"/web/20260101000000/https://boards.greenhouse.io/acme/jobs/99\">Data &amp; ML</a>",
  "<a href=\"https://jobs.lever.co/acme/0f8fad5b-d9cb-469f-a165-70867728950e\">Designer</a>",
  "<a href=\"https://jobs.lever.co/acme/NOT-A-UUID\">x</a>",
  "\"id\":\"7c9e6679-7425-40de-944b-e07fc1f90ae7\",\"title\":\"Research <b>Engineer</b>\"",
  "window.__appData = {\"jobBoard\":{\"jobPostings\":[",
  "[[\"timestamp\",\"original\",\"statuscode\"],[\"20260101000000\",\"https://boards.greenhouse.io/acme\",\"200\"]]",
  "[[\"timestamp\"],[\"2026\"],[null],[\"20261301000000\",\"x\",\"200\"]]",
];

/** Any string an archive parser might see: random, binary, nested or built from snippets. */
export const arbArchiveText: fc.Arbitrary<string> = fc.oneof(
  fc.string({ maxLength: 200 }),
  fc.string({ unit: "binary", maxLength: 100 }),
  arbNested,
  fc.array(fc.oneof(fc.constantFrom(...ARCHIVE_SNIPPETS), fc.string({ maxLength: 10 })), { maxLength: 12 }).map((p) => p.join("")),
);

/** `base` (for example recorded CDX JSON or capture HTML) truncated, cut, spliced or duplicated. */
export function arbCorrupted(base: string): fc.Arbitrary<string> {
  const n = base.length;
  const pos = fc.integer({ min: 0, max: n });
  return fc.oneof(
    pos.map((i) => base.slice(0, i)),
    fc.tuple(pos, pos).map(([a, b]) => base.slice(0, Math.min(a, b)) + base.slice(Math.max(a, b))),
    fc.tuple(pos, fc.string({ maxLength: 20 })).map(([i, s]) => base.slice(0, i) + s + base.slice(i)),
    fc.tuple(pos, pos).map(([a, b]) => base.slice(0, Math.max(a, b)) + base.slice(Math.min(a, b))),
    fc.tuple(pos, fc.constantFrom("\"", "]", "}", "<", ">", "\u0000", "\\")).map(([i, c]) => base.slice(0, i) + c + base.slice(i + 1)),
  );
}

/** Page URLs captures are taken of. */
const PAGE_URLS: readonly string[] = [
  "https://boards.greenhouse.io/acme",
  "https://job-boards.greenhouse.io/acme",
  "https://jobs.lever.co/acme",
  "https://jobs.ashbyhq.com/acme",
];

/** A capture at `ms` floored to the second (CDX timestamps have second precision). */
function captureAt(ms: number, original: string): CdxCaptureLike {
  const capturedAt = Math.floor(ms / 1000) * 1000;
  return { timestamp: cdxTimestamp(capturedAt), capturedAt, original };
}

/** UTC month start (Epoch_Ms) `k` months before the month of `ms`. */
function monthStartBefore(ms: number, k: number): number {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - k, 1);
}

/**
 * CDX captures around `now` (Property 25): both window edges (and one second outside them),
 * the first and last second of UTC months, several captures per month, and random times from
 * 400 Days before to 30 Days after `now`. Unordered, possibly with duplicates.
 */
export function arbCdxCaptures(now: number): fc.Arbitrary<CdxCaptureLike[]> {
  const nowS = Math.floor(now / 1000) * 1000;
  const edge = Math.ceil((now - 365 * DAY) / 1000) * 1000;
  const time = fc.oneof(
    { weight: 1, arbitrary: fc.constantFrom(nowS, nowS + 1000, edge, edge - 1000) },
    {
      weight: 2,
      arbitrary: fc
        .tuple(fc.integer({ min: -1, max: 14 }), fc.boolean())
        .map(([k, last]) => (last ? monthStartBefore(now, k - 1) - 1000 : monthStartBefore(now, k))),
    },
    { weight: 5, arbitrary: msBetween(now - 400 * DAY, now + 30 * DAY) },
  );
  return fc.array(
    fc.tuple(time, fc.constantFrom(...PAGE_URLS)).map(([t, original]) => captureAt(t, original)),
    { maxLength: 60 },
  );
}

/** CDX JSON text (`output=json`) for captures: a header row, then one row per capture. */
export function cdxJsonText(captures: readonly CdxCaptureLike[], statusCode = "200"): string {
  const rows: string[][] = [["timestamp", "original", "statuscode"], ...captures.map((c) => [c.timestamp, c.original, statusCode])];
  return JSON.stringify(rows);
}

/** One selected capture with the postings seen in it (`buildBoardHistory` input). */
export interface CaptureSighting {
  capture: CdxCaptureLike;
  postings: { id: string; title: string }[];
  archiveUrl: string;
  retrievedAt: number;
}

/**
 * 0–12 captures in distinct UTC months within the year before `now`, ascending by
 * `capturedAt`, each listing a subset of a small id pool, so ids appear with and without gaps.
 * Titles repeat across different ids (Property 26).
 */
export function arbCaptureSequence(opts: { now?: number; provider?: Provider } = {}): fc.Arbitrary<CaptureSighting[]> {
  const now = opts.now ?? DEFAULT_NOW;
  const providerArb = opts.provider === undefined ? arbProvider : fc.constant(opts.provider);
  return providerArb.chain((provider) =>
    fc
      .record({
        ids: fc.uniqueArray(arbPostingId(provider), { minLength: 1, maxLength: 5 }),
        months: fc.uniqueArray(fc.integer({ min: 0, max: 11 }), { maxLength: 12 }),
        offsets: fc.array(fc.integer({ min: 0, max: 27 * DAY }), { minLength: 12, maxLength: 12 }),
        presence: fc.array(fc.array(fc.boolean(), { minLength: 5, maxLength: 5 }), { minLength: 12, maxLength: 12 }),
        titles: fc.array(fc.constantFrom("Software Engineer", "Data Scientist", "Talent Community"), { minLength: 5, maxLength: 5 }),
      })
      .map(({ ids, months, offsets, presence, titles }) => {
        const original = PAGE_URLS[PROVIDERS.indexOf(provider) + 1] ?? (PAGE_URLS[0] as string);
        const sorted = [...months].sort((a, b) => b - a); // oldest month first
        return sorted
          .map((k, i): CaptureSighting | undefined => {
            // Month 0 is the current month; keep its capture at or before `now`.
            const start = monthStartBefore(now, k);
            const t = Math.min(start + (offsets[i] ?? 0), now);
            if (t < now - 365 * DAY) return undefined;
            const capture = captureAt(t, original);
            const seen = presence[i] ?? [];
            const postings = ids
              .map((id, j) => ({ id, title: titles[j] ?? "Software Engineer", present: seen[j] === true }))
              .filter((p) => p.present)
              .map(({ id, title }) => ({ id, title }));
            return {
              capture,
              postings,
              archiveUrl: `https://web.archive.org/web/${capture.timestamp}/${original}`,
              retrievedAt: now,
            };
          })
          .filter((c): c is CaptureSighting => c !== undefined);
      }),
  );
}
