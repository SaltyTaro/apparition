// Shared fast-check generators for the apps/web tests (haunted-ui design.md "Testing Strategy",
// Properties 1–11). Task 4.20. Validates: Requirements 32.1, 32.2.
//
// Core's own generators live in packages/core/test/arbitraries.ts, which is not part of
// @apparition/core's public API, so the shapes needed here are re-implemented. Types come from
// the public API, so every generated value satisfies the real core types.
//
// Conventions:
// - Absent optionals are absent own properties (never an own `undefined`), as in core.
// - Posting/Board/ExternalData generators produce valid inputs for core's public `score()` and
//   `boardReport()`. By default every `sourceUrl` is an `https:` URL and every `retrievedAt` is a
//   finite Epoch_Ms; pass `{ invalidSources: true }` to mix in non-https/unparseable URLs and
//   non-finite or odd retrieval times (Property 10's "omitted, not rendered uncited" case).
//   Optional dates may be absent, non-finite or in the future (core treats those as unknown).
// - Titles, quotes, signal labels, locations and company names are seeded with Banned_Terms
//   (Property 11). Evidence `text` never contains a Banned_Term (`containsBannedTerm === false`),
//   matching core's guarantee for `EvidenceItem.text`.

import type {
  Band,
  Board,
  EvidenceItem,
  ExternalData,
  HistoryCapture,
  HistorySummary,
  LayoffNotice,
  PayRange,
  Posting,
  PostingRef,
  Provider,
  SignalResult,
  Verdict,
} from "@apparition/core";
import { WEIGHTS } from "@apparition/core";
import fc from "fast-check";
import { bandForScore } from "../lib/bands";
import type { Rgb } from "../lib/contrast";
import type { Point, Rect } from "../lib/lantern";
import type { CardModel, Whisper } from "../lib/types";
import { containsBannedTerm } from "../lib/voice";

// ---------------------------------------------------------------------------------------------
// Constants and small helpers
// ---------------------------------------------------------------------------------------------

/** One Day in milliseconds. */
export const DAY = 86_400_000;

/** Every Provider. */
export const PROVIDERS: readonly Provider[] = ["greenhouse", "lever", "ashby"];

/** Every Band, in score order. */
export const BANDS: readonly Band[] = ["alive", "restless", "haunted", "likely-ghost"];

/** Signal ids in Signal_Order (core-engine design). */
export const SIGNAL_ORDER = [
  "age",
  "refreshed",
  "clones",
  "evergreen",
  "ontario",
  "reposted",
  "layoffs",
  "alive",
] as const;

/** Every score at a band edge, plus the ends. */
export const BAND_EDGE_SCORES: readonly number[] = [0, 24, 25, 49, 50, 74, 75, 100];

/**
 * Strings containing Banned_Terms, covering every prefix stem, the whole words and the phrase,
 * in mixed case. (Test files are exempt from the voice-guard hook.)
 */
export const BANNED_SAMPLES: readonly string[] = [
  "fake",
  "Fake listing",
  "SCAM",
  "scammers",
  "Fraud Analyst",
  "fraudulent",
  "illegal",
  "Unlawful",
  "violates",
  "violation",
  "non-compliant",
  "tricking",
  "trick",
  "liar",
  "lying",
  "lie",
  "LIES",
  "too good to be true",
  "Too  Good To Be True",
];

/** `NaN`, `Infinity` or `-Infinity`. */
export const nonFinite: fc.Arbitrary<number> = fc.constantFrom(NaN, Infinity, -Infinity);

/** An integer Epoch_Ms from `min` to `max` inclusive. */
export function msBetween(min: number, max: number): fc.Arbitrary<number> {
  return fc.integer({ min, max });
}

/** A realistic finite Epoch_Ms (2024-01-01 to 2028-01-01 UTC). */
export const realisticMs: fc.Arbitrary<number> = msBetween(Date.UTC(2024, 0, 1), Date.UTC(2028, 0, 1));

/** Removes own properties whose value is `undefined`, so they become absent optionals. */
function stripUndefined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}

/** `arb` or `undefined`; `undefined` about once in `freq` draws. */
function maybe<T>(arb: fc.Arbitrary<T>, freq = 2): fc.Arbitrary<T | undefined> {
  return fc.option(arb, { nil: undefined, freq });
}

function fixedString(chars: string, length: number): fc.Arbitrary<string> {
  return fc.string({ unit: fc.constantFrom(...chars.split("")), minLength: length, maxLength: length });
}

// ---------------------------------------------------------------------------------------------
// Scores and bands (Properties 1, 3, 5, 7)
// ---------------------------------------------------------------------------------------------

/** An integer score 0..100, biased toward band edges. */
export const scoreArb: fc.Arbitrary<number> = fc.oneof(
  { weight: 1, arbitrary: fc.constantFrom(...BAND_EDGE_SCORES) },
  { weight: 3, arbitrary: fc.integer({ min: 0, max: 100 }) },
);

