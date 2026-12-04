// Shared fast-check generators for the core-engine property tests (design.md, "Testing
// Strategy"; tasks.md task 3.6).
//
// By default every generator covers the full input range: optional fields present and absent,
// empty strings, `NaN`/`±Infinity`, fractional and extreme times, future and past dates, invalid
// pay ranges, invalid sources and banned words in posting-sourced text. Pass `{ biased: true }` to
// get inputs that tend to trigger signals instead: old first-published dates, recent updates,
// injected evergreen phrases, Ontario locations, clone-heavy boards and populated External_Data,
// with Valid_Sources on most records.
//
// When a `now` is given, time fields are generated relative to it (with the signal thresholds as
// boundary ages), so "old" and "recent" mean something. Without a finite `now`, times are absolute.

import fc from "fast-check";
import {
  ALIVE_PAY_TEXT,
  ALIVE_VACANCY_TEXT,
  aliveFreshText,
  ageText,
  clonesText,
  evergreenText,
  layoffText,
  refreshedText,
  repostCaptureText,
  repostSpanText,
} from "../src/evidence-text.js";
import { normalizeText } from "../src/text.js";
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
} from "../src/types.js";
import { WEIGHTS } from "../src/weights.js";

/** One Day in milliseconds. */
export const DAY = 86_400_000;

/** Every Provider. */
export const PROVIDERS: readonly Provider[] = ["greenhouse", "lever", "ashby"];

/** Every Band. */
export const BANDS: readonly Band[] = ["alive", "restless", "haunted", "likely-ghost"];

/** Signal ids in Signal_Order. */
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

/**
 * Strings containing Banned_Terms, used to seed posting-sourced text and adversarial Verdicts.
 * Covers every prefix pattern, the whole words and the phrase, in mixed case.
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

/** Common options for the posting, board and external generators. */
export interface GenOptions {
  /** The scoring time that relative dates are generated around. Ignored when not finite. */
  now?: number;
  /** Bias toward inputs that trigger signals (see the file header). */
  biased?: boolean;
}

/** Options for {@link arbitraryPosting}. */
export interface PostingOptions extends GenOptions {
  /** Fix the posting's provider. */
  provider?: Provider;
  /** Fix the posting's board token. */
  board?: string;
}

/** Options for {@link arbitraryBoard}. */
export interface BoardOptions extends GenOptions {
  /** Fix the board's provider. */
  provider?: Provider;
  /** Fix the board token. */
  board?: string;
  /** Largest number of postings in an ordinary board. Default 12. */
  maxPostings?: number;
  /** Rarely (about 1 run in 50) emit a board of 1 to 5,000 postings. Default false. */
  large?: boolean;
}

/** Options for {@link arbitraryExternal}. */
export interface ExternalOptions extends GenOptions {
  /** The scored posting's title; archive captures reuse it so the `reposted` signal can match. */
  title?: string;
  /** The scored posting's id; archive captures sometimes reuse it. */
  postingId?: string;
}

// ---------------------------------------------------------------------------------------------
// Small building blocks
// ---------------------------------------------------------------------------------------------

/** `NaN`, `Infinity` or `-Infinity`. */
export const nonFinite: fc.Arbitrary<number> = fc.constantFrom(NaN, Infinity, -Infinity);

/** An integer Epoch_Ms from `min` to `max` inclusive (any range up to ±8.64e15). */
export function msBetween(min: number, max: number): fc.Arbitrary<number> {
  return fc
    .date({ min: new Date(min), max: new Date(max), noInvalidDate: true })
    .map((d) => d.getTime());
}

/** Removes own properties whose value is `undefined`, so they become absent optionals. */
function stripUndefined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}

/** `arb` or absent; absent about once in `freq` draws. */
function maybe<T>(arb: fc.Arbitrary<T>, freq = 2): fc.Arbitrary<T | undefined> {
  return fc.option(arb, { nil: undefined, freq });
}

function fixedString(chars: string, length: number): fc.Arbitrary<string> {
  return fc.string({ unit: fc.constantFrom(...chars.split("")), minLength: length, maxLength: length });
}

const HEX = "0123456789abcdef";
const DIGITS = "0123456789";
const SEGMENT_CHARS =
  "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_.";

/** A lower-case canonical UUID (8-4-4-4-12 hexadecimal digits, any version bits). */
export const lowerUuid: fc.Arbitrary<string> = fc
  .tuple(fixedString(HEX, 8), fixedString(HEX, 4), fixedString(HEX, 4), fixedString(HEX, 4), fixedString(HEX, 12))
  .map((parts) => parts.join("-"));

/** A Greenhouse posting id: 1 to 20 decimal digits (leading zeros allowed). */
export const greenhouseId: fc.Arbitrary<string> = fc.string({
  unit: fc.constantFrom(...DIGITS.split("")),
  minLength: 1,
  maxLength: 20,
});

/** A string satisfying the Board_Segment_Rule: 1–100 of `[A-Za-z0-9._-]`, not `.` or `..`. */
export const boardSegment: fc.Arbitrary<string> = fc
  .string({ unit: fc.constantFrom(...SEGMENT_CHARS.split("")), minLength: 1, maxLength: 100 })
  .filter((s) => s !== "." && s !== "..");

/** A provider-valid posting id. */
export function postingId(provider: Provider): fc.Arbitrary<string> {
  return provider === "greenhouse" ? greenhouseId : lowerUuid;
}

