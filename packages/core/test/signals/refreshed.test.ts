// Unit tests for the `refreshed` Signal (Requirement 14; 12.5, 12.6, 12.8).
import { describe, expect, it } from "vitest";
import { refreshedSignal } from "../../src/signals/refreshed.js";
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

/** Runs the signal with `updatedAt = NOW − sinceUpdate` and `firstPublishedAt = NOW − age`. */
function run(sinceUpdateMs: number, ageMs: number, now = NOW) {
  const posting = makePosting({ updatedAt: NOW - sinceUpdateMs, firstPublishedAt: NOW - ageMs });
  return refreshedSignal(posting, makeBoard(), NO_EXTERNAL, now, WEIGHTS);
}

describe("refreshed signal: window edges (Req 14.1)", () => {
  it.each([
    // [label, sinceUpdate ms, age ms, points]
    ["updated just now, age 61 days", 0, 61 * DAY, 10],
    ["updated 3 days ago, age 400 days", 3 * DAY, 400 * DAY, 10],
    ["updated exactly 7 days ago", 7 * DAY, 61 * DAY, 10],
    ["updated 7 days + 1 ms ago", 7 * DAY + 1, 61 * DAY, 0],
    ["updated 8 days ago", 8 * DAY, 61 * DAY, 0],
    ["age exactly 60 days", DAY, 60 * DAY, 0],
    ["age 60 days + 1 ms", DAY, 60 * DAY + 1, 10],
    ["age 30 days", DAY, 30 * DAY, 0],
  ])("%s → %s points", (_label, since, age, points) => {
    expect(run(since, age).points).toBe(points);
  });
});

describe("refreshed signal: evidence (Req 14.2, 12.8)", () => {
  it("gives one item stating both dates as UTC_Dates, with the Posting's source", () => {
    const posting = makePosting({
      updatedAt: Date.UTC(2026, 4, 29, 23, 30), // 2026-05-29
      firstPublishedAt: Date.UTC(2025, 10, 2, 1), // 2025-11-02
    });
    const result = refreshedSignal(posting, makeBoard(), NO_EXTERNAL, NOW, WEIGHTS);
    expect(result.id).toBe("refreshed");
    expect(result.points).toBe(10);
    expect(result.evidence).toHaveLength(1);
    const [item] = result.evidence;
    expect(item?.text).toContain("2026-05-29");
    expect(item?.text).toContain("2025-11-02");
    expect(item?.sourceUrl).toBe(POSTING_SOURCE);
    expect(item?.retrievedAt).toBe(POSTING_RETRIEVED);
  });
});

describe("refreshed signal: future and unknown inputs (Req 14.3, 14.4, 12.5, 12.6)", () => {
  it("returns 0 for an updatedAt 1 ms in the future", () => {
    expectNone(run(-1, 100 * DAY));
  });

  it("returns 0 for an updatedAt days in the future", () => {
    expectNone(run(-5 * DAY, 100 * DAY));
  });

  it("returns 0 when updatedAt is unknown", () => {
    const posting = makePosting({ firstPublishedAt: NOW - 100 * DAY });
    expectNone(refreshedSignal(posting, makeBoard(), NO_EXTERNAL, NOW, WEIGHTS));
  });

  it("returns 0 when firstPublishedAt (so Posting_Age) is unknown", () => {
    const posting = makePosting({ updatedAt: NOW - DAY });
    expectNone(refreshedSignal(posting, makeBoard(), NO_EXTERNAL, NOW, WEIGHTS));
  });

  it.each([NaN, Infinity])("returns 0 when updatedAt is %s", (t) => {
    const posting = makePosting({ updatedAt: t, firstPublishedAt: NOW - 100 * DAY });
    expectNone(refreshedSignal(posting, makeBoard(), NO_EXTERNAL, NOW, WEIGHTS));
  });

  it.each([NaN, Infinity, -Infinity])("returns 0 when now is %s", (now) => {
    expectNone(run(DAY, 100 * DAY, now));
  });

  it.each(INVALID_SOURCES)("returns 0 for an invalid source ($name)", (src) => {
    const posting = makePosting({
      updatedAt: NOW - DAY,
      firstPublishedAt: NOW - 100 * DAY,
      sourceUrl: src.sourceUrl,
      retrievedAt: src.retrievedAt,
    });
    expectNone(refreshedSignal(posting, makeBoard(), NO_EXTERNAL, NOW, WEIGHTS));
  });
});
