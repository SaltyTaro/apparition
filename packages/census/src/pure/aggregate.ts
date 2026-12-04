// Census-wide aggregation of per-board summaries (design.md "aggregate.ts" and "Data Models",
// Requirements 2.1, 7.1–7.7, 8.1, 8.2, 9.2, 9.4, 9.5, 10.1, 10.2).
//
// Pure: no I/O, no clock ("now" is an argument to createAccumulator). The accumulator keeps one
// reference to each BoardSummary (which holds no postings) and does all the work in `result()`.
// Every value in the result depends only on the multiset of summaries added, never on the order
// of `add` calls (Property 11): boards are sorted by Provider_Order, then token in code-unit order,
// before anything is computed, and every list in the result has a total order.
//
// The objects in the result are built with object literals in the key order of the Data Models
// section, and an optional key is present only when its value is defined (no own `undefined`),
// so summary.ts can copy them into the output as they are.

import { WEIGHTS, type Band, type Provider } from "@apparition/core";

import type { BoardSummary } from "./board-summary.js";
import { median, percentage, round1 } from "./numbers.js";
import { utcDateString } from "./time.js";
import { inLayoffWindow, type MatchedNotice } from "./warn.js";

/** Greenhouse, then Lever, then Ashby. */
export const PROVIDER_ORDER: readonly Provider[] = ["greenhouse", "lever", "ashby"];

/** The six Age_Buckets: `toDays` is the inclusive upper bound; the last has none (age > 365). */
export const AGE_BUCKETS: readonly { readonly fromDays: number; readonly toDays?: number }[] = [
  { fromDays: 0, toDays: 30 },
  { fromDays: 31, toDays: 60 },
  { fromDays: 61, toDays: 90 },
  { fromDays: 91, toDays: 180 },
  { fromDays: 181, toDays: 365 },
  { fromDays: 366 },
];

/** Long_Age_Thresholds in Days: Posting_Age strictly greater than each. */
export const LONG_AGE_THRESHOLDS = [730, 1095, 1825] as const;
export type LongAgeThreshold = (typeof LONG_AGE_THRESHOLDS)[number];

/** How many Evergreen_Phrases `evergreenPhrases` lists (Requirement 9.2). */
export const TOP_EVERGREEN_PHRASES = 15;

export interface AgeBucketCount {
  fromDays: number;
  toDays?: number;
  count: number;
}

export interface LongAgeCount {
  overDays: LongAgeThreshold;
  postings: number;
  /** Percentage of Dated_Postings; absent when there are none. */
  pct?: number;
}

export interface CloneGroupStats {
  requisitionGroups: number;
  contentGroups: number;
  clonePostings: number;
}

export interface OntarioCounts {
  postingsInOntario: number;
  withStatement: number;
  withoutStatement: number;
}

/** The Requirement 7 statistics over a set of boards (all boards, or one provider's). */
export interface GroupStats {
  boards: number;
  postings: number;
  datedPostings: number;
  /** round1(median Posting_Age); absent when there is no Dated_Posting. */
  medianAgeDays?: number;
  pctOver30Days?: number;
  pctOver90Days?: number;
  pctOver365Days?: number;
  /** Percentage of Counted_Postings that are Clone_Postings; absent when there are none. */
  pctInCloneGroups?: number;
  bandCounts: Record<Band, number>;
  ageHistogram: AgeBucketCount[];
  longAges: LongAgeCount[];
  cloneGroups: CloneGroupStats;
}

/** One `providers` entry (Requirement 8.1). Key order as `ProviderStats` in Data Models. */
export interface ProviderStats extends GroupStats {
  provider: Provider;
}

/** One `byProvider` row (Requirement 8.2). */
export interface ByProviderRow {
  provider: Provider;
  companies: number;
  postings: number;
  pctOver90Days: number;
}

/** Per-board values for `companyRows` and companies.json (Requirements 6.4, 11.1). */
export interface BoardStats {
  provider: Provider;
  board: string;
  companyName?: string;
  postings: number;
  medianAgeDays?: number;
  pctOver90Days?: number;
  boardSourceUrl: string;
  retrievedAt: number;
  datedPostings: number;
  pctOver365Days?: number;
  bandCounts: Record<Band, number>;
  clonePostings: number;
  /** All matched notices, any date. */
  matchedNotices: number;
  /** Matched notices in the Layoff_Window ending at Census_Now. */
  inWindowNotices: number;
  ontario: OntarioCounts;
  skippedPostings: number;
}

