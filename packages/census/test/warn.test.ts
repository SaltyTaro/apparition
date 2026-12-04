// Unit tests for WARN conversion and layoff matching (census-mcp design.md "Unit tests",
// warn.test.ts; Requirements 4.1, 4.3, 4.4).

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { WEIGHTS, type LayoffNotice } from "@apparition/core";
import { describe, expect, it } from "vitest";
import {
  buildNoticeIndex,
  inLayoffWindow,
  matchCompany,
  toLayoffNotices,
} from "../src/pure/warn.js";
import { DAY_MS } from "../src/pure/time.js";

const FIXTURE_RETRIEVED_AT = Date.UTC(2026, 11, 3, 18, 18, 8);
const CA_URL = "https://edd.ca.gov/en/jobs_and_training/Layoff_Services_WARN";

function fixture(): unknown {
  const path = fileURLToPath(new URL("./fixtures/warn_notices.json", import.meta.url));
  return JSON.parse(readFileSync(path, "utf8")) as unknown;
}

function notice(employer: string, noticeDate: number, sourceUrl = CA_URL): LayoffNotice {
  return { employer, noticeDate, sourceUrl, retrievedAt: FIXTURE_RETRIEVED_AT };
}

describe("toLayoffNotices: fixture slice (Requirement 4.1)", () => {
  const read = toLayoffNotices(fixture());

  it("reads every notice, drops none, and keeps meta.states in file order", () => {
    expect(read.available).toBe(true);
    expect(read.notices.length + read.dropped).toBe(30);
    expect(read.notices).toHaveLength(30);
    expect(read.dropped).toBe(0);
    expect(read.states).toEqual(["CA", "CO", "IL", "NJ", "NY", "WA"]);
  });

  it("maps fields: company, noticeDate as UTC midnight, city, employees, state, retrievedAt", () => {
    // Fixture record 1: "10 Roads Express, LLC", IL, 2025-01-22, 61 employees, Peoria.
    expect(read.notices[1]).toEqual({
      employer: "10 Roads Express, LLC",
      noticeDate: Date.UTC(2025, 0, 22),
      sourceUrl: "https://dceo.illinois.gov/workforcedevelopment/warn.html",
      retrievedAt: FIXTURE_RETRIEVED_AT,
      location: "Peoria",
      affectedCount: 61,
      state: "IL",
    });
  });

  it("does not read effectiveDate", () => {
    for (const n of read.notices) expect(n).not.toHaveProperty("effectiveDate");
  });

  it("leaves location absent for city: null (Requirement 4.3)", () => {
    // Fixture record 0 has city: null.
    const first = read.notices[0];
    expect(first?.employer).toBe("(1045) San Diego LGBT Community Center");
    expect(first).not.toHaveProperty("location");
    expect(first?.affectedCount).toBe(6);
    expect(first?.state).toBe("CA");
  });

  it("leaves affectedCount absent for employees: null (Requirement 4.3)", () => {
    // Fixture record 4: "420 Park FB LLC", employees: null.
    const parkFb = read.notices[4];
    expect(parkFb?.employer).toBe("420 Park FB LLC");
    expect(parkFb).not.toHaveProperty("affectedCount");
    expect(parkFb?.location).toBe("420 Park Ave S  New York, NY, 10016");
  });
});

describe("toLayoffNotices: guards and fallback", () => {
  const base = {
    company: "Example Robotics",
    state: "CA",
    noticeDate: "2026-06-01",
    effectiveDate: null,
    employees: 12,
    city: "Oakland",
    sourceUrl: CA_URL,
  };

  it("falls back to meta.retrievedAt when a record has no retrievedAt", () => {
    const read = toLayoffNotices({
      meta: { states: ["CA"], retrievedAt: "2026-12-03T18:18:08+00:00" },
      notices: [base, { ...base, retrievedAt: "not a time" }],
    });
    expect(read.dropped).toBe(0);
    expect(read.notices.map((n) => n.retrievedAt)).toEqual([
      FIXTURE_RETRIEVED_AT,
      FIXTURE_RETRIEVED_AT,
    ]);
  });

  it("prefers the record's own retrievedAt over meta.retrievedAt", () => {
    const read = toLayoffNotices({
      meta: { retrievedAt: "2026-12-03T18:18:08+00:00" },
      notices: [{ ...base, retrievedAt: "2026-11-01T00:00:00Z" }],
    });
    expect(read.notices[0]?.retrievedAt).toBe(Date.UTC(2026, 10, 1));
  });

  it("drops a record with no retrieval time when meta has none either", () => {
    const read = toLayoffNotices({ meta: {}, notices: [base] });
    expect(read).toEqual({ notices: [], dropped: 1, states: [], available: true });
  });

  it("drops uncitable records and counts them", () => {
    const read = toLayoffNotices({
      meta: { retrievedAt: "2026-12-03T18:18:08+00:00", states: ["CA", "ca", 7, "NEW"] },
      notices: [
        base,
        null,
        "a string",
        { ...base, company: "   " },
        { ...base, sourceUrl: "http://edd.ca.gov/" },
        { ...base, noticeDate: "2026-02-30" },
      ],
    });
    expect(read.notices).toHaveLength(1);
    expect(read.dropped).toBe(5);
    expect(read.states).toEqual(["CA"]);
  });

  it("leaves bad optional fields absent instead of dropping the record (Requirement 4.3)", () => {
    const read = toLayoffNotices({
      meta: { retrievedAt: "2026-12-03T18:18:08+00:00" },
      notices: [{ ...base, city: "  ", employees: -3, state: "California" }],
    });
    expect(read.dropped).toBe(0);
    const only = read.notices[0];
    expect(only).not.toHaveProperty("location");
    expect(only).not.toHaveProperty("affectedCount");
    expect(only).not.toHaveProperty("state");
  });

  it.each<[string, unknown]>([
    ["undefined (missing file)", undefined],
    ["null", null],
    ["a string", "{}"],
    ["an array", [base]],
    ["an object without notices", { meta: {} }],
    ["notices that is not an array", { notices: { 0: base } }],
  ])("gives available: false for %s (Requirement 4.4)", (_label, input) => {
    expect(toLayoffNotices(input)).toEqual({
      notices: [],
      dropped: 0,
      states: [],
      available: false,
    });
  });
});

