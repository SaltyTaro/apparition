// Unit tests for the `layoffs` Signal (Requirement 19; 12.5, 12.6, 12.8). The evidence text is
// the template in Requirement 19.3.
import { describe, expect, it } from "vitest";
import { layoffsSignal } from "../../src/signals/layoffs.js";
import type { ExternalData, LayoffNotice } from "../../src/types.js";
import { DAY, NOW, WEIGHTS, expectNone, makeBoard, makePosting } from "./helpers.js";

const WARN_RETRIEVED = Date.UTC(2026, 4, 15, 9);

function notice(noticeDate: number, overrides: Partial<LayoffNotice> = {}): LayoffNotice {
  return {
    employer: "Acme Robotics, Inc.",
    noticeDate,
    sourceUrl: "https://edd.ca.gov/warn/report.xlsx",
    retrievedAt: WARN_RETRIEVED,
    ...overrides,
  };
}

function run(external: ExternalData, now = NOW) {
  return layoffsSignal(makePosting(), makeBoard(), external, now, WEIGHTS);
}

describe("layoffs signal: window edges (Req 19.1)", () => {
  it.each([
    ["exactly now", 0, 10],
    ["90 days ago", 90 * DAY, 10],
    ["exactly 180 days ago", 180 * DAY, 10],
    ["180 days + 1 ms ago", 180 * DAY + 1, 0],
    ["365 days ago", 365 * DAY, 0],
    ["1 ms in the future", -1, 0],
    ["30 days in the future", -30 * DAY, 0],
  ])("a notice dated %s → %s points", (_label, ago, points) => {
    expect(run({ layoffs: [notice(NOW - ago)] }).points).toBe(points);
  });

  it("gives 10 points once for several qualifying notices", () => {
    const result = run({ layoffs: [notice(NOW - DAY), notice(NOW - 2 * DAY), notice(NOW - 3 * DAY)] });
    expect(result.points).toBe(10);
    expect(result.evidence).toHaveLength(3);
  });
});

describe("layoffs signal: evidence (Req 19.2, 19.3, 12.8)", () => {
  it("writes the 19.3 template with the UTC_Date and puts the employer in quote", () => {
    const n = notice(Date.UTC(2026, 2, 1, 23, 59)); // 2026-03-01
    const result = run({ layoffs: [n] });
    expect(result.id).toBe("layoffs");
    expect(result.evidence).toEqual([
      {
        text: "A WARN layoff notice dated 2026-03-01 was matched to this employer.",
        sourceUrl: "https://edd.ca.gov/warn/report.xlsx",
        retrievedAt: WARN_RETRIEVED,
        quote: "Acme Robotics, Inc.",
      },
    ]);
  });

  it("adds the affected-worker count when it is a positive integer", () => {
    const result = run({ layoffs: [notice(Date.UTC(2026, 2, 1), { affectedCount: 120 })] });
    expect(result.evidence[0]?.text).toBe(
      "A WARN layoff notice dated 2026-03-01 was matched to this employer. It lists 120 affected workers.",
    );
  });

  it("states a valid US state code (verdict-specifics, bugfix.md 2.9)", () => {
    const result = run({ layoffs: [notice(Date.UTC(2026, 2, 1), { affectedCount: 120, state: "CA" })] });
    expect(result.evidence[0]?.text).toBe(
      "A WARN layoff notice from CA dated 2026-03-01 was matched to this employer. It lists 120 affected workers.",
    );
  });

  it.each(["ca", "ZZ", "California", "", "fraud", " CA"])("omits a state that is not a listed code: %j", (state) => {
    const result = run({ layoffs: [notice(Date.UTC(2026, 2, 1), { state })] });
    expect(result.evidence[0]?.text).toBe("A WARN layoff notice dated 2026-03-01 was matched to this employer.");
  });

  it.each([0, -5, 2.5, NaN, Infinity])("omits the count when affectedCount is %s", (affectedCount) => {
    const result = run({ layoffs: [notice(Date.UTC(2026, 2, 1), { affectedCount })] });
    expect(result.evidence[0]?.text).toBe(
      "A WARN layoff notice dated 2026-03-01 was matched to this employer.",
    );
  });

  it("orders items by noticeDate, then sourceUrl in Code_Unit_Order, skipping old notices", () => {
    const d1 = NOW - 100 * DAY;
    const d2 = NOW - 10 * DAY;
    const layoffs = [
      notice(d2, { sourceUrl: "https://b.example/warn" }),
      notice(d1, { sourceUrl: "https://z.example/warn" }),
      notice(NOW - 400 * DAY, { sourceUrl: "https://old.example/warn" }),
      notice(d2, { sourceUrl: "https://B.example/warn2" }),
      notice(d1, { sourceUrl: "https://a.example/warn" }),
    ];
    const result = run({ layoffs });
    expect(result.evidence.map((e) => e.sourceUrl)).toEqual([
      "https://a.example/warn",
      "https://z.example/warn",
      "https://B.example/warn2",
      "https://b.example/warn",
    ]);
  });
});

describe("layoffs signal: invalid notices and unknown inputs (Req 19.4, 19.5, 12.5, 12.6)", () => {
  it.each([
    ["http: sourceUrl", { sourceUrl: "http://edd.ca.gov/warn" }],
    ["non-URL sourceUrl", { sourceUrl: "edd.ca.gov" }],
    ["NaN retrievedAt", { retrievedAt: NaN }],
    ["NaN noticeDate", { noticeDate: NaN }],
    ["Infinity noticeDate", { noticeDate: Infinity }],
  ])("ignores a notice with %s", (_label, bad) => {
    expectNone(run({ layoffs: [notice(NOW - DAY, bad)] }));
  });

  it("keeps valid notices when an invalid one is ignored", () => {
    const result = run({ layoffs: [notice(NOW - DAY, { sourceUrl: "http://x" }), notice(NOW - 2 * DAY)] });
    expect(result.points).toBe(10);
    expect(result.evidence).toHaveLength(1);
  });

  it("returns 0 when external.layoffs is absent or empty", () => {
    expectNone(run({}));
    expectNone(run({ layoffs: [] }));
  });

  it.each([NaN, Infinity, -Infinity])("returns 0 when now is %s", (now) => {
    expectNone(run({ layoffs: [notice(NOW - DAY)] }, now));
  });
});