export interface LayoffNoticeEntry {
  employerName: string;
  normalizedName: string;
  state?: string;
  /** `YYYY-MM-DD`. */
  noticeDate: string;
  affectedCount?: number;
  sourceUrl: string;
  retrievedAt: number;
}

/** One `layoffsStillPosting` entry (Requirement 10.2). */
export interface LayoffBoardEntry {
  provider: Provider;
  board: string;
  companyName: string;
  postings: number;
  /** In-window notices only, `noticeDate` ascending, then `sourceUrl` in code-unit order. */
  notices: LayoffNoticeEntry[];
}

export interface EvergreenPhraseCount {
  phrase: string;
  postings: number;
}

/** Everything summary.ts needs to build census-summary.json and companies.json. */
export interface Aggregate {
  /** The Census_Now the accumulator was created with. */
  now: number;
  /** One entry per added board, Provider_Order then board. */
  boards: BoardStats[];
  /** Statistics over every board (Requirements 7.1, 7.2, 7.4–7.7). */
  totals: GroupStats & {
    /** Distinct non-empty normalized company names. */
    distinctCompanies: number;
    /** Σ board.skippedCount (Requirement 2.10). */
    skippedPostings: number;
  };
  /** Every provider with ≥ 1 board, Provider_Order (8.1). */
  providers: ProviderStats[];
  /** Providers with ≥ 1 Dated_Posting, Provider_Order (8.2). */
  byProvider: ByProviderRow[];
  /** ≤ 15 phrases with nonzero counts, count descending, then phrase in code-unit order (9.2). */
  evergreenPhrases: EvergreenPhraseCount[];
  /** All zero while `now < WEIGHTS.ontario.inForceFrom` (9.4, 9.5). */
  ontario: OntarioCounts;
  /** Percentage(withoutStatement, postingsInOntario); absent with no Ontario_Posting or before inForceFrom (7.3, 9.5). */
  ontarioNoStatementPct?: number;
  /** Provider_Order then board (10.1, 10.2). */
  layoffsStillPosting: LayoffBoardEntry[];
}

export interface Accumulator {
  /** Records one board. Throws when the same provider and board token was already added. */
  add(summary: BoardSummary): void;
  /** Computes the aggregate over every board added so far. Can be called more than once. */
  result(): Aggregate;
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareBoards(a: BoardSummary, b: BoardSummary): number {
  return (
    PROVIDER_ORDER.indexOf(a.provider) - PROVIDER_ORDER.indexOf(b.provider) ||
    compareCodeUnits(a.board, b.board)
  );
}

function zeroBands(): Record<Band, number> {
  return { alive: 0, restless: 0, haunted: 0, "likely-ghost": 0 };
}

/** The index of the Age_Bucket holding `age` (≤ 30, ≤ 60, ≤ 90, ≤ 180, ≤ 365, else the last). */
function bucketIndex(age: number): number {
  for (let i = 0; i < AGE_BUCKETS.length - 1; i += 1) {
    const toDays = AGE_BUCKETS[i]?.toDays;
    if (toDays !== undefined && age <= toDays) return i;
  }
  return AGE_BUCKETS.length - 1;
}

/** The Posting_Ages of all the boards, concatenated into one array (8 bytes per Dated_Posting). */
function concatAges(boards: readonly BoardSummary[]): Float64Array {
  let length = 0;
  for (const b of boards) length += b.ages.length;
  const all = new Float64Array(length);
  let offset = 0;
  for (const b of boards) {
    all.set(b.ages, offset);
    offset += b.ages.length;
  }
  return all;
}

function countOver(ages: Float64Array, days: number): number {
  let n = 0;
  for (const age of ages) if (age > days) n += 1;
  return n;
}

/** `{ [key]: value }` when `value` is defined, else `{}`: spread it so no own `undefined` exists. */
function opt<K extends string, V>(key: K, value: V | undefined): Partial<Record<K, V>> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, V>);
}

