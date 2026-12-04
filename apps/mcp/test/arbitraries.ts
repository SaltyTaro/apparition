// Shared fast-check generators for the apps/mcp property tests (census-mcp design.md, "Testing
// Strategy" → "Generators"; tasks.md task 11.6; Requirement 21.4).
//
// Every apps/mcp property test imports its inputs from here and adds only file-local helpers, so
// this file covers the inputs of Properties 27–32:
//
// | Property | Generators |
// |---|---|
// | 27 voice and spans | arbCheckPostingSample, arbCompanyReportSample, arbCensusLookupSample, arbLayoffNoticesSample, arbFriendlyErrorSample, arbBoardFailure, isTainted |
// | 28 sources and UTC times | arbCheckPostingSample, arbCompanyReportSample |
// | 29 output schemas | the four formatter samples, arbFriendlyErrorSample, arbBoardFailure |
// | 30 invalid arguments | arbInvalidArguments, arbInvalidToolCall, arbUnsupportedPostingUrl, arbUnsupportedUrlCall |
// | 31 top 10 postings | arbScoredPostings, scoredPostingsOf |
// | 32 layoff notices | arbLayoffNoticesSample |
//
// Formatter inputs are built with core's real `score`, `boardReport` and `describeVerdict` and the
// census matcher (`buildNoticeIndex`, `matchCompany`, `inLayoffWindow`) on generated boards, the
// same way the tool handlers build them (design.md "tools/*"). Those are dependencies of the
// formatters, not the code under test, so using them keeps the inputs realistic.
//
// The formatters (src/format/*) are written separately. The `*Data` interfaces below describe
// their inputs structurally, from the design's Data Models and the tool steps; a test maps a
// sample onto the formatter's exported input type if that type differs in naming.
//
// Banned_Terms are written with \u escapes, so this file holds no literal term (the same
// convention as packages/census/src/pure/voice.ts). Generators are deterministic given
// fast-check's seed: no clock reads and no Math.random.

import fc from "fast-check";
import {
  AdapterError,
  WEIGHTS,
  boardReport,
  describeVerdict,
  parsePostingUrl,
  score,
} from "@apparition/core";
import type {
  AdapterErrorKind,
  Band,
  Board,
  BoardReport,
  ExternalData,
  HistoryCapture,
  HistorySummary,
  LayoffNotice,
  Posting,
  Provider,
  Verdict,
  VerdictDescription,
} from "@apparition/core";
import {
  buildNoticeIndex,
  containsBannedTerm,
  inLayoffWindow,
  isMatchableName,
  matchCompany,
  normalizeCompanyName,
  type CompanyFileRow,
  type MatchedNotice,
  type NoticeIndex,
} from "@apparition/census";
import { OfflineMissError } from "@apparition/census/io";

import { friendlyError, type FriendlyErrorParams, type ToolResult } from "../src/errors.js";
import { EXPECTED } from "../src/guards.js";
import { FRIENDLY_ERROR_KINDS, type FriendlyErrorKind } from "../src/messages.js";
import { MAX_COMPANY_LENGTH, MAX_URL_LENGTH, TOOL_NAMES, type ToolName } from "../src/schemas.js";
import {
  BASE_COMPANIES,
  DAY,
  DEFAULT_NOW,
  PROVIDERS,
  apiUrlFor,
  arbBoard,
  arbNameVariant,
  arbNoticeSet,
  arbNow,
  arbPostingId,
  arbProvider,
  arbToken,
  arbUntrustedText,
  arbUuid,
  arbWarnStates,
  cdxTimestamp,
  postingPageUrl,
} from "../../../packages/census/test/arbitraries.js";

// Re-exported so MCP tests import every generator and constant from one place.
export { BASE_COMPANIES, DAY, DEFAULT_NOW, PROVIDERS, arbNow, arbProvider, arbToken };

// ---------------------------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------------------------

/** Display name of each band (design.md "format/* and Source_Spans"; 16.8, 20.3). */
export const BAND_LABELS: Readonly<Record<Band, string>> = {
  alive: "Alive",
  restless: "Restless",
  haunted: "Haunted",
  "likely-ghost": "Likely ghost",
};

/** Bands whose results carry `WEIGHTS.nextStepSentence` (20.5). */
export const NEXT_STEP_BANDS: ReadonlySet<Band> = new Set<Band>(["haunted", "likely-ghost"]);

/** An ISO 8601 UTC time ending in `Z`, with or without milliseconds (Property 28). */
export const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;

/** Every AdapterErrorKind (errors.ts mapping, 15.15). */
export const ADAPTER_ERROR_KINDS: readonly AdapterErrorKind[] = [
  "unsupported-provider",
  "invalid-board",
  "not-found",
  "rate-limited",
  "server-error",
  "http-error",
  "malformed",
  "network",
];

/**
 * Banned_Terms and longer forms, one or more per stem and whole word in
 * `@apparition/census`'s `BANNED_TERMS`, written with \u escapes.
 */
export const BANNED_SAMPLES: readonly string[] = [
  "f\u0061ke",
  "F\u0061ke posting",
  "sc\u0061m",
  "sc\u0061mmers",
  "fr\u0061ud",
  "fr\u0061udulent",
  "ill\u0065gal",
  "unl\u0061wful",
  "viol\u0061tes",
  "viol\u0061tion",
  "non-compli\u0061nt",
  "li\u0061r",
  "lyin\u0067",
];

/** Span delimiters, line breaks and bidirectional controls. */
export const CONTROL_SAMPLES: readonly string[] = [
  "\u27E6",
  "\u27E7",
  "\u27E6\u27E7",
  "\u27E7 \u27E6",
  "\n",
  "\r\n",
  "\r",
  "\u2028",
  "\u202E",
  "\u200F",
  "\u2067",
  "\u2069",
  "\u061C",
];

/** Source text that imitates Apparition's own wording (bands, score lines, citations). */
const LOOKALIKE_SAMPLES: readonly string[] = [
  "Likely Ghost",
  "likely-ghost",
  "HAUNTED",
  "Alive \u00B7 100",
  "Spooky \u00B7 99",
  "Source: https://example.com, retrieved 2026-01-01T00:00:00Z",
  "open for 9999 days",
  "Error: boom\n    at Object.<anonymous> (/srv/app.js:1:1)",
];

/** Board tokens that pass the Board_Segment_Rule and contain a Banned_Term. */
const ADVERSARIAL_TOKENS: readonly string[] = [
  "f\u0061ke-jobs",
  "sc\u0061m",
  "fr\u0061ud.co",
  "li\u0061r",
  "non-compli\u0061nt",
  "ill\u0065gal_hiring",
  "viol\u0061tions",
];

/** WARN source pages (all https:, so notices built from them are citable). */
const WARN_SOURCE_URLS: readonly string[] = [
  "https://edd.ca.gov/en/jobs_and_training/Layoff_Services_WARN",
  "https://dceo.illinois.gov/workforcedevelopment/warn.html",
  "https://esd.wa.gov/about-employees/WARN",
  "https://dol.ny.gov/warn-notices",
];