/** A real score in [0, 100] (no NaN). */
export const realScoreArb: fc.Arbitrary<number> = fc.oneof(
  { weight: 1, arbitrary: fc.constantFrom(...BAND_EDGE_SCORES) },
  { weight: 4, arbitrary: fc.double({ min: 0, max: 100, noNaN: true }) },
);

/** Any score for totality checks: real [0, 100], non-finite, or finite out of range. */
export const anyScoreArb: fc.Arbitrary<number> = fc.oneof(
  { weight: 4, arbitrary: realScoreArb },
  { weight: 1, arbitrary: nonFinite },
  { weight: 1, arbitrary: fc.constantFrom(-5, -0.5, 100.5, 140) },
  { weight: 1, arbitrary: fc.double({ noNaN: true }) },
);

/** Any Band. */
export const bandArb: fc.Arbitrary<Band> = fc.constantFrom(...BANDS);

/** An integer score with the band it implies. */
export const scoreWithBandArb: fc.Arbitrary<{ score: number; band: Band }> = scoreArb.map((score) => ({
  score,
  band: bandForScore(score),
}));

// ---------------------------------------------------------------------------------------------
// Geometry and colour (Properties 4, 8)
// ---------------------------------------------------------------------------------------------

/** A coordinate: mostly pixel scale, sometimes any finite double. */
export const coordArb: fc.Arbitrary<number> = fc.oneof(
  { weight: 4, arbitrary: fc.double({ min: -1e5, max: 1e5, noNaN: true }) },
  { weight: 1, arbitrary: fc.double({ noNaN: true, noDefaultInfinity: true }) },
);

/** An axis-aligned rect with `left ≤ right` and `top ≤ bottom` (finite coordinates). */
export const rectArb: fc.Arbitrary<Rect> = fc
  .tuple(coordArb, coordArb, coordArb, coordArb)
  .map(([a, b, c, d]) => ({
    left: Math.min(a, b),
    right: Math.max(a, b),
    top: Math.min(c, d),
    bottom: Math.max(c, d),
  }));

/** A point with finite coordinates. */
export const pointArb: fc.Arbitrary<Point> = fc.record({ x: coordArb, y: coordArb });

/** A point that may have non-finite coordinates. */
export const anyPointArb: fc.Arbitrary<Point> = fc.oneof(
  { weight: 5, arbitrary: pointArb },
  { weight: 1, arbitrary: fc.record({ x: fc.oneof(coordArb, nonFinite), y: fc.oneof(coordArb, nonFinite) }) },
);

/** A point inside `rect` (inclusive). */
export function pointInRect(rect: Rect): fc.Arbitrary<Point> {
  return fc
    .tuple(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }))
    .map(([u, v]) => ({
      x: Math.min(rect.right, Math.max(rect.left, rect.left + u * (rect.right - rect.left))),
      y: Math.min(rect.bottom, Math.max(rect.top, rect.top + v * (rect.bottom - rect.top))),
    }));
}

/** A lantern radius > 0. */
export const radiusArb: fc.Arbitrary<number> = fc.double({ min: 1, max: 2000, noNaN: true });

/** A lantern intensity in [0, 1]. */
export const intensityArb: fc.Arbitrary<number> = fc.oneof(
  fc.constantFrom(0, 0.5, 1),
  fc.double({ min: 0, max: 1, noNaN: true }),
);

/** An sRGB colour with integer 0–255 channels, biased toward black and white. */
export const rgbArb: fc.Arbitrary<Rgb> = fc.oneof(
  { weight: 1, arbitrary: fc.constantFrom<Rgb>({ r: 255, g: 255, b: 255 }, { r: 0, g: 0, b: 0 }) },
  {
    weight: 6,
    arbitrary: fc.record({
      r: fc.integer({ min: 0, max: 255 }),
      g: fc.integer({ min: 0, max: 255 }),
      b: fc.integer({ min: 0, max: 255 }),
    }),
  },
);

/** An sRGB colour with fractional 0–255 channels (as after compositing). */
export const rgbFractionalArb: fc.Arbitrary<Rgb> = fc.record({
  r: fc.double({ min: 0, max: 255, noNaN: true }),
  g: fc.double({ min: 0, max: 255, noNaN: true }),
  b: fc.double({ min: 0, max: 255, noNaN: true }),
});

// ---------------------------------------------------------------------------------------------
// Board segments, ids, company names (Properties 2, 6)
// ---------------------------------------------------------------------------------------------

const HEX = "0123456789abcdef";
const DIGITS = "0123456789";
const SEGMENT_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_.";

/** A string satisfying the Board_Segment_Rule: 1–100 of `[A-Za-z0-9._-]`, not `.` or `..`. */
export const boardSegmentArb: fc.Arbitrary<string> = fc
  .string({ unit: fc.constantFrom(...SEGMENT_CHARS.split("")), minLength: 1, maxLength: 100 })
  .filter((s) => s !== "." && s !== "..");

/** Strings that fail the Board_Segment_Rule. */
export const invalidBoardSegmentArb: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom("", ".", "..", "a/b", "a b", "a%2Fb", "ácme", "a?b", "a#b", "x".repeat(101)),
  fc.string({ minLength: 1, maxLength: 20 }).filter((s) => /[^A-Za-z0-9._-]/.test(s)),
);

