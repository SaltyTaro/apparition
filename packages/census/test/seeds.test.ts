import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseSeeds, SEEDS_HEADER } from "../src/pure/seeds.js";

const fixture = readFileSync(new URL("./fixtures/seeds.csv", import.meta.url), "utf8");

function parsedFixture() {
  const result = parseSeeds(fixture);
  if (!result.ok) throw new Error(`fixture did not parse: ${result.message}`);
  return result;
}

describe("parseSeeds on the fixture seeds.csv", () => {
  it("keeps the 7 valid boards in file order (1.1, 1.8)", () => {
    const { boards } = parsedFixture();
    expect(boards.map((b) => [b.seedRow, b.provider, b.token])).toEqual([
      [1, "ashby", "1password"],
      [2, "ashby", "abacum"],
      [3, "greenhouse", "aclu"],
      [4, "greenhouse", "airbnb"],
      [10, "ashby", "openai"],
      [11, "lever", "palantir"],
      [12, "lever", "voltalabs"],
    ]);
    expect(boards[3]).toEqual({
      provider: "greenhouse",
      token: "airbnb",
      company: "airbnb",
      seedRow: 4,
      sourceUrl: "https://boards-api.greenhouse.io/v1/boards/airbnb/jobs?content=true",
      retrievedAt: Date.UTC(2026, 11, 3, 18, 23, 17),
    });
  });

  it("skips rows 5–9 with the reason of the first failing rule (1.8)", () => {
    expect(parsedFixture().skipped).toEqual([
      { row: 5, reason: "duplicate" },
      { row: 6, reason: "unsupported-provider" },
      { row: 7, reason: "invalid-token" },
      { row: 8, reason: "invalid-api-url" },
      { row: 9, reason: "invalid-probed-at" },
    ]);
  });

  it('parses the quoted company "Volta Labs, Inc." intact (1.1)', () => {
    const volta = parsedFixture().boards.find((b) => b.token === "voltalabs");
    expect(volta?.company).toBe("Volta Labs, Inc.");
    expect(volta?.sourceUrl).toBe("https://api.lever.co/v0/postings/voltalabs?mode=json");
  });

  it("reports latestProbedAt as the latest board probed_at, palantir's (5.2)", () => {
    expect(parsedFixture().latestProbedAt).toBe(Date.parse("2026-12-03T18:56:20Z"));
  });
});

describe("parseSeeds header and edge cases", () => {
  it("rejects a header that differs from SEEDS_HEADER (1.2)", () => {
    const renamed = fixture.replace("probed_at", "probedAt");
    const result = parseSeeds(renamed);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBe("bad-header");

    const reordered = parseSeeds("source,company,provider,token,open_postings,probed_at,api_url\n");
    expect(reordered.ok).toBe(false);

    const extraColumn = parseSeeds(`${SEEDS_HEADER},extra\n`);
    expect(extraColumn.ok).toBe(false);
  });

  it("rejects an empty file as bad-header (1.2)", () => {
    const result = parseSeeds("");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBe("bad-header");
  });

  it("accepts a leading BOM before the header (1.2)", () => {
    const result = parseSeeds(`\uFEFF${fixture}`);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.boards).toHaveLength(7);
  });

  it("omits latestProbedAt when no board is kept (5.2)", () => {
    const result = parseSeeds(`${SEEDS_HEADER}\n`);
    expect(result).toEqual({ ok: true, boards: [], skipped: [] });
  });
});
