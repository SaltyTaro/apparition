// Per-board census summaries and postings.csv rows (design.md "board-summary.ts", Requirements
// 2.11, 5.1, 7.2, 7.7, 9.1, 9.4, 11.2–11.4).
//
// Pure: no I/O, no clock ("now" is an argument). Every score and every Verdict comes from core's
// `boardReport`; this module only counts what the report and core's probes already say.
//
// Memory: the summary holds only small values (counts, a Float64Array of ages, phrase counts and
// the matched notices). It keeps no reference to the Board, its postings or the BoardReport, so
// the caller can drop them before reading the next raw file (Requirement 2.1).

import type { Band, Board, BoardReport, Posting, Provider, Verdict } from "@apparition/core";
import { normalizeCompanyName } from "./names.js";
import { evergreenPhrasesOf, isOntarioMissingStatement, isOntarioPosting, type EvergreenCalibration } from "./probes.js";
import type { CensusBoard } from "./seeds.js";
import { DAY_MS, isoUtc } from "./time.js";
import type { MatchedNotice } from "./warn.js";

/** The largest |Epoch_Ms| a JavaScript Date can hold; beyond it `toISOString` throws. */
const MAX_DATE_MS = 8.64e15;

/** True when `value` is a finite number (anything else is an Unknown_Value). */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Posting_Age in Days: the same rule as core report.ts `knownAgeDays`. A finite
 * `firstPublishedAt` not later than a finite `now` gives `(now − firstPublishedAt) / Day`;
 * anything else is unknown (`undefined`). When the difference overflows to Infinity the age is
 * computed as `now / Day − firstPublishedAt / Day`, as core does.
 */
export function postingAgeDays(posting: Posting, now: number): number | undefined {
  const t: unknown = posting.firstPublishedAt;
  if (!isFiniteNumber(now) || !isFiniteNumber(t) || t > now) return undefined;
  const deltaMs = now - t;
  return Number.isFinite(deltaMs) ? deltaMs / DAY_MS : now / DAY_MS - t / DAY_MS;
}

/** The small per-board values the accumulator needs. Holds no postings. */
export interface BoardSummary {
  provider: Provider;
  /** The seed token, as written in seeds.csv. */
  board: string;
  /** The seed `company`, trimmed; absent when empty. */
  companyName?: string;
  /** `normalizeCompanyName(company)`; may be "". */
  normalizedName: string;
  /** The board's source URL (meta `sourceUrl` or seed `api_url`, as set on the Board). */
  sourceUrl: string;
  /** The board's retrieval time as Epoch_Ms. */
  retrievedAt: number;
  /** `board.skippedCount`: records that failed to normalize (2.10). */
  skippedPostings: number;
  /** Counted_Postings (`isListed !== false`). */
  counted: number;
  /** Posting_Ages of the Dated_Postings, in posting order. */
  ages: Float64Array;
  bandCounts: Record<Band, number>;
  /** Clone_Group counts by kind, straight from `report.cloneGroups` (7.7). */
  cloneGroups: { requisition: number; content: number };
  /** Counted_Postings whose id is in at least one Clone_Group (7.2). */
  clonePostings: number;
  /** Evergreen_Phrase → Counted_Postings with evidence for it; only nonzero counts (9.1). */
  evergreen: ReadonlyMap<string, number>;
  /** Ontario_Postings and the Ontario_Missing_Statement postings among them (9.4). */
  ontario: { postingsInOntario: number; withoutStatement: number };
  /** Every matched notice, not windowed. */
  matched: MatchedNotice[];
}

/** Thrown when a BoardReport does not line up with the Board it came from (a core change). */
export class BoardSummaryMismatchError extends Error {
  constructor(provider: string, board: string, detail: string) {
    super(`internal error: boardReport verdicts do not match the counted postings of ${provider}/${board} (${detail})`);
    this.name = "BoardSummaryMismatchError";
  }
}

/** The Counted_Postings: entries of `board.postings` that are objects with `isListed !== false`. */
function countedPostings(board: Board): Posting[] {
  const postings: unknown = board.postings;
  if (!Array.isArray(postings)) return [];
  const counted: Posting[] = [];
  for (const posting of postings as unknown[]) {
    if (typeof posting !== "object" || posting === null) continue;
    if ((posting as Posting).isListed !== false) counted.push(posting as Posting);
  }
  return counted;
}

