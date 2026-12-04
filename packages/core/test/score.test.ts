// Unit tests for the Scorer (requirements.md, Requirement 21). Expected points come from the
// default Weights_Config values in Requirements 13–20; band edges use a custom config whose
// `age.maxPoints` sets `rawScore` directly.
import { describe, expect, it } from "vitest";
import { score } from "../src/score.js";
import type { Band, ExternalData, Posting } from "../src/types.js";
import type { WeightsConfig } from "../src/weights.js";
import { DAY, makeBoard, makePosting, NO_EXTERNAL, NOW, POSTING_RETRIEVED, WEIGHTS } from "./signals/helpers.js";

/** Signal_Order (Requirement 21.1). */
const SIGNAL_ORDER = ["age", "refreshed", "clones", "evergreen", "ontario", "reposted", "layoffs", "alive"];

const ARCHIVE_URL = "https://web.archive.org/web/2026/https://job-boards.greenhouse.io/acme/jobs/1001";
const WARN_URL = "https://edd.ca.gov/en/jobs_and_training/Layoff_Services_WARN";

/** A posting first published `days` Days before NOW; no other signal inputs. */
function agedPosting(days: number, overrides: Partial<Posting> = {}): Posting {
  return makePosting({ firstPublishedAt: NOW - days * DAY, ...overrides });
}

/** Default WEIGHTS with `age.maxPoints` set to `points`, so a 400-day-old posting scores `points`. */
function ageOnlyConfig(points: number): WeightsConfig {
  return { ...WEIGHTS, age: { ...WEIGHTS.age, maxPoints: points } };
}

/** Points per signal id, in the Verdict's order. */
function pointsById(signals: { id: string; points: number }[]): [string, number][] {
  return signals.map((s) => [s.id, s.points]);
}

/** A recent WARN notice for the employer (layoffs: +10). */
const LAYOFF: ExternalData["layoffs"] = [
  { employer: "Acme", noticeDate: NOW - 30 * DAY, sourceUrl: WARN_URL, retrievedAt: POSTING_RETRIEVED },
];

/** A 390-day continuous archive listing (reposted: +15). */
const HISTORY: ExternalData["history"] = {
  captures: [],
  continuousListing: { from: NOW - 400 * DAY, to: NOW - 10 * DAY, archiveUrl: ARCHIVE_URL, retrievedAt: POSTING_RETRIEVED },
};

describe("score: example verdicts in each band (Requirements 21.2, 21.4)", () => {
  it("alive: a 100-day-old posting with no other signals scores 16", () => {
    // age ramp: round(35 × (100 − 30) / 150) = round(16.33) = 16.
    const verdict = score(agedPosting(100), makeBoard(), NO_EXTERNAL, NOW);
    expect(verdict.rawScore).toBe(16);
    expect(verdict.score).toBe(16);
    expect(verdict.band).toBe("alive");
  });

  it("restless: a 180-day-old posting scores midPoints (35)", () => {
    const verdict = score(agedPosting(180), makeBoard(), NO_EXTERNAL, NOW);
    expect(pointsById(verdict.signals)).toEqual([
      ["age", 35], ["refreshed", 0], ["clones", 0], ["evergreen", 0],
      ["ontario", 0], ["reposted", 0], ["layoffs", 0], ["alive", 0],
    ]);
    expect(verdict.rawScore).toBe(35);
    expect(verdict.score).toBe(35);
    expect(verdict.band).toBe("restless");
  });

  it("haunted: a 400-day-old posting with talent-pool wording scores 40 + 15 = 55", () => {
    const posting = agedPosting(400, { descriptionText: "Join our talent community to hear about roles." });
    const verdict = score(posting, makeBoard(), NO_EXTERNAL, NOW);
    expect(pointsById(verdict.signals)).toEqual([
      ["age", 40], ["refreshed", 0], ["clones", 0], ["evergreen", 15],
      ["ontario", 0], ["reposted", 0], ["layoffs", 0], ["alive", 0],
    ]);
    expect(verdict.rawScore).toBe(55);
    expect(verdict.score).toBe(55);
    expect(verdict.band).toBe("haunted");
  });

  it("likely-ghost: age, refresh, evergreen and a long archive listing score 40 + 10 + 15 + 15 = 80", () => {
    const posting = agedPosting(400, {
      updatedAt: NOW - 2 * DAY,
      descriptionText: "Join our talent community to hear about roles.",
    });
    const verdict = score(posting, makeBoard(), { history: HISTORY }, NOW);
    expect(pointsById(verdict.signals)).toEqual([
      ["age", 40], ["refreshed", 10], ["clones", 0], ["evergreen", 15],
      ["ontario", 0], ["reposted", 15], ["layoffs", 0], ["alive", 0],
    ]);
    expect(verdict.rawScore).toBe(80);
    expect(verdict.score).toBe(80);
    expect(verdict.band).toBe("likely-ghost");
  });
});

