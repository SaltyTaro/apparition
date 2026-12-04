import { describe, expect, it } from "vitest";
import { median, percentage, round1 } from "../src/pure/numbers.js";

/** The design's exact formula, in BigInt: floor((2000·part + whole) / (2·whole)) / 10. */
function exactPercentage(part: number, whole: number): number {
  const p = BigInt(part);
  const w = BigInt(whole);
  return Number((2000n * p + w) / (2n * w)) / 10;
}

describe("percentage", () => {
  it("rounds to 1 dp, half away from zero", () => {
    expect(percentage(1, 16)).toBe(6.3); // 6.25
    expect(percentage(3, 16)).toBe(18.8); // 18.75
    expect(percentage(1, 80)).toBe(1.3); // 1.25
    expect(percentage(1, 400)).toBe(0.3); // 0.25
    expect(percentage(1, 2000)).toBe(0.1); // 0.05
    expect(percentage(1, 2001)).toBe(0); // 0.04997…
    expect(percentage(1, 3)).toBe(33.3);
    expect(percentage(2, 3)).toBe(66.7);
    expect(percentage(1, 8)).toBe(12.5);
  });

  it("gives 0 and 100 at the ends of the range", () => {
    expect(percentage(0, 7)).toBe(0);
    expect(percentage(7, 7)).toBe(100);
  });

  it("matches the exact integer formula for every part ≤ whole ≤ 200", () => {
    for (let whole = 1; whole <= 200; whole++) {
      for (let part = 0; part <= whole; part++) {
        expect(percentage(part, whole), `${part}/${whole}`).toBe(exactPercentage(part, whole));
      }
    }
  });

  it("matches the exact formula for large counts", () => {
    for (const [part, whole] of [
      [333_333_333, 1_000_000_000],
      [666_666_667, 1_000_000_000],
      [1_234_567, 9_876_543],
      [999_999_999, 1_000_000_000],
    ] as const) {
      expect(percentage(part, whole), `${part}/${whole}`).toBe(exactPercentage(part, whole));
    }
  });

  it("returns undefined when whole is 0", () => {
    expect(percentage(0, 0)).toBeUndefined();
    expect(percentage(5, 0)).toBeUndefined();
  });

  it("returns undefined outside its domain", () => {
    expect(percentage(-1, 10)).toBeUndefined();
    expect(percentage(1, -10)).toBeUndefined();
    expect(percentage(1.5, 10)).toBeUndefined();
    expect(percentage(1, 10.5)).toBeUndefined();
    expect(percentage(Number.NaN, 10)).toBeUndefined();
    expect(percentage(1, Number.POSITIVE_INFINITY)).toBeUndefined();
  });
});

describe("round1", () => {
  it("rounds half away from zero", () => {
    expect(round1(0.25)).toBe(0.3);
    expect(round1(2.5)).toBe(2.5);
    expect(round1(7.45)).toBe(7.5);
    expect(round1(7.44)).toBe(7.4);
    expect(round1(0.05)).toBe(0.1);
    expect(round1(0.04)).toBe(0);
    expect(round1(-0.25)).toBe(-0.3);
  });

  it("leaves whole numbers and zero unchanged", () => {
    expect(round1(0)).toBe(0);
    expect(round1(42)).toBe(42);
    expect(Object.is(round1(-0.01), 0)).toBe(true);
  });
});

describe("median", () => {
  it("returns undefined for an empty array", () => {
    expect(median(new Float64Array(0))).toBeUndefined();
  });

  it("returns the single value of a one-element array", () => {
    expect(median(Float64Array.of(3.5))).toBe(3.5);
  });

  it("returns the middle value for odd length, sorting numerically", () => {
    expect(median(Float64Array.of(100, 9, 20))).toBe(20);
  });

  it("returns the mean of the middle two for even length", () => {
    expect(median(Float64Array.of(10, 2, 4, 100))).toBe(7);
  });

  it("leaves the caller's array unchanged", () => {
    const values = Float64Array.of(5, 1, 3);
    median(values);
    expect(Array.from(values)).toEqual([5, 1, 3]);
  });
});
