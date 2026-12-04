// Property tests for census-summary.json and companies.json (census-mcp design.md,
// Properties 12–15).
//
// Each generated board set runs through the same pure pipeline as `run.ts` (design.md "run.ts",
// steps 5–8): matchCompany → boardReport → summarizeBoard → createAccumulator → buildSummary /
// buildCompaniesFile. The expected numbers are counted straight from the generated postings and
// core's BoardReport, not from the census aggregate.

import fc from "fast-check";
import { WEIGHTS, boardReport, type Band, type BoardReport, type Posting, type Provider } from "@apparition/core";
import { describe, expect, it } from "vitest";

import { PROVIDER_ORDER, createAccumulator, type Aggregate } from "../src/pure/aggregate.js";
import { summarizeBoard } from "../src/pure/board-summary.js";
import { percentage } from "../src/pure/numbers.js";
import { calibrateEvergreen } from "../src/pure/probes.js";
import {
  buildCompaniesFile,
  buildSummary,
  type CensusSummaryOut,
  type CompanyFileRow,
  type SummaryMeta,
} from "../src/pure/summary.js";
import { buildNoticeIndex, matchCompany } from "../src/pure/warn.js";
import { arbBoardSet, DAY, type BoardSet } from "./arbitraries.js";

const NUM_RUNS = 150;
const CALIBRATION = calibrateEvergreen(WEIGHTS);

// ---------------------------------------------------------------------------------------------
// File-local pipeline helper (shared by Properties 12–15)
// ---------------------------------------------------------------------------------------------

/** One board as the test sees it: its Counted_Postings, their ages and core's report. */
interface BoardRun {
  provider: Provider;
  token: string;
  counted: Posting[];
  /** Posting_Ages (Days) of the Dated_Postings, in posting order. */
  ages: number[];
  report: BoardReport;
}

/** Everything one pipeline run produced. */
interface PipelineRun {
  set: BoardSet;
  boards: BoardRun[];
  agg: Aggregate;
  summary: CensusSummaryOut;
  companies: CompanyFileRow[];
}

/** Counted_Postings: object entries with `isListed !== false` (as core and the census define them). */
function countedOf(postings: readonly Posting[]): Posting[] {
  return postings.filter((p) => typeof p === "object" && p !== null && p.isListed !== false);
}

/** Posting_Age in Days, counted directly: finite `firstPublishedAt` not after `now`. */
function ageDaysOf(p: Posting, now: number): number | undefined {
  const t = p.firstPublishedAt;
  if (t === undefined || !Number.isFinite(t) || t > now) return undefined;
  return (now - t) / DAY;
}

/** Runs a generated board set through the census pipeline at its own Census_Now. */
function runPipeline(set: BoardSet): PipelineRun {
  const { now, entries, notices } = set;
  const index = buildNoticeIndex(notices);
  const acc = createAccumulator(now);
  const boards: BoardRun[] = [];
  for (const { census, board } of entries) {
    const matched = matchCompany(census.company, index);
    const report = boardReport(board, { layoffs: matched.map((m) => m.notice) }, now, WEIGHTS);
    acc.add(summarizeBoard({ census, board, report, matched, now, calibration: CALIBRATION }).summary);
    const counted = countedOf(board.postings);
    const ages = counted.map((p) => ageDaysOf(p, now)).filter((a): a is number => a !== undefined);
    boards.push({ provider: census.provider, token: census.token, counted, ages, report });
  }
  const agg = acc.result();
  const meta: SummaryMeta = {
    now,
    skippedSeeds: [],
    skippedBoards: [],
    warn: { notices, dropped: 0, states: ["CA"], available: true },
    inputs: { seedsSha256: "a".repeat(64), rawSha256: "b".repeat(64), coreVersion: "0.1.0" },
  };
  return { set, boards, agg, summary: buildSummary(agg, meta), companies: buildCompaniesFile(agg) };
}

