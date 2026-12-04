// Unit tests for the Describer (requirements.md, Requirement 25). The fixed sentences and band
// display names are copied from the glossary (Coverage_Statement, Next_Step_Sentence, Band) and
// from Requirement 25.6, not read from src/, so a drift in the source fails here.
import { describe, expect, it } from "vitest";
import { describeVerdict } from "../src/describe.js";
import type { Band, EvidenceItem, SignalResult, Verdict } from "../src/types.js";

const COVERAGE =
  "Apparition covers most startups and tech companies that use Greenhouse, Lever or Ashby, and can't read other job boards yet.";
const NEXT_STEP =
  "Next step: ask the recruiter whether this role is an existing vacancy and when they expect to make a hire.";
const NO_SIGNALS = "No signals were found in the available records.";

const BAND_NAMES: Record<Band, string> = {
  alive: "Alive",
  restless: "Restless",
  haunted: "Haunted",
  "likely-ghost": "Likely ghost",
};

const BAND_SCORES: Record<Band, number> = { alive: 10, restless: 30, haunted: 60, "likely-ghost": 90 };

/** Banned_Terms from the glossary. */
const BANNED =
  /\b(fake|scam|fraud|illegal|unlawful|violat|non-compliant|trick)|\b(liar|lying|lie|lies)\b|too good to be true/i;

const RETRIEVED = Date.UTC(2026, 0, 15, 12, 30, 45, 123);
const SRC_A = "https://boards-api.greenhouse.io/v1/boards/scamco/jobs/123";
const SRC_B = "https://web.archive.org/web/2025/https://job-boards.greenhouse.io/scamco/jobs/123";

function ev(overrides: Partial<EvidenceItem> = {}): EvidenceItem {
  return { text: "This posting has been open for 400 days.", sourceUrl: SRC_A, retrievedAt: RETRIEVED, ...overrides };
}

function sig(id: string, points: number, evidence: EvidenceItem[] = points === 0 ? [] : [ev()]): SignalResult {
  return { id, label: `Label ${id}`, points, evidence };
}

function verdict(band: Band, signals: SignalResult[], scoreValue = BAND_SCORES[band]): Verdict {
  return {
    ref: { provider: "greenhouse", board: "scamco", id: "123" },
    rawScore: scoreValue,
    score: scoreValue,
    band,
    signals,
    computedAt: RETRIEVED,
  };
}

describe("describeVerdict prose", () => {
  for (const band of Object.keys(BAND_NAMES) as Band[]) {
    it(`opens with the score and display name for ${band}, ends with the Coverage_Statement`, () => {
      const { prose } = describeVerdict(verdict(band, [sig("age", 25), sig("refreshed", 0)]));
      const opening = prose[0] ?? "";
      expect(opening).toContain(`${BAND_SCORES[band]} out of 100`);
      expect(opening).toContain(`${BAND_NAMES[band]} band`);
      expect(prose.filter((s) => s === COVERAGE)).toHaveLength(1);
      expect(prose.at(-1)).toBe(COVERAGE);
      const wantsNextStep = band === "haunted" || band === "likely-ghost";
      expect(prose.includes(NEXT_STEP)).toBe(wantsNextStep);
      for (const sentence of prose) expect(sentence).not.toMatch(BANNED);
    });
  }

  it("has one sentence per nonzero signal, in signals order, skipping zero-point signals", () => {
    const signals = [sig("age", 25), sig("refreshed", 0), sig("clones", 10), sig("alive", -15)];
    const { prose } = describeVerdict(verdict("restless", signals, 30));
    // opening, age, clones, alive, coverage
    expect(prose).toHaveLength(5);
    expect(prose[1]).toMatch(/open for a long time, adding 25 points\.$/);
    expect(prose[2]).toMatch(/requisition ID or wording, adding 10 points\.$/);
    expect(prose[3]).toMatch(/lowering the score by 15 points\.$/);
    expect(prose).not.toContain(NO_SIGNALS);
    expect(prose).not.toContain(NEXT_STEP);
  });

  it("uses '1 point' in the singular", () => {
    const { prose } = describeVerdict(verdict("alive", [sig("evergreen", 1)], 1));
    expect(prose[1]).toMatch(/adding 1 point\.$/);
  });

  it("says no signals were found when every signal has zero points", () => {
    const { prose } = describeVerdict(verdict("alive", [sig("age", 0), sig("clones", 0)], 0));
    expect(prose).toEqual([
      "This posting scores 0 out of 100, which puts it in the Alive band, based on the signals in the cited evidence.",
      NO_SIGNALS,
      COVERAGE,
    ]);
  });

  it("says no signals were found for an empty signals array, with the next step for haunted", () => {
    const { prose } = describeVerdict(verdict("haunted", [], 60));
    expect(prose.slice(1)).toEqual([NO_SIGNALS, NEXT_STEP, COVERAGE]);
  });

  it("describes ids outside Signal_Order with a generic, points-only template", () => {
    const signals = [sig("Fraud Analyst", 12), sig("constructor", -3), sig("lying-detector", 7)];
    const { prose } = describeVerdict(verdict("alive", signals, 16));
    expect(prose.slice(1, 4)).toEqual([
      "Another signal in the evidence adds 12 points.",
      "Another signal in the evidence lowers the score by 3 points.",
      "Another signal in the evidence adds 7 points.",
    ]);
  });

  it("keeps titles, quotes, labels, locations, board tokens, company names and URLs out of prose", () => {
    const quoted = ev({
      text: "Fraud Analyst in Toronto, posted by ScamCo Inc. — this is fake",
      quote: "Fraud Analyst — Toronto, ON. Join ScamCo Inc! Too good to be true pay.",
    });
    const signals = [
      { id: "age", label: "Fraud Analyst (Toronto)", points: 25, evidence: [quoted] },
      { id: "ontario", label: "Lying about vacancy", points: 15, evidence: [quoted, ev({ sourceUrl: SRC_B })] },
      { id: "unknown-signal", label: "scam check", points: 5, evidence: [quoted] },
    ];
    const { prose } = describeVerdict(verdict("haunted", signals, 60));
    const text = prose.join(" ");
    expect(text).not.toMatch(BANNED);
    for (const leaked of ["Analyst", "Toronto", "ScamCo", "scamco", "greenhouse.io", "https://", "archive.org", "123"]) {
      expect(text).not.toContain(leaked);
    }
    expect(text).toMatch(/signals/);
    expect(text).toMatch(/evidence/);
    expect(prose).toContain(NEXT_STEP);
  });

  it("does not throw on non-finite numbers and an unknown band", () => {
    const odd = {
      ...verdict("haunted", [sig("age", Number.POSITIVE_INFINITY), sig("clones", Number.NaN)]),
      score: Number.NaN,
      band: "lying" as Band,
    };
    const { prose } = describeVerdict(odd);
    expect(prose[0]).toBe(
      "This posting has a score that could not be read, and its band could not be read, based on the signals in the cited evidence.",
    );
    expect(prose[1]).toMatch(/with a point value that could not be read\.$/);
    expect(prose).not.toContain(NEXT_STEP);
    expect(prose.at(-1)).toBe(COVERAGE);
    expect(prose.join(" ")).not.toMatch(BANNED);
  });
});

