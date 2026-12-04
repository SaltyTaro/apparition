// Unit tests for the Board_Reporter (requirements.md, Requirement 24). Expected values come from
// the criteria: ages in Days from `firstPublishedAt` to `now`, strict > 90 / > 365 thresholds,
// Unknown_Values (absent keys) when no age is known, and verdicts equal to plain `score` against
// the Board with `postings` replaced by the Counted_Postings. The last group guards the per-group
// Board shortcut in src/report.ts by comparing against that plain scoring.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { normalizeLever } from "../src/adapters/lever.js";
import { describeVerdict } from "../src/describe.js";
import { boardReport } from "../src/report.js";
import { score } from "../src/score.js";
import { groupClones } from "../src/signals/clones.js";
import type { Band, Board, BoardReport, ExternalData, Posting } from "../src/types.js";
import type { WeightsConfig } from "../src/weights.js";
import { DAY, makeBoard, makePosting, NO_EXTERNAL, NOW, POSTING_RETRIEVED, WEIGHTS } from "./signals/helpers.js";

const BANDS: Band[] = ["alive", "restless", "haunted", "likely-ghost"];

/**
 * A posting with `id`, first published `days` Days before NOW. Its description names the id, so
 * postings form content groups only when a test overrides the description.
 */
function aged(id: string, days: number, overrides: Partial<Posting> = {}): Posting {
  return makePosting({ id, firstPublishedAt: NOW - days * DAY, descriptionText: `Role ${id}.`, ...overrides });
}

/** Expects the three age statistics to be Unknown_Values (absent or undefined). */
function expectNoAgeStats(report: BoardReport): void {
  expect(report.ageKnownCount).toBe(0);
  expect(report.medianAgeDays).toBeUndefined();
  expect(report.percentOver90Days).toBeUndefined();
  expect(report.percentOver365Days).toBeUndefined();
}

/** Expects `bandCounts` to have exactly the four keys and to match the verdict bands. */
function expectBandCounts(report: BoardReport): void {
  expect(Object.keys(report.bandCounts).sort()).toEqual([...BANDS].sort());
  for (const band of BANDS) {
    expect(report.bandCounts[band]).toBe(report.verdicts.filter((v) => v.band === band).length);
  }
  const total = BANDS.reduce((sum, band) => sum + report.bandCounts[band], 0);
  expect(total).toBe(report.postingCount);
}

/** Points the `clones` Signal gave in a verdict. */
function clonePoints(report: BoardReport, index: number): number | undefined {
  return report.verdicts[index]?.signals.find((s) => s.id === "clones")?.points;
}

describe("boardReport age statistics (Requirements 24.2–24.5)", () => {
  it("takes the middle age when ageKnownCount is odd", () => {
    const report = boardReport(makeBoard([aged("a", 400), aged("b", 10), aged("c", 91)]), NO_EXTERNAL, NOW);
    expect(report.ageKnownCount).toBe(3);
    expect(report.medianAgeDays).toBe(91);
    expect(report.percentOver90Days).toBeCloseTo((100 * 2) / 3, 10);
    expect(report.percentOver365Days).toBeCloseTo(100 / 3, 10);
  });

  it("takes the mean of the two middle ages when ageKnownCount is even", () => {
    const report = boardReport(
      makeBoard([aged("a", 365), aged("b", 10), aged("c", 100), aged("d", 90)]),
      NO_EXTERNAL,
      NOW,
    );
    expect(report.ageKnownCount).toBe(4);
    expect(report.medianAgeDays).toBe(95);
  });

  it("uses fractional ages for the median", () => {
    const report = boardReport(makeBoard([aged("a", 0.5), aged("b", 1.25)]), NO_EXTERNAL, NOW);
    expect(report.medianAgeDays).toBe(0.875);
  });

  it("counts only ages strictly greater than 90 and 365 Days", () => {
    const exact = boardReport(makeBoard([aged("a", 90), aged("b", 365)]), NO_EXTERNAL, NOW);
    expect(exact.percentOver90Days).toBe(50);
    expect(exact.percentOver365Days).toBe(0);

    const justOver = boardReport(
      makeBoard([aged("a", 90 + 1 / DAY), aged("b", 365 + 1 / DAY)]),
      NO_EXTERNAL,
      NOW,
    );
    expect(justOver.percentOver90Days).toBe(100);
    expect(justOver.percentOver365Days).toBe(50);
  });

  it("returns unrounded percentages", () => {
    const report = boardReport(
      makeBoard([aged("a", 100), aged("b", 10), aged("c", 10)]),
      NO_EXTERNAL,
      NOW,
    );
    expect(report.percentOver90Days).toBe(100 / 3);
    expect(report.percentOver365Days).toBe(0);
  });

  it("leaves out unknown, non-finite and future dates but still counts those postings", () => {
    const report = boardReport(
      makeBoard([
        aged("a", 100),
        makePosting({ id: "b" }),
        makePosting({ id: "c", firstPublishedAt: NaN }),
        makePosting({ id: "d", firstPublishedAt: Infinity }),
        makePosting({ id: "e", firstPublishedAt: NOW + DAY }),
        aged("f", 0),
      ]),
      NO_EXTERNAL,
      NOW,
    );
    expect(report.postingCount).toBe(6);
    expect(report.ageKnownCount).toBe(2);
    expect(report.medianAgeDays).toBe(50);
    expect(report.percentOver90Days).toBe(50);
  });

  it("gives Unknown_Values when every posting has an unknown firstPublishedAt", () => {
    const report = boardReport(
      makeBoard([makePosting({ id: "a" }), makePosting({ id: "b", firstPublishedAt: NaN })]),
      NO_EXTERNAL,
      NOW,
    );
    expect(report.postingCount).toBe(2);
    expectNoAgeStats(report);
    expect(report.verdicts).toHaveLength(2);
  });

  it.each([NaN, Infinity, -Infinity])("gives Unknown_Values when now is %s", (now) => {
    const report = boardReport(makeBoard([aged("a", 100), aged("b", 400)]), NO_EXTERNAL, now);
    expect(report.postingCount).toBe(2);
    expectNoAgeStats(report);
    expect(report.verdicts).toHaveLength(2);
    expectBandCounts(report);
  });
});