/** A board token: mostly a realistic slug, sometimes any Board_Segment_Rule string. */
export const boardTokenArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom("airbnb", "palantir", "openai", "Acme-Co", "a.b_c", "ghostworks") },
  { weight: 1, arbitrary: boardSegmentArb },
);

/** A lower-case canonical UUID. */
export const lowerUuidArb: fc.Arbitrary<string> = fc
  .tuple(fixedString(HEX, 8), fixedString(HEX, 4), fixedString(HEX, 4), fixedString(HEX, 4), fixedString(HEX, 12))
  .map((parts) => parts.join("-"));

/** A Greenhouse posting id: 1 to 20 decimal digits. */
export const greenhouseIdArb: fc.Arbitrary<string> = fc.string({
  unit: fc.constantFrom(...DIGITS.split("")),
  minLength: 1,
  maxLength: 20,
});

/** A provider-valid posting id. */
export function postingIdArb(provider: Provider): fc.Arbitrary<string> {
  return provider === "greenhouse" ? greenhouseIdArb : lowerUuidArb;
}

/** Any Provider. */
export const providerArb: fc.Arbitrary<Provider> = fc.constantFrom(...PROVIDERS);

/** A PostingRef with a provider-valid id; `board` present unless `withBoard` is false. */
export function postingRefArb(opts: { withBoard?: boolean } = {}): fc.Arbitrary<PostingRef> {
  return providerArb.chain((provider) =>
    fc
      .record({
        provider: fc.constant(provider),
        board: opts.withBoard === false ? maybe(boardTokenArb) : boardTokenArb,
        id: postingIdArb(provider),
      })
      .map(stripUndefined),
  );
}

/** The provider API URL a board is fetched from. */
export function apiUrl(provider: Provider, board: string): string {
  switch (provider) {
    case "greenhouse":
      return `https://boards-api.greenhouse.io/v1/boards/${board}/jobs?content=true`;
    case "lever":
      return `https://api.lever.co/v0/postings/${board}?mode=json`;
    case "ashby":
      return `https://api.ashbyhq.com/posting-api/job-board/${board}?includeCompensation=true`;
  }
}

/** The canonical public posting page URL. */
export function pageUrl(provider: Provider, board: string, id: string): string {
  switch (provider) {
    case "greenhouse":
      return `https://job-boards.greenhouse.io/${board}/jobs/${id}`;
    case "lever":
      return `https://jobs.lever.co/${board}/${id}`;
    case "ashby":
      return `https://jobs.ashbyhq.com/${board}/${id}`;
  }
}

/** Letters used to build company-name words, including non-ASCII Unicode letters. */
const NAME_LETTERS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZéüøñçßåÆŁżĞșΩλжЖ".split("");

/** One company-name word of 3–10 letters in random case. */
const nameWordArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 2, arbitrary: fc.constantFrom("Acme", "ghost", "Works", "LABS", "Nördlicht", "Société", "Øresund", "Žabka", "Ωmega") },
  { weight: 3, arbitrary: fc.string({ unit: fc.constantFrom(...NAME_LETTERS), minLength: 3, maxLength: 10 }) },
);

/**
 * A company name: 1–4 words in mixed case joined by spaces or hyphens, with Unicode letters.
 * Trimmed length ≥ 3 and no Banned_Terms (use {@link seededCompanyNameArb} for those).
 */
export const companyNameArb: fc.Arbitrary<string> = fc
  .tuple(
    fc.array(nameWordArb, { minLength: 1, maxLength: 4 }),
    fc.array(fc.constantFrom(" ", "-", " - ", "  "), { minLength: 3, maxLength: 3 }),
  )
  .map(([words, seps]) => words.reduce((acc, w, i) => (i === 0 ? w : `${acc}${seps[(i - 1) % 3] ?? " "}${w}`), ""))
  .filter((s) => !containsBannedTerm(s));

/** A company name that is often seeded with a Banned_Term. */
export const seededCompanyNameArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 2, arbitrary: companyNameArb },
  { weight: 1, arbitrary: fc.constantFrom("Fraud Detection Ltd", "Trickle Labs", "Liar's Dice Co", "Fake Plants Inc") },
  { weight: 1, arbitrary: fc.tuple(companyNameArb, fc.constantFrom(...BANNED_SAMPLES)).map(([n, b]) => `${n} ${b}`) },
);

/** A board identity for masking (Property 2): `{ provider, board, companyName? }`. */
export interface BoardIdentity {
  provider: Provider;
  board: string;
  companyName?: string;
}

/** A board identity with a Board_Segment_Rule token and an optional company name. */
export const boardIdentityArb: fc.Arbitrary<BoardIdentity> = fc
  .record({ provider: providerArb, board: boardTokenArb, companyName: maybe(seededCompanyNameArb, 4) })
  .map(stripUndefined);

