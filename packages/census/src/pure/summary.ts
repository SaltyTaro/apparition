// census/data/census-summary.json and census/data/companies.json, plus their JSON serializer
// (design.md "summary.ts" and "Data Models"; Requirements 1.10, 4.4, 5.5, 5.7, 6.1–6.6, 11.1,
// 12.1, 12.2).
//
// Pure: no I/O, no clock (Census_Now comes in through `SummaryMeta.now`). Every object is built
// with an object literal in the key order of the Data Models section, and an optional key is
// added only when its value is defined, so no `null` and no own `undefined` is ever written.
// `serializeJson` checks that again on the way out (Requirement 6.2).

import { WEIGHTS, type AdapterErrorKind, type Band, type Provider } from "@apparition/core";

import type {
  AgeBucketCount,
  Aggregate,
  BoardStats,
  ByProviderRow,
  CloneGroupStats,
  EvergreenPhraseCount,
  LayoffBoardEntry,
  LayoffNoticeEntry,
  LongAgeThreshold,
  OntarioCounts,
  ProviderStats,
} from "./aggregate.js";
import type { SkipReason } from "./seeds.js";
import { renderMethodology, renderSourceNote } from "./text.js";
import type { WarnRead } from "./warn.js";

/** Why a Census_Board was left out of the census (Requirements 2.5, 2.7, 2.8). */
export type SkipBoardReason = "malformed" | "missing-raw" | AdapterErrorKind;

export interface SkippedSeed {
  row: number;
  reason: SkipReason;
}

export interface SkippedBoard {
  provider: Provider;
  board: string;
  reason: SkipBoardReason;
}

/** Provenance digests (Requirement 12.1). `warnSha256` is present only when the WARN_File exists. */
export interface SummaryInputs {
  seedsSha256: string;
  warnSha256?: string;
  rawSha256: string;
  coreVersion: string;
}

export interface SummaryMeta {
  /** Census_Now as Epoch_Ms; must equal the Aggregate's `now`. */
  now: number;
  skippedSeeds: readonly SkippedSeed[];
  /** In board processing order. */
  skippedBoards: readonly SkippedBoard[];
  warn: WarnRead;
  inputs: SummaryInputs;
}

/** Exactly the contract's `companyRows` entry (Requirement 6.4). */
export interface CompanyRow {
  provider: Provider;
  board: string;
  companyName?: string;
  postings: number;
  medianAgeDays?: number;
  pctOver90Days?: number;
  boardSourceUrl: string;
  retrievedAt: number;
}

/** One companies.json row: the CompanyRow fields, then the extra ones (Requirement 11.1). */
export interface CompanyFileRow extends CompanyRow {
  datedPostings: number;
  pctOver365Days?: number;
  bandCounts: Record<Band, number>;
  clonePostings: number;
  matchedNotices: number;
  inWindowNotices: number;
  ontario: OntarioCounts;
  skippedPostings: number;
}

export interface SummaryHeadline {
  pctOver90Days: number;
  pctOver365Days: number;
  pctInCloneGroups: number;
  ontarioNoStatementPct?: number;
}

export interface SummaryTotals {
  boards: number;
  distinctCompanies: number;
  postings: number;
  datedPostings: number;
  medianAgeDays: number;
  pctOver30Days: number;
  bandCounts: Record<Band, number>;
}

export interface SummaryLongAge {
  overDays: LongAgeThreshold;
  postings: number;
  pct: number;
}

/** census/data/census-summary.json: the Census_Contract block, then extra fields. */
export interface CensusSummaryOut {
  // ---- Census_Contract (parseCensusSummary) ----
  edition: "2026";
  generatedAt: number;
  sourceNote: string;
  companies: number;
  postings: number;
  headline: SummaryHeadline;
  ageHistogram: AgeBucketCount[];
  byProvider: ByProviderRow[];
  evergreenPhrases: EvergreenPhraseCount[];
  ontario: OntarioCounts;
  companyRows: CompanyRow[];
  csvFile: "postings.csv";
  license: "CC BY 4.0";
  // ---- extra fields (ignored by the web parser) ----
  totals: SummaryTotals;
  longAges: SummaryLongAge[];
  cloneGroups: CloneGroupStats;
  providers: ProviderStats[];
  layoffsStillPosting: LayoffBoardEntry[];
  warnAvailable: boolean;
  warnStates: string[];
  warnNoticesRead: number;
  warnNoticesDropped: number;
  skippedSeeds: SkippedSeed[];
  skippedBoards: SkippedBoard[];
  skippedPostings: number;
  inputs: SummaryInputs;
  coverageStatement: string;
  methodology: string[];
}