/** A board token: mostly realistic slugs, sometimes any Board_Segment_Rule string. */
const boardToken: fc.Arbitrary<string> = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom("airbnb", "palantir", "openai", "Acme-Co", "a.b_c") },
  { weight: 1, arbitrary: boardSegment },
);

/** Options for {@link arbitraryPostingRef}. */
export interface PostingRefOptions {
  /** Always include a `board` (needed by the format/parse round-trip, Property 9a). */
  withBoard?: boolean;
}

/** A PostingRef with a provider-valid id; `board` is a Board_Segment_Rule string or absent. */
export function arbitraryPostingRef(opts: PostingRefOptions = {}): fc.Arbitrary<PostingRef> {
  return fc.constantFrom(...PROVIDERS).chain((provider) =>
    fc
      .record(
        {
          provider: fc.constant(provider),
          board: opts.withBoard === true ? boardSegment : maybe(boardSegment, 4),
          id: postingId(provider),
        },
        { noNullPrototype: true },
      )
      .map(stripUndefined),
  );
}

// ---------------------------------------------------------------------------------------------
// Offset_DateTime strings
// ---------------------------------------------------------------------------------------------

/** Options for {@link offsetDateTime}. */
export interface OffsetDateTimeOptions {
  /** Earliest instant, Epoch_Ms. Default 1970-01-01T00:00:01Z. */
  minMs?: number;
  /** Latest instant, Epoch_Ms. Default 2100-01-01T00:00:00Z. */
  maxMs?: number;
  /** Fix the number of fractional-second digits (0 to 9; 0 omits the `.`). Default: any. */
  fractionDigits?: number;
  /** Always end in `Z`. Default: `Z` or a `±HH:MM` offset in [−14:00, +14:00]. */
  zulu?: boolean;
}

/** An Offset_DateTime string with the instant it denotes. */
export interface OffsetDateTimeSample {
  /** The Offset_DateTime text, e.g. `2025-03-01T09:30:00.123+05:30`. */
  iso: string;
  /** The instant it denotes, Epoch_Ms (digits past milliseconds truncated). */
  epochMs: number;
  /** The UTC offset written in `iso`, in minutes (0 for `Z`). */
  offsetMinutes: number;
}

/**
 * A valid Offset_DateTime paired with its Epoch_Ms. With fewer than 3 fractional digits the
 * instant is floored to the precision written; digits past the 3rd are random and truncated.
 */
