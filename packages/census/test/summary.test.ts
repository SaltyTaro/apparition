import { WEIGHTS } from "@apparition/core";
import { describe, expect, it } from "vitest";

import { createAccumulator, type Aggregate } from "../src/pure/aggregate.js";
import type { BoardSummary } from "../src/pure/board-summary.js";
import { validateCensusContract } from "../src/pure/contract.js";
import {
  buildCompaniesFile,
  buildSummary,
  EmptyCensusError,
  serializeJson,
  type SummaryMeta,
} from "../src/pure/summary.js";
import type { WarnRead } from "../src/pure/warn.js";
// Read-only reference: the real web parser the summary must satisfy (Requirement 6.9).
import { parseCensusSummary } from "../../../apps/web/lib/census-schema.js";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 3, 19, 0, 0);

function summary(overrides: Partial<BoardSummary> & Pick<BoardSummary, "provider" | "board">): BoardSummary {
  return {
    normalizedName: "",
    sourceUrl: `https://api.example.test/${overrides.board}`,
    retrievedAt: NOW - DAY,
    skippedPostings: 0,
    counted: 0,
    ages: new Float64Array(),
    bandCounts: { alive: 0, restless: 0, haunted: 0, "likely-ghost": 0 },
    cloneGroups: { requisition: 0, content: 0 },
    clonePostings: 0,
    evergreen: new Map(),
    ontario: { postingsInOntario: 0, withoutStatement: 0 },
    matched: [],
    ...overrides,
  };
}

const WARN: WarnRead = { notices: [], dropped: 2, states: ["CA", "NY"], available: true };

function meta(overrides: Partial<SummaryMeta> = {}): SummaryMeta {
  return {
    now: NOW,
    skippedSeeds: [
      { row: 9, reason: "duplicate" },
      { row: 3, reason: "invalid-token" },
    ],
    skippedBoards: [{ provider: "lever", board: "gone", reason: "not-found" }],
    warn: WARN,
    inputs: { seedsSha256: "a".repeat(64), rawSha256: "b".repeat(64), coreVersion: "0.1.0" },
    ...overrides,
  };
}

function aggregate(): Aggregate {
  const acc = createAccumulator(NOW);
  acc.add(
    summary({
      provider: "lever",
      board: "acme",
      companyName: "Acme",
      normalizedName: "acme",
      counted: 3,
      ages: new Float64Array([10, 100, 400]),
      bandCounts: { alive: 1, restless: 1, haunted: 0, "likely-ghost": 1 },
      clonePostings: 2,
      cloneGroups: { requisition: 1, content: 0 },
      evergreen: new Map([["always hiring", 1]]),
      skippedPostings: 1,
      matched: [
        {
          notice: { employer: "ACME LLC", noticeDate: NOW - 30 * DAY, sourceUrl: "https://warn.example.test/1", retrievedAt: NOW, state: "CA" },
          employerName: "ACME LLC",
          normalizedName: "acme",
        },
      ],
    }),
  );
  // No company name, no dated postings: optional keys must be absent.
  acc.add(summary({ provider: "greenhouse", board: "zeta", counted: 1 }));
  return acc.result();
}