/** Returns `s` with each letter's case randomised (Unicode-aware, by code point). */
export function randomCaseArb(s: string): fc.Arbitrary<string> {
  const chars = Array.from(s);
  return fc
    .array(fc.boolean(), { minLength: chars.length, maxLength: chars.length })
    .map((flags) => chars.map((c, i) => (flags[i] === true ? c.toUpperCase() : c.toLowerCase())).join(""));
}

// ---------------------------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------------------------

/** Text seeded with Banned_Terms: a sample alone, embedded in other text, or plain text. */
export const bannedSeededTextArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 2, arbitrary: fc.constantFrom(...BANNED_SAMPLES) },
  {
    weight: 2,
    arbitrary: fc
      .tuple(fc.constantFrom("Senior", "Remote", "Data", "The posting says"), fc.constantFrom(...BANNED_SAMPLES), fc.string({ maxLength: 10 }))
      .map(([a, b, c]) => `${a} ${b} ${c}`),
  },
  { weight: 1, arbitrary: fc.string({ maxLength: 30 }) },
);

/** Fragments of Apparition-authored evidence prose; none contains a Banned_Term. */
const SAFE_EVIDENCE_FRAGMENTS: readonly string[] = [
  "Open for 412 days.",
  "Open for 1 day.",
  "First published 2024-11-12.",
  "Last updated 3 days before it was checked.",
  "No existing-vacancy statement found.",
  "The posting says it is for an existing vacancy.",
  "Shares a requisition id with 4 other postings on this board.",
  "Seen in 3 Internet Archive captures under different ids.",
  "A WARN layoff notice was filed 40 days earlier.",
  "Publishes a pay range.",
  "Talent pipeline wording in the description.",
  "unknown",
  "café ÜBER naïve",
];

/** Evidence prose with no Banned_Term (`containsBannedTerm(text) === false`). */
export const safeEvidenceTextArb: fc.Arbitrary<string> = fc
  .oneof(
    { weight: 4, arbitrary: fc.array(fc.constantFrom(...SAFE_EVIDENCE_FRAGMENTS), { minLength: 1, maxLength: 3 }).map((p) => p.join(" ")) },
    { weight: 1, arbitrary: fc.string({ maxLength: 40 }) },
  )
  .filter((s) => !containsBannedTerm(s));

/** Posting titles: a small vocabulary (so searches hit), banned-seeded titles, odd whitespace. */
export const TITLE_VOCAB: readonly string[] = [
  "Software Engineer",
  "software   engineer",
  "Senior Data Engineer",
  "Product Designer",
  "Recruiter",
  "Talent Community",
  "General Application",
  "Fraud Analyst",
  "",
  "   ",
];

/** A posting title, often from {@link TITLE_VOCAB}, sometimes seeded with Banned_Terms. */
export const titleArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom(...TITLE_VOCAB) },
  { weight: 1, arbitrary: bannedSeededTextArb },
);

const LOCATIONS: readonly string[] = [
  "Toronto, ON",
  "Ottawa",
  "Waterloo, Ontario",
  "London, UK",
  "Ontario, CA",
  "San Francisco, CA",
  "New York, NY",
  "Remote",
  "",
];

/** 0–3 location strings, occasionally seeded with Banned_Terms. */
export const locationsArb: fc.Arbitrary<string[]> = fc.array(
  fc.oneof({ weight: 5, arbitrary: fc.constantFrom(...LOCATIONS) }, { weight: 1, arbitrary: bannedSeededTextArb }),
  { maxLength: 3 },
);

/** Description fragments that can trigger the phrase-based signals, plus noise. */
const DESCRIPTION_FRAGMENTS: readonly string[] = [
  ...WEIGHTS.evergreen.phrases,
  ...WEIGHTS.affirmativeVacancyPhrases,
  ...WEIGHTS.negativeVacancyPhrases,
  WEIGHTS.canonicalVacancySentence,
  "We build reliable systems.",
  "Join our team.",
  "&amp; benefits",
  "\t\n  ",
  ...BANNED_SAMPLES,
];

/** A plain-text description (may be empty). */
export const descriptionArb: fc.Arbitrary<string> = fc
  .array(fc.oneof({ weight: 4, arbitrary: fc.constantFrom(...DESCRIPTION_FRAGMENTS) }, { weight: 1, arbitrary: fc.string({ maxLength: 20 }) }), {
    maxLength: 5,
  })
  .map((parts) => parts.join(" "));

// ---------------------------------------------------------------------------------------------
// Sources and times
// ---------------------------------------------------------------------------------------------

/** `https:` source URLs of the kinds evidence cites. */
export const validSourceUrlArb: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(
    "https://boards-api.greenhouse.io/v1/boards/airbnb/jobs?content=true",
    "https://api.lever.co/v0/postings/palantir?mode=json",
    "https://api.ashbyhq.com/posting-api/job-board/ghostworks?includeCompensation=true",
    "https://web.archive.org/web/20240101000000/https://jobs.lever.co/palantir/1003",
    "https://edd.ca.gov/siteassets/files/jobs_and_training/warn/warn_report.xlsx",
    WEIGHTS.ontario.sourceUrl,
  ),
  fc.webUrl({ validSchemes: ["https"] }),
);