export function offsetDateTime(opts: OffsetDateTimeOptions = {}): fc.Arbitrary<OffsetDateTimeSample> {
  const min = opts.minMs ?? Date.UTC(1970, 0, 1, 0, 0, 1);
  const max = opts.maxMs ?? Date.UTC(2100, 0, 1, 0, 0, 0);
  const digits =
    opts.fractionDigits === undefined ? fc.integer({ min: 0, max: 9 }) : fc.constant(opts.fractionDigits);
  const offset: fc.Arbitrary<number | "Z"> =
    opts.zulu === true
      ? fc.constant("Z")
      : fc.oneof(fc.constant<"Z">("Z"), fc.integer({ min: -840, max: 840 }));
  return fc
    .record({ ms: msBetween(min, max), digits, offset, extra: fixedString(DIGITS, 6) })
    .map(({ ms, digits: d, offset: off, extra }) => {
      const step = d >= 3 ? 1 : 10 ** (3 - d);
      const epochMs = ms - (((ms % step) + step) % step);
      const offsetMinutes = off === "Z" ? 0 : off;
      const local = new Date(epochMs + offsetMinutes * 60_000);
      const pad = (n: number, w = 2): string => String(n).padStart(w, "0");
      const msPart = pad(((epochMs % 1000) + 1000) % 1000, 3);
      const fraction = d > 0 ? `.${(msPart + extra).slice(0, d)}` : "";
      const abs = Math.abs(offsetMinutes);
      const zone =
        off === "Z" ? "Z" : `${offsetMinutes < 0 ? "-" : "+"}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
      const iso =
        `${pad(local.getUTCFullYear(), 4)}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}` +
        `T${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}` +
        `${fraction}${zone}`;
      return { iso, epochMs, offsetMinutes, year: local.getUTCFullYear() };
    })
    .filter((s) => s.epochMs >= min && s.epochMs <= max && s.year >= 0 && s.year <= 9999)
    .map(({ iso, epochMs, offsetMinutes }) => ({ iso, epochMs, offsetMinutes }));
}

// ---------------------------------------------------------------------------------------------
// Times
// ---------------------------------------------------------------------------------------------

const REALISTIC_MIN = Date.UTC(2015, 0, 1);
const REALISTIC_MAX = Date.UTC(2030, 0, 1);
const DATE_LIMIT = 8.64e15;

/** Ages (Days) at and around every signal threshold. */
const BOUNDARY_AGES = [0, 0.5, 6.99, 7, 7.01, 13.99, 14, 29.99, 30, 59.99, 60, 60.01, 105, 179.99, 180, 180.01, 183, 364.99, 365, 366, 525];

/** Times with no relation to `now`: realistic, extreme, fractional and non-finite. */
const absoluteTime: fc.Arbitrary<number> = fc.oneof(
  { weight: 6, arbitrary: msBetween(REALISTIC_MIN, REALISTIC_MAX) },
  { weight: 1, arbitrary: msBetween(-DATE_LIMIT, DATE_LIMIT) },
  {
    weight: 1,
    arbitrary: fc.constantFrom(0, 1, -1, DATE_LIMIT, -DATE_LIMIT, Number.MAX_SAFE_INTEGER, Number.MAX_VALUE, -Number.MAX_VALUE, Number.MIN_VALUE),
  },
  { weight: 1, arbitrary: fc.double({ noNaN: true, noDefaultInfinity: true }) },
  { weight: 1, arbitrary: nonFinite },
);

/** An age in Days: boundary values or any fractional value in [0, max]. */
function ageDays(min: number, max: number): fc.Arbitrary<number> {
  const boundaries = BOUNDARY_AGES.filter((d) => d >= min && d <= max);
  const range = fc.double({ min, max, noNaN: true });
  return boundaries.length > 0 ? fc.oneof(fc.constantFrom(...boundaries), range) : range;
}

/** `now − age`, rounded to an integer Epoch_Ms. */
function before(now: number, age: fc.Arbitrary<number>): fc.Arbitrary<number> {
  return age.map((d) => Math.round(now - d * DAY));
}

type TimeKind = "any" | "old" | "recent";

/**
 * A time field. `any`: past, future, absolute and non-finite. `old`: mostly ages ≥ 30 Days.
 * `recent`: mostly 0–7 Days before `now`. `old`/`recent` need a finite `now` to mean anything.
 */
function timeArb(now: number | undefined, kind: TimeKind): fc.Arbitrary<number> {
  if (now === undefined || !Number.isFinite(now)) return absoluteTime;
  const future = fc.integer({ min: 1, max: 3650 }).map((d) => Math.round(now + d * DAY));
  const past = before(now, ageDays(0, 2000));
  if (kind === "old") {
    return fc.oneof(
      { weight: 8, arbitrary: before(now, ageDays(30, 1500)) },
      { weight: 1, arbitrary: past },
      { weight: 1, arbitrary: future },
    );
  }
  if (kind === "recent") {
    return fc.oneof(
      { weight: 8, arbitrary: before(now, ageDays(0, 7)) },
      { weight: 1, arbitrary: past },
      { weight: 1, arbitrary: future },
    );
  }
  return fc.oneof(
    { weight: 5, arbitrary: past },
    { weight: 2, arbitrary: future },
    { weight: 2, arbitrary: absoluteTime },
  );
}

/** Options for {@link arbitraryNow}. */
export interface NowOptions {
  /** Only finite values (Property 2). Default false. */
  finite?: boolean;
  /** Only realistic finite values on both sides of the Ontario start date. Default false. */
  biased?: boolean;
}

/**
 * A scoring time `now`. Mostly 2024–2028 (both sides of the Ontario in-force date, including
 * the exact boundary), sometimes far past/future, fractional or non-finite.
 */
export function arbitraryNow(opts: NowOptions = {}): fc.Arbitrary<number> {
  const inForce = WEIGHTS.ontario.inForceFrom;
  const realistic = fc.oneof(
    { weight: 8, arbitrary: msBetween(Date.UTC(2024, 0, 1), Date.UTC(2028, 0, 1)) },
    { weight: 1, arbitrary: fc.constantFrom(inForce - 1, inForce, inForce + 1) },
  );
  if (opts.biased === true) return realistic;
  const finiteWide = fc.oneof(
    { weight: 6, arbitrary: realistic },
    { weight: 1, arbitrary: msBetween(-DATE_LIMIT, DATE_LIMIT) },
    { weight: 1, arbitrary: fc.double({ noNaN: true, noDefaultInfinity: true }) },
  );
  if (opts.finite === true) return finiteWide;
  return fc.oneof({ weight: 9, arbitrary: finiteWide }, { weight: 1, arbitrary: nonFinite });
}

/** A `retrievedAt`: mostly a finite Epoch_Ms, sometimes non-finite (unless biased). */
function retrievedAtArb(biased: boolean): fc.Arbitrary<number> {
  const finite = msBetween(Date.UTC(2024, 0, 1), Date.UTC(2028, 0, 1));
  return fc.oneof(
    { weight: biased ? 19 : 6, arbitrary: finite },
    { weight: 1, arbitrary: fc.oneof(nonFinite, fc.constantFrom(0, -1, 0.5)) },
  );
}

// ---------------------------------------------------------------------------------------------
// URLs
// ---------------------------------------------------------------------------------------------

/** Strings that are not Valid_Source URLs (not `https:`, not absolute, or not parseable). */
const INVALID_URLS = [
  "",
  "not a url",
  "https://",
  "http://boards-api.greenhouse.io/v1/boards/x/jobs",
  "ftp://example.com/x",
  "javascript:alert(1)",
  "//example.com/x",
  "/v1/boards/x/jobs",
];

function invalidOr(valid: fc.Arbitrary<string>, biased: boolean): fc.Arbitrary<string> {
  return fc.oneof(
    { weight: biased ? 19 : 5, arbitrary: valid },
    { weight: 1, arbitrary: fc.oneof(fc.constantFrom(...INVALID_URLS), fc.string({ maxLength: 20 })) },
  );
}

/** The provider API URL a board is fetched from (Requirement 4). */
function apiUrl(provider: Provider, board: string): string {
  switch (provider) {
    case "greenhouse":
      return `https://boards-api.greenhouse.io/v1/boards/${board}/jobs?content=true`;
    case "lever":
      return `https://api.lever.co/v0/postings/${board}?mode=json`;
    case "ashby":
      return `https://api.ashbyhq.com/posting-api/job-board/${board}?includeCompensation=true`;
  }
}