describe("boardReport Counted_Postings (Requirements 24.1, 24.6, 24.8)", () => {
  it("excludes isListed: false postings from every statistic and verdict", () => {
    const board = makeBoard([
      aged("a", 10, { isListed: true }),
      aged("b", 400, { isListed: false }),
      aged("c", 200),
    ]);
    const report = boardReport(board, NO_EXTERNAL, NOW);
    expect(report.postingCount).toBe(2);
    expect(report.ageKnownCount).toBe(2);
    expect(report.medianAgeDays).toBe(105);
    expect(report.percentOver365Days).toBe(0);
    expect(report.verdicts.map((v) => v.ref.id)).toEqual(["a", "c"]);
    expectBandCounts(report);
  });

  it("returns verdicts in Board order with computedAt = now", () => {
    const ids = ["z", "m", "a", "q"];
    const report = boardReport(makeBoard(ids.map((id) => aged(id, 30))), NO_EXTERNAL, NOW);
    expect(report.verdicts.map((v) => v.ref.id)).toEqual(ids);
    expect(report.verdicts.every((v) => v.computedAt === NOW)).toBe(true);
  });

  it("groups clones over the Counted_Postings only", () => {
    const board = makeBoard([
      aged("a", 10, { requisitionId: "R1" }),
      aged("b", 10, { requisitionId: "R1", isListed: false }),
      aged("c", 10, { requisitionId: "R2" }),
      aged("d", 10, { requisitionId: "R2" }),
    ]);
    const report = boardReport(board, NO_EXTERNAL, NOW);
    expect(report.cloneGroups).toEqual([{ kind: "requisition", key: "R2", postingIds: ["c", "d"] }]);
    expect(report.cloneGroups).toEqual(groupClones(board.postings.filter((p) => p.isListed !== false)));
  });

  it("gives verdict clone counts that match the filtered Board", () => {
    // Four postings share R1, one unlisted: the filtered Board has 3 (smallMin), so +10.
    // Three share R2, one unlisted: the filtered Board has 2, below smallMin, so 0.
    const board = makeBoard([
      aged("a1", 30, { requisitionId: "R1" }),
      aged("a2", 30, { requisitionId: "R1" }),
      aged("a3", 30, { requisitionId: "R1" }),
      aged("a4", 30, { requisitionId: "R1", isListed: false }),
      aged("b1", 30, { requisitionId: "R2" }),
      aged("b2", 30, { requisitionId: "R2" }),
      aged("b3", 30, { requisitionId: "R2", isListed: false }),
    ]);
    const report = boardReport(board, NO_EXTERNAL, NOW);
    expect(report.verdicts.map((v) => v.ref.id)).toEqual(["a1", "a2", "a3", "b1", "b2"]);
    expect([0, 1, 2].map((i) => clonePoints(report, i))).toEqual([10, 10, 10]);
    expect([3, 4].map((i) => clonePoints(report, i))).toEqual([0, 0]);
    const evidence = report.verdicts[0]?.signals.find((s) => s.id === "clones")?.evidence[0];
    expect(evidence?.text).toContain("one of 3 postings");
    expect(evidence?.sourceUrl).toBe(board.sourceUrl);
    expect(evidence?.retrievedAt).toBe(board.retrievedAt);
  });

  it("passes config to the Scorer", () => {
    const config: WeightsConfig = { ...WEIGHTS, clones: { ...WEIGHTS.clones, smallMin: 2, smallPoints: 7 } };
    const board = makeBoard([aged("a", 30, { requisitionId: "R" }), aged("b", 30, { requisitionId: "R" })]);
    const report = boardReport(board, NO_EXTERNAL, NOW, config);
    expect([0, 1].map((i) => clonePoints(report, i))).toEqual([7, 7]);
    expect(boardReport(board, NO_EXTERNAL, NOW).verdicts.map((v) => v.signals.find((s) => s.id === "clones")?.points)).toEqual([0, 0]);
  });

  it("does not modify its inputs", () => {
    const board = makeBoard([aged("a", 400, { requisitionId: "R" }), aged("b", 10, { requisitionId: "R", isListed: false })]);
    const before = structuredClone(board);
    boardReport(board, NO_EXTERNAL, NOW);
    expect(board).toEqual(before);
  });
});