function round1OrUndefined(x: number | undefined): number | undefined {
  return x === undefined ? undefined : round1(x);
}

/** The Requirement 7 statistics over `boards`, which are already in board order. */
function groupStats(boards: readonly BoardSummary[]): GroupStats {
  const ages = concatAges(boards);
  const dated = ages.length;
  let postings = 0;
  let clonePostings = 0;
  let requisitionGroups = 0;
  let contentGroups = 0;
  const bandCounts = zeroBands();
  for (const b of boards) {
    postings += b.counted;
    clonePostings += b.clonePostings;
    requisitionGroups += b.cloneGroups.requisition;
    contentGroups += b.cloneGroups.content;
    for (const band of Object.keys(bandCounts) as Band[]) bandCounts[band] += b.bandCounts[band];
  }

  const bucketCounts = AGE_BUCKETS.map(() => 0);
  for (const age of ages) {
    const i = bucketIndex(age);
    bucketCounts[i] = (bucketCounts[i] ?? 0) + 1;
  }
  const ageHistogram = AGE_BUCKETS.map((bucket, i): AgeBucketCount => {
    const count = bucketCounts[i] ?? 0;
    return bucket.toDays === undefined
      ? { fromDays: bucket.fromDays, count }
      : { fromDays: bucket.fromDays, toDays: bucket.toDays, count };
  });
  const longAges = LONG_AGE_THRESHOLDS.map((overDays): LongAgeCount => {
    const n = countOver(ages, overDays);
    return { overDays, postings: n, ...opt("pct", percentage(n, dated)) };
  });

  return {
    boards: boards.length,
    postings,
    datedPostings: dated,
    ...opt("medianAgeDays", round1OrUndefined(median(ages))),
    ...opt("pctOver30Days", percentage(countOver(ages, 30), dated)),
    ...opt("pctOver90Days", percentage(countOver(ages, 90), dated)),
    ...opt("pctOver365Days", percentage(countOver(ages, 365), dated)),
    ...opt("pctInCloneGroups", percentage(clonePostings, postings)),
    bandCounts,
    ageHistogram,
    longAges,
    cloneGroups: { requisitionGroups, contentGroups, clonePostings },
  };
}

function ontarioCounts(summary: BoardSummary, ontarioInForce: boolean): OntarioCounts {
  if (!ontarioInForce) return { postingsInOntario: 0, withStatement: 0, withoutStatement: 0 };
  const { postingsInOntario, withoutStatement } = summary.ontario;
  return { postingsInOntario, withStatement: postingsInOntario - withoutStatement, withoutStatement };
}

function boardStats(s: BoardSummary, now: number, ontarioInForce: boolean): BoardStats {
  const dated = s.ages.length;
  return {
    provider: s.provider,
    board: s.board,
    ...opt("companyName", s.companyName),
    postings: s.counted,
    ...opt("medianAgeDays", round1OrUndefined(median(s.ages))),
    ...opt("pctOver90Days", percentage(countOver(s.ages, 90), dated)),
    boardSourceUrl: s.sourceUrl,
    retrievedAt: s.retrievedAt,
    datedPostings: dated,
    ...opt("pctOver365Days", percentage(countOver(s.ages, 365), dated)),
    bandCounts: { ...s.bandCounts },
    clonePostings: s.clonePostings,
    matchedNotices: s.matched.length,
    inWindowNotices: s.matched.filter((m) => inLayoffWindow(m.notice.noticeDate, now)).length,
    ontario: ontarioCounts(s, ontarioInForce),
    skippedPostings: s.skippedPostings,
  };
}

function compareMatches(a: MatchedNotice, b: MatchedNotice): number {
  return a.notice.noticeDate - b.notice.noticeDate || compareCodeUnits(a.notice.sourceUrl, b.notice.sourceUrl);
}

function noticeEntry(m: MatchedNotice): LayoffNoticeEntry {
  const n = m.notice;
  return {
    employerName: m.employerName,
    normalizedName: m.normalizedName,
    ...opt("state", n.state),
    noticeDate: utcDateString(n.noticeDate),
    ...opt("affectedCount", n.affectedCount),
    sourceUrl: n.sourceUrl,
    retrievedAt: n.retrievedAt,
  };
}