/** Strings that are not citable sources: not `https:`, not absolute, or unparseable. */
export const invalidSourceUrlArb: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(
    "",
    "not a url",
    "https://",
    "http://boards-api.greenhouse.io/v1/boards/x/jobs",
    "ftp://example.com/x",
    "javascript:alert(1)",
    "//example.com/x",
    "/v1/boards/x/jobs",
  ),
  fc.string({ maxLength: 20 }).filter((s) => !s.startsWith("https://")),
);

/** A source URL: valid, or (when `invalid`) sometimes invalid. */
function sourceOr(valid: fc.Arbitrary<string>, invalid: boolean): fc.Arbitrary<string> {
  return invalid ? fc.oneof({ weight: 4, arbitrary: valid }, { weight: 1, arbitrary: invalidSourceUrlArb }) : valid;
}

/** Retrieval times that are not finite Epoch_Ms. */
export const invalidRetrievedAtArb: fc.Arbitrary<number> = nonFinite;

/** A `retrievedAt`: finite, or (when `invalid`) sometimes non-finite. */
function retrievedOr(invalid: boolean): fc.Arbitrary<number> {
  return invalid ? fc.oneof({ weight: 4, arbitrary: realisticMs }, { weight: 1, arbitrary: invalidRetrievedAtArb }) : realisticMs;
}

/** Ages in days with boundaries that matter to the signals. */
const ageDaysArb: fc.Arbitrary<number> = fc.oneof(
  fc.constantFrom(0, 1, 7, 29, 30, 31, 89, 90, 91, 180, 182, 183, 364, 365, 366, 525),
  fc.double({ min: 0, max: 1500, noNaN: true }),
);

/** An optional date around `now`: mostly in the past, sometimes future, non-finite or absent. */
function dateAround(now: number, absentFreq: number): fc.Arbitrary<number | undefined> {
  const past = ageDaysArb.map((d) => Math.round(now - d * DAY));
  const future = fc.integer({ min: 1, max: 365 }).map((d) => now + d * DAY);
  return maybe(
    fc.oneof({ weight: 8, arbitrary: past }, { weight: 1, arbitrary: future }, { weight: 1, arbitrary: nonFinite }),
    absentFreq,
  );
}

// ---------------------------------------------------------------------------------------------
// Core-shaped data: Postings, Boards, ExternalData
// ---------------------------------------------------------------------------------------------

/** Options shared by the core-shaped generators. */
export interface CoreGenOptions {
  /** The scoring time dates are generated around. Default: a realistic Epoch_Ms. */
  now?: number;
  /** Mix in invalid source URLs and non-finite `retrievedAt` values. Default false. */
  invalidSources?: boolean;
}

/** Options for {@link postingArb}. */
export interface PostingOptions extends CoreGenOptions {
  provider?: Provider;
  board?: string;
}

/** A valid Pay_Range. */
export const validPayRangeArb: fc.Arbitrary<PayRange> = fc
  .tuple(fc.integer({ min: 1, max: 500_000 }), fc.integer({ min: 0, max: 200_000 }), fc.constantFrom("USD", "CAD", "EUR"))
  .map(([min, extra, currency]) => ({ min, max: min + extra, currency }));

/** A PayRange that fails the Pay_Range constraints (core treats it as unknown). */
export const invalidPayRangeArb: fc.Arbitrary<PayRange> = fc.oneof(
  validPayRangeArb.map((p) => ({ ...p, currency: "" })),
  validPayRangeArb.map((p) => ({ ...p, min: 0 })),
  validPayRangeArb.map((p) => ({ ...p, min: NaN })),
  validPayRangeArb.map((p) => ({ ...p, max: Infinity })),
);

function postingFor(provider: Provider, board: string, now: number, invalid: boolean): fc.Arbitrary<Posting> {
  return fc
    .record({
      id: postingIdArb(provider),
      requisitionId: maybe(fc.constantFrom("3590031", "R-100", "R-101"), 2),
      title: titleArb,
      locations: locationsArb,
      urlKind: fc.oneof({ weight: 5, arbitrary: fc.constant("canonical") }, { weight: 1, arbitrary: fc.constant("") }),
      firstPublishedAt: dateAround(now, 4),
      updatedAt: dateAround(now, 3),
      descriptionText: descriptionArb,
      payRange: maybe(fc.oneof({ weight: 3, arbitrary: validPayRangeArb }, { weight: 1, arbitrary: invalidPayRangeArb }), 2),
      isListed: maybe(fc.boolean(), 2),
      sourceUrl: sourceOr(fc.constant(apiUrl(provider, board)), invalid),
      retrievedAt: retrievedOr(invalid),
    })
    .map(({ urlKind, ...rest }) =>
      stripUndefined<Posting>({
        provider,
        board,
        ...rest,
        locations: [...new Set(rest.locations)],
        url: urlKind === "canonical" ? pageUrl(provider, board, rest.id) : "",
      }),
    );
}

