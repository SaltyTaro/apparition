// The Board_Reporter (requirements.md, Requirement 24): per-board statistics and one Verdict per
// listed posting. Pure_Module: no I/O, no clock (`now` is an argument), no randomness, inputs are
// never modified.
//
// Cost: the `clones` Signal scans every posting on the Board it is given, so scoring each of n
// postings against the whole filtered Board is O(n²) (about 23 s for 5,000 postings with 2.4 KB
// descriptions). Each posting is instead scored against a Board holding only its possible
// clones (see `cloneCandidateBoards`), which gives the same Verdicts in O(n + Σ group sizes).
// The age statistics and `groupClones` are O(n log n).

import { score } from "./score.js";
import { contentKey, groupClones, requisitionKey } from "./signals/clones.js";
import type { Band, Board, BoardReport, ExternalData, Posting, Verdict } from "./types.js";
import { WEIGHTS, type WeightsConfig } from "./weights.js";

/** One Day in milliseconds. */
const DAY = 86_400_000;
/** Age thresholds for the percentage statistics, in Days (strictly greater than). */
const OVER_90_DAYS = 90;
const OVER_365_DAYS = 365;

/** True when `value` is a finite number (anything else is an Unknown_Value). */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * The Counted_Postings: postings whose `isListed` is not `false`, in Board order. A board whose
 * `postings` is not an array, and entries that are not objects, count as no posting, so the
 * report never throws on a malformed Board.
 */
function countedPostings(board: Board): Posting[] {
  const postings: unknown = board?.postings;
  if (!Array.isArray(postings)) return [];
  const counted: Posting[] = [];
  for (const posting of postings as unknown[]) {
    if (typeof posting !== "object" || posting === null) continue;
    if ((posting as Posting).isListed !== false) counted.push(posting as Posting);
  }
  return counted;
}

/**
 * Age in Days of a posting with a finite `firstPublishedAt` not later than a finite `now`, or
 * `undefined` otherwise (Requirement 24.2). When `now − firstPublishedAt` overflows to Infinity,
 * the age is computed as `now / Day − firstPublishedAt / Day`, which stays finite (as in `age.ts`).
 */
function knownAgeDays(firstPublishedAt: unknown, now: number): number | undefined {
  if (!isFiniteNumber(firstPublishedAt) || firstPublishedAt > now) return undefined;
  const deltaMs = now - firstPublishedAt;
  return Number.isFinite(deltaMs) ? deltaMs / DAY : now / DAY - firstPublishedAt / DAY;
}

/** Mean of two finite numbers without overflowing to Infinity. */
function midpoint(a: number, b: number): number {
  const sum = a + b;
  return Number.isFinite(sum) ? sum / 2 : a / 2 + b / 2;
}

/** The age statistics of Requirements 24.2 to 24.5. */
function ageStatistics(
  postings: readonly Posting[],
  now: number,
): Pick<BoardReport, "ageKnownCount" | "medianAgeDays" | "percentOver90Days" | "percentOver365Days"> {
  if (!isFiniteNumber(now)) return { ageKnownCount: 0 };

  const ages: number[] = [];
  for (const posting of postings) {
    const age = knownAgeDays(posting.firstPublishedAt, now);
    if (age !== undefined) ages.push(age);
  }
  const n = ages.length;
  if (n === 0) return { ageKnownCount: 0 };

  // Float64Array sorts numerically and quickly; every age is finite and non-negative.
  const sorted = Float64Array.from(ages).sort();
  const mid = n >> 1;
  // Indexes are always in range (n ≥ 1); `?? 0` only satisfies the indexed-access type.
  const at = (i: number): number => sorted[i] ?? 0;
  const medianAgeDays = n % 2 === 1 ? at(mid) : midpoint(at(mid - 1), at(mid));

  let over90 = 0;
  let over365 = 0;
  for (const age of ages) {
    if (age > OVER_90_DAYS) over90 += 1;
    if (age > OVER_365_DAYS) over365 += 1;
  }
  return {
    ageKnownCount: n,
    medianAgeDays,
    percentOver90Days: (100 * over90) / n,
    percentOver365Days: (100 * over365) / n,
  };
}