describe("boardReport bandCounts (Requirement 24.7)", () => {
  it("has all four keys, matches the verdict bands, and sums to postingCount", () => {
    // Fresh postings are alive; 400-day postings in a 10-wide requisition group get 40 + 15.
    const clones = Array.from({ length: 10 }, (_, i) => aged(`old${i}`, 400, { requisitionId: "BIG" }));
    const board = makeBoard([aged("new1", 1), aged("new2", 2), ...clones, aged("gone", 400, { isListed: false })]);
    const report = boardReport(board, NO_EXTERNAL, NOW);
    expect(report.postingCount).toBe(12);
    expect(report.bandCounts.alive).toBe(2);
    expect(report.bandCounts.alive).toBeLessThan(report.postingCount);
    expect(report.verdicts.slice(2).every((v) => v.score >= 55)).toBe(true);
    expectBandCounts(report);
  });
});

describe("boardReport empty boards (Requirement 24.9)", () => {
  const empty: BoardReport = {
    postingCount: 0,
    ageKnownCount: 0,
    cloneGroups: [],
    bandCounts: { alive: 0, restless: 0, haunted: 0, "likely-ghost": 0 },
    verdicts: [],
  };

  it("returns the empty report for a board with no postings", () => {
    const report = boardReport(makeBoard([]), NO_EXTERNAL, NOW);
    expect(report).toEqual(empty);
    expectNoAgeStats(report);
  });

  it("returns the empty report when every posting is unlisted", () => {
    const report = boardReport(
      makeBoard([aged("a", 400, { isListed: false }), aged("b", 10, { isListed: false })]),
      NO_EXTERNAL,
      NOW,
    );
    expect(report).toEqual(empty);
  });
});