describe("score: band edges (Requirement 21.4)", () => {
  const cases: [number, Band][] = [
    [0, "alive"],
    [24, "alive"],
    [25, "restless"],
    [49, "restless"],
    [50, "haunted"],
    [74, "haunted"],
    [75, "likely-ghost"],
    [100, "likely-ghost"],
  ];
  for (const [points, band] of cases) {
    it(`score ${String(points)} is ${band}`, () => {
      const verdict = score(agedPosting(400), makeBoard(), NO_EXTERNAL, NOW, ageOnlyConfig(points));
      expect(verdict.rawScore).toBe(points);
      expect(verdict.score).toBe(points);
      expect(verdict.band).toBe(band);
    });
  }
});

describe("score: clamping (Requirement 21.3)", () => {
  it("clamps a negative rawScore to 0 and keeps rawScore unclamped", () => {
    // A 2-day-old posting with an existing-vacancy statement and a pay range: −10 − 10 − 5.
    const posting = agedPosting(2, {
      descriptionText: "Build and run our services. This posting is for an existing vacancy.",
      payRange: { min: 100_000, max: 120_000, currency: "USD" },
    });
    const verdict = score(posting, makeBoard(), NO_EXTERNAL, NOW);
    expect(verdict.signals.find((s) => s.id === "alive")?.points).toBe(-25);
    expect(verdict.rawScore).toBe(-25);
    expect(verdict.score).toBe(0);
    expect(verdict.band).toBe("alive");
  });

  it("clamps rawScore above 100 to 100 with the default config (every positive signal fires)", () => {
    const posting = agedPosting(400, {
      requisitionId: "R-1",
      updatedAt: NOW - 2 * DAY,
      locations: ["Toronto, ON, Canada"],
      descriptionText: "Join our talent community to hear about roles.",
    });
    const copies = Array.from({ length: 9 }, (_, i) =>
      makePosting({ id: `copy-${String(i)}`, requisitionId: "R-1", title: `Copy ${String(i)}` }),
    );
    const verdict = score(posting, makeBoard(copies), { history: HISTORY, layoffs: LAYOFF }, NOW);
    expect(pointsById(verdict.signals)).toEqual([
      ["age", 40], ["refreshed", 10], ["clones", 15], ["evergreen", 15],
      ["ontario", 10], ["reposted", 15], ["layoffs", 10], ["alive", 0],
    ]);
    expect(verdict.rawScore).toBe(115);
    expect(verdict.score).toBe(100);
    expect(verdict.band).toBe("likely-ghost");
  });

  it("clamps a custom-config rawScore of 150 to 100", () => {
    const verdict = score(agedPosting(400), makeBoard(), NO_EXTERNAL, NOW, ageOnlyConfig(150));
    expect(verdict.rawScore).toBe(150);
    expect(verdict.score).toBe(100);
    expect(verdict.band).toBe("likely-ghost");
  });
});

describe("score: signals, ref and computedAt (Requirements 21.1, 21.5)", () => {
  it("lists all eight signals in Signal_Order when none fires", () => {
    // 20 Days old: under the age threshold (30) and not fresh (14).
    const verdict = score(agedPosting(20), makeBoard(), NO_EXTERNAL, NOW);
    expect(verdict.signals.map((s) => s.id)).toEqual(SIGNAL_ORDER);
    for (const s of verdict.signals) {
      expect(s.points).toBe(0);
      expect(s.evidence).toEqual([]);
    }
    expect(verdict.rawScore).toBe(0);
    expect(verdict.score).toBe(0);
  });

  it("lists all eight signals in Signal_Order when several fire", () => {
    const posting = agedPosting(400, { descriptionText: "Join our talent community." });
    const verdict = score(posting, makeBoard(), { history: HISTORY, layoffs: LAYOFF }, NOW);
    expect(verdict.signals.map((s) => s.id)).toEqual(SIGNAL_ORDER);
  });

  it("sets ref from the posting and computedAt to now", () => {
    const posting = agedPosting(100, { provider: "lever", board: "globex", id: "abc-123" });
    const verdict = score(posting, makeBoard(), NO_EXTERNAL, NOW);
    expect(verdict.ref).toEqual({ provider: "lever", board: "globex", id: "abc-123" });
    expect(verdict.computedAt).toBe(NOW);
  });
});

describe("score: default config (Requirement 21.6)", () => {
  it("gives the same Verdict without a config as with the exported WEIGHTS", () => {
    const posting = agedPosting(400, {
      updatedAt: NOW - 2 * DAY,
      locations: ["Toronto, ON"],
      descriptionText: "Join our talent community.",
      payRange: { min: 90_000, max: 110_000, currency: "CAD" },
    });
    const external: ExternalData = { history: HISTORY, layoffs: LAYOFF };
    const withDefault = score(posting, makeBoard(), external, NOW);
    expect(withDefault).toEqual(score(posting, makeBoard(), external, NOW, WEIGHTS));
    expect(withDefault.rawScore).toBe(40 + 10 + 15 + 10 + 15 + 10 - 5);
  });

  it("uses a supplied config instead of the default", () => {
    const verdict = score(agedPosting(400), makeBoard(), NO_EXTERNAL, NOW, ageOnlyConfig(7));
    expect(verdict.rawScore).toBe(7);
    expect(score(agedPosting(400), makeBoard(), NO_EXTERNAL, NOW).rawScore).toBe(40);
  });
});