/** Appends `posting` to the list stored under `key`, creating the list on first use. */
function addTo(map: Map<string, Posting[]>, key: string, posting: Posting): void {
  const list = map.get(key);
  if (list === undefined) map.set(key, [posting]);
  else list.push(posting);
}

/**
 * Returns, for the posting at each index of `filteredBoard.postings`, a Board that gives the same Verdict as `filteredBoard` but holds
 * only that posting's possible clones, so a report costs O(n + Σ group sizes) instead of O(n²).
 *
 * This is exact because, of all Signals, only `clones` reads `board.postings`, and it counts
 * only first-occurrence postings (by `id`, skipping the scored posting's own `id`) that share
 * the scored posting's `requisitionKey` or `contentKey`. The candidate list is exactly the
 * first-occurrence postings with either key, and every other Board field is copied unchanged.
 * If a Signal ever reads other postings, this must change (the report tests compare against
 * scoring with the full filtered Board).
 */
function cloneCandidateBoards(filteredBoard: Board): (index: number) => Board {
  const postings = filteredBoard.postings;
  // Keys are computed once per posting; normalizing descriptions is the expensive part.
  const reqKeys = postings.map(requisitionKey);
  const contentKeys = postings.map(contentKey);
  const seen = new Set<string>();
  const byRequisition = new Map<string, Posting[]>();
  const byContent = new Map<string, Posting[]>();
  postings.forEach((posting, i) => {
    if (seen.has(posting.id)) return;
    seen.add(posting.id);
    const req = reqKeys[i];
    if (req !== undefined) addTo(byRequisition, req, posting);
    const content = contentKeys[i];
    if (content !== undefined) addTo(byContent, content, posting);
  });

  return (index) => {
    const req = reqKeys[index];
    const content = contentKeys[index];
    const sameReq = req === undefined ? [] : (byRequisition.get(req) ?? []);
    const sameContent = content === undefined ? [] : (byContent.get(content) ?? []);
    // A posting in both lists must appear once; order does not affect the counts.
    const candidates = sameContent.length === 0 ? sameReq : [...new Set([...sameReq, ...sameContent])];
    return { ...filteredBoard, postings: candidates };
  };
}

/**
 * Reports on one board.
 *
 * Works over the Counted_Postings (postings whose `isListed` is not `false`):
 * - `postingCount`: how many there are.
 * - `ageKnownCount`, `medianAgeDays`, `percentOver90Days`, `percentOver365Days`: over the
 *   Counted_Postings with a finite `firstPublishedAt` not later than a finite `now`; the median
 *   is the middle age (odd count) or the mean of the two middle ages (even count), and the
 *   percentages are unrounded `100 × count / ageKnownCount` for ages strictly over 90 and 365
 *   Days. The three statistics are absent (Unknown_Values) when `ageKnownCount` is 0.
 * - `cloneGroups`: `groupClones` over the Counted_Postings.
 * - `verdicts`: one per Counted_Posting, in Board order, equal to `score` with the Board's
 *   `postings` replaced by the Counted_Postings, so clone counts agree with `cloneGroups`
 *   (computed against each posting's possible clones only; see `cloneCandidateBoards`).
 * - `bandCounts`: all four bands, 0 when empty, summing to `postingCount`.
 *
 * Pure and total: never throws and never modifies `board`, `external` or `config`.
 *
 * @param board The board to report on.
 * @param external Internet Archive history and matched layoff notices, when available.
 * @param now The current time as Epoch_Ms, supplied by the caller.
 * @param config The Weights_Config; defaults to the exported {@link WEIGHTS}.
 */
export function boardReport(
  board: Board,
  external: ExternalData,
  now: number,
  config: WeightsConfig = WEIGHTS,
): BoardReport {
  const counted = countedPostings(board);
  const filteredBoard: Board = { ...board, postings: counted };
  const cloneBoardFor = cloneCandidateBoards(filteredBoard);

  const verdicts: Verdict[] = counted.map((posting, i) =>
    score(posting, cloneBoardFor(i), external, now, config),
  );
  const bandCounts: Record<Band, number> = { alive: 0, restless: 0, haunted: 0, "likely-ghost": 0 };
  for (const verdict of verdicts) bandCounts[verdict.band] += 1;

  return {
    postingCount: counted.length,
    ...ageStatistics(counted, now),
    cloneGroups: groupClones(counted),
    bandCounts,
    verdicts,
  };
}