/** The public posting page URL (canonical form). */
function pageUrl(provider: Provider, board: string, id: string): string {
  switch (provider) {
    case "greenhouse":
      return `https://job-boards.greenhouse.io/${board}/jobs/${id}`;
    case "lever":
      return `https://jobs.lever.co/${board}/${id}`;
    case "ashby":
      return `https://jobs.ashbyhq.com/${board}/${id}`;
  }
}

function sourceUrlArb(provider: Provider, board: string, biased: boolean): fc.Arbitrary<string> {
  return invalidOr(
    fc.oneof(
      { weight: 4, arbitrary: fc.constant(apiUrl(provider, board)) },
      { weight: 1, arbitrary: fc.constant("https://api.eu.lever.co/v0/postings/x?mode=json") },
    ),
    biased,
  );
}

const archiveUrlArb = (biased: boolean): fc.Arbitrary<string> =>
  invalidOr(
    fc.constantFrom(
      "https://web.archive.org/web/20240101000000/https://job-boards.greenhouse.io/airbnb/jobs/1001",
      "https://web.archive.org/web/20240601000000/https://job-boards.greenhouse.io/airbnb/jobs/1002",
      "https://web.archive.org/web/20250101000000/https://jobs.lever.co/palantir/1003",
    ),
    biased,
  );

const warnUrlArb = (biased: boolean): fc.Arbitrary<string> =>
  invalidOr(
    fc.constantFrom(
      "https://edd.ca.gov/siteassets/files/jobs_and_training/warn/warn_report.xlsx",
      "https://www.nj.gov/labor/lwdhome/warn/2025/notice.html",
      "https://dol.ny.gov/warn-notices",
    ),
    biased,
  );

// ---------------------------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------------------------

/** Fragments that can trigger or switch off phrase-based signals. */
const PHRASE_FRAGMENTS: readonly string[] = [
  ...WEIGHTS.evergreen.phrases,
  ...WEIGHTS.affirmativeVacancyPhrases,
  ...WEIGHTS.negativeVacancyPhrases,
  WEIGHTS.canonicalVacancySentence,
];

/** Ordinary and tricky text: near-misses, HTML, entities, whitespace runs, banned words. */
const NOISE_FRAGMENTS: readonly string[] = [
  "We build reliable systems.",
  "Join our team in this new role you will grow.",
  "data pipeline",
  "Talent   Community",
  "<p>talent</p><p>pipeline</p>",
  "&amp; benefits &nbsp;",
  "USB",
  "familiar",
  "not an existing",
  "existing",
  "\t\n  ",
  "café",
  ...BANNED_SAMPLES,
];

const TITLES: readonly string[] = [
  "Software Engineer",
  "software   engineer",
  "Senior Data Engineer",
  "Fraud Analyst",
  "Talent Community",
  "General Application",
  "Recruiter",
  "",
  "   ",
];

/** Free text built from phrase, noise and random fragments (may be empty). */
function textArb(biased: boolean): fc.Arbitrary<string> {
  return fc
    .array(
      fc.oneof(
        { weight: biased ? 4 : 2, arbitrary: fc.constantFrom(...PHRASE_FRAGMENTS) },
        { weight: 3, arbitrary: fc.constantFrom(...NOISE_FRAGMENTS) },
        { weight: 1, arbitrary: fc.string({ maxLength: 30 }) },
        { weight: 1, arbitrary: fc.string({ unit: "binary", maxLength: 10 }) },
      ),
      { maxLength: 6 },
    )
    .map((parts) => parts.join(" "));
}

/** Text with an evergreen phrase injected at a random fragment position. */
function evergreenInjected(): fc.Arbitrary<string> {
  return fc
    .tuple(textArb(false), fc.constantFrom(...WEIGHTS.evergreen.phrases), fc.boolean())
    .map(([text, phrase, front]) => (front ? `${phrase} ${text}` : `${text} ${phrase}`));
}

const ONTARIO_LOCATIONS = [
  "Toronto, ON",
  "Toronto, Ontario, Canada",
  "Ottawa",
  "London, ON",
  "Waterloo, Ontario",
  "Remote - ON, Canada",
];

const OTHER_LOCATIONS = [
  "London, UK",
  "London",
  "Ontario, California",
  "Ontario, CA",
  "Hamilton, New Zealand",
  "Waterloo, IA",
  "San Francisco, CA",
  "New York, NY",
  "Remote, US",
  "Remote",
  "",
];

function locationsArb(biased: boolean): fc.Arbitrary<string[]> {
  return fc.array(
    fc.oneof(
      { weight: biased ? 4 : 1, arbitrary: fc.constantFrom(...ONTARIO_LOCATIONS) },
      { weight: 2, arbitrary: fc.constantFrom(...OTHER_LOCATIONS) },
      { weight: 1, arbitrary: fc.string({ maxLength: 20 }) },
    ),
    { minLength: biased ? 1 : 0, maxLength: 3 },
  );
}

// ---------------------------------------------------------------------------------------------
// Pay ranges
// ---------------------------------------------------------------------------------------------

/** A Pay_Range satisfying the constraints: finite `0 < min ≤ max`, non-empty `currency`. */
export const validPayRange: fc.Arbitrary<PayRange> = fc
  .tuple(
    fc.double({ min: 0.01, max: 1e7, noNaN: true }),
    fc.double({ min: 0, max: 1e7, noNaN: true }),
    fc.constantFrom("USD", "CAD", "EUR", "GBP", "x"),
  )
  .map(([min, extra, currency]) => ({ min, max: min + extra, currency }));

