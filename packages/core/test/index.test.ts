import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as core from "../src/index.js";
import {
  boardReport,
  describeVerdict,
  normalizeGreenhouse,
  score,
  WEIGHTS,
  type Board,
  type ExternalData,
} from "../src/index.js";

// Export smoke test for the public entry point (Requirements 2.1, 21.1, 25.1): every runtime
// export listed in task 14.1 is defined, and one end-to-end run goes from a recorded Fixture
// through the Greenhouse Normalizer, `score` and `describeVerdict` with an injected `now`.
// Type-only exports have no runtime value; they are covered by the `import type` above and by
// `npm run typecheck`.

const RUNTIME_EXPORTS = [
  "AdapterError",
  "WEIGHTS",
  "parsePostingUrl",
  "formatPostingUrl",
  "candidateBoardTokens",
  "createPoliteFetch",
  "fetchBoard",
  "normalizeGreenhouse",
  "normalizeLever",
  "normalizeAshby",
  "groupClones",
  "SIGNALS",
  "score",
  "boardReport",
  "describeVerdict",
] as const;

// Copied from requirements.md (Glossary), not read from the code.
const COVERAGE_STATEMENT =
  "Apparition covers most startups and tech companies that use Greenhouse, Lever or Ashby, and can't read other job boards yet.";
const SIGNAL_ORDER = ["age", "refreshed", "clones", "evergreen", "ontario", "reposted", "layoffs", "alive"];

function loadJson(relative: string): unknown {
  return JSON.parse(readFileSync(new URL(`./fixtures/${relative}`, import.meta.url), "utf8"));
}

const BODY = loadJson("greenhouse/airbnb.json");
const META = loadJson("greenhouse/airbnb.meta.json") as { sourceUrl: string; retrievedAt: string };
const SOURCE_URL = META.sourceUrl;
const RETRIEVED_AT = Date.parse(META.retrievedAt);
/** A fixed "now": one hour after the Fixture was retrieved. */
const NOW = RETRIEVED_AT + 3_600_000;
const NO_EXTERNAL: ExternalData = {};

/** Fixture job 6757302: first published 2025-03-30T23:01:04Z, updated 2026-12-03T06:52:23Z. */
const OLD_POSTING_ID = "6757302";

describe("public exports (src/index.ts)", () => {
  it.each(RUNTIME_EXPORTS)("exports %s", (name) => {
    expect(core[name]).toBeDefined();
  });

  it("exports functions and the AdapterError class as callables", () => {
    for (const name of RUNTIME_EXPORTS) {
      if (name === "WEIGHTS" || name === "SIGNALS") continue;
      expect(typeof core[name], name).toBe("function");
    }
    expect(new core.AdapterError("not-found", "x")).toBeInstanceOf(Error);
  });

  it("exports nothing else at runtime; evidence-text.ts stays internal (verdict-specifics)", () => {
    expect(Object.keys(core).sort()).toEqual([...RUNTIME_EXPORTS].sort());
    expect("readAge" in core || "ageText" in core || "displayDate" in core).toBe(false);
  });

  it("exports SIGNALS with eight signals", () => {
    expect(core.SIGNALS).toHaveLength(8);
  });
});