/** The `layoffsStillPosting` entry for a board, or `undefined` when it has none (10.1). */
function layoffEntry(s: BoardSummary, now: number): LayoffBoardEntry | undefined {
  if (s.counted <= 0) return undefined;
  const inWindow = s.matched.filter((m) => inLayoffWindow(m.notice.noticeDate, now));
  if (inWindow.length === 0) return undefined;
  return {
    provider: s.provider,
    board: s.board,
    // A match needs a Matchable_Name, so the seed company is present whenever there is one.
    companyName: s.companyName ?? s.board,
    postings: s.counted,
    notices: [...inWindow].sort(compareMatches).map(noticeEntry),
  };
}

function topEvergreen(boards: readonly BoardSummary[]): EvergreenPhraseCount[] {
  const totals = new Map<string, number>();
  for (const b of boards) {
    for (const [phrase, n] of b.evergreen) totals.set(phrase, (totals.get(phrase) ?? 0) + n);
  }
  return [...totals]
    .filter(([, n]) => n > 0)
    .sort(([pa, na], [pb, nb]) => nb - na || compareCodeUnits(pa, pb))
    .slice(0, TOP_EVERGREEN_PHRASES)
    .map(([phrase, postings]) => ({ phrase, postings }));
}

/**
 * An accumulator of BoardSummaries measured at Census_Now `now`. `result()` sorts the boards by
 * Provider_Order, then token in code-unit order (2.1), and computes the totals (7.1, 7.2, 7.5),
 * the Age_Buckets (7.4), `longAges` (7.6), clone groups (7.7), `providers` and `byProvider`
 * (8.1, 8.2), the top evergreen phrases (9.2), the Ontario block (9.4, zeroed before
 * `WEIGHTS.ontario.inForceFrom`, 9.5) and `layoffsStillPosting` (in-window matches only, 10.1,
 * 10.2).
 */
export function createAccumulator(now: number): Accumulator {
  const summaries = new Map<string, BoardSummary>();
  return {
    add(summary: BoardSummary): void {
      const key = `${summary.provider}/${summary.board}`;
      if (summaries.has(key)) throw new Error(`internal error: board ${key} was added to the census twice`);
      summaries.set(key, summary);
    },
    result(): Aggregate {
      const boards = [...summaries.values()].sort(compareBoards);
      const ontarioInForce = now >= WEIGHTS.ontario.inForceFrom;

      const providers: ProviderStats[] = [];
      for (const provider of PROVIDER_ORDER) {
        const own = boards.filter((b) => b.provider === provider);
        if (own.length > 0) providers.push({ provider, ...groupStats(own) });
      }
      const byProvider: ByProviderRow[] = [];
      for (const p of providers) {
        if (p.datedPostings > 0 && p.pctOver90Days !== undefined) {
          byProvider.push({ provider: p.provider, companies: p.boards, postings: p.postings, pctOver90Days: p.pctOver90Days });
        }
      }

      const boardRows = boards.map((s) => boardStats(s, now, ontarioInForce));
      const ontario: OntarioCounts = { postingsInOntario: 0, withStatement: 0, withoutStatement: 0 };
      for (const row of boardRows) {
        ontario.postingsInOntario += row.ontario.postingsInOntario;
        ontario.withStatement += row.ontario.withStatement;
        ontario.withoutStatement += row.ontario.withoutStatement;
      }

      const distinct = new Set<string>();
      let skippedPostings = 0;
      for (const b of boards) {
        if (b.normalizedName !== "") distinct.add(b.normalizedName);
        skippedPostings += b.skippedPostings;
      }

      const layoffsStillPosting: LayoffBoardEntry[] = [];
      for (const b of boards) {
        const entry = layoffEntry(b, now);
        if (entry !== undefined) layoffsStillPosting.push(entry);
      }

      const ontarioPct = ontarioInForce
        ? percentage(ontario.withoutStatement, ontario.postingsInOntario)
        : undefined;
      return {
        now,
        boards: boardRows,
        totals: { ...groupStats(boards), distinctCompanies: distinct.size, skippedPostings },
        providers,
        byProvider,
        evergreenPhrases: topEvergreen(boards),
        ontario,
        ...opt("ontarioNoStatementPct", ontarioPct),
        layoffsStillPosting,
      };
    },
  };
}
