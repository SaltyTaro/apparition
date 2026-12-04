// Unit tests for src/tools/census-lookup.ts (Requirements 18.1–18.4), with a fake DataStore.
import { describe, expect, it } from "vitest";
import type { CompanyFileRow } from "@apparition/census";

import type { Context } from "../src/context.js";
import type { CensusSummaryFile, DataStore } from "../src/data.js";
import { censusLookup, matchCensusRows } from "../src/tools/census-lookup.js";

const NOW = Date.UTC(2026, 2, 1, 12, 0, 0);
const GENERATED = Date.UTC(2026, 1, 20, 8, 30, 0);

function row(board: string, companyName: string | undefined): CompanyFileRow {
  return {
    provider: "greenhouse",
    board,
    ...(companyName === undefined ? {} : { companyName }),
    postings: 4,
    medianAgeDays: 120,
    pctOver90Days: 50,
    boardSourceUrl: `https://boards-api.greenhouse.io/v1/boards/${board}/jobs?content=true`,
    retrievedAt: GENERATED - 3_600_000,
    datedPostings: 4,
    pctOver365Days: 25,
    bandCounts: { alive: 1, restless: 1, haunted: 1, "likely-ghost": 1 },
    clonePostings: 0,
    matchedNotices: 0,
    inWindowNotices: 0,
    ontario: { postingsInOntario: 0, withStatement: 0, withoutStatement: 0 },
    skippedPostings: 0,
  };
}

const ROWS: CompanyFileRow[] = [row("acme", "Acme Corp, Inc."), row("acmelabs", "Acme Labs"), row("zeta", undefined)];

function fakeContext(companies: readonly CompanyFileRow[] | undefined, summary?: CensusSummaryFile): Context {
  const data: DataStore = {
    seeds: () => Promise.resolve([]),
    companies: () => Promise.resolve(companies),
    summary: () => Promise.resolve(summary),
    notices: () => Promise.reject(new Error("notices are not used by census_lookup")),
  };
  return {
    clock: () => NOW,
    fetch: () => Promise.reject(new Error("census_lookup must not fetch")),
    retrievals: { get: () => undefined, record: () => undefined },
    log: () => undefined,
    data,
    config: { dataDir: "/data", cacheDir: "/cache", ttlMs: 1, offline: true, repoRoot: "/" },
  };
}

const SUMMARY: CensusSummaryFile = { text: "{}", value: { edition: "2026" }, generatedAt: GENERATED };

describe("matchCensusRows", () => {
  it("matches by normalized company name or by board token, case-insensitively", () => {
    expect(matchCensusRows(ROWS, "ACME").map((r) => r.board)).toEqual(["acme"]);
    expect(matchCensusRows(ROWS, "acme labs").map((r) => r.board)).toEqual(["acmelabs"]);
    expect(matchCensusRows(ROWS, "ZETA").map((r) => r.board)).toEqual(["zeta"]);
    expect(matchCensusRows(ROWS, "nobody")).toEqual([]);
  });

  it("does not match unnamed rows on an input that normalizes to empty", () => {
    expect(matchCensusRows(ROWS, "!!!")).toEqual([]);
  });
});

describe("censusLookup", () => {
  it("returns matching rows with generatedAt, source URL and retrieval time (18.2)", async () => {
    const result = await censusLookup({ company: "  Acme Corp  " }, fakeContext(ROWS, SUMMARY));
    expect(result.isError).toBeUndefined();
    const out = result.structuredContent as { found: boolean; generatedAt?: string; rows: { board: string; boardSourceUrl: string; retrievedAt: string }[] };
    expect(out.found).toBe(true);
    expect(out.generatedAt).toBe("2026-02-20T08:30:00.000Z");
    expect(out.rows.map((r) => r.board)).toEqual(["acme"]);
    expect(out.rows[0]?.boardSourceUrl).toBe(ROWS[0]?.boardSourceUrl);
    expect(out.rows[0]?.retrievedAt).toBe("2026-02-20T07:30:00.000Z");
  });

  it("returns found: false as a normal result when nothing matches (18.3)", async () => {
    const result = await censusLookup({ company: "Nobody Ltd" }, fakeContext(ROWS));
    expect(result.isError).toBeUndefined();
    const out = result.structuredContent as { found: boolean; rows: unknown[]; explanation?: string; generatedAt?: string };
    expect(out.found).toBe(false);
    expect(out.rows).toEqual([]);
    expect(out.explanation).toContain("2026");
    expect(out.generatedAt).toBeUndefined();
  });

  it("gives census-unavailable mentioning `npm run census` when companies.json is unusable (18.4)", async () => {
    const result = await censusLookup({ company: "Acme" }, fakeContext(undefined, SUMMARY));
    expect(result.isError).toBe(true);
    expect((result.structuredContent as { error: { kind: string } }).error.kind).toBe("census-unavailable");
    expect(result.content[0].text).toContain("npm run census");
  });

  it("rejects invalid arguments with invalid-arguments (18.1)", async () => {
    for (const args of [{}, { company: "" }, { company: "x".repeat(201) }, { company: "Acme", extra: 1 }, "Acme"]) {
      const result = await censusLookup(args, fakeContext(ROWS, SUMMARY));
      expect(result.isError).toBe(true);
      expect((result.structuredContent as { error: { kind: string } }).error.kind).toBe("invalid-arguments");
    }
  });
});