describe("end to end: Fixture → normalizeGreenhouse → score → describeVerdict", () => {
  const board: Board = normalizeGreenhouse(BODY, "airbnb", SOURCE_URL, RETRIEVED_AT);
  const posting = board.postings.find((p) => p.id === OLD_POSTING_ID);
  if (posting === undefined) throw new Error(`fixture posting ${OLD_POSTING_ID} not found`);
  const verdict = score(posting, board, NO_EXTERNAL, NOW);
  const description = describeVerdict(verdict);

  it("normalizes the Fixture with its sidecar source", () => {
    expect(board.provider).toBe("greenhouse");
    expect(board.postings).toHaveLength(15);
    expect(posting.sourceUrl).toBe(SOURCE_URL);
    expect(posting.retrievedAt).toBe(RETRIEVED_AT);
    expect(posting.firstPublishedAt).toBe(Date.parse("2025-03-30T23:01:04Z"));
  });

  it("returns eight signal results in Signal_Order, stamped with the injected now", () => {
    expect(verdict.signals.map((s) => s.id)).toEqual(SIGNAL_ORDER);
    expect(verdict.computedAt).toBe(NOW);
    expect(verdict.ref).toEqual({ provider: "greenhouse", board: "airbnb", id: OLD_POSTING_ID });
  });

  it("scores a clamped integer that matches the signal sum and the band", () => {
    const sum = verdict.signals.reduce((total, s) => total + s.points, 0);
    expect(verdict.rawScore).toBe(sum);
    expect(Number.isInteger(verdict.score)).toBe(true);
    expect(verdict.score).toBeGreaterThanOrEqual(0);
    expect(verdict.score).toBeLessThanOrEqual(100);
    expect(verdict.score).toBe(Math.min(100, Math.max(0, sum)));
    const expectedBand =
      verdict.score >= 75 ? "likely-ghost" : verdict.score >= 50 ? "haunted" : verdict.score >= 25 ? "restless" : "alive";
    expect(verdict.band).toBe(expectedBand);
  });

  it("fires age and refreshed for a posting open 612 days (floored) and updated hours ago", () => {
    const age = verdict.signals.find((s) => s.id === "age");
    const refreshed = verdict.signals.find((s) => s.id === "refreshed");
    expect(age?.points).toBeGreaterThan(0);
    expect(refreshed?.points).toBeGreaterThan(0);
    expect(age?.evidence.some((e) => e.text.includes("open for 612 days"))).toBe(true);
    for (const e of [...(age?.evidence ?? []), ...(refreshed?.evidence ?? [])]) {
      expect(e.sourceUrl).toBe(SOURCE_URL);
      expect(e.retrievedAt).toBe(RETRIEVED_AT);
    }
  });

  it("describes the verdict with the score first and the Coverage_Statement last", () => {
    expect(description.prose[0]).toContain(String(verdict.score));
    expect(description.prose).toContain(COVERAGE_STATEMENT);
    expect(description.prose.at(-1)).toBe(COVERAGE_STATEMENT);
    const nonzero = verdict.signals.filter((s) => s.points !== 0).length;
    const nextStep = verdict.band === "haunted" || verdict.band === "likely-ghost" ? 1 : 0;
    expect(description.prose).toHaveLength(1 + nonzero + nextStep + 1);
  });

  it("cites the Fixture's sourceUrl with its retrieval time in UTC", () => {
    expect(description.citations).toContainEqual({ url: SOURCE_URL, retrievedAtIso: META.retrievedAt });
    expect(new Set(description.citations.map((c) => c.url)).size).toBe(description.citations.length);
  });

  it("is deterministic for the same inputs and now", () => {
    expect(score(posting, board, NO_EXTERNAL, NOW)).toEqual(verdict);
    expect(describeVerdict(verdict)).toEqual(description);
  });

  it("boardReport on the same board scores every posting with the same now", () => {
    const report = boardReport(board, NO_EXTERNAL, NOW);
    expect(report.postingCount).toBe(15);
    expect(report.verdicts).toHaveLength(15);
    const counts = Object.values(report.bandCounts).reduce((a, b) => a + b, 0);
    expect(counts).toBe(15);
    for (const v of report.verdicts) {
      expect(v.computedAt).toBe(NOW);
      expect(v.signals.map((s) => s.id)).toEqual(SIGNAL_ORDER);
    }
    // The shared requisition id 3590031 on three postings forms a Clone_Group.
    expect(report.cloneGroups.some((g) => g.kind === "requisition" && g.key === "3590031")).toBe(true);
    expect(report.verdicts.find((v) => v.ref.id === OLD_POSTING_ID)).toEqual(verdict);
    expect(WEIGHTS.coverageStatement).toBe(COVERAGE_STATEMENT);
  });
});