/** Board sets that `buildSummary` accepts (at least one Dated_Posting). */
const arbDatedBoardSet = arbBoardSet({ requireDated: true, maxBoards: 6, maxPostings: 15 });

// ---------------------------------------------------------------------------------------------
// Property 12 helpers
// ---------------------------------------------------------------------------------------------

/** A Percentage found in an output file, with its JSON path. */
interface FoundPct {
  path: string;
  value: unknown;
}

/** True for the Percentage keys of the Data Models (`pct`, `pct*`, `*Pct`). */
function isPctKey(key: string): boolean {
  return key === "pct" || key.startsWith("pct") || key.endsWith("Pct");
}

/** Every Percentage field anywhere in `value`. */
function collectPcts(value: unknown, path: string, out: FoundPct[]): FoundPct[] {
  if (Array.isArray(value)) {
    value.forEach((v, i) => collectPcts(v, `${path}[${i}]`, out));
  } else if (typeof value === "object" && value !== null) {
    for (const [k, v] of Object.entries(value)) {
      if (isPctKey(k)) out.push({ path: `${path}.${k}`, value: v });
      else collectPcts(v, `${path}.${k}`, out);
    }
  }
  return out;
}

/** In [0, 100] with at most one decimal place. */
function isValidPct(p: unknown): boolean {
  return typeof p === "number" && Number.isFinite(p) && p >= 0 && p <= 100 && Math.round(p * 10) / 10 === p;
}

function countOver(ages: readonly number[], days: number): number {
  return ages.filter((a) => a > days).length;
}

/** Clone_Postings of one board, counted from core's report. */
function clonePostingsOf(b: BoardRun): number {
  const ids = new Set(b.report.cloneGroups.flatMap((g) => g.postingIds));
  return b.counted.filter((p) => ids.has(p.id)).length;
}

const keyOf = (provider: Provider, board: string): string => `${provider}\u0000${board}`;

// ---------------------------------------------------------------------------------------------
// Property 13 helpers
// ---------------------------------------------------------------------------------------------

/** The six Age_Buckets of Requirement 7.4, written out independently of the census module. */
const EXPECTED_BUCKETS: readonly { fromDays: number; toDays?: number }[] = [
  { fromDays: 0, toDays: 30 },
  { fromDays: 31, toDays: 60 },
  { fromDays: 61, toDays: 90 },
  { fromDays: 91, toDays: 180 },
  { fromDays: 181, toDays: 365 },
  { fromDays: 366 },
];

/** Long_Age_Thresholds of Requirement 7.6. */
const EXPECTED_LONG_AGES = [730, 1095, 1825] as const;

/**
 * Indices of the buckets whose range holds `age`: (previous upper bound, toDays], with the first
 * bucket starting at 0 and the last open-ended. Exactly one index is expected.
 */
function bucketsHolding(age: number): number[] {
  const out: number[] = [];
  EXPECTED_BUCKETS.forEach((b, i) => {
    const lower = i === 0 ? -Infinity : (EXPECTED_BUCKETS[i - 1]?.toDays ?? Infinity);
    const upper = b.toDays ?? Infinity;
    if (age > lower && age <= upper) out.push(i);
  });
  return out;
}