describe("describeVerdict citations", () => {
  it("cites each distinct Valid_Source URL once, in first-seen order, with the first-seen time", () => {
    const later = RETRIEVED + 86_400_000;
    const signals = [
      sig("age", 25, [ev(), ev({ retrievedAt: later })]),
      sig("refreshed", 0, [ev({ sourceUrl: SRC_B, retrievedAt: later })]),
      sig("reposted", 20, [ev({ sourceUrl: SRC_B }), ev({ retrievedAt: later })]),
    ];
    expect(describeVerdict(verdict("haunted", signals, 60)).citations).toEqual([
      { url: SRC_A, retrievedAtIso: "2026-01-15T12:30:45.123Z" },
      { url: SRC_B, retrievedAtIso: "2026-01-16T12:30:45.123Z" },
    ]);
  });

  it("formats times as ISO 8601 UTC ending in Z, truncating fractional ms", () => {
    const signals = [
      sig("age", 25, [ev({ retrievedAt: 0 })]),
      sig("clones", 10, [ev({ sourceUrl: SRC_B, retrievedAt: RETRIEVED + 0.9 })]),
    ];
    const { citations } = describeVerdict(verdict("restless", signals, 35));
    expect(citations.map((c) => c.retrievedAtIso)).toEqual(["1970-01-01T00:00:00.000Z", "2026-01-15T12:30:45.123Z"]);
    for (const c of citations) expect(c.retrievedAtIso).toMatch(/Z$/);
  });

  it("excludes invalid sources, and an invalid first item does not block a later valid one", () => {
    const signals = [
      sig("age", 25, [
        ev({ sourceUrl: "http://boards-api.greenhouse.io/v1/boards/x/jobs/1" }),
        ev({ sourceUrl: "not a url" }),
        ev({ sourceUrl: "" }),
        ev({ retrievedAt: Number.NaN }),
        ev({ retrievedAt: Number.POSITIVE_INFINITY }),
      ]),
      sig("clones", 10, [ev()]),
    ];
    expect(describeVerdict(verdict("restless", signals, 35)).citations).toEqual([
      { url: SRC_A, retrievedAtIso: "2026-01-15T12:30:45.123Z" },
    ]);
  });

  it("returns no citations when there is no evidence", () => {
    expect(describeVerdict(verdict("alive", [sig("age", 0)], 0)).citations).toEqual([]);
  });

  it("does not modify the Verdict", () => {
    const v = verdict("haunted", [sig("age", 25), sig("clones", 10, [ev({ sourceUrl: SRC_B })])], 60);
    const before = structuredClone(v);
    describeVerdict(v);
    expect(v).toEqual(before);
  });
});
