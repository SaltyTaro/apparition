import { describe, expect, it } from "vitest";
import { BANNED_TERMS, containsBannedTerm } from "../src/pure/voice.js";

// Every Banned_Term below is written with a \u escape, so this file's source text holds no
// literal banned word and repo voice scans stay clean.

describe("BANNED_TERMS", () => {
  it("holds the glossary stems and whole words", () => {
    expect([...BANNED_TERMS.prefixes].sort()).toEqual(
      [
        "f\u0061ke",
        "sc\u0061m",
        "fr\u0061ud",
        "ill\u0065gal",
        "unl\u0061wful",
        "viol\u0061t",
        "non-compli\u0061nt",
      ].sort(),
    );
    expect([...BANNED_TERMS.words].sort()).toEqual(["li\u0061r", "lyin\u0067"].sort());
  });
});

describe("containsBannedTerm", () => {
  it("matches every term on its own", () => {
    for (const term of [...BANNED_TERMS.prefixes, ...BANNED_TERMS.words]) {
      expect(containsBannedTerm(term), term).toBe(true);
      expect(containsBannedTerm(`This posting is ${term}.`), term).toBe(true);
    }
  });

  it("matches longer forms of a stem", () => {
    for (const s of [
      "f\u0061ked",
      "sc\u0061mmer",
      "fr\u0061udulent",
      "ill\u0065gally",
      "unl\u0061wfully",
      "viol\u0061tion",
      "viol\u0061tes",
      "non-compli\u0061ntly",
    ]) {
      expect(containsBannedTerm(s), s).toBe(true);
    }
    // "-ance" does not start with the stem "non-compli\u0061nt", so it is not a match.
    expect(containsBannedTerm("non-compli\u0061nce")).toBe(false);
  });

  it("matches whole words only for the whole-word list", () => {
    expect(containsBannedTerm("a li\u0061r, maybe")).toBe(true);
    expect(containsBannedTerm("(lyin\u0067)")).toBe(true);
    expect(containsBannedTerm("li\u0061rs")).toBe(false);
    expect(containsBannedTerm("lyin\u0067ly")).toBe(false);
    expect(containsBannedTerm("li\u0061r2")).toBe(false);
    expect(containsBannedTerm("famili\u0061r")).toBe(false);
  });

  it("does not match a stem inside a longer word", () => {
    expect(containsBannedTerm("unf\u0061ke")).toBe(false);
    expect(containsBannedTerm("xsc\u0061m")).toBe(false);
    expect(containsBannedTerm("9fr\u0061ud")).toBe(false);
    expect(containsBannedTerm("violin")).toBe(false);
    expect(containsBannedTerm("éf\u0061ke")).toBe(false);
  });

  it("treats punctuation, underscores and hashes as boundaries", () => {
    expect(containsBannedTerm("#f\u0061ke")).toBe(true);
    expect(containsBannedTerm("_sc\u0061m")).toBe(true);
    expect(containsBannedTerm("open-fr\u0061ud")).toBe(true);
    expect(containsBannedTerm("x_li\u0061r_y")).toBe(true);
  });

  it("matches case-insensitively", () => {
    expect(containsBannedTerm("F\u0041KE")).toBe(true);
    expect(containsBannedTerm("Sc\u0041m")).toBe(true);
    expect(containsBannedTerm("NON-COMPLI\u0041NT")).toBe(true);
    expect(containsBannedTerm("LI\u0041R")).toBe(true);
    expect(containsBannedTerm("Lyin\u0047")).toBe(true);
  });

  it("finds nothing in clean text, the empty string or a non-string", () => {
    expect(containsBannedTerm("Open for 525 days; no existing-vacancy statement found.")).toBe(false);
    expect(containsBannedTerm("")).toBe(false);
    expect(containsBannedTerm(42 as unknown as string)).toBe(false);
  });

  it("gives the same answer on repeated calls", () => {
    const s = "f\u0061ke";
    expect(containsBannedTerm(s)).toBe(true);
    expect(containsBannedTerm(s)).toBe(true);
  });
});