describe("buildSummary", () => {
  it("writes the contract block then the extra fields in Data Models key order", () => {
    const s = buildSummary(aggregate(), meta());
    expect(Object.keys(s)).toEqual([
      "edition", "generatedAt", "sourceNote", "companies", "postings", "headline", "ageHistogram",
      "byProvider", "evergreenPhrases", "ontario", "companyRows", "csvFile", "license",
      "totals", "longAges", "cloneGroups", "providers", "layoffsStillPosting", "warnAvailable",
      "warnStates", "warnNoticesRead", "warnNoticesDropped", "skippedSeeds", "skippedBoards",
      "skippedPostings", "inputs", "coverageStatement", "methodology",
    ]);
    expect(s.generatedAt).toBe(NOW);
    expect(s.companies).toBe(2);
    expect(s.postings).toBe(4);
    expect(s.headline).toEqual({ pctOver90Days: 66.7, pctOver365Days: 33.3, pctInCloneGroups: 50 });
    expect(Object.keys(s.totals)).toEqual([
      "boards", "distinctCompanies", "postings", "datedPostings", "medianAgeDays", "pctOver30Days", "bandCounts",
    ]);
    expect(s.skippedSeeds.map((x) => x.row)).toEqual([3, 9]);
    expect(s.skippedPostings).toBe(1);
    expect(s.warnNoticesDropped).toBe(2);
    expect(s.warnStates).toEqual(["CA", "NY"]);
    expect(s.inputs).not.toHaveProperty("warnSha256");
    expect(s.coverageStatement).toBe(WEIGHTS.coverageStatement);
    expect(s.methodology.length).toBeGreaterThan(0);
    expect(s.layoffsStillPosting).toHaveLength(1);
  });

  it("orders company rows by provider then board and omits unknown optional keys", () => {
    const rows = buildSummary(aggregate(), meta()).companyRows;
    expect(rows.map((r) => `${r.provider}/${r.board}`)).toEqual(["greenhouse/zeta", "lever/acme"]);
    expect(Object.keys(rows[0] ?? {})).toEqual(["provider", "board", "postings", "boardSourceUrl", "retrievedAt"]);
    expect(Object.keys(rows[1] ?? {})).toEqual([
      "provider", "board", "companyName", "postings", "medianAgeDays", "pctOver90Days", "boardSourceUrl", "retrievedAt",
    ]);
  });

  it("passes validateCensusContract and the real web parser without dropping rows", () => {
    const s = buildSummary(aggregate(), meta({ inputs: { seedsSha256: "a", warnSha256: "c", rawSha256: "b", coreVersion: "0.1.0" } }));
    expect(validateCensusContract(s)).toEqual({ ok: true });
    const text = serializeJson(s);
    expect(text).not.toContain("null");
    const logs: string[] = [];
    const parsed = parseCensusSummary(JSON.parse(text), (m) => logs.push(m));
    expect(parsed).toBeDefined();
    expect(logs).toEqual([]);
    expect(parsed?.companyRows).toHaveLength(s.companies);
  });

  it("refuses an empty census (Requirement 6.6)", () => {
    const noDated = createAccumulator(NOW);
    noDated.add(summary({ provider: "ashby", board: "a", counted: 2 }));
    expect(() => buildSummary(noDated.result(), meta())).toThrow(EmptyCensusError);
    expect(() => buildSummary(createAccumulator(NOW).result(), meta())).toThrow(EmptyCensusError);
  });

  it("sets warnAvailable false when the WARN file was unusable (Requirement 4.4)", () => {
    const s = buildSummary(aggregate(), meta({ warn: { notices: [], dropped: 0, states: [], available: false } }));
    expect(s.warnAvailable).toBe(false);
  });
});

describe("buildCompaniesFile", () => {
  it("writes CompanyRow keys then the extra fields, in board order", () => {
    const rows = buildCompaniesFile(aggregate());
    expect(rows.map((r) => r.board)).toEqual(["zeta", "acme"]);
    expect(Object.keys(rows[1] ?? {})).toEqual([
      "provider", "board", "companyName", "postings", "medianAgeDays", "pctOver90Days", "boardSourceUrl", "retrievedAt",
      "datedPostings", "pctOver365Days", "bandCounts", "clonePostings", "matchedNotices", "inWindowNotices", "ontario",
      "skippedPostings",
    ]);
    expect(rows[1]?.matchedNotices).toBe(1);
  });
});

describe("serializeJson", () => {
  it("writes 2-space JSON with a trailing LF", () => {
    expect(serializeJson({ a: [1, { b: "x" }] })).toBe('{\n  "a": [\n    1,\n    {\n      "b": "x"\n    }\n  ]\n}\n');
  });

  it("drops own undefined properties", () => {
    expect(serializeJson({ a: 1, b: undefined })).toBe('{\n  "a": 1\n}\n');
  });

  it.each([
    ["null", { a: null }],
    ["NaN", { a: Number.NaN }],
    ["Infinity", [Infinity]],
    ["undefined element", [1, undefined]],
    ["top-level undefined", undefined],
  ])("throws on %s", (_name, value) => {
    expect(() => serializeJson(value)).toThrow(/serializeJson/);
  });
});
