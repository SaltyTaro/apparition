// Unit tests for the `evergreen` Signal (Requirement 16; 12.5, 12.8). The phrase list is copied
// from Requirement 16.2, not read from the Weights_Config.
import { describe, expect, it } from "vitest";
import { evergreenSignal } from "../../src/signals/evergreen.js";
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

/** Requirement 16.2, in order. */
const PHRASES = [
  "talent community",
  "talent pipeline",
  "candidate pipeline",
  "future opportunities",
  "future opening",
  "general application",
  "always accepting",
  "no current opening",
  "no current openings",
];

function run(title: string, descriptionText: string) {
  const posting = makePosting({ title, descriptionText });
  return evergreenSignal(posting, makeBoard(), NO_EXTERNAL, NOW, WEIGHTS);
}

describe("evergreen signal: each phrase (Req 16.1, 16.2, 16.3)", () => {
  it.each(PHRASES)("matches %j in the description: 15 points, one item", (phrase) => {
    const result = run("Software Engineer", `Hello. We have ${phrase}. Apply below.`);
    expect(result.id).toBe("evergreen");
    expect(result.points).toBe(15);
    expect(result.evidence).toHaveLength(1);
    const [item] = result.evidence;
    expect(item?.text).toContain(phrase);
    expect(item?.quote).toContain(phrase);
    expect(item?.sourceUrl).toBe(POSTING_SOURCE);
    expect(item?.retrievedAt).toBe(POSTING_RETRIEVED);
  });

  it.each(PHRASES)("matches %j in the title", (phrase) => {
    expect(run(`Join our ${phrase}`, "Nothing else here.").points).toBe(15);
  });

  it("matches case-insensitively, across whitespace runs and HTML", () => {
    const result = run("Engineer", "Join our <b>Talent</b>\n\n   COMMUNITY today");
    expect(result.points).toBe(15);
    expect(result.evidence[0]?.quote).toBe("join our talent community today");
  });
});

describe("evergreen signal: non-matches (Req 16.1, Phrase_Match)", () => {
  it.each([
    ["data pipeline", "You will own our data pipeline and its tests."],
    ["bare pipeline", "Grow the sales pipeline."],
    ["letter after the phrase", "Join our talent communityhub."],
    ["letter before the phrase", "See xtalent community."],
    ["plural not in the list", "Join our talent communities."],
    ["phrase split by a word", "Join our talent and community team."],
  ])("%s → 0 points", (_label, text) => {
    expectNone(run("Data Engineer", text));
  });

  it("does not read 'no current openings' as 'no current opening'", () => {
    const result = run("Engineer", "There are no current openings right now.");
    expect(result.points).toBe(15);
    expect(result.evidence).toHaveLength(1);
    expect(result.evidence[0]?.text).toContain('"no current openings"');
  });

  it("does not read 'no current opening.' as 'no current openings'", () => {
    const result = run("Engineer", "There is no current opening.");
    expect(result.evidence).toHaveLength(1);
    expect(result.evidence[0]?.text).toContain('"no current opening"');
  });
});

describe("evergreen signal: several phrases (Req 16.3, 16.4)", () => {
  it("caps at 15 points with one item per phrase in Weights_Config order", () => {
    // Text order is the reverse of the config order.
    const result = run(
      "Engineer",
      "Always accepting applications. Future opportunities ahead. Join our talent community.",
    );
    expect(result.points).toBe(15);
    expect(result.evidence.map((e) => e.text.match(/"([^"]+)"/)?.[1])).toEqual([
      "talent community",
      "future opportunities",
      "always accepting",
    ]);
  });

  it("matches every phrase at once and still gives 15 points", () => {
    const result = run("Engineer", PHRASES.join(" / "));
    expect(result.points).toBe(15);
    // "no current opening" is followed by " /", "no current openings" by the end of text.
    expect(result.evidence).toHaveLength(PHRASES.length);
  });

  it("gives one item for a phrase found more than once", () => {
    const result = run("Talent community", "Our talent community. Talent community again.");
    expect(result.evidence).toHaveLength(1);
  });
});

describe("evergreen signal: quote window (Req 16.3)", () => {
  it("quotes 60 characters either side of the first occurrence", () => {
    const before = "a".repeat(80) + " ";
    const after = " " + "b".repeat(80);
    const result = run("Engineer", `${before}talent pipeline${after}`);
    const quote = result.evidence[0]?.quote;
    expect(quote).toBe(`${"a".repeat(59)} talent pipeline ${"b".repeat(59)}`);
    expect(quote).toHaveLength(60 + "talent pipeline".length + 60);
  });

  it("quotes up to the text edges when the phrase is near them", () => {
    expect(run("Engineer", "talent pipeline here").evidence[0]?.quote).toBe("talent pipeline here");
  });

  it("searches the title before the description", () => {
    const result = run("General application", "Send a general application to us.");
    expect(result.evidence).toHaveLength(1);
    expect(result.evidence[0]?.quote).toBe("general application");
  });

  it("falls back to the description when the title has no match", () => {
    const result = run("Engineer", "Send a general application to us.");
    expect(result.evidence[0]?.quote).toBe("send a general application to us.");
  });
});

describe("evergreen signal: empty text and invalid sources (Req 16.5, 12.5)", () => {
  it("returns 0 when the title and description are both empty", () => {
    expectNone(run("", ""));
    expectNone(run("  ", "<p> </p>"));
  });

  it.each(INVALID_SOURCES)("returns 0 points for $name", (src) => {
    const posting = makePosting({
      descriptionText: "Join our talent community.",
      sourceUrl: src.sourceUrl,
      retrievedAt: src.retrievedAt,
    });
    expectNone(evergreenSignal(posting, makeBoard(), NO_EXTERNAL, NOW, WEIGHTS));
  });
});
