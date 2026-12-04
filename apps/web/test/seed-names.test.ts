import { describe, expect, it } from "vitest";

import { parseCsvRows, parseSeedNames, seedNameKey } from "../lib/seed-names";

const CSV = [
  "company,source,provider,token,open_postings",
  "Palantir,curated,lever,palantir,90",
  '"Volta Labs, Inc.",yc,lever,VoltaLabs,3',
  "Aleph,yc,ashby,aleph,4",
  "Aleph Again,yc,ashby,aleph,4",
  "Nobody,yc,workday,nobody,1",
  ",yc,lever,blank,1",
].join("\r\n");

describe("seed names (census/data/seeds.csv)", () => {
  it("parses quoted fields and escaped quotes", () => {
    expect(parseCsvRows('a,"b, c","d ""e"""\n1,2,3')).toEqual([
      ["a", "b, c", 'd "e"'],
      ["1", "2", "3"],
    ]);
  });

  it("keys names by provider and lowercased token; the first row wins", () => {
    const names = parseSeedNames(CSV);
    expect(names.get(seedNameKey("lever", "palantir"))).toBe("Palantir");
    expect(names.get(seedNameKey("lever", "voltalabs"))).toBe("Volta Labs, Inc.");
    expect(names.get(seedNameKey("ashby", "aleph"))).toBe("Aleph");
    expect(names.get(seedNameKey("greenhouse", "palantir"))).toBeUndefined();
    expect(names.size).toBe(3);
  });

  it("returns an empty map without the needed columns", () => {
    expect(parseSeedNames("name,token\nA,a").size).toBe(0);
    expect(parseSeedNames("").size).toBe(0);
  });
});
