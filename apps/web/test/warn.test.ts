// Unit tests for layoff notices and matching (Requirements 10.3, 10.4, 10.5, 31.6).
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { WEIGHTS, type LayoffNotice } from "@apparition/core";
import { describe, expect, it } from "vitest";
import { matchLayoffs, normalizeEmployer, parseIsoDate, toLayoffNotices } from "../lib/warn";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 2, 1, 12, 0, 0);
const RETRIEVED = "2026-03-01T08:00:00+00:00";
const SOURCE = "https://edd.ca.gov/en/jobs_and_training/Layoff_Services_WARN";

function notice(employer: string, noticeDate: number, sourceUrl = SOURCE): LayoffNotice {
  return { employer, noticeDate, sourceUrl, retrievedAt: Date.parse(RETRIEVED) };
}

describe("parseIsoDate", () => {
  it("converts YYYY-MM-DD to UTC midnight Epoch_Ms", () => {
    expect(parseIsoDate("2025-07-03")).toBe(Date.UTC(2025, 6, 3));
    expect(parseIsoDate("2024-02-29")).toBe(Date.UTC(2024, 1, 29));
  });

  it("rejects impossible dates and other formats", () => {
    expect(parseIsoDate("2025-02-30")).toBeUndefined();
    expect(parseIsoDate("2025-13-01")).toBeUndefined();
    expect(parseIsoDate("2025-7-3")).toBeUndefined();
    expect(parseIsoDate("2025-07-03T00:00:00Z")).toBeUndefined();
    expect(parseIsoDate(20250703)).toBeUndefined();
    expect(parseIsoDate(undefined)).toBeUndefined();
  });
});

describe("toLayoffNotices", () => {
  it("maps fields and falls back to meta.retrievedAt", () => {
    const result = toLayoffNotices({
      meta: { retrievedAt: RETRIEVED },
      notices: [
        {
          company: "Acme Corp, Inc.",
          state: "CA",
          noticeDate: "2025-07-03",
          employees: 42,
          city: "San Diego",
          sourceUrl: SOURCE,
          retrievedAt: "2026-02-01T00:00:00Z",
        },
        { company: "Beta LLC", noticeDate: "2025-08-01", sourceUrl: SOURCE, city: null },
      ],
    });
    expect(result).toEqual([
      {
        employer: "Acme Corp, Inc.",
        noticeDate: Date.UTC(2025, 6, 3),
        sourceUrl: SOURCE,
        retrievedAt: Date.UTC(2026, 1, 1),
        location: "San Diego",
        affectedCount: 42,
        state: "CA",
      },
      {
        employer: "Beta LLC",
        noticeDate: Date.UTC(2025, 7, 1),
        sourceUrl: SOURCE,
        retrievedAt: Date.parse(RETRIEVED),
      },
    ]);
  });

  it("drops records with an http: or missing sourceUrl, an invalid date or no company", () => {
    const result = toLayoffNotices({
      meta: { retrievedAt: RETRIEVED },
      notices: [
        { company: "Plain Http", noticeDate: "2025-07-03", sourceUrl: "http://example.gov/warn" },
        { company: "No Source", noticeDate: "2025-07-03" },
        { company: "Bad Date", noticeDate: "2025-02-30", sourceUrl: SOURCE },
        { company: "No Date", sourceUrl: SOURCE },
        { company: "  ", noticeDate: "2025-07-03", sourceUrl: SOURCE },
        "not a record",
        { company: "Kept", noticeDate: "2025-07-03", sourceUrl: SOURCE },
      ],
    });
    expect(result.map((n) => n.employer)).toEqual(["Kept"]);
  });

  it("drops records with no retrieval time anywhere", () => {
    expect(
      toLayoffNotices({ notices: [{ company: "Acme", noticeDate: "2025-07-03", sourceUrl: SOURCE }] }),
    ).toEqual([]);
  });

  it("returns [] for input of the wrong shape", () => {
    expect(toLayoffNotices(null)).toEqual([]);
    expect(toLayoffNotices([])).toEqual([]);
    expect(toLayoffNotices({ notices: "nope" })).toEqual([]);
  });
});

