// Property tests for census counts that must agree with core (census-mcp design.md,
// Properties 17, 18 and 19).
//
// Property 18 builds the board-level Ontario block from the probes over `boardReport`'s verdicts,
// the way design.md "probes.ts" describes, and checks that `summarizeBoard` gives the same counts.
// Property 19 checks `summarizeBoard`'s evergreen phrase counts against the Verdict evidence,
// and the aggregate's top-15 `evergreenPhrases` ordering.
// Property 17 checks the census's own age statistics (summary ages, BoardStats, totals) against
// `boardReport`'s.

import fc from "fast-check";
import { WEIGHTS, boardReport, score, type Band, type Board, type BoardReport, type Posting } from "@apparition/core";
import { describe, expect, it } from "vitest";
import { createAccumulator, TOP_EVERGREEN_PHRASES } from "../src/pure/aggregate.js";
import { summarizeBoard, type BoardSummary } from "../src/pure/board-summary.js";
import { median, percentage, round1 } from "../src/pure/numbers.js";
import { calibrateEvergreen, isOntarioMissingStatement, isOntarioPosting } from "../src/pure/probes.js";
import type { CensusBoard } from "../src/pure/seeds.js";
import { arbBoard, arbBoardSet, arbNow, arbPostingSample, arbProvider, type BoardSetEntry } from "./arbitraries.js";

/** A board holding only `posting`. */
function boardOf(posting: Posting): Board {
  return {
    provider: posting.provider,
    board: posting.board,
    postings: [posting],
    skippedCount: 0,
    sourceUrl: posting.sourceUrl,
    retrievedAt: posting.retrievedAt,
  };
}

/** The Ontario block for one board, built from the probes over `boardReport`'s verdicts. */
function ontarioBlock(
  board: Board,
  now: number,
): { postingsInOntario: number; withStatement: number; withoutStatement: number } {
  const report = boardReport(board, {}, now, WEIGHTS);
  const counted = board.postings.filter((p) => p.isListed !== false);
  let postingsInOntario = 0;
  let withoutStatement = 0;
  counted.forEach((posting, i) => {
    const verdict = report.verdicts[i];
    expect(verdict?.ref.id).toBe(posting.id);
    if (verdict === undefined || !isOntarioPosting(posting, board, now)) return;
    postingsInOntario += 1;
    if (isOntarioMissingStatement(verdict)) withoutStatement += 1;
  });
  return { postingsInOntario, withStatement: postingsInOntario - withoutStatement, withoutStatement };
}

/** Core's evergreen calibration, built once (it only depends on `WEIGHTS`). */
const CALIBRATION = calibrateEvergreen(WEIGHTS);

/** `summarizeBoard` over `boardReport(board, {}, now, WEIGHTS)`, with a seed row for `board`. */
function summaryOf(board: Board, now: number): BoardSummary {
  const census: CensusBoard = {
    provider: board.provider,
    token: board.board,
    company: board.companyName ?? "",
    seedRow: 1,
    sourceUrl: board.sourceUrl,
    retrievedAt: board.retrievedAt,
  };
  const report = boardReport(board, {}, now, WEIGHTS);
  return summarizeBoard({ census, board, report, matched: [], now, calibration: CALIBRATION }).summary;
}

/** True when an evidence text names `phrase` (core's evergreen text quotes the phrase). */
function namesPhrase(text: string, phrase: string): boolean {
  return text.includes(`"${phrase}"`);
}

/** `summarizeBoard` for one generated census entry, with the report it was built from. */
function summarizeEntry(entry: BoardSetEntry, now: number): { summary: BoardSummary; report: BoardReport } {
  const report = boardReport(entry.board, {}, now, WEIGHTS);
  const { summary } = summarizeBoard({
    census: entry.census,
    board: entry.board,
    report,
    matched: [],
    now,
    calibration: CALIBRATION,
  });
  return { summary, report };
}

/** The count behind one of core's unrounded percentages (`100 × count / n`). */
function countBehind(percent: number | undefined, n: number): number {
  return percent === undefined ? 0 : Math.round((percent * n) / 100);
}

/** Expects `actual` to equal `expected` within 1e-9 relative tolerance. */
function expectClose(actual: number | undefined, expected: number | undefined): void {
  if (expected === undefined) {
    expect(actual).toBeUndefined();
    return;
  }
  expect(actual).toBeDefined();
  expect(Math.abs((actual as number) - expected)).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(expected)));
}

const BANDS: readonly Band[] = ["alive", "restless", "haunted", "likely-ghost"];