/** Checks one `ageHistogram` + `longAges` pair against the Posting_Ages it should count. */
function checkAgeStats(
  label: string,
  histogram: readonly { fromDays: number; toDays?: number; count: number }[],
  longAges: readonly { overDays: number; postings: number }[],
  datedPostings: number,
  ages: readonly number[],
): void {
  expect(datedPostings, `${label} datedPostings`).toBe(ages.length);

  // Six fixed buckets, in order.
  expect(
    histogram.map((b) => ({ fromDays: b.fromDays, toDays: b.toDays })),
    `${label} buckets`,
  ).toEqual(EXPECTED_BUCKETS.map((b) => ({ fromDays: b.fromDays, toDays: b.toDays })));

  // Each Dated_Posting falls in exactly one bucket; the counts match and sum to datedPostings.
  const expected = EXPECTED_BUCKETS.map(() => 0);
  for (const age of ages) {
    const held = bucketsHolding(age);
    expect(held, `${label} age ${age} Days`).toHaveLength(1);
    const i = held[0] ?? -1;
    expected[i] = (expected[i] ?? 0) + 1;
  }
  expect(histogram.map((b) => b.count), `${label} bucket counts`).toEqual(expected);
  expect(histogram.reduce((n, b) => n + b.count, 0), `${label} bucket sum`).toBe(datedPostings);

  // longAges: thresholds in order, direct counts, non-increasing, each ≤ the 366+ bucket.
  expect(longAges.map((l) => l.overDays), `${label} long-age thresholds`).toEqual([...EXPECTED_LONG_AGES]);
  const over365 = histogram[histogram.length - 1]?.count ?? 0;
  longAges.forEach((l, i) => {
    expect(l.postings, `${label} longAges[${l.overDays}]`).toBe(countOver(ages, l.overDays));
    expect(l.postings, `${label} longAges[${l.overDays}] ≤ 366+`).toBeLessThanOrEqual(over365);
    const prev = longAges[i - 1];
    if (prev !== undefined) expect(l.postings, `${label} longAges non-increasing`).toBeLessThanOrEqual(prev.postings);
  });
}

/** Bucket-edge Posting_Ages (Days) whose presence shows the generator reached the edges. */
const EDGE_AGES = [30, 60, 90, 180, 365];

// ---------------------------------------------------------------------------------------------
// Property 14 helpers
// ---------------------------------------------------------------------------------------------

/** core's band ids, in band order (product.md: Alive, Restless, Haunted, Likely ghost). */
const BAND_IDS: readonly Band[] = ["alive", "restless", "haunted", "likely-ghost"];

/** The product's band thresholds, written out independently of core: 0–24, 25–49, 50–74, 75+. */
function bandOfScore(score: number): Band {
  if (score >= 75) return "likely-ghost";
  if (score >= 50) return "haunted";
  if (score >= 25) return "restless";
  return "alive";
}

/** Band counts tallied straight from core's verdicts. */
function tallyBands(runs: readonly BoardRun[]): Record<Band, number> {
  const out: Record<Band, number> = { alive: 0, restless: 0, haunted: 0, "likely-ghost": 0 };
  for (const b of runs) for (const v of b.report.verdicts) out[v.band] += 1;
  return out;
}

/** Checks one `bandCounts` block: exactly the four band ids, non-negative integers, summing to `postings`. */
function checkBands(label: string, counts: Readonly<Record<Band, number>>, postings: number, expected: Record<Band, number>): void {
  expect(Object.keys(counts).sort(), `${label} band ids`).toEqual([...BAND_IDS].sort());
  for (const band of BAND_IDS) {
    expect(Number.isInteger(counts[band]) && counts[band] >= 0, `${label} ${band} = ${counts[band]}`).toBe(true);
  }
  expect(BAND_IDS.reduce((n, band) => n + counts[band], 0), `${label} band sum`).toBe(postings);
  expect({ ...counts }, `${label} bandCounts`).toEqual(expected);
}

// ---------------------------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------------------------

