// Unit tests for company-name normalization (census-mcp design.md "Unit tests", names.test.ts;
// Requirements 3.2, 3.6, 3.7).

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { WEIGHTS } from "@apparition/core";
import { describe, expect, it } from "vitest";
// Read-only import of the web app's normalizer, so the census and the company page are checked
// against the same algorithm (Requirement 3.7).
import { normalizeEmployer } from "../../../apps/web/lib/warn.js";
import { parseCsv } from "../src/pure/csv.js";
import { CENSUS_SUFFIXES, isMatchableName, normalizeCompanyName } from "../src/pure/names.js";

const EXAMPLES: readonly (readonly [string, string])[] = [
  ["Acme Corp, Inc.", "acme"],
  ["ACME Technologies LLC", "acme technologies"],
  ["Acme Labs", "acme labs"],
  ["AT&T", "att"],
  ["Company", "company"],
];

/** The `company` column of the committed seed list. */
function seedCompanies(): string[] {
  const path = fileURLToPath(new URL("../../../census/data/seeds.csv", import.meta.url));
  const parsed = parseCsv(readFileSync(path, "utf8"));
  if (!parsed.ok) throw new Error(`seeds.csv: ${parsed.error} (line ${parsed.line})`);
  const [header, ...rows] = parsed.rows;
  const col = (header ?? []).indexOf("company");
  if (col < 0) throw new Error("seeds.csv has no company column");
  return rows.map((row) => row[col] ?? "");
}

describe("normalizeCompanyName", () => {
  it.each(EXAMPLES)("normalizes %j to %j (Requirement 3.6)", (input, expected) => {
    expect(normalizeCompanyName(input)).toBe(expected);
  });

  it.each([undefined, null, 42, {}, ["Acme"], true])(
    "returns an empty string for non-string input %j (Requirement 3.2)",
    (input) => {
      expect(normalizeCompanyName(input)).toBe("");
    },
  );

  it("returns an empty string for a name with no words", () => {
    expect(normalizeCompanyName("")).toBe("");
    expect(normalizeCompanyName("  ,. & ")).toBe("");
  });

  it("keeps the last word of a suffix-only name", () => {
    expect(normalizeCompanyName("Inc")).toBe("inc");
    expect(normalizeCompanyName("Inc.")).toBe("inc");
    expect(normalizeCompanyName("Corp, Inc.")).toBe("corp");
  });
});

describe("CENSUS_SUFFIXES", () => {
  it("is exactly WEIGHTS.companySuffixes", () => {
    expect([...CENSUS_SUFFIXES]).toEqual([...WEIGHTS.companySuffixes]);
  });

  it("does not treat technology or lab words as suffixes", () => {
    for (const word of ["technology", "technologies", "lab", "labs"]) {
      expect(CENSUS_SUFFIXES).not.toContain(word);
    }
  });
});

describe("agreement with apps/web normalizeEmployer (Requirement 3.7)", () => {
  const companies = seedCompanies();

  it("reads a non-empty seed list", () => {
    expect(companies.length).toBeGreaterThan(0);
  });

  it("matches on the Requirement 3.6 examples and every seed-list company", () => {
    const names = [...EXAMPLES.map(([input]) => input), "Inc", ...companies];
    for (const name of names) {
      expect(normalizeCompanyName(name), name).toBe(
        normalizeEmployer(name, WEIGHTS.companySuffixes),
      );
    }
  });
});

describe("isMatchableName", () => {
  it("rejects names shorter than 4 non-space characters", () => {
    expect(isMatchableName(normalizeCompanyName("AT&T"))).toBe(false);
    expect(isMatchableName("")).toBe(false);
    expect(isMatchableName("a b c")).toBe(false);
  });

  it("rejects generic names", () => {
    for (const name of ["Company", "Labs", "Technologies", "Solutions Inc.", "Group LLC"]) {
      expect(isMatchableName(normalizeCompanyName(name)), name).toBe(false);
    }
  });

  it("accepts specific names", () => {
    expect(isMatchableName("volta labs")).toBe(true);
    expect(isMatchableName(normalizeCompanyName("Acme Corp, Inc."))).toBe(true);
    expect(isMatchableName(normalizeCompanyName("ACME Technologies LLC"))).toBe(true);
  });
});