/** A PayRange object that fails the Pay_Range constraints. */
export const invalidPayRange: fc.Arbitrary<PayRange> = fc.oneof(
  validPayRange.map((p) => ({ ...p, currency: "" })),
  validPayRange.filter((p) => p.max > p.min).map((p) => ({ ...p, min: p.max, max: p.min })),
  validPayRange.map((p) => ({ ...p, min: 0 })),
  validPayRange.map((p) => ({ ...p, min: -p.min, max: -p.min })),
  fc.record({ min: nonFinite, max: fc.double(), currency: fc.constant("USD") }, { noNullPrototype: true }),
  fc.record({ min: fc.constant(1), max: nonFinite, currency: fc.constant("USD") }, { noNullPrototype: true }),
);

// ---------------------------------------------------------------------------------------------
// Postings and boards
// ---------------------------------------------------------------------------------------------

function postingFor(provider: Provider, board: string, opts: GenOptions): fc.Arbitrary<Posting> {
  const biased = opts.biased === true;
  const title = biased
    ? fc.oneof({ weight: 3, arbitrary: fc.constantFrom(...TITLES) }, { weight: 1, arbitrary: evergreenInjected() })
    : fc.oneof({ weight: 2, arbitrary: fc.constantFrom(...TITLES) }, { weight: 1, arbitrary: textArb(false) });
  const description = biased
    ? fc.oneof({ weight: 3, arbitrary: evergreenInjected() }, { weight: 1, arbitrary: textArb(true) })
    : fc.oneof({ weight: 4, arbitrary: textArb(false) }, { weight: 1, arbitrary: fc.constant("") });
  return fc
    .record(
      {
        provider: fc.constant(provider),
        board: fc.constant(board),
        id: postingId(provider),
        requisitionId: maybe(fc.constantFrom("3590031", "R-100", "R-101", "", " "), 2),
        title,
        locations: locationsArb(biased),
        url: fc.oneof({ weight: 4, arbitrary: fc.constant("canonical") }, { weight: 1, arbitrary: fc.constantFrom("", "not a url") }),
        firstPublishedAt: maybe(timeArb(opts.now, biased ? "old" : "any"), biased ? 10 : 3),
        updatedAt: maybe(timeArb(opts.now, biased ? "recent" : "any"), biased ? 4 : 2),
        descriptionText: description,
        payRange: maybe(fc.oneof(validPayRange, invalidPayRange), 2),
        isListed: maybe(fc.boolean(), 2),
        sourceUrl: sourceUrlArb(provider, board, biased),
        retrievedAt: retrievedAtArb(biased),
      },
      { noNullPrototype: true },
    )
    .map((p) => stripUndefined({ ...p, url: p.url === "canonical" ? pageUrl(provider, board, p.id) : p.url }));
}

/**
 * A normalized Posting. Covers absent optionals, empty strings, non-finite and future times,
 * invalid pay ranges, invalid sources, Ontario and look-alike locations, and banned words in
 * titles and descriptions. `{ biased: true }` adds old dates, recent updates, injected evergreen
 * phrases, Ontario locations and Valid_Sources.
 */
export function arbitraryPosting(opts: PostingOptions = {}): fc.Arbitrary<Posting> {
  const provider = opts.provider === undefined ? fc.constantFrom(...PROVIDERS) : fc.constant(opts.provider);
  const board = opts.board === undefined ? boardToken : fc.constant(opts.board);
  return fc.tuple(provider, board).chain(([p, b]) => postingFor(p, b, opts));
}

/** 3 to 14 Postings sharing a requisition id, content, or both, with distinct ids. */
function cloneGroupArb(provider: Provider, board: string, opts: GenOptions): fc.Arbitrary<Posting[]> {
  return fc
    .record({
      base: postingFor(provider, board, opts),
      ids: fc.uniqueArray(postingId(provider), { minLength: 3, maxLength: 14 }),
      kind: fc.constantFrom("requisition", "content", "both"),
      requisitionId: fc.constantFrom("3590031", "R-100"),
    })
    .map(({ base, ids, kind, requisitionId }) => {
      const description =
        kind !== "requisition" && normalizeText(base.descriptionText) === ""
          ? "Build reliable systems with our team."
          : base.descriptionText;
      return ids.map((id) => {
        const copy: Posting = { ...base, id, locations: [...base.locations], descriptionText: description };
        if (kind !== "content") copy.requisitionId = requisitionId;
        return copy;
      });
    });
}

/** Replicates a few template postings up to 5,000 times with distinct, provider-valid ids. */
function largePostings(provider: Provider, board: string, opts: GenOptions): fc.Arbitrary<Posting[]> {
  return fc
    .tuple(fc.array(postingFor(provider, board, opts), { minLength: 1, maxLength: 4 }), fc.integer({ min: 1, max: 5000 }))
    .map(([templates, n]) =>
      Array.from({ length: n }, (_, i) => {
        const template = templates[i % templates.length] as Posting;
        const id =
          provider === "greenhouse" ? String(4_000_000 + i) : `00000000-0000-4000-8000-${i.toString(16).padStart(12, "0")}`;
        return { ...template, id, locations: [...template.locations] };
      }),
    );
}

