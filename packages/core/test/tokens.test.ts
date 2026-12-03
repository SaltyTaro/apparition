import { describe, expect, it } from "vitest";
import { candidateBoardTokens } from "../src/tokens.js";

const CANDIDATE_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

describe("candidateBoardTokens", () => {
  it("returns full and suffix-stripped variants in order (Req 11.2, 11.4)", () => {
    expect(candidateBoardTokens("Acme Corp, Inc.")).toEqual([
      "acmecorpinc",
      "acme-corp-inc",
      "acme",
    ]);
  });

  it("strips several suffix words repeatedly", () => {
    expect(candidateBoardTokens("Big Data Co LLC")).toEqual([
      "bigdatacollc",
      "big-data-co-llc",
      "bigdata",
      "big-data",
    ]);
  });

  it("only strips trailing suffixes, not suffix words in the middle", () => {
    expect(candidateBoardTokens("Inc Labs")).toEqual(["inclabs", "inc-labs"]);
  });

  it("returns a single candidate for a one-word name", () => {
    expect(candidateBoardTokens("Stripe")).toEqual(["stripe"]);
  });

  it("removes accents via NFKD and combining-mark removal (Req 11.1)", () => {
    expect(candidateBoardTokens("Café Société")).toEqual(["cafesociete", "cafe-societe"]);
    expect(candidateBoardTokens("Nestlé S.A.")).toEqual(["nestlesa", "nestle-sa", "nestle"]);
  });

  it("splits on hyphens and runs of spaces/hyphens", () => {
    expect(candidateBoardTokens("Hewlett-Packard")).toEqual(["hewlettpackard", "hewlett-packard"]);
    expect(candidateBoardTokens("  Foo --  Bar  ")).toEqual(["foobar", "foo-bar"]);
  });

  it("does not split words at removed characters", () => {
    expect(candidateBoardTokens("AT&T")).toEqual(["att"]);
    expect(candidateBoardTokens("Yahoo!")).toEqual(["yahoo"]);
  });

  it("lower-cases without locale rules", () => {
    expect(candidateBoardTokens("İstanbul")).toEqual(["istanbul"]);
    expect(candidateBoardTokens("ACME")).toEqual(["acme"]);
  });

  it("never strips the last word: a name that is only a suffix", () => {
    expect(candidateBoardTokens("Company")).toEqual(["company"]);
    expect(candidateBoardTokens("Inc LLC")).toEqual(["incllc", "inc-llc", "inc"]);
  });

  it("returns [] for non-Latin-only names (Req 11.6)", () => {
    expect(candidateBoardTokens("株式会社")).toEqual([]);
    expect(candidateBoardTokens("Яндекс")).toEqual([]);
  });

  it("keeps the Latin part of a mixed-script name", () => {
    expect(candidateBoardTokens("Яндекс Cloud")).toEqual(["cloud"]);
  });

  it("returns [] for wordless strings (Req 11.6)", () => {
    expect(candidateBoardTokens("")).toEqual([]);
    expect(candidateBoardTokens("   ")).toEqual([]);
    expect(candidateBoardTokens("&!.,")).toEqual([]);
    expect(candidateBoardTokens(" - - ")).toEqual([]);
  });

  it("returns [] for non-string input (Req 11.6)", () => {
    for (const input of [undefined, null, 42, true, {}, ["Acme"], Symbol("x")]) {
      expect(candidateBoardTokens(input)).toEqual([]);
    }
  });

  it("drops candidates longer than 100 characters (Req 11.5)", () => {
    const longWord = "a".repeat(101);
    expect(candidateBoardTokens(longWord)).toEqual([]);
    // 50 + 50 = 100 joined, 101 with a hyphen: only the unhyphenated form survives.
    const name = `${"b".repeat(50)} ${"c".repeat(50)}`;
    expect(candidateBoardTokens(name)).toEqual(["b".repeat(50) + "c".repeat(50)]);
  });

  it("returns at most 4 distinct candidates that all match the pattern (Req 11.5)", () => {
    const names = ["Acme Corp, Inc.", "Big Data Co LLC", "Foo Bar Ltd", "a b c d e f gmbh ag"];
    for (const name of names) {
      const result = candidateBoardTokens(name);
      expect(result.length).toBeLessThanOrEqual(4);
      expect(new Set(result).size).toBe(result.length);
      for (const candidate of result) {
        expect(candidate).toMatch(CANDIDATE_RE);
        expect(candidate.length).toBeLessThanOrEqual(100);
      }
    }
    expect(candidateBoardTokens("Foo Bar Ltd")).toHaveLength(4);
  });
});
