// Unit tests for the `alive` Signal (Requirement 20.1–20.6; 12.5, 12.6, 12.8).
import { describe, expect, it } from "vitest";
import { aliveSignal } from "../../src/signals/alive.js";
import type { PayRange, Posting } from "../../src/types.js";
import {
  DAY,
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

const OLD = NOW - 100 * DAY; // not fresh
const VACANCY = "This posting is for an existing vacancy.";
const PAY: PayRange = { min: 90_000, max: 120_000, currency: "USD" };

function run(overrides: Partial<Posting>, now = NOW) {
  return aliveSignal(makePosting(overrides), makeBoard(), NO_EXTERNAL, now, WEIGHTS);
}

describe("alive signal: fresh postings (Req 20.1, 20.6)", () => {
  it.each([
    ["0 days", 0, -10],
    ["13 days", 13 * DAY, -10],
    ["14 days − 1 ms", 14 * DAY - 1, -10],
    ["exactly 14 days", 14 * DAY, 0],
    ["30 days", 30 * DAY, 0],
  ])("age %s → %s points", (_label, ago, points) => {
    expect(run({ firstPublishedAt: NOW - ago }).points).toBe(points);
  });

  it("treats a future firstPublishedAt as age 0: −10", () => {
    expect(run({ firstPublishedAt: NOW + 50 * DAY }).points).toBe(-10);
  });

  it("skips the fresh subtraction when firstPublishedAt is unknown", () => {
    expectNone(run({}));
  });

  it.each([NaN, Infinity, -Infinity])("skips only the fresh subtraction when now is %s (Req 12.6)", (now) => {
    const result = run({ firstPublishedAt: NOW - DAY, descriptionText: VACANCY, payRange: PAY }, now);
    expect(result.points).toBe(-15);
    expect(result.evidence).toHaveLength(2);
  });
});

describe("alive signal: existing-vacancy statements (Req 20.2)", () => {
  it.each([
    "This posting is for an existing vacancy.",
    "We are hiring for an existing position.",
    "This is an existing role on the team.",
    "This role is a backfill.",
  ])("subtracts 10 for %j", (descriptionText) => {
    expect(run({ firstPublishedAt: OLD, descriptionText }).points).toBe(-10);
  });

  it("subtracts 10 for a statement in the title", () => {
    expect(run({ firstPublishedAt: OLD, title: "Engineer (existing role)" }).points).toBe(-10);
  });

  it("subtracts 10 only once for several statements", () => {
    const result = run({
      firstPublishedAt: OLD,
      title: "Existing position: Engineer",
      descriptionText: "An existing vacancy. It is a backfill. Existing role.",
    });
    expect(result.points).toBe(-10);
    expect(result.evidence).toHaveLength(1);
  });

  it.each(["This is not an existing vacancy.", "This is not for an existing vacancy.", "Net new role."])(
    "does not subtract for the negative statement %j",
    (descriptionText) => {
      expectNone(run({ firstPublishedAt: OLD, descriptionText }));
    },
  );

  it("subtracts when an affirmative statement sits outside a negative one", () => {
    const descriptionText = "This is not an existing role. It replaces an existing vacancy.";
    expect(run({ firstPublishedAt: OLD, descriptionText }).points).toBe(-10);
  });
});

describe("alive signal: pay ranges (Req 20.3)", () => {
  it("subtracts 5 for a valid pay range", () => {
    expect(run({ firstPublishedAt: OLD, payRange: PAY }).points).toBe(-5);
    expect(run({ firstPublishedAt: OLD, payRange: { min: 50, max: 50, currency: "CAD" } }).points).toBe(-5);
  });

  it.each([
    ["min 0", { min: 0, max: 10, currency: "USD" }],
    ["negative min", { min: -1, max: 10, currency: "USD" }],
    ["min > max", { min: 20, max: 10, currency: "USD" }],
    ["empty currency", { min: 1, max: 10, currency: "" }],
    ["NaN max", { min: 1, max: NaN, currency: "USD" }],
    ["Infinity max", { min: 1, max: Infinity, currency: "USD" }],
  ])("does not subtract for an invalid pay range (%s)", (_label, payRange: PayRange) => {
    expectNone(run({ firstPublishedAt: OLD, payRange }));
  });
});

describe("alive signal: combinations and evidence (Req 20.4, 20.5, 12.8)", () => {
  it("sums all three to −25 with items in criterion order, each citing the Posting", () => {
    const result = run({ firstPublishedAt: NOW - 2 * DAY, descriptionText: VACANCY, payRange: PAY });
    expect(result.id).toBe("alive");
    expect(result.points).toBe(-25);
    expect(result.evidence).toHaveLength(3);
    for (const item of result.evidence) {
      expect(item.sourceUrl).toBe(POSTING_SOURCE);
      expect(item.retrievedAt).toBe(POSTING_RETRIEVED);
    }
    const [fresh, vacancy, pay] = result.evidence;
    expect(fresh?.text).toMatch(/2 days/);
    expect(vacancy?.quote).toBe("existing vacancy");
    expect(pay?.quote).toContain("USD");
  });

  it.each([
    ["fresh + vacancy", { firstPublishedAt: NOW - DAY, descriptionText: VACANCY }, -20, 2],
    ["fresh + pay", { firstPublishedAt: NOW - DAY, payRange: PAY }, -15, 2],
    ["vacancy + pay", { firstPublishedAt: OLD, descriptionText: VACANCY, payRange: PAY }, -15, 2],
    ["unknown age + vacancy + pay", { descriptionText: VACANCY, payRange: PAY }, -15, 2],
    ["nothing", { firstPublishedAt: OLD }, 0, 0],
  ])("%s → %s points, %s items", (_label, overrides: Partial<Posting>, points, items) => {
    const result = run(overrides);
    expect(result.points).toBe(points);
    expect(result.evidence).toHaveLength(items);
  });

  it("orders vacancy before pay when the fresh subtraction does not apply", () => {
    const result = run({ firstPublishedAt: OLD, descriptionText: VACANCY, payRange: PAY });
    expect(result.evidence[0]?.quote).toBe("existing vacancy");
    expect(result.evidence[1]?.quote).toContain("USD");
  });
});

describe("alive signal: invalid sources (Req 12.5)", () => {
  it.each(INVALID_SOURCES)("returns 0 points for $name", (src) => {
    expectNone(
      run({
        firstPublishedAt: NOW - DAY,
        descriptionText: VACANCY,
        payRange: PAY,
        sourceUrl: src.sourceUrl,
        retrievedAt: src.retrievedAt,
      }),
    );
  });
});