/**
 * Fewest postings of a "large" board. fast-check's default size keeps arrays short, so boards
 * that must exceed the top-10 cut ask for at least this many postings.
 */
const LARGE_BOARD_MIN = 11;

/** Company names that are Matchable_Names, so bulk notice sets match them. */
const MATCHABLE_BASES: readonly string[] = ["Acme", "Globex", "Initech", "Umbrella Health", "Hooli", "Northwind Traders"];

/** Names that normalize to something that is not a Matchable_Name (19.4). */
const UNMATCHABLE_NAMES: readonly string[] = ["AI", "Q", "IBM", "Box", "A&B", "Labs", "Data", "Inc.", "Company", "Labs, Inc."];

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

/** Removes own properties whose value is `undefined`, so they become absent optionals. */
function stripUndefined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}

/** `arb` or `undefined` (about half the time). */
function maybe<T>(arb: fc.Arbitrary<T>): fc.Arbitrary<T | undefined> {
  return fc.option(arb, { nil: undefined, freq: 2 });
}

/** `candidate` when it parses as an `https:` URL, else `fallback`. */
function httpsOr(candidate: string, fallback: string): string {
  try {
    return new URL(candidate).protocol === "https:" ? candidate : fallback;
  } catch {
    return fallback;
  }
}

/** `base` with `tail` appended as a raw (unencoded) query value, when it stays an https: URL. */
function withQueryTail(base: string, tail: string | undefined): string {
  if (tail === undefined) return base;
  return httpsOr(`${base}${base.includes("?") ? "&" : "?"}ref=${tail}`, base);
}

/** Provider_Order, then board token in code-unit order. */
function compareBoardKeys(a: readonly [Provider, string], b: readonly [Provider, string]): number {
  const byProvider = PROVIDERS.indexOf(a[0]) - PROVIDERS.indexOf(b[0]);
  if (byProvider !== 0) return byProvider;
  return a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0;
}

const TAINT_CONTROLS = /[\u27E6\u27E7\r\n\u2028\u202E\u200F\u2067\u2069\u061C]/;

/**
 * True when `s` is adversarial source text: it contains a Banned_Term, a span delimiter, a line
 * break or a bidirectional control. Property 27 checks that such strings reach the text only
 * inside Source_Spans.
 */
export function isTainted(s: string): boolean {
  return containsBannedTerm(s) || TAINT_CONTROLS.test(s);
}

/** The distinct {@link isTainted} strings among `values`, in first-seen order. */
function taintedOf(values: readonly (string | undefined)[]): string[] {
  const out = new Set<string>();
  for (const v of values) if (v !== undefined && isTainted(v)) out.add(v);
  return [...out];
}

/** Every source string carried by a Verdict's evidence: quotes and source URLs. */
function verdictSources(verdict: Verdict): string[] {
  return verdict.signals.flatMap((s) => s.evidence.flatMap((e) => [e.sourceUrl, ...(e.quote === undefined ? [] : [e.quote])]));
}

/** Every source string carried by matched notices. */
function noticeSources(matched: readonly MatchedNotice[]): string[] {
  return matched.flatMap((m) => [m.employerName, m.notice.sourceUrl, m.notice.location, m.notice.state].filter((v): v is string => v !== undefined));
}

/** Every source string carried by a posting. */
function postingSources(p: Posting): string[] {
  return [p.title, p.url, p.board, p.sourceUrl, ...p.locations, ...(p.payRange === undefined ? [] : [p.payRange.currency])];
}

// ---------------------------------------------------------------------------------------------
// Adversarial source text
// ---------------------------------------------------------------------------------------------

/** One Banned_Term sample in mixed case. */
export const arbBannedTerm: fc.Arbitrary<string> = fc.mixedCase(fc.constantFrom(...BANNED_SAMPLES));

/** One piece of hostile or tricky text. */
const arbFragment: fc.Arbitrary<string> = fc.oneof(
  { weight: 3, arbitrary: arbBannedTerm },
  { weight: 3, arbitrary: fc.constantFrom(...CONTROL_SAMPLES) },
  { weight: 1, arbitrary: fc.constantFrom(...LOOKALIKE_SAMPLES) },
  { weight: 2, arbitrary: arbUntrustedText },
  { weight: 1, arbitrary: fc.string({ maxLength: 8 }) },
  { weight: 2, arbitrary: fc.constantFrom("Acme", "Senior Engineer", "Toronto, ON", "\"quoted\"", "https://example.com/x") },
);

/**
 * Adversarial source text: always one Banned_Term (mixed case) set off by a separator, plus up
 * to five fragments of span delimiters, line breaks, RTL marks, band lookalikes and random text.
 */
export const arbAdversarialText: fc.Arbitrary<string> = fc
  .tuple(
    arbBannedTerm,
    fc.array(arbFragment, { maxLength: 5 }),
    fc.nat(),
    fc.constantFrom(" ", "\n", " \u27E7 ", "\u27E6 ", " \u202E "),
  )
  .map(([term, rest, pos, sep]) => {
    const parts = [...rest];
    parts.splice(pos % (parts.length + 1), 0, term);
    return parts.join(sep);
  });

/** Adversarial text that is a usable name: non-empty after trim and at most 200 characters. */
export const arbAdversarialName: fc.Arbitrary<string> = arbAdversarialText
  .map((s) => s.slice(0, MAX_COMPANY_LENGTH))
  .filter((s) => s.trim().length > 0);

/** A source name: adversarial about two times in three, else an ordinary company name. */
export const arbSourceName: fc.Arbitrary<string> = fc.oneof(
  { weight: 2, arbitrary: arbAdversarialName },
  { weight: 1, arbitrary: fc.constantFrom(...BASE_COMPANIES) },
);

/** A Board_Token that passes the Board_Segment_Rule and contains a Banned_Term. */
export const arbAdversarialToken: fc.Arbitrary<string> = fc.mixedCase(fc.constantFrom(...ADVERSARIAL_TOKENS));

/** A Board_Token: ordinary or adversarial. */
export const arbFormatterToken: fc.Arbitrary<string> = fc.oneof(
  { weight: 2, arbitrary: arbToken },
  { weight: 1, arbitrary: arbAdversarialToken },
);

/** An https: URL whose path and query hold adversarial text (raw, not percent-encoded). */
export const arbAdversarialUrl: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom("https://boards.greenhouse.io", "https://jobs.lever.co", "https://example.com", "https://web.archive.org/web/2026"),
    arbAdversarialText,
  )
  .map(([origin, text]) => httpsOr(`${origin}/${text}`, `${origin}/${encodeURIComponent(text)}`));

// ---------------------------------------------------------------------------------------------
// Boards for the formatters
// ---------------------------------------------------------------------------------------------

