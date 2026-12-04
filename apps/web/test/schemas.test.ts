// Unit tests for the content schemas (Requirements 2.4, 2.5, 16.5, 16.6, 21.5).
// stats: the real content/stats.json (which now has `checkedAt` and per-stat `retrievedAt`).
// census: in-memory summaries from test/census-fixture.ts (census-summary.json does not exist yet).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { isPlainBasename, parseCensusSummary } from "../lib/census-schema";
import { parseIsoUtc, parseStats, statRetrievedAt, type StatEntry } from "../lib/stats-schema";
import { CENSUS_RETRIEVED_AT, validCensusSummary } from "./census-fixture";

const STATS_PATH = fileURLToPath(new URL("../../../content/stats.json", import.meta.url));

/** A fresh parse of the real file each call, so tests can mutate their copy. */
function realStats(): Record<string, unknown> & { stats: Record<string, unknown>[] } {
  return JSON.parse(readFileSync(STATS_PATH, "utf8")) as Record<string, unknown> & {
    stats: Record<string, unknown>[];
  };
}

describe("parseStats", () => {
  it("parses the real content/stats.json, keeping every entry and its checkedAt", () => {
    const raw = realStats();
    const log = vi.fn();
    const file = parseStats(raw, log);
    expect(file).toBeDefined();
    expect(file?.checkedAt).toBe(parseIsoUtc(raw.checkedAt));
    expect(Number.isFinite(file?.checkedAt)).toBe(true);
    expect(file?.stats.map((s) => s.id)).toEqual(raw.stats.map((s) => s.id));
    for (const stat of file?.stats ?? []) {
      expect(stat.url.startsWith("https://")).toBe(true);
      expect(Number.isFinite(stat.retrievedAt)).toBe(true);
    }
    expect(log).not.toHaveBeenCalled();
  });

  it("gives undefined for the real file with checkedAt deleted", () => {
    const raw = realStats();
    delete raw.checkedAt;
    expect(parseStats(raw, vi.fn())).toBeUndefined();
  });

  it("gives undefined for an unparseable or zone-less checkedAt", () => {
    expect(parseStats({ ...realStats(), checkedAt: "3 Dec 2026" }, vi.fn())).toBeUndefined();
    expect(parseStats({ ...realStats(), checkedAt: "2026-12-03T19:30:00" }, vi.fn())).toBeUndefined();
  });

  it("drops an http: entry and logs the dropped count", () => {
    const raw = realStats();
    const first = raw.stats[0];
    raw.stats[0] = { ...first, url: String(first?.url).replace(/^https:/, "http:") };
    const log = vi.fn();
    const file = parseStats(raw, log);
    expect(file?.stats.map((s) => s.id)).toEqual(raw.stats.slice(1).map((s) => s.id));
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]?.[0]).toMatch(/dropped 1 entry/);
  });

  it("statRetrievedAt uses the stat's own retrievedAt, else falls back to checkedAt", () => {
    const raw = realStats();
    raw.checkedAt = "2026-12-04T00:00:00Z";
    raw.stats[0] = { ...raw.stats[0], retrievedAt: "2026-11-01T08:00:00Z" };
    delete raw.stats[1]?.retrievedAt;
    const file = parseStats(raw, vi.fn());
    expect(file).toBeDefined();
    if (file === undefined) return;
    const [own, missing] = file.stats as [StatEntry, StatEntry];
    expect(statRetrievedAt(own, file)).toBe(Date.UTC(2026, 10, 1, 8, 0, 0));
    expect(missing.retrievedAt).toBeUndefined();
    expect(statRetrievedAt(missing, file)).toBe(Date.UTC(2026, 11, 4));
  });
});

describe("parseCensusSummary", () => {
  it("accepts a valid summary unchanged", () => {
    const log = vi.fn();
    expect(parseCensusSummary(validCensusSummary(), log)).toEqual(validCensusSummary());
    expect(log).not.toHaveBeenCalled();
  });

  it("gives undefined for an invalid summary", () => {
    const wrongEdition = { ...validCensusSummary(), edition: "2025" };
    const badHeadline = { ...validCensusSummary(), headline: { pctOver90Days: 140, pctOver365Days: 5, pctInCloneGroups: 10 } };
    const badProvider = validCensusSummary() as unknown as { byProvider: { provider: string }[] };
    badProvider.byProvider[0] = { ...badProvider.byProvider[0], provider: "linkedin" };
    expect(parseCensusSummary(wrongEdition, vi.fn())).toBeUndefined();
    expect(parseCensusSummary(badHeadline, vi.fn())).toBeUndefined();
    expect(parseCensusSummary(badProvider, vi.fn())).toBeUndefined();
    expect(parseCensusSummary(null, vi.fn())).toBeUndefined();
  });

  it("drops a bad company row and logs the count, keeping the rest", () => {
    const summary = validCensusSummary();
    const [first, second, third] = summary.companyRows;
    const raw = {
      ...summary,
      companyRows: [
        first,
        { ...second, boardSourceUrl: "http://api.lever.co/v0/postings/globex?mode=json" },
        { ...third, retrievedAt: Number.NaN },
      ],
    };
    const log = vi.fn();
    const parsed = parseCensusSummary(raw, log);
    expect(parsed?.companyRows).toEqual([first]);
    expect(parsed?.companyRows[0]?.retrievedAt).toBe(CENSUS_RETRIEVED_AT);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]?.[0]).toMatch(/dropped 2 company rows/);
  });

  it.each(["../census-2026.csv", "data/census-2026.csv", "..\\census.csv", "..", ".", "", "a\u0000.csv"])(
    "rejects csvFile %j",
    (csvFile) => {
      expect(isPlainBasename(csvFile)).toBe(false);
      expect(parseCensusSummary({ ...validCensusSummary(), csvFile }, vi.fn())).toBeUndefined();
    },
  );

  it("accepts a plain csvFile basename", () => {
    expect(isPlainBasename("census-2026.csv")).toBe(true);
  });
});
