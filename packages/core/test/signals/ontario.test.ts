// Unit tests for the `ontario` Signal (Requirement 17; 12.5, 12.6, 12.8). The evidence strings
// and the ontario.ca source are copied from Requirements 17.5 and 17.6 and the Glossary phrase
// lists, not built from the Weights_Config.
import { describe, expect, it } from "vitest";
import { ontarioSignal } from "../../src/signals/ontario.js";
import {
  INVALID_SOURCES,
  NO_EXTERNAL,
  NOW,
  POSTING_RETRIEVED,
  POSTING_SOURCE,
  WEIGHTS,
  expectNone,
  makeBoard,
  makePosting,
} from "./helpers.js";

const IN_FORCE = Date.UTC(2026, 0, 1); // 2026-01-01T00:00:00Z

const MISSING_TEXT =
  "Missing disclosure required since 1 Jan 2026: no existing-vacancy statement found." +
  " Searched the title and description for: existing vacancy, existing position, existing role," +
  " is a backfill, not an existing vacancy, not for an existing vacancy, not an existing position," +
  " not an existing role, newly created position, newly created role, net new position," +
  " net new role.";
const HEADCOUNT_TEXT = "Applies to Ontario employers with 25+ employees.";
const ONTARIO_SOURCE =
  "https://www.ontario.ca/document/your-guide-employment-standards-act-0/requirements-related-publicly-advertised-job";

function run(locations: string[], overrides: Parameters<typeof makePosting>[0] = {}, now = NOW) {
  const posting = makePosting({ locations, ...overrides });
  return ontarioSignal(posting, makeBoard(), NO_EXTERNAL, now, WEIGHTS);
}

describe("ontario signal: location table (Req 17.1–17.3)", () => {
  it.each([
    "Toronto",
    "Toronto, ON",
    "Toronto, ON, Canada",
    "toronto, canada",
    "Ottawa, Ontario, Canada",
    "Mississauga",
    "Waterloo, Ontario",
    "Waterloo, ON",
    "Kitchener-Waterloo",
    "Hamilton, ON",
    "Markham",
    "Vaughan",
    "Brampton",
    "Ontario, Canada",
    "Remote - ON, Canada",
    "London, ON",
    "London ON",
    "London, Ontario",
    "Toronto, ON, CA", // ", CA" is lifted by the upper-case ON token (17.3)
  ])("%j is an Ontario_Location → 10 points", (location) => {
    expect(run([location]).points).toBe(10);
  });

  it.each([
    ["London", "bare London (17.2)"],
    ["London, UK", "London without an Ontario marker; UK marker (17.2, 17.3)"],
    ["London, United Kingdom", "United Kingdom marker"],
    ["London, England", "England marker"],
    ["Ontario, CA", "US state code CA with no ON token (17.3)"],
    ["Ontario, California", "California marker"],
    ["Ontario, California, USA", "California and USA markers"],
    ["Hamilton, New Zealand", "New Zealand marker"],
    ["Hamilton, Bermuda", "Bermuda marker"],
    ["Waterloo, IA", "US state code IA (17.3)"],
    ["Waterloo,IA", "US state code with no space"],
    ["Waterloo, Belgium", "Belgium marker"],
    ["Toronto, Canada or Remote US", "US marker excludes the whole string"],
    ["Hamilton, United States", "United States marker"],
    ["San Francisco, CA", "no Ontario marker"],
    ["Remote", "no Ontario marker"],
  ])("%j is not an Ontario_Location (%s) → 0", (location) => {
    expectNone(run([location]));
  });

  // verdict-specifics bugfix (bugfix.md 2.13–2.15): Requirement 17.3 now lists "NZ" and
  // "Waikato" after "New Zealand", so these flipped from 10 points to 0.
  it.each([
    ["Hamilton, NZ", "NZ marker"],
    ["hamilton, nz", "NZ marker, any case"],
    ["Hamilton, Waikato", "Waikato marker"],
    ["Hamilton, Waikato, New Zealand", "Waikato and New Zealand markers"],
  ])("%j is not an Ontario_Location (%s) → 0", (location) => {
    expectNone(run([location]));
  });

  it("still treats 'Hamilton, ON' and a bare 'Hamilton' as Ontario_Locations", () => {
    expect(run(["Hamilton, ON"]).points).toBe(10);
    expect(run(["Hamilton"]).points).toBe(10);
  });

  it("returns 0 for empty locations (Req 17.8)", () => {
    expectNone(run([]));
  });

  it("fires when any location is Ontario, quoting the first Ontario_Location (Req 17.5)", () => {
    const result = run(["Remote - US", "London, UK", "Toronto, ON", "Ottawa"]);
    expect(result.points).toBe(10);
    expect(result.evidence[0]?.quote).toBe("Toronto, ON");
  });

  it("quotes the location exactly as the board wrote it", () => {
    expect(run(["  TORONTO,  ON "]).evidence[0]?.quote).toBe("  TORONTO,  ON ");
  });
});