describe("normalizeEmployer", () => {
  const suffixes = WEIGHTS.companySuffixes;

  it("lower-cases, removes punctuation and trailing suffixes", () => {
    expect(normalizeEmployer("Acme Corp, Inc.", suffixes)).toBe("acme");
    expect(normalizeEmployer("ACME", suffixes)).toBe("acme");
    expect(normalizeEmployer("Acme Labs", suffixes)).toBe("acme labs");
    expect(normalizeEmployer("AT&T", suffixes)).toBe("att");
  });

  it("keeps the last word even when it is a suffix", () => {
    expect(normalizeEmployer("Company", suffixes)).toBe("company");
  });

  it("returns an empty string for non-strings and names with no words", () => {
    expect(normalizeEmployer(undefined, suffixes)).toBe("");
    expect(normalizeEmployer("...", suffixes)).toBe("");
  });
});

describe("matchLayoffs", () => {
  const recent = NOW - 10 * DAY;

  it('matches "Acme Corp, Inc." to a board named "ACME"', () => {
    const notices = [notice("Acme Corp, Inc.", recent)];
    expect(matchLayoffs({ companyName: "ACME" }, notices, WEIGHTS, NOW)).toEqual(notices);
  });

  it('does not match "Acme Labs" to "Acme", in either direction', () => {
    expect(matchLayoffs({ companyName: "Acme" }, [notice("Acme Labs", recent)], WEIGHTS, NOW)).toEqual(
      [],
    );
    expect(matchLayoffs({ companyName: "Acme Labs" }, [notice("Acme", recent)], WEIGHTS, NOW)).toEqual(
      [],
    );
  });

  it("returns no matches when the board has no companyName", () => {
    const notices = [notice("Acme", recent)];
    expect(matchLayoffs({}, notices, WEIGHTS, NOW)).toEqual([]);
    expect(matchLayoffs({ companyName: "" }, notices, WEIGHTS, NOW)).toEqual([]);
  });

  it("includes both window edges and excludes just outside them", () => {
    const start = NOW - WEIGHTS.layoffs.windowDays * DAY;
    const notices = [
      notice("Acme", start - 1, "https://example.gov/before"),
      notice("Acme", start, "https://example.gov/start"),
      notice("Acme", NOW, "https://example.gov/now"),
      notice("Acme", NOW + 1, "https://example.gov/future"),
    ];
    expect(
      matchLayoffs({ companyName: "Acme" }, notices, WEIGHTS, NOW).map((n) => n.sourceUrl),
    ).toEqual(["https://example.gov/start", "https://example.gov/now"]);
  });

  it("orders matches by noticeDate, then sourceUrl", () => {
    const notices = [
      notice("Acme", recent, "https://example.gov/b"),
      notice("Acme Inc", recent - DAY, "https://example.gov/z"),
      notice("Acme", recent, "https://example.gov/a"),
    ];
    expect(
      matchLayoffs({ companyName: "Acme" }, notices, WEIGHTS, NOW).map((n) => n.sourceUrl),
    ).toEqual(["https://example.gov/z", "https://example.gov/a", "https://example.gov/b"]);
  });

  it("works end to end from WARN JSON", () => {
    const notices = toLayoffNotices({
      meta: { retrievedAt: RETRIEVED },
      notices: [{ company: "Acme Corp, Inc.", noticeDate: "2026-02-01", sourceUrl: SOURCE }],
    });
    expect(matchLayoffs({ companyName: "ACME" }, notices, WEIGHTS, NOW)).toHaveLength(1);
  });
});

describe("census/data/warn_notices.json sanity", () => {
  const path = resolve(__dirname, "../../../census/data/warn_notices.json");
  it.skipIf(!existsSync(path))("parses to cited notices with https sources", () => {
    const notices = toLayoffNotices(JSON.parse(readFileSync(path, "utf8")) as unknown);
    expect(notices.length).toBeGreaterThan(0);
    for (const n of notices) {
      expect(n.sourceUrl.startsWith("https:")).toBe(true);
      expect(Number.isFinite(n.noticeDate)).toBe(true);
      expect(Number.isFinite(n.retrievedAt)).toBe(true);
    }
  });
});