/** A realistic scoring time (2024–2028 UTC), biased toward the Ontario rule's in-force date. */
export const nowArb: fc.Arbitrary<number> = fc.oneof(
  { weight: 8, arbitrary: realisticMs },
  { weight: 1, arbitrary: fc.constantFrom(WEIGHTS.ontario.inForceFrom - 1, WEIGHTS.ontario.inForceFrom) },
);

/**
 * A normalized Posting, valid input for core's `score()`. Covers absent optionals, future and
 * non-finite dates, invalid pay ranges, banned-seeded titles/locations/descriptions and (with
 * `invalidSources`) invalid sources.
 */
export function postingArb(opts: PostingOptions = {}): fc.Arbitrary<Posting> {
  const provider = opts.provider === undefined ? providerArb : fc.constant(opts.provider);
  const board = opts.board === undefined ? boardTokenArb : fc.constant(opts.board);
  const now = opts.now === undefined ? nowArb : fc.constant(opts.now);
  return fc.tuple(provider, board, now).chain(([p, b, n]) => postingFor(p, b, n, opts.invalidSources === true));
}

/** Options for {@link boardArb}. */
export interface BoardOptions extends CoreGenOptions {
  provider?: Provider;
  board?: string;
  /** Postings per board. Default 0..12. */
  minPostings?: number;
  maxPostings?: number;
}

/**
 * A Board, valid input for core's `boardReport()`: postings share its provider and token and
 * have unique ids; requisition ids come from a small set so clone groups form.
 */
export function boardArb(opts: BoardOptions = {}): fc.Arbitrary<Board> {
  const invalid = opts.invalidSources === true;
  const provider = opts.provider === undefined ? providerArb : fc.constant(opts.provider);
  const token = opts.board === undefined ? boardTokenArb : fc.constant(opts.board);
  const now = opts.now === undefined ? nowArb : fc.constant(opts.now);
  return fc.tuple(provider, token, now).chain(([p, b, n]) =>
    fc
      .record({
        companyName: maybe(seededCompanyNameArb, 3),
        postings: fc.uniqueArray(postingFor(p, b, n, invalid), {
          minLength: opts.minPostings ?? 0,
          maxLength: opts.maxPostings ?? 12,
          selector: (x) => x.id,
        }),
        skippedCount: fc.oneof(fc.constant(0), fc.nat({ max: 5 })),
        sourceUrl: sourceOr(fc.constant(apiUrl(p, b)), invalid),
        retrievedAt: retrievedOr(invalid),
      })
      .map((rest) => stripUndefined<Board>({ provider: p, board: b, ...rest })),
  );
}

/** Options for {@link externalArb}. */
export interface ExternalOptions extends CoreGenOptions {
  /** The scored posting's title, reused by some captures so `reposted` can fire. */
  title?: string;
  /** The scored posting's id, reused by some captures. */
  postingId?: string;
  /** Company name reused as a layoff notice employer. */
  employer?: string;
}

function captureArb(o: ExternalOptions, now: number, invalid: boolean): fc.Arbitrary<HistoryCapture> {
  return fc.record({
    postingId: fc.constantFrom("1001", "1002", "1003", ...(o.postingId === undefined ? [] : [o.postingId])),
    title: fc.oneof(fc.constant(o.title ?? "Software Engineer"), titleArb),
    capturedAt: ageDaysArb.map((d) => Math.round(now - d * DAY)),
    archiveUrl: sourceOr(
      fc.constantFrom(
        "https://web.archive.org/web/20240101000000/https://job-boards.greenhouse.io/airbnb/jobs/1001",
        "https://web.archive.org/web/20250101000000/https://jobs.lever.co/palantir/1003",
      ),
      invalid,
    ),
    retrievedAt: retrievedOr(invalid),
  });
}

function historyArb(o: ExternalOptions, now: number, invalid: boolean): fc.Arbitrary<HistorySummary> {
  const listing = fc
    .tuple(ageDaysArb, fc.integer({ min: 0, max: 60 }), retrievedOr(invalid))
    .map(([length, endAge, retrievedAt]) => {
      const to = Math.round(now - endAge * DAY);
      return {
        from: Math.round(to - length * DAY),
        to,
        archiveUrl: "https://web.archive.org/web/20240601000000/https://jobs.ashbyhq.com/ghostworks",
        retrievedAt,
      };
    });
  return fc
    .record({ captures: fc.array(captureArb(o, now, invalid), { maxLength: 5 }), continuousListing: maybe(listing, 2) })
    .map(stripUndefined);
}