describe("ontario signal: in-force date (Req 17.4, 17.9, 12.6)", () => {
  it("fires at exactly 2026-01-01T00:00:00Z", () => {
    expect(run(["Toronto"], {}, IN_FORCE).points).toBe(10);
  });

  it("does not fire 1 ms before 2026-01-01T00:00:00Z", () => {
    expectNone(run(["Toronto"], {}, IN_FORCE - 1));
  });

  it("does not fire in 2025", () => {
    expectNone(run(["Toronto"], {}, Date.UTC(2025, 5, 1)));
  });

  it.each([NaN, Infinity, -Infinity])("does not fire when now is %s", (now) => {
    expectNone(run(["Toronto"], {}, now));
  });
});

describe("ontario signal: description and vacancy statements (Req 17.4)", () => {
  it.each(["", "   ", "<p> </p>"])("returns 0 for an empty description %j", (descriptionText) => {
    expectNone(run(["Toronto"], { descriptionText }));
  });

  it.each([
    "This posting is for an existing vacancy.",
    "This is a backfill for a departing teammate.",
    "This is not an existing vacancy.",
    "This is a newly created role.",
    "Net new position on the team.",
  ])("returns 0 when the description holds a Vacancy_Statement: %j", (descriptionText) => {
    expectNone(run(["Toronto"], { descriptionText }));
  });

  it("returns 0 when the title holds a Vacancy_Statement", () => {
    expectNone(run(["Toronto"], { title: "Engineer (existing role)" }));
  });

  it("still fires on generic 'new role' wording, which is not a Vacancy_Statement", () => {
    expect(run(["Toronto"], { descriptionText: "In this new role you will build things." }).points).toBe(10);
  });
});

describe("ontario signal: evidence (Req 17.5–17.7, 12.8)", () => {
  it("returns exactly the two evidence items from Requirements 17.5 and 17.6", () => {
    const result = run(["Toronto, ON"]);
    expect(result.id).toBe("ontario");
    expect(result.evidence).toEqual([
      { text: MISSING_TEXT, sourceUrl: POSTING_SOURCE, retrievedAt: POSTING_RETRIEVED, quote: "Toronto, ON" },
      { text: HEADCOUNT_TEXT, sourceUrl: ONTARIO_SOURCE, retrievedAt: WEIGHTS.ontario.sourceRetrievedAt },
    ]);
    expect(Number.isInteger(WEIGHTS.ontario.sourceRetrievedAt)).toBe(true);
  });

  it("uses none of the words illegal, unlawful, violates, violation, non-compliant", () => {
    for (const item of run(["Toronto"]).evidence) {
      expect(item.text).not.toMatch(/illegal|unlawful|violat|non-compliant/i);
    }
  });
});

describe("ontario signal: invalid sources (Req 12.5)", () => {
  it.each(INVALID_SOURCES)("returns 0 points for $name", (src) => {
    expectNone(run(["Toronto"], { sourceUrl: src.sourceUrl, retrievedAt: src.retrievedAt }));
  });
});