function postingsArb(provider: Provider, board: string, opts: BoardOptions): fc.Arbitrary<Posting[]> {
  const biased = opts.biased === true;
  const maxLength = opts.maxPostings ?? 12;
  const ordinary = fc
    .tuple(fc.array(postingFor(provider, board, opts), { maxLength }), fc.boolean())
    .map(([postings, duplicate]) => {
      // Sometimes repeat the first id at the end (Requirement 9.7 keeps duplicate ids).
      const first = postings[0];
      const last = postings[postings.length - 1];
      if (duplicate && first !== undefined && last !== undefined && postings.length > 1) {
        postings[postings.length - 1] = { ...last, id: first.id };
      }
      return postings;
    });
  const cloneHeavy = fc
    .tuple(fc.array(postingFor(provider, board, opts), { maxLength: 4 }), cloneGroupArb(provider, board, opts), fc.nat())
    .map(([others, clones, at]) => {
      const i = others.length === 0 ? 0 : at % (others.length + 1);
      return [...others.slice(0, i), ...clones, ...others.slice(i)];
    });
  const normal = fc.oneof({ weight: biased ? 1 : 4, arbitrary: ordinary }, { weight: biased ? 2 : 1, arbitrary: cloneHeavy });
  if (opts.large !== true) return normal;
  return fc.oneof({ weight: 49, arbitrary: normal }, { weight: 1, arbitrary: largePostings(provider, board, opts) });
}

/**
 * A Board whose postings share its provider and token. Ordinary boards hold up to
 * `maxPostings` (default 12), sometimes with a repeated id; clone-heavy boards add a group of 3
 * to 14 postings sharing a requisition id and/or content. `{ large: true }` rarely emits up to
 * 5,000 postings.
 */
export function arbitraryBoard(opts: BoardOptions = {}): fc.Arbitrary<Board> {
  const biased = opts.biased === true;
  const provider = opts.provider === undefined ? fc.constantFrom(...PROVIDERS) : fc.constant(opts.provider);
  const token = opts.board === undefined ? boardToken : fc.constant(opts.board);
  return fc.tuple(provider, token).chain(([p, b]) =>
    fc
      .record(
        {
          provider: fc.constant(p),
          board: fc.constant(b),
          companyName: maybe(fc.constantFrom("Airbnb", "Acme Corp, Inc.", "Fraud Detection Ltd", ""), 2),
          postings: postingsArb(p, b, opts),
          skippedCount: fc.oneof(fc.constant(0), fc.nat({ max: 5 })),
          sourceUrl: sourceUrlArb(p, b, biased),
          retrievedAt: retrievedAtArb(biased),
        },
        { noNullPrototype: true },
      )
      .map(stripUndefined),
  );
}

// ---------------------------------------------------------------------------------------------
// External_Data
// ---------------------------------------------------------------------------------------------

function captureArb(opts: ExternalOptions, biased: boolean): fc.Arbitrary<HistoryCapture> {
  const ids = ["1001", "1002", "1003", ...(opts.postingId === undefined ? [] : [opts.postingId])];
  return fc.record(
    {
      postingId: fc.oneof({ weight: 4, arbitrary: fc.constantFrom(...ids) }, { weight: 1, arbitrary: fc.string({ maxLength: 8 }) }),
      title: fc.oneof(
        { weight: 2, arbitrary: fc.constant(opts.title ?? "Software Engineer") },
        { weight: 1, arbitrary: fc.constantFrom(...TITLES) },
        { weight: 1, arbitrary: textArb(false) },
      ),
      capturedAt: timeArb(opts.now, "any"),
      archiveUrl: archiveUrlArb(biased),
      retrievedAt: retrievedAtArb(biased),
    },
    { noNullPrototype: true },
  );
}

/** Two or more captures with distinct ids and the scored title, with Valid_Sources. */
function repostCaptures(opts: ExternalOptions): fc.Arbitrary<HistoryCapture[]> {
  return fc
    .tuple(
      fc.uniqueArray(fc.constantFrom("1001", "1002", "1003", "1004"), { minLength: 2, maxLength: 4 }),
      fc.array(timeArb(opts.now, "old"), { minLength: 4, maxLength: 4 }),
      archiveUrlArb(true),
      retrievedAtArb(true),
    )
    .map(([ids, times, archiveUrl, retrievedAt]) =>
      ids.map((postingId, i) => ({
        postingId,
        title: opts.title ?? "Software Engineer",
        capturedAt: times[i] ?? 0,
        archiveUrl,
        retrievedAt,
      })),
    );
}

function listingArb(opts: ExternalOptions, biased: boolean): fc.Arbitrary<NonNullable<HistorySummary["continuousListing"]>> {
  const now = opts.now;
  const span =
    biased && now !== undefined && Number.isFinite(now)
      ? fc.tuple(ageDays(183, 900), ageDays(0, 60)).map(([length, endAge]) => {
          const to = Math.round(now - endAge * DAY);
          return { from: to - Math.round(length * DAY), to };
        })
      : fc.record({ from: timeArb(now, "any"), to: timeArb(now, "any") });
  return fc
    .tuple(span, archiveUrlArb(biased), retrievedAtArb(biased))
    .map(([{ from, to }, archiveUrl, retrievedAt]) => ({ from, to, archiveUrl, retrievedAt }));
}