function layoffArb(o: ExternalOptions, now: number, invalid: boolean): fc.Arbitrary<LayoffNotice> {
  return fc
    .record({
      employer: fc.oneof(fc.constant(o.employer ?? "Acme Corp"), seededCompanyNameArb),
      noticeDate: fc.oneof(
        { weight: 4, arbitrary: fc.integer({ min: 0, max: 400 }).map((d) => now - d * DAY) },
        { weight: 1, arbitrary: fc.integer({ min: 1, max: 30 }).map((d) => now + d * DAY) },
      ),
      sourceUrl: sourceOr(
        fc.constantFrom(
          "https://edd.ca.gov/siteassets/files/jobs_and_training/warn/warn_report.xlsx",
          "https://www.nj.gov/labor/lwdhome/warn/2025/notice.html",
        ),
        invalid,
      ),
      retrievedAt: retrievedOr(invalid),
      location: maybe(fc.oneof(fc.constantFrom(...LOCATIONS), bannedSeededTextArb), 2),
      affectedCount: maybe(fc.oneof({ weight: 4, arbitrary: fc.integer({ min: 1, max: 5000 }) }, { weight: 1, arbitrary: nonFinite }), 2),
      state: maybe(fc.oneof({ weight: 3, arbitrary: fc.constantFrom(...WEIGHTS.ontario.usStateCodes) }, { weight: 1, arbitrary: fc.constantFrom("ZZ", "ca", "") }), 2),
    })
    .map(stripUndefined);
}

/** ExternalData with `history` and `layoffs` each present or absent. */
export function externalArb(opts: ExternalOptions = {}): fc.Arbitrary<ExternalData> {
  const invalid = opts.invalidSources === true;
  const now = opts.now === undefined ? nowArb : fc.constant(opts.now);
  return now.chain((n) =>
    fc
      .record({
        history: maybe(historyArb(opts, n, invalid), 3),
        layoffs: maybe(fc.array(layoffArb(opts, n, invalid), { maxLength: 3 }), 3),
      })
      .map(stripUndefined),
  );
}

/** One coherent input to core's `score()`. */
export interface ScoringInput {
  posting: Posting;
  board: Board;
  external: ExternalData;
  now: number;
}

/**
 * A coherent `(posting, board, external, now)`: the posting is one of the board's postings
 * (the board has at least one), dates are generated around `now`, and archive captures and
 * layoff notices can match the posting's title, id and company.
 */
export function scoringInputArb(opts: Omit<BoardOptions, "now"> = {}): fc.Arbitrary<ScoringInput> {
  return nowArb.chain((now) =>
    boardArb({ ...opts, now, minPostings: Math.max(1, opts.minPostings ?? 1) }).chain((board) =>
      fc.nat({ max: board.postings.length - 1 }).chain((i) => {
        const posting = board.postings[i] as Posting;
        const extOpts: ExternalOptions = { now, title: posting.title, postingId: posting.id };
        if (opts.invalidSources === true) extOpts.invalidSources = true;
        if (board.companyName !== undefined) extOpts.employer = board.companyName;
        return externalArb(extOpts).map((external) => ({ posting, board, external, now }));
      }),
    ),
  );
}

/** One coherent input to core's `boardReport()`. */
export interface BoardReportInput {
  board: Board;
  external: ExternalData;
  now: number;
}

/** A coherent `(board, external, now)` for `boardReport()`. */
export function boardReportInputArb(opts: Omit<BoardOptions, "now"> = {}): fc.Arbitrary<BoardReportInput> {
  return nowArb.chain((now) =>
    boardArb({ ...opts, now }).chain((board) => {
      const extOpts: ExternalOptions = { now };
      if (opts.invalidSources === true) extOpts.invalidSources = true;
      if (board.companyName !== undefined) extOpts.employer = board.companyName;
      return externalArb(extOpts).map((external) => ({ board, external, now }));
    }),
  );
}

// ---------------------------------------------------------------------------------------------
// Verdicts (Properties 3, 10, 11)
// ---------------------------------------------------------------------------------------------

/** Options for {@link evidenceItemArb}, {@link signalResultArb} and {@link verdictArb}. */
export interface VerdictOptions {
  /** Mix in invalid sources and non-finite retrieval times. Default false. */
  invalidSources?: boolean;
  /**
   * Adversarial numbers: non-finite or fractional `rawScore`, `points`, `computedAt`, scores
   * outside 0..100, and bands that disagree with the score. Default false (coherent verdicts).
   */
  adversarial?: boolean;
}

/** An EvidenceItem: banned-free `text`, a banned-seeded optional `quote`. */
export function evidenceItemArb(opts: VerdictOptions = {}): fc.Arbitrary<EvidenceItem> {
  const invalid = opts.invalidSources === true;
  return fc
    .record({
      text: safeEvidenceTextArb,
      sourceUrl: sourceOr(validSourceUrlArb, invalid),
      retrievedAt: retrievedOr(invalid),
      quote: maybe(bannedSeededTextArb, 2),
    })
    .map(stripUndefined);
}

const anyNumberArb: fc.Arbitrary<number> = fc.oneof(
  { weight: 4, arbitrary: fc.integer({ min: -200, max: 200 }) },
  { weight: 1, arbitrary: fc.double() },
  { weight: 1, arbitrary: nonFinite },
);

