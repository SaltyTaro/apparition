import { describe, expect, it } from "vitest";
import { DAY_MS, isoUtc, parseIsoDate, parseIsoTimestamp, utcDateString } from "../src/pure/time.js";

describe("parseIsoTimestamp", () => {
  it("parses Z and numeric offsets to the same UTC instant", () => {
    const t = Date.UTC(2025, 9, 31, 12, 0, 0);
    expect(parseIsoTimestamp("2025-10-31T12:00:00Z")).toBe(t);
    expect(parseIsoTimestamp("2025-10-31T08:00:00-04:00")).toBe(t);
    expect(parseIsoTimestamp("2025-10-31T17:30:00+0530")).toBe(t);
  });

  it("keeps milliseconds and truncates longer fractions", () => {
    expect(parseIsoTimestamp("2025-01-01T00:00:00.5Z")).toBe(Date.UTC(2025, 0, 1) + 500);
    expect(parseIsoTimestamp("2025-01-01T00:00:00.123456789Z")).toBe(Date.UTC(2025, 0, 1) + 123);
  });

  it("rejects strings without a zone, loose forms and impossible dates", () => {
    for (const bad of [
      "2025-10-31T12:00:00",
      "2025-10-31 12:00:00Z",
      "2025-10-31T12:00Z",
      "2025-02-30T00:00:00Z",
      "2025-10-31T24:00:00Z",
      "2025-10-31T12:00:60Z",
      "2025-10-31T12:00:00+25:00",
      "Oct 31 2025",
      "",
    ]) {
      expect(parseIsoTimestamp(bad), bad).toBeUndefined();
    }
    expect(parseIsoTimestamp(1730376000000)).toBeUndefined();
    expect(parseIsoTimestamp(undefined)).toBeUndefined();
  });

  it("handles years below 100 without the Date.UTC 1900 shift", () => {
    expect(isoUtc(parseIsoTimestamp("0050-06-01T00:00:00Z") ?? Number.NaN)).toBe(
      "0050-06-01T00:00:00.000Z",
    );
  });
});

describe("parseIsoDate", () => {
  it("parses real dates as UTC midnight and rejects others", () => {
    expect(parseIsoDate("2024-02-29")).toBe(Date.UTC(2024, 1, 29));
    expect(parseIsoDate("2025-02-29")).toBeUndefined();
    expect(parseIsoDate("2025-1-01")).toBeUndefined();
    expect(parseIsoDate(null)).toBeUndefined();
  });
});

describe("isoUtc and utcDateString", () => {
  it("format Epoch_Ms in UTC", () => {
    const t = Date.UTC(2025, 9, 31, 23, 59, 59, 7);
    expect(isoUtc(t)).toBe("2025-10-31T23:59:59.007Z");
    expect(utcDateString(t)).toBe("2025-10-31");
    expect(DAY_MS).toBe(24 * 60 * 60 * 1000);
  });
});
