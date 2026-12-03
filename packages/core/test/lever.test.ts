import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { normalizeLever } from "../src/adapters/lever.js";
import type { Posting } from "../src/types.js";

// Unit tests for the Lever Normalizer (Requirements 2.4–2.6, 7.1–7.6, 9.2–9.7, 22.2), driven by
// the recorded Fixture `fixtures/lever/palantir.json`. Edge records are copies of a real Fixture
// posting with one field changed. The recording has no `salaryRange`, so the pay-range cases add
// one with the field names from the Lever contract in `ats-adapters.md`.

type JsonObject = Record<string, unknown>;

function loadJson(relative: string): unknown {
  return JSON.parse(readFileSync(new URL(`./fixtures/${relative}`, import.meta.url), "utf8"));
}

const BODY = loadJson("lever/palantir.json") as JsonObject[];
const META = loadJson("lever/palantir.meta.json") as { sourceUrl: string; retrievedAt: string };
const SOURCE_URL = META.sourceUrl;
const RETRIEVED_AT = Date.parse(META.retrievedAt);
const FIRST_ID = "ac978161-6f46-4f6b-ad9e-a258e642751c";

function normalize(body: unknown) {
  return normalizeLever(body, "palantir", SOURCE_URL, RETRIEVED_AT);
}

function rawPosting(id: string): JsonObject {
  const posting = BODY.find((p) => p.id === id);
  if (posting === undefined) throw new Error(`fixture posting ${id} not found`);
  return structuredClone(posting);
}

/** A copy of the first Fixture posting with `changes` applied; `undefined` deletes the key. */
function variant(changes: JsonObject): JsonObject {
  const posting = rawPosting(FIRST_ID);
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) Reflect.deleteProperty(posting, key);
    else posting[key] = value;
  }
  return posting;
}

function only(record: unknown): Posting {
  const board = normalize([record]);
  expect(board.skippedCount).toBe(0);
  expect(board.postings).toHaveLength(1);
  const posting = board.postings[0];
  if (posting === undefined) throw new Error("no posting");
  return posting;
}

function byId(postings: Posting[], id: string): Posting {
  const posting = postings.find((p) => p.id === id);
  if (posting === undefined) throw new Error(`posting ${id} not found`);
  return posting;
}

/** Whitespace collapse as in Normalized_Text, keeping letter case. */
function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