/** Options for {@link arbFormatterBoard}. */
export interface FormatterBoardOptions {
  /** The time ages are measured from. */
  now: number;
  /** Fix the provider. Default: any. */
  provider?: Provider;
  /** Fix the Board_Token. Default: {@link arbFormatterToken}. */
  board?: string;
  minPostings?: number;
  /** Default 15. */
  maxPostings?: number;
  /** Force adversarial (`true`) or plain (`false`) source text. Default: either. */
  adversarial?: boolean;
}

/** Per-posting adversarial edits. */
interface PostingEdit {
  location?: string;
  urlTail?: string;
  currency?: string;
}

/**
 * `board` with adversarial source text: an adversarial `companyName` and source URL query, a tag
 * prefixed to titles and appended to descriptions (chosen per distinct title, so content clone
 * groups survive), an extra adversarial location, an adversarial posting URL query and pay-range
 * currency. Every edited URL still parses as https:, so evidence stays Valid_Source.
 */
function arbAdversarialBoard(board: Board): fc.Arbitrary<Board> {
  const titles = [...new Set(board.postings.map((p) => p.title))];
  const n = board.postings.length;
  return fc
    .record({
      companyName: maybe(arbAdversarialName),
      sourceTail: maybe(arbAdversarialText),
      tags: fc.array(maybe(arbAdversarialText), { minLength: titles.length, maxLength: titles.length }),
      edits: fc.array(
        fc.record({
          location: maybe(arbAdversarialText),
          urlTail: maybe(arbAdversarialText),
          currency: maybe(arbAdversarialName),
        }),
        { minLength: n, maxLength: n },
      ),
    })
    .map(({ companyName, sourceTail, tags, edits }): Board => {
      const sourceUrl = withQueryTail(board.sourceUrl, sourceTail);
      const tagOf = new Map(titles.map((t, i) => [t, tags[i]]));
      const postings = board.postings.map((p, i): Posting => {
        const edit: PostingEdit = edits[i] ?? {};
        const tag = tagOf.get(p.title);
        const out: Posting = {
          ...p,
          title: tag === undefined ? p.title : `${tag} ${p.title}`,
          descriptionText: tag === undefined ? p.descriptionText : `${p.descriptionText} ${tag}`,
          locations: edit.location === undefined ? p.locations : [...p.locations, edit.location],
          url: withQueryTail(p.url, edit.urlTail),
          sourceUrl,
        };
        if (p.payRange !== undefined && edit.currency !== undefined) out.payRange = { ...p.payRange, currency: edit.currency };
        return out;
      });
      return stripUndefined<Board>({ ...board, companyName: companyName ?? board.companyName, sourceUrl, postings });
    });
}

/**
 * A core `Board` for the formatters (from the census `arbBoard`: 0–40 postings, empty, undated
 * and unlisted boards, clone groups, every age edge), with an ordinary or adversarial token and,
 * about half the time, adversarial titles, descriptions, locations, URLs and company name.
 */
export function arbFormatterBoard(opts: FormatterBoardOptions): fc.Arbitrary<Board> {
  const tokenArb = opts.board === undefined ? arbFormatterToken : fc.constant(opts.board);
  const advArb = opts.adversarial === undefined ? fc.boolean() : fc.constant(opts.adversarial);
  return fc.tuple(tokenArb, advArb).chain(([token, adversarial]) => {
    const base = arbBoard(
      stripUndefined({
        provider: opts.provider,
        board: token,
        now: opts.now,
        minPostings: opts.minPostings,
        maxPostings: opts.maxPostings ?? 15,
      }),
    );
    return adversarial ? base.chain(arbAdversarialBoard) : base;
  });
}

/**
 * Internet Archive history for `posting`: 0–4 captures with the posting's title (or an
 * adversarial one) under the posting's id and other ids, so `reposted` can fire and quote the
 * title, plus an optional continuous listing. Archive URLs embed the posting URL.
 */
export function arbHistoryFor(posting: Posting, now: number): fc.Arbitrary<HistorySummary> {
  return fc
    .record({
      otherIds: fc.uniqueArray(arbPostingId(posting.provider), { maxLength: 3 }),
      includeSelf: fc.boolean(),
      ages: fc.array(fc.integer({ min: 1, max: 900 }), { minLength: 4, maxLength: 4 }),
      altTitle: maybe(arbAdversarialText),
      retrievedAgo: fc.integer({ min: 0, max: 3_600_000 }),
      span: maybe(fc.tuple(fc.integer({ min: 0, max: 700 }), fc.integer({ min: 1, max: 30 }))),
    })
    .map(({ otherIds, includeSelf, ages, altTitle, retrievedAgo, span }): HistorySummary => {
      const ids = [...(includeSelf ? [posting.id] : []), ...otherIds.filter((id) => id !== posting.id)];
      const retrievedAt = now - retrievedAgo;
      const archiveUrlAt = (t: number): string => {
        const fallback = `https://web.archive.org/web/${cdxTimestamp(t)}/${encodeURIComponent(posting.url)}`;
        return httpsOr(`https://web.archive.org/web/${cdxTimestamp(t)}/${posting.url}`, fallback);
      };
      const captures: HistoryCapture[] = ids.map((postingId, i) => {
        const capturedAt = now - (ages[i] ?? 1) * DAY;
        return {
          postingId,
          title: i === ids.length - 1 && altTitle !== undefined ? altTitle : posting.title,
          capturedAt,
          archiveUrl: archiveUrlAt(capturedAt),
          retrievedAt,
        };
      });
      const history: HistorySummary = { captures };
      if (span !== undefined) {
        const [lengthDays, endAgo] = span;
        const to = now - endAgo * DAY;
        history.continuousListing = { from: to - lengthDays * DAY, to, archiveUrl: archiveUrlAt(to), retrievedAt };
      }
      return history;
    });
}

// ---------------------------------------------------------------------------------------------
// check_posting formatter input (Properties 27–29)
// ---------------------------------------------------------------------------------------------

export type HistoryStatus = "not-requested" | "included" | "unavailable";

/** Structurally the `check_posting` formatter input (design.md "tools/check-posting.ts" 5–8). */
export interface CheckPostingData {
  /** The posting that was scored. `notListed` in the output is `posting.isListed === false`. */
  posting: Posting;
  /** The board as fetched, retrieval time already corrected. */
  board: Board;
  /** The seed `company`, else `board.companyName`; absent when neither is known. */
  companyName?: string;
  companyNameFrom?: "census-seed" | "board";
  /** `score(posting, countedBoard, { layoffs, history? }, now, WEIGHTS)`. */
  verdict: Verdict;
  /** `describeVerdict(verdict)`. */
  description: VerdictDescription;
  /** In-window matched notices (the ones the score used), oldest first. */
  layoffNotices: MatchedNotice[];
  history: { status: HistoryStatus; captures?: number };
}

