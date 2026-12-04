import { describe, expect, it } from "vitest";
import { validateCensusContract } from "../src/pure/contract.js";
// Read-only reference: the real web parser this validator mirrors.
import { parseCensusSummary } from "../../../apps/web/lib/census-schema.js";

function sample(): Record<string, unknown> {
  return {
    edition: "2026",
    generatedAt: 1_767_225_600_000,
    sourceNote: "Snapshot of public Greenhouse, Lever and Ashby job boards.",
    companies: 1,
    postings: 3,
    headline: { pctOver90Days: 33.3, pctOver365Days: 0, pctInCloneGroups: 0 },
    ageHistogram: [
      { fromDays: 0, toDays: 30, count: 2 },
      { fromDays: 366, count: 1 },
    ],
    byProvider: [{ provider: "lever", companies: 1, postings: 3, pctOver90Days: 33.3 }],
    evergreenPhrases: [{ phrase: "always hiring", postings: 1 }],
    ontario: { postingsInOntario: 0, withStatement: 0, withoutStatement: 0 },
    companyRows: [
      {
        provider: "lever",
        board: "acme",
        companyName: "Acme",
        postings: 3,
        medianAgeDays: 12.5,
        pctOver90Days: 33.3,
        boardSourceUrl: "https://api.lever.co/v0/postings/acme?mode=json",
        retrievedAt: 1_767_225_600_000,
      },
    ],
    csvFile: "postings.csv",
    license: "CC BY 4.0",
    totals: { boards: 1 },
  };
}

function row(summary: Record<string, unknown>): Record<string, unknown> {
  const [first] = summary.companyRows as Record<string, unknown>[];
  if (first === undefined) throw new Error("sample has no company row");
  return first;
}

describe("validateCensusContract", () => {
  it("accepts a valid summary that the web parser keeps in full", () => {
    const s = sample();
    expect(validateCensusContract(s)).toEqual({ ok: true });
    const logs: string[] = [];
    expect(parseCensusSummary(s, (m) => logs.push(m))?.companyRows).toHaveLength(1);
    expect(logs).toEqual([]);
  });

  it("reports a problem for a company row the web parser would drop", () => {
    const s = sample();
    row(s).boardSourceUrl = "http://api.lever.co/v0/postings/acme";
    expect(parseCensusSummary(s, () => undefined)?.companyRows).toHaveLength(0);
    const result = validateCensusContract(s);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problems.join("\n")).toContain("$.companyRows[0].boardSourceUrl");
  });

  it.each([
    ["retrievedAt", Number.NaN],
    ["board", "  "],
    ["companyName", ""],
    ["pctOver90Days", 100.1],
    ["medianAgeDays", -1],
  ])("rejects company row field %s = %s", (key, bad) => {
    const s = sample();
    row(s)[key] = bad;
    expect(validateCensusContract(s).ok).toBe(false);
  });

  it("rejects null anywhere, including extra fields", () => {
    const s = sample();
    s.totals = { boards: null };
    const result = validateCensusContract(s);
    expect(result).toEqual({ ok: false, problems: ["$.totals.boards: null is not allowed"] });
  });

  it("rejects an own undefined key", () => {
    const s = sample();
    row(s).companyName = undefined;
    expect(validateCensusContract(s).ok).toBe(false);
  });

  it("rejects top-level failures the web parser treats as an empty state", () => {
    const cases: [string, unknown][] = [
      ["edition", "2025"],
      ["license", "CC BY-SA 4.0"],
      ["csvFile", "../postings.csv"],
      ["companies", -1],
      ["sourceNote", " "],
      ["headline", { pctOver90Days: 1, pctOver365Days: 1 }],
      ["ageHistogram", [{ fromDays: 31, toDays: 30, count: 1 }]],
      ["byProvider", [{ provider: "workday", companies: 1, postings: 1, pctOver90Days: 0 }]],
      ["evergreenPhrases", [{ phrase: "", postings: 1 }]],
      ["ontario", { postingsInOntario: 1, withStatement: 0 }],
    ];
    for (const [key, bad] of cases) {
      const s = sample();
      s[key] = bad;
      expect(parseCensusSummary(s, () => undefined), key).toBeUndefined();
      expect(validateCensusContract(s).ok, key).toBe(false);
    }
  });

  it("rejects a non-object value", () => {
    expect(validateCensusContract(null).ok).toBe(false);
    expect(validateCensusContract([]).ok).toBe(false);
  });
});