describe("normalizeLever on the palantir Fixture", () => {
  const board = normalize(BODY);

  it("returns a Board with every Fixture posting, in order, and no companyName", () => {
    expect(board.provider).toBe("lever");
    expect(board.board).toBe("palantir");
    expect(board.skippedCount).toBe(0);
    expect(board.sourceUrl).toBe(SOURCE_URL);
    expect(board.retrievedAt).toBe(RETRIEVED_AT);
    expect(board).not.toHaveProperty("companyName");
    expect(board.postings.map((p) => p.id)).toEqual(BODY.map((p) => p.id));
    for (const p of board.postings) {
      expect(p.provider).toBe("lever");
      expect(p.board).toBe("palantir");
      expect(p.sourceUrl).toBe(SOURCE_URL);
      expect(p.retrievedAt).toBe(RETRIEVED_AT);
    }
  });

  it("maps the first posting field by field", () => {
    const p = byId(board.postings, FIRST_ID);
    expect(p.title).toBe("Administrative Business Partner");
    expect(p.firstPublishedAt).toBe(1711403416463);
    expect(p.locations).toEqual(["London, United Kingdom"]);
    expect(p.url).toBe(`https://jobs.lever.co/palantir/${FIRST_ID}`);
    expect(Object.keys(p).sort()).toEqual(
      [
        "board",
        "descriptionText",
        "firstPublishedAt",
        "id",
        "locations",
        "provider",
        "retrievedAt",
        "sourceUrl",
        "title",
        "url",
      ].sort(),
    );
  });

  it("uses createdAt as-is for old and recent postings", () => {
    expect(byId(board.postings, "44129013-01e0-4699-8fc1-7a189bb37b63").firstPublishedAt).toBe(
      1548784293349,
    );
    expect(byId(board.postings, "45e4617d-d658-4b30-8dc9-378ca84a027a").firstPublishedAt).toBe(
      1793824715114,
    );
  });

  it("leaves updatedAt, requisitionId, isListed and payRange unknown on every posting", () => {
    for (const p of board.postings) {
      expect(p).not.toHaveProperty("updatedAt");
      expect(p).not.toHaveProperty("requisitionId");
      expect(p).not.toHaveProperty("isListed");
      expect(p).not.toHaveProperty("payRange");
    }
  });

  it("builds descriptionText from descriptionPlain, lists and additionalPlain, in order", () => {
    const raw = rawPosting(FIRST_ID);
    const text = byId(board.postings, FIRST_ID).descriptionText;
    expect(text.startsWith(collapse(raw.descriptionPlain as string))).toBe(true);
    expect(text.endsWith(collapse(raw.additionalPlain as string))).toBe(true);
    expect(text.startsWith("A World-Changing Company Palantir builds")).toBe(true);
    const value = text.indexOf("What We Value");
    const require = text.indexOf("What We Require");
    expect(value).toBeGreaterThan(0);
    expect(require).toBeGreaterThan(value);
    expect(text).toContain(
      "What We Value Ability to adjust quickly, anticipate needs, and implement autonomously",
    );
    for (const p of board.postings) {
      expect(p.descriptionText).not.toMatch(/<\/?li>/);
      expect(p.descriptionText).not.toMatch(/\s{2}/);
      expect(p.descriptionText).toBe(p.descriptionText.trim());
    }
  });

  it("does not mutate the input body", () => {
    const body = structuredClone(BODY);
    const before = structuredClone(body);
    normalize(body);
    expect(body).toStrictEqual(before);
  });
});