export interface CheckPostingSample {
  data: CheckPostingData;
  /** The `now` the verdict was computed at (`verdict.computedAt`). */
  now: number;
  /** The board passed to `score`: listed postings plus the scored one, in board order. */
  countedBoard: Board;
  /** Every match for the company name, any date (`layoffNotices` is the in-window subset). */
  matched: MatchedNotice[];
  /** Adversarial source strings in the data (see {@link isTainted}). */
  taintedSources: string[];
}

/**
 * A `check_posting` formatter input: a generated board (adversarial about half the time), one of
 * its postings (listed or not), a company name from a seed or the board, notices derived from
 * that name and matched with the census matcher, optional Internet Archive history, and the real
 * Verdict and VerdictDescription.
 */
export function arbCheckPostingSample(opts: { adversarial?: boolean } = {}): fc.Arbitrary<CheckPostingSample> {
  return arbNow.chain((now) =>
    fc
      .record({
        board: arbFormatterBoard(stripUndefined({ now, minPostings: 1, maxPostings: 15, adversarial: opts.adversarial })),
        pick: fc.nat(),
        seedCompany: maybe(arbSourceName),
        historyStatus: fc.constantFrom<HistoryStatus>("not-requested", "included", "unavailable"),
      })
      .chain(({ board, pick, seedCompany, historyStatus }) => {
        const posting = board.postings[pick % board.postings.length] as Posting;
        const companyName = seedCompany ?? board.companyName;
        return fc
          .record({
            notices: arbNoticeSet({ companies: companyName === undefined ? BASE_COMPANIES : [companyName], now, maxLength: 12 }),
            history: historyStatus === "included" ? arbHistoryFor(posting, now) : fc.constant(undefined),
          })
          .map(({ notices, history }): CheckPostingSample => {
            const matched = companyName === undefined ? [] : matchCompany(companyName, buildNoticeIndex(notices));
            const countedBoard: Board = {
              ...board,
              postings: board.postings.filter((p) => p.isListed !== false || p.id === posting.id),
            };
            const external: ExternalData = { layoffs: matched.map((m) => m.notice) };
            if (history !== undefined) external.history = history;
            const verdict = score(posting, countedBoard, external, now, WEIGHTS);
            const description = describeVerdict(verdict);
            const layoffNotices = matched.filter((m) => inLayoffWindow(m.notice.noticeDate, now));
            const data: CheckPostingData = {
              posting,
              board,
              verdict,
              description,
              layoffNotices,
              history: history === undefined ? { status: historyStatus } : { status: "included", captures: history.captures.length },
            };
            if (companyName !== undefined) {
              data.companyName = companyName;
              data.companyNameFrom = seedCompany !== undefined ? "census-seed" : "board";
            }
            return {
              data,
              now,
              countedBoard,
              matched,
              taintedSources: taintedOf([
                ...postingSources(posting),
                board.sourceUrl,
                companyName,
                ...verdictSources(verdict),
                ...description.citations.map((c) => c.url),
                ...noticeSources(layoffNotices),
              ]),
            };
          });
      }),
  );
}

// ---------------------------------------------------------------------------------------------
// company_report formatter input (Properties 27–29, 31)
// ---------------------------------------------------------------------------------------------

export type Resolution = "census-seed" | "token-guess" | "given";

/** One board of a company report (design.md "tools/company-report.ts" step 3). */
export interface CompanyReportBoardData {
  board: Board;
  /** The seed `company` (census-seed) or `board.companyName`; absent when unknown. */
  companyName?: string;
  /** `boardReport(board, { layoffs }, now, WEIGHTS)`. */
  report: BoardReport;
  /** The counted postings, aligned with `report.verdicts` (see {@link scoredPostingsOf}). */
  scored: ScoredPosting[];
  /** In-window matched notices, oldest first. */
  layoffNotices: MatchedNotice[];
}

/** Structurally the `company_report` formatter input. */
export interface CompanyReportData {
  resolution: Resolution;
  /** The caller's company name (trimmed); absent for the `{ provider, board }` form. */
  company?: string;
  /** 1–3 boards, Provider_Order then board order. */
  boards: CompanyReportBoardData[];
}

export interface CompanyReportSample {
  data: CompanyReportData;
  now: number;
  taintedSources: string[];
}

/**
 * A `company_report` formatter input: 1–3 boards with distinct `(provider, lower(token))` keys
 * in Provider_Order then board order, each with 0–25 postings, its real BoardReport, and
 * in-window notices matched to its company name. Boards and names are adversarial about half
 * the time. About a third of the boards have 11–25 postings, so the top-10 cut is exercised.
 */
export function arbCompanyReportSample(opts: { adversarial?: boolean } = {}): fc.Arbitrary<CompanyReportSample> {
  return arbNow.chain((now) =>
    fc
      .record({
        resolution: fc.constantFrom<Resolution>("census-seed", "token-guess", "given"),
        company: arbSourceName.map((s) => s.trim()),
        keys: fc.uniqueArray(fc.tuple(arbProvider, arbFormatterToken, fc.constantFrom(0, 0, LARGE_BOARD_MIN)), {
          selector: ([p, t]) => `${p}\u0000${t.toLowerCase()}`,
          minLength: 1,
          maxLength: 3,
        }),
      })
      .chain(({ resolution, company, keys }) => {
        const sorted = [...keys].sort((a, b) => compareBoardKeys([a[0], a[1]], [b[0], b[1]]));
        const boardArbs = sorted.map(([provider, token, minPostings]) =>
          arbFormatterBoard(stripUndefined({ now, provider, board: token, minPostings, maxPostings: 25, adversarial: opts.adversarial })).chain((board) => {
            return fc
              .record({ seed: resolution === "census-seed" ? maybe(arbSourceName) : fc.constant(undefined) })
              .chain(({ seed }) => {
                const companyName = seed ?? board.companyName;
                const matchName = companyName ?? (resolution === "given" ? undefined : company);
                return arbNoticeSet({ companies: matchName === undefined ? BASE_COMPANIES : [matchName], now, maxLength: 10 }).map(
                  (notices): CompanyReportBoardData => {
                    const matched = matchName === undefined ? [] : matchCompany(matchName, buildNoticeIndex(notices));
                    const report = boardReport(board, { layoffs: matched.map((m) => m.notice) }, now, WEIGHTS);
                    return stripUndefined<CompanyReportBoardData>({
                      board,
                      companyName,
                      report,
                      scored: pairVerdicts(board, report),
                      layoffNotices: matched.filter((m) => inLayoffWindow(m.notice.noticeDate, now)),
                    });
                  },
                );
              });
          }),
        );
        return fc.tuple(...boardArbs).map((boards): CompanyReportSample => {
          const data: CompanyReportData = { resolution, boards };
          if (resolution !== "given") data.company = company;
          return {
            data,
            now,
            taintedSources: taintedOf([
              data.company,
              ...boards.flatMap((b) => [
                b.board.board,
                b.board.sourceUrl,
                b.companyName,
                ...b.scored.flatMap((s) => [...postingSources(s.posting), ...verdictSources(s.verdict)]),
                ...noticeSources(b.layoffNotices),
              ]),
            ]),
          };
        });
      }),
  );
}