/** A SignalResult with a banned-seeded label. Nonzero points always carry ≥ 1 evidence item. */
export function signalResultArb(id?: string, opts: VerdictOptions = {}): fc.Arbitrary<SignalResult> {
  const points =
    opts.adversarial === true
      ? fc.oneof({ weight: 3, arbitrary: fc.integer({ min: -25, max: 40 }) }, { weight: 1, arbitrary: anyNumberArb })
      : fc.oneof(fc.constant(0), fc.integer({ min: -25, max: 40 }));
  return fc
    .record({
      id: id === undefined ? fc.constantFrom(...SIGNAL_ORDER) : fc.constant(id),
      label: fc.oneof({ weight: 2, arbitrary: fc.constantFrom("Open a long time", "Reposted", "Signs of life") }, { weight: 1, arbitrary: bannedSeededTextArb }),
      points,
      evidence: fc.array(evidenceItemArb(opts), { maxLength: 3 }),
    })
    .chain((s) =>
      s.points !== 0 && s.evidence.length === 0
        ? evidenceItemArb(opts).map((e) => ({ ...s, evidence: [e] }))
        : fc.constant(s),
    );
}

/**
 * A Verdict shaped like core's. By default coherent: one SignalResult per id in Signal_Order,
 * `rawScore` = sum of points, `score` = rawScore clamped to 0..100, `band = bandForScore(score)`.
 * `{ adversarial: true }` breaks those invariants (see {@link VerdictOptions}).
 */
export function verdictArb(opts: VerdictOptions = {}): fc.Arbitrary<Verdict> {
  const signals = fc.tuple(...SIGNAL_ORDER.map((id) => signalResultArb(id, opts)));
  if (opts.adversarial !== true) {
    return fc.record({ ref: postingRefArb(), signals, computedAt: realisticMs }).map(({ ref, signals: s, computedAt }) => {
      const rawScore = s.reduce((acc, r) => acc + r.points, 0);
      const score = Math.min(100, Math.max(0, Math.round(rawScore)));
      return { ref, rawScore, score, band: bandForScore(score), signals: s, computedAt };
    });
  }
  return fc.record({
    ref: postingRefArb({ withBoard: false }),
    rawScore: anyNumberArb,
    score: fc.oneof({ weight: 3, arbitrary: scoreArb }, { weight: 1, arbitrary: anyNumberArb }),
    band: bandArb,
    signals: fc.oneof(signals.map((s) => [...s]), fc.array(signalResultArb(undefined, opts), { maxLength: 10 })),
    computedAt: fc.oneof(realisticMs, anyNumberArb),
  });
}

// ---------------------------------------------------------------------------------------------
// CardModels (Properties 2, 3, 7)
// ---------------------------------------------------------------------------------------------

/** A Whisper: evidence-style text with a source, or the bare fallback shape. */
export const whisperArb: fc.Arbitrary<Whisper> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc
      .record({
        text: safeEvidenceTextArb,
        sourceUrl: validSourceUrlArb,
        retrievedAt: realisticMs,
        signalId: maybe(fc.constantFrom(...SIGNAL_ORDER), 4),
      })
      .map(stripUndefined),
  },
  { weight: 1, arbitrary: fc.record({ text: safeEvidenceTextArb }) },
);

/** Options for {@link cardModelArb}. */
export interface CardModelOptions {
  /** Take the band from core's band thresholds (default) or pick any band. */
  bandFromScore?: boolean;
}

/** A CardModel with `key = provider:board:id` and `href = /check?url=…`. */
export function cardModelArb(opts: CardModelOptions = {}): fc.Arbitrary<CardModel> {
  return postingRefArb().chain((ref) => {
    const board = ref.board ?? "airbnb";
    return fc
      .record({
        title: titleArb,
        locations: locationsArb,
        score: scoreArb,
        anyBand: bandArb,
        ageDays: maybe(fc.oneof(fc.constantFrom(0, 59, 60, 90, 365, 525), fc.nat({ max: 2000 })), 4),
        whisper: whisperArb,
      })
      .map(({ anyBand, ...c }) =>
        stripUndefined<CardModel>({
          key: `${ref.provider}:${board}:${ref.id}`,
          href: `/check?url=${encodeURIComponent(pageUrl(ref.provider, board, ref.id))}`,
          ...c,
          band: opts.bandFromScore === false ? anyBand : bandForScore(c.score),
        }),
      );
  });
}

/** Options for {@link cardModelsArb}. */
export interface CardModelsOptions extends CardModelOptions {
  /** Largest list. Default 1,000. */
  maxLength?: number;
}

/**
 * Arrays of CardModels with unique keys; lengths are biased toward page edges
 * (0, 1, 59, 60, 61, 120, 121) up to `maxLength` (default 1,000).
 */
export function cardModelsArb(opts: CardModelsOptions = {}): fc.Arbitrary<CardModel[]> {
  const max = opts.maxLength ?? 1000;
  const edges = [0, 1, 59, 60, 61, 120, 121].filter((n) => n <= max);
  const length = fc.oneof({ weight: 2, arbitrary: fc.constantFrom(...edges) }, { weight: 1, arbitrary: fc.nat({ max }) });
  return length.chain((n) =>
    fc.uniqueArray(cardModelArb(opts), { minLength: n, maxLength: n, selector: (c) => c.key }),
  );
}