describe("normalizeLever edge records", () => {
  it("stores a numeric id as its decimal string", () => {
    expect(only(variant({ id: 42 })).id).toBe("42");
  });

  it.each([
    ["0", 0],
    ["negative", -1711403416463],
    ["fractional", 1711403416463.5],
    ["a numeric string", "1711403416463"],
    ["an ISO string", "2024-03-25T21:50:16.463Z"],
    ["null", null],
    ["absent", undefined],
  ])("leaves firstPublishedAt unknown when createdAt is %s", (_label, createdAt) => {
    expect(only(variant({ createdAt }))).not.toHaveProperty("firstPublishedAt");
  });

  it("sets payRange from a valid salaryRange (Fixture-derived variant)", () => {
    const p = only(
      variant({
        salaryRange: { currency: "USD", interval: "per-year-salary", min: 120000, max: 180000 },
      }),
    );
    expect(p.payRange).toStrictEqual({ min: 120000, max: 180000, currency: "USD" });
  });

  it("accepts min equal to max", () => {
    const p = only(variant({ salaryRange: { currency: "GBP", min: 50000, max: 50000 } }));
    expect(p.payRange).toStrictEqual({ min: 50000, max: 50000, currency: "GBP" });
  });

  it.each([
    ["min above max", { currency: "USD", min: 180000, max: 120000 }],
    ["min of 0", { currency: "USD", min: 0, max: 120000 }],
    ["a negative min", { currency: "USD", min: -1, max: 120000 }],
    ["string amounts", { currency: "USD", min: "120000", max: "180000" }],
    ["null amounts", { currency: "USD", min: null, max: null }],
    ["an empty currency", { currency: "", min: 120000, max: 180000 }],
    ["no currency", { min: 120000, max: 180000 }],
    ["a non-object", "120000-180000 USD"],
    ["null", null],
  ])("leaves payRange unknown for %s", (_label, salaryRange) => {
    expect(only(variant({ salaryRange }))).not.toHaveProperty("payRange");
  });

  it("does not alias the raw salaryRange object", () => {
    const record = variant({ salaryRange: { currency: "USD", min: 1, max: 2 } });
    const p = only(record);
    expect(p.payRange).not.toBe(record.salaryRange);
  });

  it("takes non-empty allLocations entries, de-duplicated in first-seen order", () => {
    const categories = {
      commitment: "Full-time",
      location: "Ignored",
      team: "Dev",
      allLocations: ["London, United Kingdom", "", 5, "New York, NY", "London, United Kingdom"],
    };
    expect(only(variant({ categories })).locations).toEqual([
      "London, United Kingdom",
      "New York, NY",
    ]);
  });

  it.each([
    ["allLocations is empty", []],
    ["allLocations has only empty or non-string entries", ["", null]],
    ["allLocations is not an array", "London"],
  ])("falls back to categories.location when %s", (_label, allLocations) => {
    const categories = { location: "Seattle, WA", team: "Dev", allLocations };
    expect(only(variant({ categories })).locations).toEqual(["Seattle, WA"]);
  });

  it.each([
    ["categories null", null],
    ["categories a string", "London"],
    ["no usable location", { location: "", allLocations: [] }],
    ["a numeric location", { location: 7 }],
  ])("gives empty locations for %s", (_label, categories) => {
    expect(only(variant({ categories })).locations).toEqual([]);
  });

  it("skips description parts that are not strings and list entries that are not objects", () => {
    const p = only(
      variant({
        descriptionPlain: 5,
        lists: [null, "loose", { text: 9, content: "<li>Item &lt;b&gt; one</li>" }, { text: "H" }],
        additionalPlain: undefined,
      }),
    );
    // Tags are stripped before entities are decoded, so the escaped `<b>` stays as text.
    expect(p.descriptionText).toBe("Item <b> one H");
  });

  it("gives empty descriptionText, title and url when every source is missing", () => {
    const p = only(
      variant({
        descriptionPlain: undefined,
        lists: undefined,
        additionalPlain: undefined,
        text: undefined,
        hostedUrl: null,
      }),
    );
    expect(p.descriptionText).toBe("");
    expect(p.title).toBe("");
    expect(p.url).toBe("");
  });

  it("ignores a lists value that is not an array", () => {
    const p = only(
      variant({ descriptionPlain: "Intro", lists: { text: "x" }, additionalPlain: "Outro" }),
    );
    expect(p.descriptionText).toBe("Intro Outro");
  });

  it("skips and counts non-object records and records without a usable id", () => {
    const board = normalize([
      null,
      FIRST_ID,
      42,
      [rawPosting(FIRST_ID)],
      variant({ id: "" }),
      variant({ id: null }),
      variant({ id: undefined }),
      variant({ id: { uuid: FIRST_ID } }),
      rawPosting("c9426c38-9c6f-44bc-acad-bb2e6ed315f6"),
    ]);
    expect(board.skippedCount).toBe(8);
    expect(board.postings.map((p) => p.id)).toEqual(["c9426c38-9c6f-44bc-acad-bb2e6ed315f6"]);
  });

  it("keeps postings that share an id, in response order", () => {
    const board = normalize([variant({ text: "first" }), variant({ text: "second" })]);
    expect(board.postings.map((p) => [p.id, p.title])).toEqual([
      [FIRST_ID, "first"],
      [FIRST_ID, "second"],
    ]);
  });

  it("gives an empty Board for a body that is not an array", () => {
    for (const body of [null, {}, "x", { postings: [] }]) {
      const board = normalize(body);
      expect(board.postings).toEqual([]);
      expect(board.skippedCount).toBe(0);
    }
  });

  it("does not mutate edge-record input", () => {
    const body = [variant({ salaryRange: { currency: "USD", min: 1, max: 2 } }), null];
    const before = structuredClone(body);
    normalize(body);
    expect(body).toStrictEqual(before);
  });
});