/**
 * Thrown by `buildSummary` when the census has no Counted_Posting or no Dated_Posting
 * (Requirement 6.6): the headline Percentages would be unknown, so no summary may be written.
 */
export class EmptyCensusError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmptyCensusError";
  }
}

/** `{ [key]: value }` when `value` is defined, else `{}`: spread it so no own `undefined` exists. */
function opt<K extends string, V>(key: K, value: V | undefined): Partial<Record<K, V>> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, V>);
}

/** A value the 6.6 guard has already made defined; anything else is an internal error. */
function defined<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`internal error: ${what} is unknown in a non-empty census`);
  return value;
}

function bands(b: Readonly<Record<Band, number>>): Record<Band, number> {
  return { alive: b.alive, restless: b.restless, haunted: b.haunted, "likely-ghost": b["likely-ghost"] };
}

function ontarioOut(o: OntarioCounts): OntarioCounts {
  return { postingsInOntario: o.postingsInOntario, withStatement: o.withStatement, withoutStatement: o.withoutStatement };
}

function cloneGroupsOut(c: CloneGroupStats): CloneGroupStats {
  return { requisitionGroups: c.requisitionGroups, contentGroups: c.contentGroups, clonePostings: c.clonePostings };
}

function histogramOut(h: readonly AgeBucketCount[]): AgeBucketCount[] {
  return h.map((b) => ({ fromDays: b.fromDays, ...opt("toDays", b.toDays), count: b.count }));
}

function companyRow(b: BoardStats): CompanyRow {
  return {
    provider: b.provider,
    board: b.board,
    ...opt("companyName", b.companyName),
    postings: b.postings,
    ...opt("medianAgeDays", b.medianAgeDays),
    ...opt("pctOver90Days", b.pctOver90Days),
    boardSourceUrl: b.boardSourceUrl,
    retrievedAt: b.retrievedAt,
  };
}

function companyFileRow(b: BoardStats): CompanyFileRow {
  return {
    ...companyRow(b),
    datedPostings: b.datedPostings,
    ...opt("pctOver365Days", b.pctOver365Days),
    bandCounts: bands(b.bandCounts),
    clonePostings: b.clonePostings,
    matchedNotices: b.matchedNotices,
    inWindowNotices: b.inWindowNotices,
    ontario: ontarioOut(b.ontario),
    skippedPostings: b.skippedPostings,
  };
}

function providerOut(p: ProviderStats): ProviderStats {
  return {
    provider: p.provider,
    boards: p.boards,
    postings: p.postings,
    datedPostings: p.datedPostings,
    ...opt("medianAgeDays", p.medianAgeDays),
    ...opt("pctOver30Days", p.pctOver30Days),
    ...opt("pctOver90Days", p.pctOver90Days),
    ...opt("pctOver365Days", p.pctOver365Days),
    ...opt("pctInCloneGroups", p.pctInCloneGroups),
    bandCounts: bands(p.bandCounts),
    ageHistogram: histogramOut(p.ageHistogram),
    longAges: p.longAges.map((l) => ({ overDays: l.overDays, postings: l.postings, ...opt("pct", l.pct) })),
    cloneGroups: cloneGroupsOut(p.cloneGroups),
  };
}

function noticeOut(n: LayoffNoticeEntry): LayoffNoticeEntry {
  return {
    employerName: n.employerName,
    normalizedName: n.normalizedName,
    ...opt("state", n.state),
    noticeDate: n.noticeDate,
    ...opt("affectedCount", n.affectedCount),
    sourceUrl: n.sourceUrl,
    retrievedAt: n.retrievedAt,
  };
}

function layoffOut(e: LayoffBoardEntry): LayoffBoardEntry {
  return {
    provider: e.provider,
    board: e.board,
    companyName: e.companyName,
    postings: e.postings,
    notices: e.notices.map(noticeOut),
  };
}

function inputsOut(i: SummaryInputs): SummaryInputs {
  return {
    seedsSha256: i.seedsSha256,
    ...opt("warnSha256", i.warnSha256),
    rawSha256: i.rawSha256,
    coreVersion: i.coreVersion,
  };
}

/**
 * Builds census-summary.json from the Aggregate. Throws `EmptyCensusError` when there is no
 * Counted_Posting or no Dated_Posting (6.6), and an internal error when `meta.now` is not the
 * Aggregate's integer Census_Now (5.5).
 */