describe("matchCompany", () => {
  const index = buildNoticeIndex(toLayoffNotices(fixture()).notices);

  it("returns the three Activision Blizzard CA notices in noticeDate order", () => {
    const matches = matchCompany("Activision Blizzard", index);
    expect(matches.map((m) => m.notice.noticeDate)).toEqual([
      Date.UTC(2024, 0, 25),
      Date.UTC(2024, 3, 8),
      Date.UTC(2024, 8, 12),
    ]);
    for (const m of matches) {
      expect(m.employerName).toBe("Activision Blizzard");
      expect(m.normalizedName).toBe("activision blizzard");
      expect(m.notice.state).toBe("CA");
    }
  });

  it("matches across suffix and case differences", () => {
    const matches = matchCompany("ACTIVISION BLIZZARD, INC.", index);
    expect(matches).toHaveLength(3);
  });

  it("breaks noticeDate ties by sourceUrl in code-unit order", () => {
    const day = Date.UTC(2026, 0, 1);
    const tied = buildNoticeIndex([
      notice("Example Robotics", day, "https://b.example/warn"),
      notice("Example Robotics Inc.", day, "https://a.example/warn"),
      notice("Example Robotics", day - DAY_MS, "https://z.example/warn"),
    ]);
    expect(matchCompany("Example Robotics", tied).map((m) => m.notice.sourceUrl)).toEqual([
      "https://z.example/warn",
      "https://a.example/warn",
      "https://b.example/warn",
    ]);
  });

  it('does not match "Volta Labs, Inc." to "Volta Inc." or other Volta notices', () => {
    expect(matchCompany("Volta Labs, Inc.", index)).toEqual([]);
    // The exact name does match, and only its own notice.
    const volta = matchCompany("Volta Inc.", index);
    expect(volta.map((m) => m.employerName)).toEqual(["Volta Inc."]);
  });

  it('does not match "Acme" to "Acme Labs" or "Acme Markets, Inc."', () => {
    const acme = buildNoticeIndex([
      notice("Acme Labs", Date.UTC(2026, 0, 1)),
      notice("Acme Markets, Inc.", Date.UTC(2026, 0, 2)),
    ]);
    expect(matchCompany("Acme", acme)).toEqual([]);
    expect(matchCompany("Acme Labs", acme).map((m) => m.employerName)).toEqual(["Acme Labs"]);
  });

  it("returns [] for non-string and non-matchable company names", () => {
    expect(matchCompany(undefined, index)).toEqual([]);
    expect(matchCompany(42, index)).toEqual([]);
    expect(matchCompany("Inc.", index)).toEqual([]);
  });
});

describe("inLayoffWindow", () => {
  const now = Date.UTC(2026, 11, 3, 18, 18, 8);
  const start = now - WEIGHTS.layoffs.windowDays * DAY_MS;

  it("includes both ends of the window", () => {
    expect(inLayoffWindow(start, now)).toBe(true);
    expect(inLayoffWindow(now, now)).toBe(true);
  });

  it("excludes dates just outside the window", () => {
    expect(inLayoffWindow(start - 1, now)).toBe(false);
    expect(inLayoffWindow(now + 1, now)).toBe(false);
  });

  it("gives false for non-finite inputs", () => {
    expect(inLayoffWindow(Number.NaN, now)).toBe(false);
    expect(inLayoffWindow(now, Number.POSITIVE_INFINITY)).toBe(false);
    expect(inLayoffWindow(Number.NEGATIVE_INFINITY, now)).toBe(false);
  });
});