// ---------------------------------------------------------------------------------------------
// topPostings input (Property 31)
// ---------------------------------------------------------------------------------------------

/** A Verdict with the posting it scored. */
export interface ScoredPosting {
  verdict: Verdict;
  posting: Posting;
}

/** `report.verdicts` paired with the board's counted postings (they are in the same order). */
function pairVerdicts(board: Board, report: BoardReport): ScoredPosting[] {
  const counted = board.postings.filter((p) => p.isListed !== false);
  return report.verdicts.map((verdict, i) => {
    const posting = counted[i];
    if (posting === undefined || posting.id !== verdict.ref.id) {
      throw new Error("arbitraries: boardReport verdicts are not aligned with the counted postings");
    }
    return { verdict, posting };
  });
}

/** `boardReport(board, external, now)`'s Verdicts, each with its posting. */
export function scoredPostingsOf(board: Board, now: number, external: ExternalData = {}): ScoredPosting[] {
  return pairVerdicts(board, boardReport(board, external, now, WEIGHTS));
}

/**
 * Real Verdicts with their postings, for `topPostings`: 0–30 postings (11 or more about a third
 * of the time) scored with `boardReport`. Half the boards have their `firstPublishedAt` values drawn from a pool of three
 * (two dates and unknown), so score ties and date ties both occur and the id tie-break matters
 * (Greenhouse ids such as "10" and "9" sort differently in code-unit and numeric order).
 */
export const arbScoredPostings: fc.Arbitrary<ScoredPosting[]> = fc
  .tuple(arbNow, fc.boolean(), fc.constantFrom(0, 0, LARGE_BOARD_MIN))
  .chain(([now, ties, minPostings]) =>
    arbFormatterBoard({ now, minPostings, maxPostings: 30 }).chain((board) => {
      if (!ties) return fc.constant(scoredPostingsOf(board, now));
      const pool: readonly (number | undefined)[] = [undefined, now - 100 * DAY, now - 400 * DAY];
      return fc
        .array(fc.integer({ min: 0, max: pool.length - 1 }), { minLength: board.postings.length, maxLength: board.postings.length })
        .map((picks) => {
          const postings = board.postings.map((p, i) => {
            const copy: Posting = { ...p };
            const t = pool[picks[i] ?? 0];
            if (t === undefined) delete copy.firstPublishedAt;
            else copy.firstPublishedAt = t;
            return copy;
          });
          return scoredPostingsOf({ ...board, postings }, now);
        });
    }),
  );

// ---------------------------------------------------------------------------------------------
// census_lookup formatter input (Properties 27, 29)
// ---------------------------------------------------------------------------------------------

/** Structurally the `census_lookup` formatter input (design.md "tools/census-lookup.ts"). */
export interface CensusLookupData {
  /** The caller's company name, trimmed. */
  company: string;
  /** The matching Companies_File rows; `found` is `rows.length > 0`. */
  rows: CompanyFileRow[];
  /** `census-summary.json`'s `generatedAt` (Epoch_Ms) when known. */
  generatedAt?: number;
}

export interface CensusLookupSample {
  data: CensusLookupData;
  now: number;
  taintedSources: string[];
}

const round1 = (x: number): number => Math.round(x * 10) / 10;

/**
 * A Companies_File row that passes `isCompanyFileRow`, with consistent counts (band counts sum
 * to `postings`, dated ≤ postings, in-window ≤ matched notices, Ontario with + without = in),
 * keys in the documented order, and an ordinary or adversarial company name, token and URL.
 */
export function arbCompanyFileRow(now: number, companyName?: fc.Arbitrary<string | undefined>): fc.Arbitrary<CompanyFileRow> {
  return fc
    .record({
      provider: arbProvider,
      board: arbFormatterToken,
      companyName: companyName ?? maybe(arbSourceName),
      postings: fc.integer({ min: 0, max: 300 }),
      datedFraction: fc.double({ min: 0, max: 1, noNaN: true }),
      cuts: fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { minLength: 3, maxLength: 3 }),
      median: fc.double({ min: 0, max: 2000, noNaN: true }),
      pct90: fc.double({ min: 0, max: 100, noNaN: true }),
      pct365Share: fc.double({ min: 0, max: 1, noNaN: true }),
      sourceTail: maybe(arbAdversarialText),
      retrievedAgo: fc.integer({ min: 0, max: 30 * DAY }),
      cloneShare: fc.double({ min: 0, max: 1, noNaN: true }),
      matchedNotices: fc.integer({ min: 0, max: 12 }),
      inWindowShare: fc.double({ min: 0, max: 1, noNaN: true }),
      ontarioShare: fc.double({ min: 0, max: 1, noNaN: true }),
      withShare: fc.double({ min: 0, max: 1, noNaN: true }),
      skippedPostings: fc.integer({ min: 0, max: 3 }),
    })
    .map((r): CompanyFileRow => {
      const n = r.postings;
      const dated = Math.floor(n * r.datedFraction);
      const [a, b, c] = [...r.cuts].map((x) => Math.floor(x * n)).sort((x, y) => x - y) as [number, number, number];
      const inOntario = Math.floor(n * r.ontarioShare);
      const withStatement = Math.floor(inOntario * r.withShare);
      return stripUndefined<CompanyFileRow>({
        provider: r.provider,
        board: r.board,
        companyName: r.companyName,
        postings: n,
        medianAgeDays: dated > 0 ? round1(r.median) : undefined,
        pctOver90Days: dated > 0 ? round1(r.pct90) : undefined,
        boardSourceUrl: withQueryTail(apiUrlFor(r.provider, r.board), r.sourceTail),
        retrievedAt: now - r.retrievedAgo,
        datedPostings: dated,
        pctOver365Days: dated > 0 ? round1(r.pct90 * r.pct365Share) : undefined,
        bandCounts: { alive: a, restless: b - a, haunted: c - b, "likely-ghost": n - c },
        clonePostings: Math.floor(n * r.cloneShare),
        matchedNotices: r.matchedNotices,
        inWindowNotices: Math.floor(r.matchedNotices * r.inWindowShare),
        ontario: { postingsInOntario: inOntario, withStatement, withoutStatement: inOntario - withStatement },
        skippedPostings: r.skippedPostings,
      });
    });
}

/**
 * A `census_lookup` formatter input: either found (1–3 rows sharing a company name; the company
 * asked for is that name or the first row's board token) or not found (no rows; any company).
 */