describe("boardReport verdicts equal plain scoring against the filtered Board (Requirement 24.8)", () => {
  const LAYOFFS: ExternalData = {
    layoffs: [
      {
        employer: "Acme",
        noticeDate: NOW - 30 * DAY,
        sourceUrl: "https://edd.ca.gov/en/jobs_and_training/Layoff_Services_WARN",
        retrievedAt: POSTING_RETRIEVED,
      },
    ],
  };
  const SAME_TEXT = "Build and run our services.";

  /** A few hundred postings: clone groups of both kinds, duplicate ids, empty descriptions, `""` requisition ids, unlisted entries. */
  function edgeBoard(): Board {
    const postings: Posting[] = [];
    for (let i = 0; i < 240; i += 1) {
      const variant = i % 7;
      postings.push(
        aged(`p${i % 200}`, (i * 13) % 600, {
          title: variant === 0 ? "Software Engineer" : `Engineer ${i % 5}`,
          descriptionText: variant === 1 ? "" : variant === 2 ? "   " : i % 3 === 0 ? SAME_TEXT : `Role ${i % 11}.`,
          ...(i % 4 === 0 ? { requisitionId: "" } : i % 4 === 1 ? { requisitionId: `R${i % 6}` } : {}),
          ...(i % 17 === 0 ? { isListed: false } : {}),
        }),
      );
    }
    // Same id as an earlier posting but different content, and a duplicate-id pair at the end.
    postings.push(makePosting({ id: "p0", title: "Other", descriptionText: SAME_TEXT, requisitionId: "R1" }));
    postings.push(makePosting({ id: "dup", requisitionId: "" }), makePosting({ id: "dup", requisitionId: "" }));
    return makeBoard(postings);
  }

  it.each([
    ["no External_Data", NO_EXTERNAL],
    ["layoff notices", LAYOFFS],
  ])("matches score(p, filteredBoard, external, now) with %s", (_name, external) => {
    const board = edgeBoard();
    const filtered: Board = { ...board, postings: board.postings.filter((p) => p.isListed !== false) };
    const report = boardReport(board, external, NOW);
    expect(report.verdicts).toHaveLength(filtered.postings.length);
    // The board exercises real clone groups of both kinds, so the comparison is not vacuous.
    const kinds = new Set(report.cloneGroups.map((g) => g.kind));
    expect(kinds).toEqual(new Set(["requisition", "content"]));
    expect(report.verdicts.some((v) => v.signals.some((s) => s.id === "clones" && s.points > 0))).toBe(true);
    filtered.postings.forEach((posting, i) => {
      expect(report.verdicts[i]).toEqual(score(posting, filtered, external, NOW, WEIGHTS));
    });
  });

  it("matches plain scoring with a custom config", () => {
    const config: WeightsConfig = { ...WEIGHTS, clones: { ...WEIGHTS.clones, smallMin: 2, largeMin: 4 } };
    const board = edgeBoard();
    const filtered: Board = { ...board, postings: board.postings.filter((p) => p.isListed !== false) };
    const report = boardReport(board, NO_EXTERNAL, NOW, config);
    filtered.postings.forEach((posting, i) => {
      expect(report.verdicts[i]).toEqual(score(posting, filtered, NO_EXTERNAL, NOW, config));
    });
  });
});

// verdict-specifics integration (bugfix.md 2.1, 2.12): a recorded Lever board, scored and
// described. Every nonzero `age` sentence states its days, and every number in a signal
// sentence (other than its points) is a number its own evidence states.
describe("verdict-specifics: recorded Lever board → boardReport → describeVerdict", () => {
  const body: unknown = JSON.parse(readFileSync(new URL("./fixtures/lever/palantir.json", import.meta.url), "utf8"));
  const meta = JSON.parse(readFileSync(new URL("./fixtures/lever/palantir.meta.json", import.meta.url), "utf8")) as {
    sourceUrl: string;
    retrievedAt: string;
  };
  const retrievedAt = Date.parse(meta.retrievedAt);
  const leverBoard = normalizeLever(body, "palantir", meta.sourceUrl, retrievedAt);
  const report = boardReport(leverBoard, {}, retrievedAt + 3_600_000);

  /** Digit runs as numbers, so "01" in a UTC_Date and "1" in a Display_Date compare equal. */
  const numbers = (text: string): string[] => (text.match(/[0-9]+/g) ?? []).map((d) => String(Number(d)));

  it("has old postings to check", () => {
    expect(report.verdicts.filter((v) => v.signals.some((s) => s.id === "age" && s.points !== 0)).length).toBeGreaterThan(5);
  });

  it("states the days open in every nonzero age sentence, and only numbers from the evidence", () => {
    for (const verdict of report.verdicts) {
      const prose = describeVerdict(verdict).prose;
      const nonzero = verdict.signals.filter((s) => s.points !== 0);
      nonzero.forEach((signal, i) => {
        const sentence = prose[1 + i] ?? "";
        const evidenceNumbers = new Set(signal.evidence.flatMap((e) => numbers(e.text)));
        const pointsNumbers = new Set(numbers(String(Math.abs(signal.points))));
        for (const n of numbers(sentence)) {
          expect(evidenceNumbers.has(n) || pointsNumbers.has(n), `${n} in "${sentence}"`).toBe(true);
        }
        if (signal.id === "age") {
          const days = /open for ([0-9]+) days/.exec(signal.evidence[0]?.text ?? "")?.[1];
          expect(days).toBeDefined();
          expect(sentence).toContain(`open for ${days ?? ""} days (first published `);
        }
      });
    }
  });
});