export function buildSummary(agg: Aggregate, meta: SummaryMeta): CensusSummaryOut {
  if (!Number.isSafeInteger(meta.now) || meta.now !== agg.now) {
    throw new Error("internal error: the summary's Census_Now must be the aggregate's integer Census_Now");
  }
  const t = agg.totals;
  if (t.postings <= 0) throw new EmptyCensusError("the census has no counted postings, so no summary was written");
  if (t.datedPostings <= 0) {
    throw new EmptyCensusError("the census has no postings with a known publish date, so no summary was written");
  }

  const headline: SummaryHeadline = {
    pctOver90Days: defined(t.pctOver90Days, "pctOver90Days"),
    pctOver365Days: defined(t.pctOver365Days, "pctOver365Days"),
    pctInCloneGroups: defined(t.pctInCloneGroups, "pctInCloneGroups"),
    ...opt("ontarioNoStatementPct", agg.ontarioNoStatementPct),
  };

  return {
    edition: "2026",
    generatedAt: meta.now,
    sourceNote: renderSourceNote(meta.now),
    companies: agg.boards.length,
    postings: t.postings,
    headline,
    ageHistogram: histogramOut(t.ageHistogram),
    byProvider: agg.byProvider.map((r) => ({
      provider: r.provider,
      companies: r.companies,
      postings: r.postings,
      pctOver90Days: r.pctOver90Days,
    })),
    evergreenPhrases: agg.evergreenPhrases.map((p) => ({ phrase: p.phrase, postings: p.postings })),
    ontario: ontarioOut(agg.ontario),
    companyRows: agg.boards.map(companyRow),
    csvFile: "postings.csv",
    license: "CC BY 4.0",

    totals: {
      boards: t.boards,
      distinctCompanies: t.distinctCompanies,
      postings: t.postings,
      datedPostings: t.datedPostings,
      medianAgeDays: defined(t.medianAgeDays, "medianAgeDays"),
      pctOver30Days: defined(t.pctOver30Days, "pctOver30Days"),
      bandCounts: bands(t.bandCounts),
    },
    longAges: t.longAges.map((l) => ({
      overDays: l.overDays,
      postings: l.postings,
      pct: defined(l.pct, `longAges[${l.overDays}].pct`),
    })),
    cloneGroups: cloneGroupsOut(t.cloneGroups),
    providers: agg.providers.map(providerOut),
    layoffsStillPosting: agg.layoffsStillPosting.map(layoffOut),
    warnAvailable: meta.warn.available,
    warnStates: [...meta.warn.states],
    warnNoticesRead: meta.warn.notices.length,
    warnNoticesDropped: meta.warn.dropped,
    skippedSeeds: [...meta.skippedSeeds]
      .sort((a, b) => a.row - b.row)
      .map((s) => ({ row: s.row, reason: s.reason })),
    skippedBoards: meta.skippedBoards.map((s) => ({ provider: s.provider, board: s.board, reason: s.reason })),
    skippedPostings: t.skippedPostings,
    inputs: inputsOut(meta.inputs),
    coverageStatement: WEIGHTS.coverageStatement,
    methodology: renderMethodology(agg, meta.warn, meta.now),
  };
}

/** companies.json: one row per included board, Provider_Order then board (Requirement 11.1). */
export function buildCompaniesFile(agg: Aggregate): CompanyFileRow[] {
  return agg.boards.map(companyFileRow);
}

/**
 * `JSON.stringify(value, null, 2)` plus a trailing LF. Throws on a `null`, a non-finite number,
 * an `undefined` array element, a function, a symbol or a bigint anywhere in `value`
 * (Requirement 6.2). An own property whose value is `undefined` is dropped, as JSON.stringify does.
 */
export function serializeJson(value: unknown): string {
  // A `function` replacer, because the holder (`this`) tells array elements from properties.
  const text = JSON.stringify(
    value,
    function check(this: unknown, key: string, item: unknown): unknown {
      const where = key === "" ? "the top-level value" : `key ${JSON.stringify(key)}`;
      if (item === null) throw new Error(`serializeJson: null at ${where}`);
      if (typeof item === "number" && !Number.isFinite(item)) {
        throw new Error(`serializeJson: non-finite number at ${where}`);
      }
      if (item === undefined && Array.isArray(this)) throw new Error(`serializeJson: undefined array element at ${where}`);
      if (typeof item === "function" || typeof item === "symbol" || typeof item === "bigint") {
        throw new Error(`serializeJson: ${typeof item} at ${where} cannot be written as JSON`);
      }
      return item;
    },
    2,
  );
  if (typeof text !== "string") throw new Error("serializeJson: the value has no JSON form");
  return `${text}\n`;
}