export const arbCensusLookupSample: fc.Arbitrary<CensusLookupSample> = arbNow.chain((now) =>
  fc
    .record({
      found: fc.boolean(),
      name: maybe(arbSourceName),
      asked: arbSourceName,
      byBoard: fc.boolean(),
      generatedAgo: maybe(fc.integer({ min: 0, max: 60 * DAY })),
    })
    .chain(({ found, name, asked, byBoard, generatedAgo }) =>
      (found ? fc.array(arbCompanyFileRow(now, fc.constant(name)), { minLength: 1, maxLength: 3 }) : fc.constant<CompanyFileRow[]>([])).map(
        (rows): CensusLookupSample => {
          const first = rows[0];
          const company = (first === undefined ? asked : byBoard || first.companyName === undefined ? first.board : first.companyName).trim() || asked.trim();
          const data: CensusLookupData = { company, rows };
          if (generatedAgo !== undefined) data.generatedAt = now - generatedAgo;
          return {
            data,
            now,
            taintedSources: taintedOf([company, ...rows.flatMap((r) => [r.board, r.companyName, r.boardSourceUrl])]),
          };
        },
      ),
    ),
);

// ---------------------------------------------------------------------------------------------
// layoff_notices input (Properties 27, 29, 32)
// ---------------------------------------------------------------------------------------------

/** Structurally the `layoff_notices` formatter input (design.md "tools/layoff-notices.ts"). */
export interface LayoffNoticesData {
  /** The caller's company name, trimmed. */
  company: string;
  /** `matchCompany(company, index)`: every match, oldest first, not windowed and not capped. */
  matched: MatchedNotice[];
  /** The WARN_States (`[]` when the WARN file is unavailable). */
  states: string[];
  /** `false` when the WARN file is missing or invalid. */
  available: boolean;
}

export interface LayoffNoticesSample {
  data: LayoffNoticesData;
  now: number;
  /** The notices the index was built from (`[]` when unavailable). */
  notices: LayoffNotice[];
  index: NoticeIndex;
  /** `normalizeCompanyName(company)`. */
  normalizedName: string;
  /** `isMatchableName(normalizedName)`. */
  matchable: boolean;
  taintedSources: string[];
}

/** 51–90 notices whose employers are all variants of `base`, so more than 50 match. */
function arbBulkNotices(base: string, now: number): fc.Arbitrary<LayoffNotice[]> {
  return fc.array(
    fc
      .record({
        employer: arbNameVariant(base),
        dayOffset: fc.integer({ min: -1500, max: 0 }),
        sourceUrl: fc.constantFrom(...WARN_SOURCE_URLS),
        retrievedAgo: fc.integer({ min: 0, max: 30 * DAY }),
        location: maybe(fc.constantFrom("Peoria", "San Jose", "Seattle")),
        affectedCount: maybe(fc.integer({ min: 0, max: 5000 })),
        state: maybe(fc.constantFrom("CA", "IL", "NY", "WA")),
      })
      .map((r) =>
        stripUndefined<LayoffNotice>({
          employer: r.employer,
          noticeDate: Math.floor(now / DAY) * DAY + r.dayOffset * DAY,
          sourceUrl: r.sourceUrl,
          retrievedAt: now - r.retrievedAgo,
          location: r.location,
          affectedCount: r.affectedCount,
          state: r.state,
        }),
      ),
    { minLength: 51, maxLength: 90 },
  );
}

/**
 * A `layoff_notices` input: a base name (ordinary or adversarial), a lookup name (the base, a
 * suffix/case/punctuation variant, an unmatchable short or generic name, or adversarial text),
 * and notices that are a normal mixed set, a bulk set with more than 50 matches, or unavailable.
 */
export const arbLayoffNoticesSample: fc.Arbitrary<LayoffNoticesSample> = arbNow.chain((now) =>
  fc
    .record({
      mode: fc.constantFrom<"normal" | "bulk" | "unavailable">("normal", "normal", "bulk", "unavailable"),
      plainBase: fc.constantFrom(...MATCHABLE_BASES),
      advBase: arbSourceName,
      states: arbWarnStates,
    })
    .chain(({ mode, plainBase, advBase, states }) => {
      const base = mode === "bulk" ? plainBase : advBase;
      return fc
        .record({
          company: fc
            .oneof(
              { weight: 3, arbitrary: fc.constant(base) },
              { weight: 3, arbitrary: arbNameVariant(base) },
              { weight: 1, arbitrary: fc.constantFrom(...UNMATCHABLE_NAMES) },
              { weight: 1, arbitrary: arbAdversarialName },
            )
            .map((s) => s.trim().slice(0, MAX_COMPANY_LENGTH).trim())
            .filter((s) => s.length > 0),
          notices:
            mode === "bulk"
              ? arbBulkNotices(base, now)
              : mode === "unavailable"
                ? fc.constant<LayoffNotice[]>([])
                : arbNoticeSet({ companies: [base], now, maxLength: 30 }),
        })
        .map(({ company, notices }): LayoffNoticesSample => {
          const index = buildNoticeIndex(notices);
          const matched = matchCompany(company, index);
          const normalizedName = normalizeCompanyName(company);
          const available = mode !== "unavailable";
          return {
            data: { company, matched, states: available ? states : [], available },
            now,
            notices,
            index,
            normalizedName,
            matchable: isMatchableName(normalizedName),
            taintedSources: taintedOf([company, ...noticeSources(matched)]),
          };
        });
    }),
);

// ---------------------------------------------------------------------------------------------
// Friendly_Errors and board failures (Properties 27, 29)
// ---------------------------------------------------------------------------------------------

type ParamlessKind = Exclude<FriendlyErrorKind, keyof FriendlyErrorParams>;

/** A Friendly_Error kind with the parameters it takes. */
export type FriendlyErrorSample =
  | { kind: "invalid-arguments"; params: FriendlyErrorParams["invalid-arguments"] }
  | { kind: "posting-not-listed"; params: FriendlyErrorParams["posting-not-listed"] }
  | { kind: "no-board-found"; params: FriendlyErrorParams["no-board-found"] }
  | { kind: ParamlessKind };

const PARAM_KINDS: ReadonlySet<string> = new Set(["invalid-arguments", "posting-not-listed", "no-board-found"]);
const PARAMLESS_KINDS = FRIENDLY_ERROR_KINDS.filter((k): k is ParamlessKind => !PARAM_KINDS.has(k));

/**
 * Every Friendly_Error kind. Parameters are adversarial where they come from a source or the
 * caller: the board source URL of `posting-not-listed` and the company of `no-board-found`.
 * `expected` is Authored_Text from `EXPECTED`.
 */
