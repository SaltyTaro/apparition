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
  return {
    text: "This posting has been open for 400 days since it was first published.",
    sourceUrl: SRC_A,
    retrievedAt: RETRIEVED,
    ...overrides,
  };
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
    // verdict-specifics: the age sentence states the days from its evidence (no date in it).
    expect(prose[1]).toBe("The board's records show this posting has been open for 400 days, adding 25 points.");
    // The clones evidence here is not a clones template, so the value-free sentence is kept.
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
    for (const leaked of ["Analyst", "ScamCo", "scamco", "greenhouse.io", "https://", "archive.org", "123", "Toronto, ON"]) {
      expect(text).not.toContain(leaked);
    }
    // verdict-specifics (bugfix.md 2.7): the ontario sentence names the Weights_Config marker
    // found in the quote, never the quote itself.
    expect(prose[2]).toBe(
      "No existing-vacancy statement was found in this posting, which lists an Ontario location (Toronto), adding 15 points.",
    );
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

// verdict-specifics bugfix (bugfix.md 2.1–2.12): each signal sentence states the measured values
// its evidence holds. Expected sentences are written out by hand.
describe("describeVerdict measured values", () => {
  function sentenceFor(signal: SignalResult): string {
    return describeVerdict(verdict("haunted", [signal], 60)).prose[1] ?? "";
  }
  const item = (text: string, quote?: string): EvidenceItem => ev(quote === undefined ? { text } : { text, quote });

  it.each<[string, SignalResult, string]>([
    [
      "age with date",
      sig("age", 40, [item("This posting has been open for 742 days since it was first published on 2024-11-12.")]),
      "The board's records show this posting has been open for 742 days (first published 12 Nov 2024), adding 40 points.",
    ],
    [
      "age without date",
      sig("age", 40, [item("This posting has been open for 526 days since it was first published.")]),
      "The board's records show this posting has been open for 526 days, adding 40 points.",
    ],
    [
      "refreshed",
      sig("refreshed", 10, [
        item(
          "The board lists an update on 2026-05-30 for a posting first published on 2025-01-03, so the recent date does not reflect how long it has been open.",
        ),
      ]),
      "The board shows an update on 30 May 2026 to a posting first published on 3 Jan 2025, adding 10 points.",
    ],
    [
      "clones",
      sig("clones", 10, [
        item("This posting is one of 6 postings on this board that share the same requisition ID, so each copy may not be a separate opening."),
      ]),
      "The board lists 6 postings, including this one, that share the same requisition ID, adding 10 points.",
    ],
    [
      "evergreen",
      sig("evergreen", 15, [
        item('The posting uses the phrase "talent community", wording often used for a pool of future candidates rather than one open role.', "Join our talent community"),
        item('The posting uses the phrase "always accepting", wording often used for a pool of future candidates rather than one open role.'),
      ]),
      'The description uses the phrases "talent community" and "always accepting", wording often used for a pool of future candidates, adding 15 points.',
    ],
    [
      "ontario",
      sig("ontario", 10, [item("Missing disclosure required since 1 Jan 2026: no existing-vacancy statement found.", "Waterloo, Ontario, Canada")]),
      "No existing-vacancy statement was found in this posting, which lists an Ontario location (Waterloo), adding 10 points.",
    ],
    [
      "reposted",
      sig("reposted", 15, [
        item("The Internet Archive captured this title on 2025-02-01 under a separate posting ID, one of 3 posting IDs seen with the same title, so the role may have been posted more than once."),
        item("The Internet Archive captured this title on 2024-08-15 under a separate posting ID, one of 3 posting IDs seen with the same title, so the role may have been posted more than once."),
        item("Internet Archive records show this posting listed from 2024-08-15 to 2026-02-01, 535 days without a break."),
      ]),
      "Internet Archive records show 3 posting IDs with this title, captured from 15 Aug 2024 to 1 Feb 2025 and this posting listed from 15 Aug 2024 to 1 Feb 2026, 535 days without a break, adding 15 points.",
    ],
    [
      "layoffs",
      sig("layoffs", 10, [
        item("A WARN layoff notice from CA dated 2026-03-01 was matched to this employer. It lists 120 affected workers."),
        item("A WARN layoff notice dated 2026-04-02 was matched to this employer."),
      ]),
      "State layoff records show a WARN layoff notice from CA dated 1 Mar 2026, listing 120 affected workers; a WARN layoff notice dated 2 Apr 2026, matched to this employer, adding 10 points.",
    ],
    [
      "layoffs with an unlisted state code",
      sig("layoffs", 10, [item("A WARN layoff notice from ZZ dated 2026-03-01 was matched to this employer.")]),
      "State layoff records show a WARN layoff notice dated 1 Mar 2026, matched to this employer, adding 10 points.",
    ],
    [
      "alive",
      sig("alive", -25, [
        item("This posting has been open for 3 days, under 14 days since it was first published."),
        item("The posting states that it is for an existing vacancy.", "existing vacancy"),
        item("The posting lists a pay range.", "100000–120000 CAD"),
      ]),
      "The records show signs of life: it has been open for only 3 days, it states that it is for an existing vacancy and it lists a pay range, lowering the score by 25 points.",
    ],
  ])("%s", (_name, signal, expected) => {
    expect(sentenceFor(signal)).toBe(expected);
  });

  it("falls back to the value-free sentence when no value can be read", () => {
    expect(sentenceFor(sig("age", 25, [item("scam scam")]))).toBe(
      "The board's records show this posting has been open for a long time, adding 25 points.",
    );
    expect(sentenceFor(sig("refreshed", 10, [item("The board lists an update on 2025-02-30 for a posting first published on 2025-01-03, so the recent date does not reflect how long it has been open.")]))).toBe(
      "The board shows a recent update to a posting that has been open for months, adding 10 points.",
    );
    expect(sentenceFor(sig("evergreen", 15, [item('The posting uses the phrase "scam", wording often used for a pool of future candidates rather than one open role.')]))).toBe(
      "The description uses talent-pool wording rather than describing a single opening, adding 15 points.",
    );
  });

  it("names only the Ontario marker when the quote holds banned words next to it", () => {
    const sentence = sentenceFor(sig("ontario", 10, [item("x", "Scam Inc — Toronto, fraud dept")]));
    expect(sentence).toBe(
      "No existing-vacancy statement was found in this posting, which lists an Ontario location (Toronto), adding 10 points.",
    );
    expect(sentence).not.toMatch(BANNED);
  });
});
