// Unit tests for the `reposted` Signal (Requirement 18; 12.5, 12.8).
import { describe, expect, it } from "vitest";
import { repostedSignal } from "../../src/signals/reposted.js";
import type { ExternalData, HistoryCapture, HistorySummary } from "../../src/types.js";
import { DAY, NOW, WEIGHTS, expectNone, makeBoard, makePosting } from "./helpers.js";

const RETRIEVED = Date.UTC(2026, 4, 20, 10);

function capture(postingId: string, capturedAt: number, overrides: Partial<HistoryCapture> = {}): HistoryCapture {
  return {
    postingId,
    title: "Senior Engineer",
    capturedAt,
    archiveUrl: `https://web.archive.org/web/${String(capturedAt)}/https://jobs.example.com/${postingId}`,
    retrievedAt: RETRIEVED,
    ...overrides,
  };
}

type Span = NonNullable<HistorySummary["continuousListing"]>;

function span(from: number, to: number, overrides: Partial<Span> = {}): Span {
  return {
    from,
    to,
    archiveUrl: "https://web.archive.org/web/2026/https://jobs.example.com/span",
    retrievedAt: RETRIEVED,
    ...overrides,
  };
}

function run(external: ExternalData, title = "Senior Engineer") {
  return repostedSignal(makePosting({ title }), makeBoard(), external, NOW, WEIGHTS);
}

const T1 = Date.UTC(2025, 2, 10); // 2025-03-10
const T2 = Date.UTC(2025, 6, 4); // 2025-07-04
const T3 = Date.UTC(2025, 9, 1); // 2025-10-01

describe("reposted signal: captures (Req 18.1, 18.4, 18.6)", () => {
  it("gives 15 points for 2 distinct posting ids with the same title", () => {
    const result = run({ history: { captures: [capture("a", T1), capture("b", T2)] } });
    expect(result.id).toBe("reposted");
    expect(result.points).toBe(15);
    expect(result.evidence).toHaveLength(2);
  });

  it("returns 0 when every capture has the same posting id", () => {
    expectNone(run({ history: { captures: [capture("a", T1), capture("a", T2), capture("a", T3)] } }));
  });

  it("compares titles as Normalized_Text", () => {
    const result = run({
      history: {
        captures: [
          capture("a", T1, { title: "<b>SENIOR</b>   engineer" }),
          capture("b", T2, { title: " senior &#69;ngineer " }),
        ],
      },
    });
    expect(result.points).toBe(15);
  });

  it("ignores captures with another title", () => {
    expectNone(run({ history: { captures: [capture("a", T1), capture("b", T2, { title: "Junior Engineer" })] } }));
  });

  it("never matches when the posting's title normalizes to empty", () => {
    const captures = [capture("a", T1, { title: "" }), capture("b", T2, { title: " " })];
    expectNone(run({ history: { captures } }, "  "));
  });

  it("gives one item per id from its earliest capture, ordered by capturedAt", () => {
    const captures = [
      capture("b", T3),
      capture("a", T2),
      capture("b", T1), // earliest for b
      capture("a", T3),
    ];
    const result = run({ history: { captures } });
    expect(result.evidence.map((e) => e.sourceUrl)).toEqual([
      captures[2]?.archiveUrl,
      captures[1]?.archiveUrl,
    ]);
    expect(result.evidence[0]?.text).toContain("2025-03-10");
    expect(result.evidence[1]?.text).toContain("2025-07-04");
    for (const item of result.evidence) expect(item.retrievedAt).toBe(RETRIEVED);
  });

  it("breaks capturedAt ties by archiveUrl, then by postingId (Code_Unit_Order)", () => {
    const captures = [
      capture("z", T1, { archiveUrl: "https://web.archive.org/web/2/x" }),
      capture("y", T1, { archiveUrl: "https://web.archive.org/web/1/x" }),
      capture("b", T1, { archiveUrl: "https://web.archive.org/web/3/x", title: "SENIOR ENGINEER" }),
      capture("a", T1, { archiveUrl: "https://web.archive.org/web/3/x", title: "senior engineer" }),
    ];
    const result = run({ history: { captures } });
    expect(result.evidence.map((e) => e.sourceUrl)).toEqual([
      "https://web.archive.org/web/1/x",
      "https://web.archive.org/web/2/x",
      "https://web.archive.org/web/3/x",
      "https://web.archive.org/web/3/x",
    ]);
    // The raw title goes in `quote`, which tells "a" (lower case) from "b" (upper case).
    expect(result.evidence.map((e) => e.quote)).toEqual([
      "Senior Engineer",
      "Senior Engineer",
      "senior engineer",
      "SENIOR ENGINEER",
    ]);
  });

  it.each([
    ["http: archiveUrl", { archiveUrl: "http://web.archive.org/web/1/x" }],
    ["non-URL archiveUrl", { archiveUrl: "web.archive.org" }],
    ["NaN retrievedAt", { retrievedAt: NaN }],
    ["NaN capturedAt", { capturedAt: NaN }],
    ["Infinity capturedAt", { capturedAt: Infinity }],
  ])("ignores a capture with %s (Req 18.6)", (_label, bad) => {
    expectNone(run({ history: { captures: [capture("a", T1), capture("b", T2, bad)] } }));
  });
});