/** A non-negative safe integer, or 0. */
function countOrZero(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

/**
 * Summarizes one Census_Board from core's `boardReport` (Requirement 5.1) and builds its
 * postings.csv rows (11.2), one per Counted_Posting in board order.
 *
 * Throws `BoardSummaryMismatchError` when `report.verdicts` does not match the rebuilt
 * Counted_Posting list by length, id and order. A board with no postings gives a summary with
 * `counted` 0 and no rows (2.11).
 */
export function summarizeBoard(input: {
  census: CensusBoard;
  board: Board;
  report: BoardReport;
  matched: MatchedNotice[];
  now: number;
  calibration: EvergreenCalibration;
}): { summary: BoardSummary; rows: (string | undefined)[][] } {
  const { census, board, report, matched, now, calibration } = input;
  const counted = countedPostings(board);
  const verdicts = report.verdicts;
  if (verdicts.length !== counted.length) {
    throw new BoardSummaryMismatchError(
      census.provider,
      census.token,
      `${verdicts.length} verdicts for ${counted.length} counted postings`,
    );
  }

  const cloneIds = new Set<string>();
  const cloneGroups = { requisition: 0, content: 0 };
  for (const group of report.cloneGroups) {
    cloneGroups[group.kind] += 1;
    for (const id of group.postingIds) cloneIds.add(id);
  }

  const ages: number[] = [];
  const bandCounts: Record<Band, number> = { alive: 0, restless: 0, haunted: 0, "likely-ghost": 0 };
  const evergreen = new Map<string, number>();
  let clonePostings = 0;
  let postingsInOntario = 0;
  let withoutStatement = 0;
  const rows: (string | undefined)[][] = [];

  counted.forEach((posting, i) => {
    const verdict = verdicts[i] as Verdict;
    if (verdict.ref.id !== posting.id) {
      throw new BoardSummaryMismatchError(census.provider, census.token, `verdict ${i} is not for posting ${i}`);
    }
    const age = postingAgeDays(posting, now);
    if (age !== undefined) ages.push(age);
    bandCounts[verdict.band] += 1;
    if (cloneIds.has(posting.id)) clonePostings += 1;
    for (const phrase of evergreenPhrasesOf(verdict, calibration)) {
      evergreen.set(phrase, (evergreen.get(phrase) ?? 0) + 1);
    }
    if (isOntarioPosting(posting, board, now)) {
      postingsInOntario += 1;
      // The Verdict's ontario conditions include the probe's, so every missing-statement posting
      // is an Ontario_Posting; counting inside this branch keeps withStatement ≥ 0 regardless.
      if (isOntarioMissingStatement(verdict)) withoutStatement += 1;
    }
    rows.push(postingCsvRow(posting, verdict, now));
  });

  const companyName = census.company.trim();
  const summary: BoardSummary = {
    provider: census.provider,
    board: census.token,
    ...(companyName === "" ? {} : { companyName }),
    normalizedName: normalizeCompanyName(census.company),
    sourceUrl: board.sourceUrl,
    retrievedAt: board.retrievedAt,
    skippedPostings: countOrZero(board.skippedCount),
    counted: counted.length,
    ages: Float64Array.from(ages),
    bandCounts,
    cloneGroups,
    clonePostings,
    evergreen,
    ontario: { postingsInOntario, withoutStatement },
    matched,
  };
  return { summary, rows };
}

/**
 * One postings.csv row (Requirements 11.2–11.4):
 * `provider, board, id, title, location, first_published, age_days, score, band, signal_ids`.
 * Unknown values are `undefined`, which `printCsv` writes as an empty field.
 */
export function postingCsvRow(posting: Posting, verdict: Verdict, now: number): (string | undefined)[] {
  const t: unknown = posting.firstPublishedAt;
  const firstPublished = isFiniteNumber(t) && Math.abs(t) <= MAX_DATE_MS ? isoUtc(t) : undefined;
  const age = postingAgeDays(posting, now);
  const locations = Array.isArray(posting.locations) ? posting.locations : [];
  return [
    posting.provider,
    posting.board,
    posting.id,
    posting.title,
    locations.join("; "),
    firstPublished,
    age === undefined ? undefined : String(Math.floor(age)),
    String(verdict.score),
    verdict.band,
    verdict.signals
      .filter((s) => s.points !== 0)
      .map((s) => s.id)
      .join(";"),
  ];
}