describe("census summary", () => {
  // Feature: census-mcp, Property 12: Every Percentage is between 0 and 100
  it("Property 12: Every Percentage is between 0 and 100", () => {
    // **Validates: Requirements 7.1, 7.2, 7.3, 7.8**
    fc.assert(
      fc.property(arbDatedBoardSet, (set) => {
        const { boards, summary, companies } = runPipeline(set);

        // Range and one decimal for every Percentage in both files.
        const found = [...collectPcts(summary, "summary", []), ...collectPcts(companies, "companies", [])];
        for (const { path, value } of found) {
          expect(isValidPct(value), `${path} = ${String(value)}`).toBe(true);
        }
        // The walk reached the headline (so it is not vacuous).
        expect(found.some((f) => f.path === "summary.headline.pctOver90Days")).toBe(true);

        // Headline and totals against a direct count over the generated postings.
        const allAges = boards.flatMap((b) => b.ages);
        const allCounted = boards.reduce((n, b) => n + b.counted.length, 0);
        const allClones = boards.reduce((n, b) => n + clonePostingsOf(b), 0);
        const dated = allAges.length;
        expect(summary.totals.datedPostings).toBe(dated);
        expect(summary.headline.pctOver90Days).toBe(percentage(countOver(allAges, 90), dated));
        expect(summary.headline.pctOver365Days).toBe(percentage(countOver(allAges, 365), dated));
        expect(summary.headline.pctInCloneGroups).toBe(percentage(allClones, allCounted));
        expect(summary.totals.pctOver30Days).toBe(percentage(countOver(allAges, 30), dated));
        expect(summary.headline.ontarioNoStatementPct).toBe(
          set.now < WEIGHTS.ontario.inForceFrom
            ? undefined
            : percentage(summary.ontario.withoutStatement, summary.ontario.postingsInOntario),
        );
        for (const l of summary.longAges) {
          expect(l.postings).toBe(countOver(allAges, l.overDays));
          expect(l.pct).toBe(percentage(l.postings, dated));
        }

        // Per provider.
        for (const p of summary.providers) {
          const mine = boards.filter((b) => b.provider === p.provider);
          const ages = mine.flatMap((b) => b.ages);
          const counted = mine.reduce((n, b) => n + b.counted.length, 0);
          const clones = mine.reduce((n, b) => n + clonePostingsOf(b), 0);
          expect(p.pctOver30Days).toBe(percentage(countOver(ages, 30), ages.length));
          expect(p.pctOver90Days).toBe(percentage(countOver(ages, 90), ages.length));
          expect(p.pctOver365Days).toBe(percentage(countOver(ages, 365), ages.length));
          expect(p.pctInCloneGroups).toBe(percentage(clones, counted));
          for (const l of p.longAges) expect(l.pct).toBe(percentage(l.postings, ages.length));
        }
        for (const r of summary.byProvider) {
          const ages = boards.filter((b) => b.provider === r.provider).flatMap((b) => b.ages);
          expect(r.pctOver90Days).toBe(percentage(countOver(ages, 90), ages.length));
        }

        // Per board (companyRows and companies.json).
        const byKey = new Map(boards.map((b) => [keyOf(b.provider, b.token), b]));
        for (const row of summary.companyRows) {
          const b = byKey.get(keyOf(row.provider, row.board));
          expect(b, `${row.provider}/${row.board}`).toBeDefined();
          if (b === undefined) continue;
          expect(row.pctOver90Days).toBe(percentage(countOver(b.ages, 90), b.ages.length));
        }
        for (const row of companies) {
          const b = byKey.get(keyOf(row.provider, row.board));
          if (b === undefined) continue;
          expect(row.pctOver90Days).toBe(percentage(countOver(b.ages, 90), b.ages.length));
          expect(row.pctOver365Days).toBe(percentage(countOver(b.ages, 365), b.ages.length));
        }
      }),
      { numRuns: NUM_RUNS },
    );

    // percentage itself, for any integers 0 ≤ part ≤ whole.
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1_000_000_000 }).chain((whole) => fc.tuple(fc.integer({ min: 0, max: whole }), fc.constant(whole))),
        ([part, whole]) => {
          const p = percentage(part, whole);
          if (whole === 0) expect(p).toBeUndefined();
          else expect(isValidPct(p), `percentage(${part}, ${whole}) = ${String(p)}`).toBe(true);
          expect(percentage(part, 0)).toBeUndefined();
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: census-mcp, Property 13: Age histogram and long-age counts account for every Dated_Posting
  it("Property 13: Age histogram and long-age counts account for every Dated_Posting", () => {
    // **Validates: Requirements 7.4, 7.6, 7.9**
    const seenEdges = new Set<number>();
    let seenJustOver365 = false;
    fc.assert(
      fc.property(arbDatedBoardSet, (set) => {
        const { boards, summary } = runPipeline(set);
        const allAges = boards.flatMap((b) => b.ages);
        for (const a of allAges) {
          if (EDGE_AGES.includes(a)) seenEdges.add(a);
          if (a > 365 && a < 366) seenJustOver365 = true;
        }

        // Overall: the Census_Contract histogram and the extra longAges block.
        checkAgeStats("totals", summary.ageHistogram, summary.longAges, summary.totals.datedPostings, allAges);

        // Per provider: every provider with a board appears, and its numbers count only its boards.
        const present = new Set(boards.map((b) => b.provider));
        expect(new Set(summary.providers.map((p) => p.provider))).toEqual(present);
        for (const p of summary.providers) {
          const ages = boards.filter((b) => b.provider === p.provider).flatMap((b) => b.ages);
          checkAgeStats(p.provider, p.ageHistogram, p.longAges, p.datedPostings, ages);
        }
      }),
      { numRuns: NUM_RUNS },
    );
    // The generator reached the exact bucket edges and an age just over 365 Days.
    expect([...seenEdges].sort((a, b) => a - b)).toEqual(EDGE_AGES);
    expect(seenJustOver365).toBe(true);
  });

  // Feature: census-mcp, Property 14: Band counts account for every Counted_Posting
  it("Property 14: Band counts account for every Counted_Posting", () => {
    // **Validates: Requirements 7.10, 7.5**
    const seenBands = new Set<Band>();
    fc.assert(
      fc.property(arbDatedBoardSet, (set) => {
        const { boards, summary, companies } = runPipeline(set);

        // core's verdicts: one per Counted_Posting, each banded by the product thresholds.
        for (const b of boards) {
          expect(b.report.verdicts.map((v) => v.ref.id), `${b.provider}/${b.token} verdict ids`).toEqual(
            b.counted.map((p) => p.id),
          );
          for (const v of b.report.verdicts) {
            expect(v.band, `${b.provider}/${b.token} ${v.ref.id} score ${v.score}`).toBe(bandOfScore(v.score));
            seenBands.add(v.band);
          }
        }

        // Overall: totals.bandCounts sums to the Counted_Postings and matches core's verdicts.
        const allCounted = boards.reduce((n, b) => n + b.counted.length, 0);
        expect(summary.postings, "summary.postings").toBe(allCounted);
        expect(summary.totals.postings, "totals.postings").toBe(allCounted);
        checkBands("totals", summary.totals.bandCounts, summary.postings, tallyBands(boards));

        // Per provider.
        for (const p of summary.providers) {
          const mine = boards.filter((b) => b.provider === p.provider);
          const counted = mine.reduce((n, b) => n + b.counted.length, 0);
          expect(p.postings, `${p.provider} postings`).toBe(counted);
          checkBands(p.provider, p.bandCounts, p.postings, tallyBands(mine));
        }

        // Per board: companyRows postings and companies.json bandCounts.
        const byKey = new Map(boards.map((b) => [keyOf(b.provider, b.token), b]));
        expect(companies, "companies.json rows").toHaveLength(boards.length);
        for (const row of summary.companyRows) {
          const b = byKey.get(keyOf(row.provider, row.board));
          expect(b, `${row.provider}/${row.board}`).toBeDefined();
          if (b !== undefined) expect(row.postings, `${row.provider}/${row.board} companyRows postings`).toBe(b.counted.length);
        }
        for (const row of companies) {
          const label = `companies ${row.provider}/${row.board}`;
          const b = byKey.get(keyOf(row.provider, row.board));
          expect(b, label).toBeDefined();
          if (b === undefined) continue;
          expect(row.postings, `${label} postings`).toBe(b.counted.length);
          checkBands(label, row.bandCounts, row.postings, tallyBands([b]));
          expect({ ...row.bandCounts }, `${label} vs core report.bandCounts`).toEqual({ ...b.report.bandCounts });
        }
      }),
      { numRuns: NUM_RUNS },
    );
    // The generator produced more than one band, so the per-band checks are not vacuous.
    expect(seenBands.size).toBeGreaterThan(1);
  });

  // Feature: census-mcp, Property 15: Per-provider numbers sum to the overall totals
  it("Property 15: Per-provider numbers sum to the overall totals", () => {
    // **Validates: Requirements 8.1, 8.2, 8.3**
    let seenMultiProvider = false;
    let seenUndatedProvider = false;
    fc.assert(
      fc.property(arbDatedBoardSet, (set) => {
        const { boards, summary } = runPipeline(set);
        const { providers, byProvider } = summary;
        const sum = (f: (p: (typeof providers)[number]) => number): number => providers.reduce((n, p) => n + f(p), 0);

        // providers: exactly the providers with a board, once each, in Provider_Order.
        const present = PROVIDER_ORDER.filter((pr) => boards.some((b) => b.provider === pr));
        expect(providers.map((p) => p.provider), "providers order").toEqual(present);
        if (present.length > 1) seenMultiProvider = true;

        // Each provider's boards count, against the generated boards.
        for (const p of providers) {
          expect(p.boards, `${p.provider} boards`).toBe(boards.filter((b) => b.provider === p.provider).length);
        }

        // Sums across providers equal the overall totals.
        expect(sum((p) => p.boards), "Σ boards = companies").toBe(summary.companies);
        expect(summary.companies, "companies = boards").toBe(boards.length);
        expect(summary.totals.boards, "totals.boards").toBe(summary.companies);
        expect(sum((p) => p.postings), "Σ postings").toBe(summary.postings);
        expect(sum((p) => p.postings), "Σ postings = totals.postings").toBe(summary.totals.postings);
        expect(sum((p) => p.datedPostings), "Σ datedPostings").toBe(summary.totals.datedPostings);
        for (const band of BAND_IDS) {
          expect(sum((p) => p.bandCounts[band]), `Σ bandCounts.${band}`).toBe(summary.totals.bandCounts[band]);
        }
        summary.ageHistogram.forEach((bucket, i) => {
          expect(sum((p) => p.ageHistogram[i]?.count ?? Number.NaN), `Σ ageHistogram[${i}]`).toBe(bucket.count);
        });
        summary.longAges.forEach((l, i) => {
          for (const p of providers) expect(p.longAges[i]?.overDays, `${p.provider} longAges[${i}]`).toBe(l.overDays);
          expect(sum((p) => p.longAges[i]?.postings ?? Number.NaN), `Σ longAges[${l.overDays}]`).toBe(l.postings);
        });
        expect(sum((p) => p.cloneGroups.clonePostings), "Σ clonePostings").toBe(summary.cloneGroups.clonePostings);

        // byProvider: exactly the providers with a Dated_Posting, in Provider_Order, mirroring providers.
        const dated = providers.filter((p) => p.datedPostings > 0);
        if (dated.length < providers.length) seenUndatedProvider = true;
        expect(byProvider.map((r) => r.provider), "byProvider providers").toEqual(dated.map((p) => p.provider));
        for (const r of byProvider) {
          const p = providers.find((x) => x.provider === r.provider);
          expect(r.companies, `${r.provider} byProvider companies`).toBe(p?.boards);
          expect(r.postings, `${r.provider} byProvider postings`).toBe(p?.postings);
          expect(r.pctOver90Days, `${r.provider} byProvider pctOver90Days`).toBe(p?.pctOver90Days);
        }
      }),
      { numRuns: NUM_RUNS },
    );
    // The generator mixed providers and produced a provider with no Dated_Posting.
    expect(seenMultiProvider).toBe(true);
    expect(seenUndatedProvider).toBe(true);
  });
});