export const arbFriendlyErrorSample: fc.Arbitrary<FriendlyErrorSample> = fc.oneof(
  fc.constantFrom(...Object.values(EXPECTED)).map((expected): FriendlyErrorSample => ({ kind: "invalid-arguments", params: { expected } })),
  fc
    .record({
      sourceUrl: fc.oneof(arbAdversarialUrl, fc.tuple(arbProvider, arbFormatterToken).map(([p, t]) => apiUrlFor(p, t))),
      retrievedAt: fc.integer({ min: Date.UTC(2024, 0, 1), max: Date.UTC(2028, 0, 1) }),
    })
    .map((params): FriendlyErrorSample => ({ kind: "posting-not-listed", params })),
  arbSourceName.map((company): FriendlyErrorSample => ({ kind: "no-board-found", params: { company: company.trim() } })),
  fc.constantFrom(...PARAMLESS_KINDS).map((kind): FriendlyErrorSample => ({ kind })),
);

/** The Friendly_Error Tool_Result for a {@link FriendlyErrorSample}. */
export function friendlyErrorOf(sample: FriendlyErrorSample): ToolResult {
  switch (sample.kind) {
    case "invalid-arguments":
      return friendlyError(sample.kind, sample.params);
    case "posting-not-listed":
      return friendlyError(sample.kind, sample.params);
    case "no-board-found":
      return friendlyError(sample.kind, sample.params);
    default:
      return friendlyError(sample.kind);
  }
}

/**
 * Anything a board request can fail with, for `adapterErrorResult`: an AdapterError of every
 * kind with an adversarial message, URL and status, a `network` error caused by an
 * OfflineMissError (directly or one level down), and non-AdapterError values (plain errors with
 * adversarial messages and stacks, strings, `undefined`).
 */
export const arbBoardFailure: fc.Arbitrary<unknown> = fc.oneof(
  { weight: 4, arbitrary: fc
    .record({
      kind: fc.constantFrom(...ADAPTER_ERROR_KINDS),
      message: arbAdversarialText,
      provider: maybe(arbProvider),
      board: maybe(arbFormatterToken),
      url: maybe(arbAdversarialUrl),
      status: maybe(fc.integer({ min: 400, max: 599 })),
    })
    .map(({ kind, message, ...details }) => new AdapterError(kind, message, stripUndefined(details))) },
  { weight: 2, arbitrary: fc
    .tuple(arbAdversarialUrl, fc.boolean())
    .map(([url, nested]) => {
      const miss = new OfflineMissError(url);
      return new AdapterError("network", "fetch failed", { url, cause: nested ? new TypeError("fetch failed", { cause: miss }) : miss });
    }) },
  { weight: 1, arbitrary: arbAdversarialText.map((m) => new Error(m)) },
  { weight: 1, arbitrary: arbAdversarialText.map((m) => new TypeError(m)) },
  { weight: 1, arbitrary: fc.oneof(arbAdversarialText, fc.constant(undefined), fc.constant(null)) },
);

// ---------------------------------------------------------------------------------------------
// Tool arguments (Property 30)
// ---------------------------------------------------------------------------------------------

/** Allowed argument keys per tool (guards.ts). */
const ALLOWED_KEYS: Readonly<Record<ToolName, readonly string[]>> = {
  check_posting: ["url", "includeHistory"],
  company_report: ["company", "provider", "board"],
  census_lookup: ["company"],
  layoff_notices: ["company"],
};

/** Values that are not an arguments object. */
const NON_OBJECTS: readonly unknown[] = [
  null,
  undefined,
  0,
  42,
  Number.NaN,
  "",
  "https://boards.greenhouse.io/acme/jobs/123",
  "Acme",
  true,
  false,
  [],
  [{ url: "https://boards.greenhouse.io/acme/jobs/123" }],
  [{ company: "Acme" }],
];

/** Values of the wrong type for a string argument. */
const NON_STRINGS: readonly unknown[] = [null, 0, 1, -1, Number.NaN, true, false, [], ["Acme"], {}, { value: "Acme" }];

/** Strings that are empty after `trim()`. */
const BLANKS: readonly string[] = ["", " ", "   ", "\t", "\n", "\r\n", "\u00A0", "\uFEFF", "\u2028", " \u3000 ", "\t \n"];

/** Keys no tool accepts (including prototype names and near-misses of real keys). */
const EXTRA_KEYS: readonly string[] = [
  "URL",
  "Url",
  " url",
  "includehistory",
  "history",
  "Company",
  "company_name",
  "name",
  "Provider",
  "token",
  "extra",
  "constructor",
  "toString",
  "__proto__",
];

/** Provider values that are not a Provider. */
const BAD_PROVIDERS: readonly unknown[] = ["workday", "Greenhouse", "LEVER", "", " lever", "lever ", "linkedin", "indeed", 1, null, true, ["lever"]];

/** Board values that fail the Board_Segment_Rule or are not strings. */
const BAD_BOARDS: readonly unknown[] = [
  ".",
  "..",
  "",
  " ",
  "a/b",
  "a b",
  "x".repeat(101),
  "\u00FCn\u00EF",
  "\u27E6acme\u27E7",
  "acme\n",
  "acme?x=1",
  "../etc",
  "acme#top",
  "f\u0061ke jobs",
  7,
  null,
  true,
  ["acme"],
  {},
];

/** `obj` plus own enumerable `key` (works for `__proto__`, like a JSON-parsed object). */
function withKey(obj: Record<string, unknown>, key: string, value: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = { ...obj };
  Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
  return out;
}

/** A Greenhouse, Lever or Ashby posting link that `parsePostingUrl` reads with a board. */
export const arbPostingUrl: fc.Arbitrary<string> = fc
  .tuple(arbProvider, arbToken)
  .chain(([provider, token]) => arbPostingId(provider).map((id) => postingPageUrl(provider, token, id)));

/** A company name that passes the guards: 1–200 characters after trim (may be adversarial). */
export const arbValidCompany: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(...BASE_COMPANIES),
  arbAdversarialName,
  fc.tuple(fc.constantFrom(...BLANKS), fc.constantFrom(...BASE_COMPANIES), fc.constantFrom(...BLANKS)).map(([a, b, c]) => a + b + c),
  fc.constant("A".repeat(MAX_COMPANY_LENGTH)),
);

/** Argument values that pass each tool's guard (the starting point for extra-key mutations). */
export function arbValidArguments(tool: ToolName): fc.Arbitrary<Record<string, unknown>> {
  switch (tool) {
    case "check_posting":
      return fc.tuple(arbPostingUrl, maybe(fc.boolean())).map(([url, includeHistory]) =>
        includeHistory === undefined ? { url } : { url, includeHistory },
      );
    case "company_report":
      return fc.oneof(
        arbValidCompany.map((company) => ({ company })),
        fc.tuple(arbProvider, fc.oneof(arbToken, arbAdversarialToken)).map(([provider, board]) => ({ provider, board })),
      );
    case "census_lookup":
    case "layoff_notices":
      return arbValidCompany.map((company) => ({ company }));
  }
}