function historyArb(opts: ExternalOptions, biased: boolean): fc.Arbitrary<HistorySummary> {
  const noise = fc.array(captureArb(opts, biased), { maxLength: biased ? 3 : 6 });
  const captures = biased
    ? fc
        .tuple(fc.oneof({ weight: 3, arbitrary: repostCaptures(opts) }, { weight: 1, arbitrary: fc.constant([]) }), noise)
        .map(([trigger, rest]) => [...trigger, ...rest])
    : noise;
  return fc
    .record(
      { captures, continuousListing: maybe(listingArb(opts, biased), biased ? 4 : 2) },
      { noNullPrototype: true },
    )
    .map(stripUndefined);
}

function layoffArb(opts: ExternalOptions, biased: boolean): fc.Arbitrary<LayoffNotice> {
  const now = opts.now;
  const noticeDate =
    biased && now !== undefined && Number.isFinite(now)
      ? fc.oneof({ weight: 4, arbitrary: before(now, ageDays(0, 180)) }, { weight: 1, arbitrary: timeArb(now, "any") })
      : timeArb(now, "any");
  return fc
    .record(
      {
        employer: fc.constantFrom("Airbnb, Inc.", "Acme Corp", "Fraud Prevention Ltd", ""),
        noticeDate,
        sourceUrl: warnUrlArb(biased),
        retrievedAt: retrievedAtArb(biased),
        location: maybe(fc.constantFrom("San Francisco, CA", "Toronto, ON", ""), 2),
        affectedCount: maybe(
          fc.oneof({ weight: 3, arbitrary: fc.integer({ min: 1, max: 5000 }) }, { weight: 1, arbitrary: fc.constantFrom(0, -3, 2.5, NaN, Infinity) }),
          2,
        ),
        // verdict-specifics: valid codes, invalid codes and banned strings.
        state: maybe(
          fc.oneof(
            { weight: 3, arbitrary: fc.constantFrom(...WEIGHTS.ontario.usStateCodes) },
            { weight: 1, arbitrary: fc.constantFrom("ZZ", "ca", "California", "", " CA") },
            { weight: 1, arbitrary: fc.constantFrom(...BANNED_SAMPLES) },
          ),
          2,
        ),
      },
      { noNullPrototype: true },
    )
    .map(stripUndefined);
}

/**
 * External_Data with `history` and `layoffs` each present or absent. Captures reuse
 * `opts.title`/`opts.postingId` so they can match the scored posting. `{ biased: true }` always
 * populates both members with records that trigger `reposted` and `layoffs` (2+ distinct ids
 * with the scored title, a 183+ Day listing span, notices in the last 180 Days), plus noise.
 */
export function arbitraryExternal(opts: ExternalOptions = {}): fc.Arbitrary<ExternalData> {
  const biased = opts.biased === true;
  const layoffs = fc.array(layoffArb(opts, biased), { minLength: biased ? 1 : 0, maxLength: 4 });
  const freq = biased ? 1000 : 2;
  return fc
    .record(
      { history: maybe(historyArb(opts, biased), freq), layoffs: maybe(layoffs, freq) },
      { noNullPrototype: true },
    )
    .map(stripUndefined);
}

// ---------------------------------------------------------------------------------------------
// Whole scoring inputs
// ---------------------------------------------------------------------------------------------

/** One complete Scorer input. */
export interface ScoringInput {
  posting: Posting;
  board: Board;
  external: ExternalData;
  now: number;
}

/** Options for {@link arbitraryScoringInput}. */
export interface ScoringInputOptions {
  /** Bias every part toward triggering signals (Property 3). */
  biased?: boolean;
  /** Rarely use a board of up to 5,000 postings (Property 4). */
  large?: boolean;
}

/**
 * A coherent `(posting, board, external, now)`: the posting shares the board's provider and
 * token and is either one of the board's postings or a new one, dates are generated around
 * `now`, and archive captures reuse the posting's title and id.
 */
export function arbitraryScoringInput(opts: ScoringInputOptions = {}): fc.Arbitrary<ScoringInput> {
  const biased = opts.biased === true;
  return arbitraryNow({ biased }).chain((now) =>
    arbitraryBoard(opts.large === true ? { now, biased, large: true } : { now, biased }).chain((board) => {
      const fresh = postingFor(board.provider, board.board, { now, biased });
      const posting =
        board.postings.length === 0
          ? fresh
          : fc.oneof(
              fresh,
              fc.nat({ max: board.postings.length - 1 }).map((i) => board.postings[i] as Posting),
            );
      return posting.chain((p) =>
        arbitraryExternal({ now, biased, title: p.title, postingId: p.id }).map((external) => ({
          posting: p,
          board,
          external,
          now,
        })),
      );
    }),
  );
}

// ---------------------------------------------------------------------------------------------
// Verdicts (Property 7)
// ---------------------------------------------------------------------------------------------

/** Any number: integers, fractions, extremes and non-finite values. */
const anyNumber: fc.Arbitrary<number> = fc.oneof(
  { weight: 4, arbitrary: fc.integer({ min: -200, max: 200 }) },
  { weight: 1, arbitrary: fc.double() },
  { weight: 1, arbitrary: nonFinite },
);

/** Text seeded with banned words: a banned sample alone, inside other text, or plain text. */
const bannedText: fc.Arbitrary<string> = fc.oneof(
  { weight: 2, arbitrary: fc.constantFrom(...BANNED_SAMPLES) },
  {
    weight: 2,
    arbitrary: fc
      .tuple(textArb(false), fc.constantFrom(...BANNED_SAMPLES))
      .map(([text, banned]) => `${text} ${banned} ${text}`),
  },
  { weight: 1, arbitrary: textArb(false) },
  { weight: 1, arbitrary: fc.string() },
);