describe("reposted signal: continuous listing span (Req 18.2, 18.5, 18.6)", () => {
  const FROM = Date.UTC(2025, 0, 1); // 2025-01-01

  it("gives 15 points for a span of exactly 183 days, stating both dates and the length", () => {
    const s = span(FROM, FROM + 183 * DAY);
    const result = run({ history: { captures: [], continuousListing: s } });
    expect(result.points).toBe(15);
    expect(result.evidence).toHaveLength(1);
    const [item] = result.evidence;
    expect(item?.text).toContain("2025-01-01");
    expect(item?.text).toContain("2025-07-03");
    expect(item?.text).toContain("183 days");
    expect(item?.sourceUrl).toBe(s.archiveUrl);
    expect(item?.retrievedAt).toBe(RETRIEVED);
  });

  it("states the length in whole days (floor)", () => {
    const result = run({ history: { captures: [], continuousListing: span(FROM, FROM + 200.9 * DAY) } });
    expect(result.evidence[0]?.text).toContain("200 days");
  });

  it("returns 0 for a span 1 ms short of 183 days", () => {
    expectNone(run({ history: { captures: [], continuousListing: span(FROM, FROM + 183 * DAY - 1) } }));
  });

  it.each([
    ["to before from", span(FROM, FROM - 300 * DAY)],
    ["http: archiveUrl", span(FROM, FROM + 300 * DAY, { archiveUrl: "http://web.archive.org/x" })],
    ["NaN retrievedAt", span(FROM, FROM + 300 * DAY, { retrievedAt: NaN })],
    ["NaN from", span(NaN, FROM + 300 * DAY)],
    ["Infinity to", span(FROM, Infinity)],
  ])("ignores a span with %s", (_label, s) => {
    expectNone(run({ history: { captures: [], continuousListing: s } }));
  });
});

describe("reposted signal: both conditions and absent history (Req 18.3, 18.5, 18.7)", () => {
  it("caps at 15 points with capture items first and the span item last", () => {
    const s = span(T1, T1 + 365 * DAY);
    const result = run({ history: { captures: [capture("b", T2), capture("a", T1)], continuousListing: s } });
    expect(result.points).toBe(15);
    expect(result.evidence).toHaveLength(3);
    expect(result.evidence[2]?.sourceUrl).toBe(s.archiveUrl);
    expect(result.evidence[2]?.text).toContain("365 days");
  });

  it("returns 0 when external.history is absent", () => {
    expectNone(run({}));
    expectNone(run({ layoffs: [] }));
  });

  it("returns 0 when history has no captures and no span", () => {
    expectNone(run({ history: { captures: [] } }));
  });
});
