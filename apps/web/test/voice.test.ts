// Unit tests for the voice check (Requirement 26.1).
import { describe, expect, it } from "vitest";
import { BANNED_TERMS, containsBannedTerm } from "../lib/voice";

describe("BANNED_TERMS", () => {
  it("lists the core-engine Property 7 terms", () => {
    expect([...BANNED_TERMS.prefixes]).toEqual([
      "fake",
      "scam",
      "fraud",
      "illegal",
      "unlawful",
      "violat",
      "non-compliant",
      "trick",
    ]);
    expect([...BANNED_TERMS.words]).toEqual(["liar", "lying", "lie", "lies"]);
    expect([...BANNED_TERMS.phrases]).toEqual(["too good to be true"]);
  });
});

describe("containsBannedTerm", () => {
  it.each(BANNED_TERMS.prefixes)("matches the prefix %s on its own and in a sentence", (p) => {
    expect(containsBannedTerm(p)).toBe(true);
    expect(containsBannedTerm(`This posting is ${p}.`)).toBe(true);
    expect(containsBannedTerm(p.toUpperCase())).toBe(true);
  });

  it.each(BANNED_TERMS.words)("matches the whole word %s", (w) => {
    expect(containsBannedTerm(w)).toBe(true);
    expect(containsBannedTerm(`they ${w} here`)).toBe(true);
    expect(containsBannedTerm(`(${w.toUpperCase()})`)).toBe(true);
  });

  it.each(["fakes", "faked", "scammer", "fraudulent", "illegally", "unlawfully", "violation", "violates", "non-compliant", "trickle", "tricky"])(
    "matches the prefix word %s",
    (s) => {
      expect(containsBannedTerm(s)).toBe(true);
    },
  );

  it.each([
    "too good to be true",
    "Too Good To Be True",
    "too  good\tto\nbe   true",
    "it was too good to be true!",
  ])("matches the phrase across whitespace runs: %j", (s) => {
    expect(containsBannedTerm(s)).toBe(true);
  });

  it.each([
    "belief",
    "client",
    "violin",
    "applied",
    "lied",
    "earlier",
    "allies",
    "relies",
    "outliers",
    "pretrick",
    "unfaked",
    "toogood to be true",
    "too good to be trueish",
    "Open for 525 days; no existing-vacancy statement found",
  ])("does not match the near miss %j", (s) => {
    expect(containsBannedTerm(s)).toBe(false);
  });

  it("treats empty and non-string input as containing no banned term", () => {
    expect(containsBannedTerm("")).toBe(false);
    expect(containsBannedTerm(undefined as unknown as string)).toBe(false);
  });

  it("treats non-letter, non-digit characters as word boundaries", () => {
    expect(containsBannedTerm("#illegal")).toBe(true);
    expect(containsBannedTerm("trick_x")).toBe(true);
    expect(containsBannedTerm("x-lie-y")).toBe(true);
    expect(containsBannedTerm("lie2")).toBe(false);
    expect(containsBannedTerm("2lie")).toBe(false);
  });

  it("gives the same answer on repeated calls (no regex state)", () => {
    expect(containsBannedTerm("scam")).toBe(true);
    expect(containsBannedTerm("scam")).toBe(true);
  });
});