/** A company value that fails the guard: wrong type, blank after trim, or over 200 after trim. */
const arbBadCompany: fc.Arbitrary<unknown> = fc.oneof(
  fc.constantFrom(...NON_STRINGS),
  fc.constantFrom(...BLANKS),
  fc
    .tuple(
      fc.string({ unit: fc.constantFrom("a", "Z", "9", "\u00E9", "\u27E6", "-"), minLength: MAX_COMPANY_LENGTH + 1, maxLength: MAX_COMPANY_LENGTH + 60 }),
      fc.constantFrom("", "  ", "\n"),
    )
    .map(([s, pad]) => pad + s + pad),
  fc.constant("\u{1F47B}".repeat(101)),
);

/** A url value that fails `check_posting`'s guard: wrong type, empty, or over 2,048 characters. */
const arbBadUrl: fc.Arbitrary<unknown> = fc.oneof(
  fc.constantFrom(...NON_STRINGS),
  fc.constant(""),
  fc.integer({ min: MAX_URL_LENGTH + 1, max: MAX_URL_LENGTH + 64 }).map((len) => {
    const prefix = "https://boards.greenhouse.io/acme/jobs/";
    return prefix + "1".repeat(len - prefix.length);
  }),
);

/** `valid` plus one key the tool does not accept. */
function arbWithExtraKey(tool: ToolName): fc.Arbitrary<Record<string, unknown>> {
  const keys = EXTRA_KEYS.filter((k) => !ALLOWED_KEYS[tool].includes(k));
  return fc
    .tuple(arbValidArguments(tool), fc.constantFrom(...keys), fc.oneof(fc.constant("x"), fc.constant(true), fc.constant(null), fc.jsonValue({ maxDepth: 1 })))
    .map(([valid, key, value]) => withKey(valid, key, value));
}

/**
 * Argument values that fail `tool`'s guard (Property 30): non-objects, missing keys, extra keys,
 * wrong types, empty or over-long strings, and for `company_report` both forms, neither form,
 * half a board form, bad providers and bad board tokens.
 */
export function arbInvalidArguments(tool: ToolName): fc.Arbitrary<unknown> {
  const common: fc.Arbitrary<unknown>[] = [fc.constantFrom(...NON_OBJECTS), arbWithExtraKey(tool)];
  switch (tool) {
    case "check_posting":
      return fc.oneof(
        ...common,
        fc.constant({}),
        fc.boolean().map((includeHistory) => ({ includeHistory })),
        arbBadUrl.map((url) => ({ url })),
        fc
          .tuple(arbPostingUrl, fc.constantFrom<unknown>("true", "false", 1, 0, null, "yes", [], {}))
          .map(([url, includeHistory]) => ({ url, includeHistory })),
      );
    case "company_report":
      return fc.oneof(
        ...common,
        fc.constant({}),
        // Both forms, whole or in part.
        fc
          .tuple(arbValidCompany, arbProvider, arbToken, fc.constantFrom("all", "provider", "board"))
          .map(([company, provider, board, part]) =>
            part === "all" ? { company, provider, board } : part === "provider" ? { company, provider } : { company, board },
          ),
        // Half a board form.
        arbProvider.map((provider) => ({ provider })),
        arbToken.map((board) => ({ board })),
        fc.tuple(fc.constantFrom(...BAD_PROVIDERS), arbToken).map(([provider, board]) => ({ provider, board })),
        fc.tuple(arbProvider, fc.constantFrom(...BAD_BOARDS)).map(([provider, board]) => ({ provider, board })),
        arbBadCompany.map((company) => ({ company })),
      );
    case "census_lookup":
    case "layoff_notices":
      return fc.oneof(...common, fc.constant({}), arbBadCompany.map((company) => ({ company })));
  }
}

/** Any tool name. */
export const arbToolName: fc.Arbitrary<ToolName> = fc.constantFrom(...TOOL_NAMES);

/** A tool with argument values that fail its guard. */
export const arbInvalidToolCall: fc.Arbitrary<{ tool: ToolName; args: unknown }> = arbToolName.chain((tool) =>
  arbInvalidArguments(tool).map((args) => ({ tool, args })),
);

/**
 * `url` strings of 1–2,048 characters for which `parsePostingUrl` returns `null` or a ref with no
 * board (Property 30; 16.2, 16.3): other job sites, board pages without a posting id, bad ids,
 * non-https schemes, userinfo, ports, lookalike hosts, `gh_jid` links on company sites, and
 * adversarial or random text.
 */
export const arbUnsupportedPostingUrl: fc.Arbitrary<string> = fc
  .oneof(
    {
      weight: 3,
      arbitrary: fc.constantFrom(
        "https://www.linkedin.com/jobs/view/1234567890",
        "https://ca.indeed.com/viewjob?jk=abc123",
        "https://acme.wd5.myworkdayjobs.com/en-US/careers/job/Toronto/Engineer_R123",
        "https://boards.greenhouse.io/acme",
        "https://boards.greenhouse.io/acme/jobs/",
        "https://boards.greenhouse.io/acme/jobs/abc",
        "https://boards.greenhouse.io/acme/jobs/123/apply",
        "https://jobs.lever.co/acme",
        "https://jobs.lever.co/acme/not-a-uuid",
        "https://jobs.ashbyhq.com/acme",
        "ftp://boards.greenhouse.io/acme/jobs/1",
        "https://user@boards.greenhouse.io/acme/jobs/1",
        "https://boards.greenhouse.io:8443/acme/jobs/1",
        "https://boards.greenhouse.io.example.test/acme/jobs/1",
        "boards.greenhouse.io/acme/jobs/123",
        "not a url",
        "javascript:alert(1)",
        "https://",
        " ",
      ),
    },
    {
      weight: 2,
      arbitrary: fc
        .tuple(fc.constantFrom("careers.acme.com", "acme.com", "www.example.org"), fc.integer({ min: 1, max: 9_999_999_999 }))
        .map(([host, id]) => `https://${host}/jobs?gh_jid=${String(id)}`),
    },
    {
      weight: 2,
      arbitrary: fc
        .tuple(fc.constantFrom("jobs.lever.co.example.test", "jobs-lever.co", "jobs.ashbyhq.co"), arbToken, arbUuid)
        .map(([host, token, id]) => `https://${host}/${token}/${id}`),
    },
    { weight: 2, arbitrary: arbAdversarialText },
    { weight: 1, arbitrary: arbAdversarialUrl },
    { weight: 1, arbitrary: fc.webUrl() },
  )
  .filter((url) => {
    if (url.length < 1 || url.length > MAX_URL_LENGTH) return false;
    const ref = parsePostingUrl(url);
    return ref === null || ref.board === undefined;
  });

/** A `check_posting` call whose `url` passes the guard but is unsupported or boardless. */
export const arbUnsupportedUrlCall: fc.Arbitrary<{ tool: "check_posting"; args: { url: string; includeHistory?: boolean } }> = fc
  .tuple(arbUnsupportedPostingUrl, maybe(fc.boolean()))
  .map(([url, includeHistory]) => ({
    tool: "check_posting" as const,
    args: includeHistory === undefined ? { url } : { url, includeHistory },
  }));