describe("core agreement", () => {
  // Feature: census-mcp, Property 17: Census age statistics agree with boardReport
  it("Property 17: Census age statistics agree with boardReport", () => {
    fc.assert(
      fc.property(arbBoardSet({ maxBoards: 4, maxPostings: 15 }), ({ now, entries }) => {
        const acc = createAccumulator(now);
        const perBoard = entries.map((entry) => {
          const { summary, report } = summarizeEntry(entry, now);
          acc.add(summary);

          // The rebuilt Counted_Posting list matches report.verdicts by id and order.
          const countedIds = entry.board.postings.filter((p) => p.isListed !== false).map((p) => p.id);
          expect(report.verdicts.map((v) => v.ref.id)).toEqual(countedIds);
          expect(summary.counted).toBe(report.postingCount);
          expect(summary.bandCounts).toEqual(report.bandCounts);

          // The census's Posting_Age list: length, median and the over-90 / over-365 shares.
          const n = summary.ages.length;
          expect(n).toBe(report.ageKnownCount);
          expectClose(median(summary.ages), report.medianAgeDays);
          const over90 = summary.ages.filter((a) => a > 90).length;
          const over365 = summary.ages.filter((a) => a > 365).length;
          expectClose(n === 0 ? undefined : (100 * over90) / n, report.percentOver90Days);
          expectClose(n === 0 ? undefined : (100 * over365) / n, report.percentOver365Days);
          expect(over90).toBe(countBehind(report.percentOver90Days, n));
          expect(over365).toBe(countBehind(report.percentOver365Days, n));
          return { summary, report, over90, over365 };
        });

        const result = acc.result();

        // BoardStats: each board's row restates its report (rounded the census's way).
        for (const { summary, report, over90, over365 } of perBoard) {
          const row = result.boards.find((b) => b.provider === summary.provider && b.board === summary.board);
          expect(row).toBeDefined();
          if (row === undefined) continue;
          const n = report.ageKnownCount;
          expect(row.postings).toBe(report.postingCount);
          expect(row.datedPostings).toBe(n);
          expect(row.medianAgeDays).toBe(
            report.medianAgeDays === undefined ? undefined : round1(report.medianAgeDays),
          );
          expect(row.pctOver90Days).toBe(percentage(over90, n));
          expect(row.pctOver365Days).toBe(percentage(over365, n));
          expect(row.bandCounts).toEqual(report.bandCounts);
        }
        expect(result.boards).toHaveLength(entries.length);

        // Totals: sums of the reports' counts, and a median within the boards' medians.
        const totals = result.totals;
        const dated = perBoard.reduce((s, b) => s + b.report.ageKnownCount, 0);
        const over30 = perBoard.reduce((s, b) => s + b.summary.ages.filter((a) => a > 30).length, 0);
        const over90 = perBoard.reduce((s, b) => s + b.over90, 0);
        const over365 = perBoard.reduce((s, b) => s + b.over365, 0);
        expect(totals.postings).toBe(perBoard.reduce((s, b) => s + b.report.postingCount, 0));
        expect(totals.datedPostings).toBe(dated);
        expect(totals.pctOver30Days).toBe(percentage(over30, dated));
        expect(totals.pctOver90Days).toBe(percentage(over90, dated));
        expect(totals.pctOver365Days).toBe(percentage(over365, dated));
        for (const band of BANDS) {
          expect(totals.bandCounts[band]).toBe(perBoard.reduce((s, b) => s + b.report.bandCounts[band], 0));
        }
        const medians = perBoard.flatMap((b) => (b.report.medianAgeDays === undefined ? [] : [b.report.medianAgeDays]));
        if (dated === 0) {
          expect(totals.medianAgeDays).toBeUndefined();
        } else {
          expect(totals.medianAgeDays).toBeDefined();
          const m = totals.medianAgeDays as number;
          expect(m).toBeGreaterThanOrEqual(round1(Math.min(...medians)));
          expect(m).toBeLessThanOrEqual(round1(Math.max(...medians)));
          if (medians.length === 1) expect(m).toBe(round1(medians[0] as number));
        }
      }),
      { numRuns: 150 },
    );
  });

  // Feature: census-mcp, Property 18: Ontario counts follow core's ontario Signal
  it("Property 18: Ontario counts follow core's ontario Signal", () => {
    const inForceFrom = WEIGHTS.ontario.inForceFrom;

    // Per posting: the probe equals the generator's label, the full Verdict implies the probe,
    // and vacancy phrases in the title never change the probe.
    fc.assert(
      fc.property(
        fc.tuple(arbNow, arbProvider).chain(([now, provider]) =>
          fc.tuple(fc.constant(now), arbPostingSample(provider, { now })),
        ),
        ([now, { posting, labels }]) => {
          const board = boardOf(posting);
          const probe = isOntarioPosting(posting, board, now);
          const expected = now >= inForceFrom && labels.ontarioLocation && labels.descriptionNonEmpty;
          expect(probe).toBe(expected);

          const verdict = score(posting, board, {}, now, WEIGHTS);
          if (isOntarioMissingStatement(verdict)) expect(probe).toBe(true);

          const withVacancyTitle: Posting = {
            ...posting,
            title: `${posting.title} ${WEIGHTS.canonicalVacancySentence}`,
          };
          expect(isOntarioPosting(withVacancyTitle, boardOf(withVacancyTitle), now)).toBe(probe);
        },
      ),
      { numRuns: 300 },
    );

    // Per board: withStatement + withoutStatement = postingsInOntario, withStatement ≥ 0, and
    // all three counts are 0 before the in-force date.
    fc.assert(
      fc.property(
        arbNow.chain((now) => fc.tuple(fc.constant(now), arbBoard({ now, maxPostings: 15 }))),
        ([now, board]) => {
          const block = ontarioBlock(board, now);
          expect(block.withStatement + block.withoutStatement).toBe(block.postingsInOntario);
          expect(block.withStatement).toBeGreaterThanOrEqual(0);
          expect(block.withoutStatement).toBeGreaterThanOrEqual(0);
          if (now < inForceFrom) {
            expect(block).toEqual({ postingsInOntario: 0, withStatement: 0, withoutStatement: 0 });
          }
          // summarizeBoard counts the same Ontario_Postings and missing-statement postings.
          expect(summaryOf(board, now).ontario).toEqual({
            postingsInOntario: block.postingsInOntario,
            withoutStatement: block.withoutStatement,
          });
        },
      ),
      { numRuns: 100 },
    );
  });

  // Feature: census-mcp, Property 19: Evergreen phrase counts match Verdict evidence
  it("Property 19: Evergreen phrase counts match Verdict evidence", () => {
    const phrases = [...new Set(WEIGHTS.evergreen.phrases)];

    // The calibration maps distinct evidence texts to distinct phrases and covers all of them,
    // and each text names the phrase it maps to.
    expect(CALIBRATION.byText.size).toBe(phrases.length);
    expect([...CALIBRATION.byText.values()].sort()).toEqual([...phrases].sort());
    for (const [text, phrase] of CALIBRATION.byText) expect(namesPhrase(text, phrase)).toBe(true);

    // Per board: each phrase's census count is the number of Counted_Postings whose Verdict
    // `evergreen` result has an evidence item naming that phrase; zero counts are left out.
    fc.assert(
      fc.property(
        arbNow.chain((now) => fc.tuple(fc.constant(now), arbBoard({ now, maxPostings: 15 }))),
        ([now, board]) => {
          const report = boardReport(board, {}, now, WEIGHTS);
          const expected = new Map<string, number>();
          for (const phrase of phrases) {
            const count = report.verdicts.filter((verdict) =>
              verdict.signals.some(
                (s) => s.id === "evergreen" && s.evidence.some((e) => namesPhrase(e.text, phrase)),
              ),
            ).length;
            if (count > 0) expected.set(phrase, count);
          }
          const summary = summaryOf(board, now);
          expect(new Map(summary.evergreen)).toEqual(expected);
          for (const count of summary.evergreen.values()) {
            expect(count).toBeLessThanOrEqual(summary.counted);
          }
        },
      ),
      { numRuns: 200 },
    );

    // Aggregate: `evergreenPhrases` holds the ≤ 15 phrases with the highest nonzero counts
    // (summed over boards from the Verdict evidence), count descending, then phrase in
    // code-unit order.
    fc.assert(
      fc.property(arbBoardSet({ maxBoards: 5, maxPostings: 15 }), ({ now, entries }) => {
        const acc = createAccumulator(now);
        const totals = new Map<string, number>();
        for (const entry of entries) {
          const { summary, report } = summarizeEntry(entry, now);
          acc.add(summary);
          for (const phrase of phrases) {
            const count = report.verdicts.filter((verdict) =>
              verdict.signals.some(
                (s) => s.id === "evergreen" && s.evidence.some((e) => namesPhrase(e.text, phrase)),
              ),
            ).length;
            totals.set(phrase, (totals.get(phrase) ?? 0) + count);
          }
        }
        const expected = [...totals]
          .filter(([, n]) => n > 0)
          .sort(([pa, na], [pb, nb]) => nb - na || (pa < pb ? -1 : pa > pb ? 1 : 0))
          .slice(0, TOP_EVERGREEN_PHRASES)
          .map(([phrase, postings]) => ({ phrase, postings }));
        const actual = acc.result().evergreenPhrases;
        expect(actual).toEqual(expected);
        expect(actual.length).toBeLessThanOrEqual(15);
        for (let i = 1; i < actual.length; i += 1) {
          const prev = actual[i - 1] as { phrase: string; postings: number };
          const cur = actual[i] as { phrase: string; postings: number };
          expect(cur.postings).toBeGreaterThan(0);
          expect(prev.postings > cur.postings || (prev.postings === cur.postings && prev.phrase < cur.phrase)).toBe(true);
        }
      }),
      { numRuns: 150 },
    );
  });
});
