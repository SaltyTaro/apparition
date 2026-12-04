// Unit tests for the `age` Signal (Requirement 13; 12.5, 12.6, 12.7, 12.8). Expected points are
// worked out by hand from the formulas in Requirement 13, not from src/signals/age.ts.
import { describe, expect, it } from "vitest";
import { ageSignal } from "../../src/signals/age.js";
import {
  DAY,
  INVALID_SOURCES,
  NO_EXTERNAL,
  NOW,
  POSTING_RETRIEVED,
  POSTING_SOURCE,
  WEIGHTS,
  expectNone,
  makeBoard,
  makePosting,
} from "./helpers.js";

/** Runs the signal on a posting first published `days` Days before NOW. */
function ageOf(days: number, now = NOW) {
  const posting = makePosting({ firstPublishedAt: now - Math.round(days * DAY) });
  return ageSignal(posting, makeBoard(), NO_EXTERNAL, now, WEIGHTS);
}

describe("age signal: points by Posting_Age (Req 13.1–13.4)", () => {
  it.each([
    // [days, points, why]
    [0, 0, "13.1: under 30 days"],
    [29, 0, "13.1: under 30 days"],
    [29.999, 0, "13.1: under 30 days"],
    [30, 0, "13.2: round(35 × 0 / 150) = 0"],
    [100, 16, "13.2: round(35 × 70 / 150) = round(16.33) = 16"],
    [180, 35, "13.2: round(35 × 150 / 150) = 35"],
    [181, 35, "13.3: round(35 + 5 × 1 / 185) = round(35.03) = 35"],
    [364, 40, "13.3: round(35 + 5 × 184 / 185) = round(39.97) = 40"],
    [365, 40, "13.4: 365 days or more"],
    [525, 40, "13.4: 365 days or more"],
    [10_000, 40, "13.4: 365 days or more"],
  ])("%s days → %s points (%s)", (days, points) => {
    expect(ageOf(days).points).toBe(points);
  });

  it("rounds an exact half up on the first ramp: 45 days → round(3.5) = 4", () => {
    expect(ageOf(45).points).toBe(4);
    // One millisecond younger is just under 3.5.
    const posting = makePosting({ firstPublishedAt: NOW - 45 * DAY + 1 });
    expect(ageSignal(posting, makeBoard(), NO_EXTERNAL, NOW, WEIGHTS).points).toBe(3);
  });

  it("rounds an exact half up on the second ramp: 198.5 days → round(35.5) = 36", () => {
    expect(ageOf(198.5).points).toBe(36);
    const posting = makePosting({ firstPublishedAt: NOW - 198.5 * DAY + 1 });
    expect(ageSignal(posting, makeBoard(), NO_EXTERNAL, NOW, WEIGHTS).points).toBe(35);
  });

  it("returns integer points", () => {
    for (const days of [30.5, 77.7, 150.25, 200.1, 300.9]) {
      expect(Number.isInteger(ageOf(days).points)).toBe(true);
    }
  });
});

describe("age signal: evidence (Req 13.5, 12.8)", () => {
  it("gives one 'open for N days' item with N = floor(Posting_Age) and the Posting's source", () => {
    const result = ageOf(100.7);
    expect(result.points).toBe(16); // round(35 × 70.7 / 150) = round(16.497) = 16
    expect(result.evidence).toHaveLength(1);
    const [item] = result.evidence;
    expect(item?.text).toContain("open for 100 days");
    expect(item?.sourceUrl).toBe(POSTING_SOURCE);
    expect(item?.retrievedAt).toBe(POSTING_RETRIEVED);
  });

  it("states the first-published UTC_Date (verdict-specifics, bugfix.md 2.2)", () => {
    const now = Date.UTC(2026, 10, 24);
    const posting = makePosting({ firstPublishedAt: Date.UTC(2024, 10, 12, 18, 30) });
    const result = ageSignal(posting, makeBoard(), NO_EXTERNAL, now, WEIGHTS);
    expect(result.evidence[0]?.text).toBe(
      "This posting has been open for 741 days since it was first published on 2024-11-12.",
    );
  });

  it("leaves the date out when it has an expanded year (outside 0000–9999)", () => {
    const now = 8.64e15;
    const posting = makePosting({ firstPublishedAt: now - 400 * DAY });
    const result = ageSignal(posting, makeBoard(), NO_EXTERNAL, now, WEIGHTS);
    expect(result.evidence[0]?.text).toBe("This posting has been open for 400 days since it was first published.");
  });

  it("states 525 days for a posting open 525.9 days", () => {
    const result = ageOf(525.9);
    expect(result.points).toBe(40);
    expect(result.evidence[0]?.text).toContain("open for 525 days");
  });

  it("has id 'age'", () => {
    expect(ageOf(200).id).toBe("age");
  });
});

describe("age signal: future dates and unknown inputs (Req 13.6, 13.7, 12.5, 12.6)", () => {
  it("treats a future firstPublishedAt as 0 days old: 0 points, no evidence", () => {
    const posting = makePosting({ firstPublishedAt: NOW + 400 * DAY });
    expectNone(ageSignal(posting, makeBoard(), NO_EXTERNAL, NOW, WEIGHTS));
  });

  it("returns 0 points and no evidence when firstPublishedAt is unknown", () => {
    expectNone(ageSignal(makePosting(), makeBoard(), NO_EXTERNAL, NOW, WEIGHTS));
  });

  it.each([NaN, Infinity, -Infinity])("returns 0 points when firstPublishedAt is %s", (t) => {
    const posting = makePosting({ firstPublishedAt: t });
    expectNone(ageSignal(posting, makeBoard(), NO_EXTERNAL, NOW, WEIGHTS));
  });

  it.each([NaN, Infinity, -Infinity])("returns 0 points when now is %s", (now) => {
    const posting = makePosting({ firstPublishedAt: NOW - 400 * DAY });
    expectNone(ageSignal(posting, makeBoard(), NO_EXTERNAL, now, WEIGHTS));
  });

  it.each(INVALID_SOURCES)("returns 0 points for an invalid source ($name)", (src) => {
    const posting = makePosting({
      firstPublishedAt: NOW - 400 * DAY,
      sourceUrl: src.sourceUrl,
      retrievedAt: src.retrievedAt,
    });
    expectNone(ageSignal(posting, makeBoard(), NO_EXTERNAL, NOW, WEIGHTS));
  });
});