/** A filler for template-shaped text: digits, dates, config literals or banned words. */
const templateFiller: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(...BANNED_SAMPLES),
  fc.nat().map(String),
  fc.constantFrom("2024-11-12", "2025-02-30", "+275760-09-13", "0742", "-3", "1e21"),
  fc.constantFrom(...WEIGHTS.evergreen.phrases, ...WEIGHTS.ontario.usStateCodes, "ZZ"),
  textArb(false),
);

/**
 * Evidence text shaped like each Apparition template (verdict-specifics), with adversarial
 * fillers, so the Describer's readers are exercised by Property 7.
 */
const templateShapedText: fc.Arbitrary<string> = fc.oneof(
  fc.tuple(templateFiller, templateFiller).map(([a, b]) => ageText(a, b)),
  templateFiller.map((a) => ageText(a)),
  fc.tuple(templateFiller, templateFiller).map(([a, b]) => refreshedText(a, b)),
  fc.tuple(templateFiller, fc.constantFrom<"requisition" | "content">("requisition", "content")).map(([a, k]) => clonesText(a, k)),
  templateFiller.map(evergreenText),
  fc.tuple(templateFiller, templateFiller).map(([a, b]) => repostCaptureText(a, b)),
  fc.tuple(templateFiller, templateFiller, templateFiller).map(([a, b, c]) => repostSpanText(a, b, c)),
  fc.tuple(templateFiller, templateFiller, templateFiller).map(([a, b, c]) => layoffText(a, b, c)),
  fc.tuple(templateFiller, templateFiller).map(([a, b]) => aliveFreshText(a, b)),
  fc.constantFrom(ALIVE_VACANCY_TEXT, ALIVE_PAY_TEXT),
);

const evidenceArb: fc.Arbitrary<EvidenceItem> = fc
  .record(
    {
      text: fc.oneof({ weight: 3, arbitrary: bannedText }, { weight: 2, arbitrary: templateShapedText }),
      sourceUrl: invalidOr(
        fc.constantFrom(
          "https://boards-api.greenhouse.io/v1/boards/airbnb/jobs?content=true",
          "https://api.lever.co/v0/postings/palantir?mode=json",
          "https://web.archive.org/web/20240101000000/https://jobs.lever.co/palantir/1003",
          WEIGHTS.ontario.sourceUrl,
        ),
        false,
      ),
      retrievedAt: fc.oneof({ weight: 3, arbitrary: msBetween(Date.UTC(2024, 0, 1), Date.UTC(2028, 0, 1)) }, { weight: 1, arbitrary: anyNumber }),
      quote: maybe(
        fc.oneof(
          { weight: 2, arbitrary: bannedText },
          // An Ontario marker inside banned text: only the marker may reach the prose.
          {
            weight: 1,
            arbitrary: fc
              .tuple(fc.constantFrom(...BANNED_SAMPLES), fc.constantFrom(...WEIGHTS.ontario.markersOntario))
              .map(([banned, marker]) => `${banned} ${marker} ${banned}`),
          },
        ),
        2,
      ),
    },
    { noNullPrototype: true },
  )
  .map(stripUndefined);

const signalResultArb: fc.Arbitrary<SignalResult> = fc.record(
  {
    id: fc.oneof(
      { weight: 4, arbitrary: fc.constantFrom(...SIGNAL_ORDER) },
      { weight: 1, arbitrary: fc.constantFrom(...BANNED_SAMPLES) },
      { weight: 1, arbitrary: fc.string({ maxLength: 12 }) },
    ),
    label: bannedText,
    points: fc.oneof({ weight: 3, arbitrary: fc.integer({ min: -25, max: 40 }) }, { weight: 1, arbitrary: anyNumber }),
    evidence: fc.array(evidenceArb, { maxLength: 4 }),
  },
  { noNullPrototype: true },
);

/** Values outside {@link Band}, cast so adversarial Verdicts type-check. */
const invalidBand: fc.Arbitrary<Band> = fc
  .constantFrom("", "ghost", "Likely ghost", "fake", "ALIVE")
  .map((s) => s as string as Band);

/**
 * An adversarial Verdict for the Describer (Property 7): banned words in signal `id`, `label`,
 * evidence `text` and `quote`; non-finite and fractional `rawScore`, `score`, `points`,
 * `retrievedAt` and `computedAt`; invalid sources; occasional bands outside {@link Band}; and
 * signal ids outside Signal_Order. Fields need not agree with each other.
 */
export function arbitraryVerdict(): fc.Arbitrary<Verdict> {
  return fc.record(
    {
      ref: arbitraryPostingRef(),
      rawScore: anyNumber,
      score: fc.oneof({ weight: 3, arbitrary: fc.integer({ min: 0, max: 100 }) }, { weight: 1, arbitrary: anyNumber }),
      band: fc.oneof({ weight: 4, arbitrary: fc.constantFrom(...BANDS) }, { weight: 1, arbitrary: invalidBand }),
      signals: fc.array(signalResultArb, { maxLength: 10 }),
      computedAt: fc.oneof(msBetween(Date.UTC(2024, 0, 1), Date.UTC(2028, 0, 1)), anyNumber),
    },
    { noNullPrototype: true },
  );
}
