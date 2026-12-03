import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { normalizeAshby } from "../src/adapters/ashby.js";
import type { Posting } from "../src/types.js";

// Unit tests for the Ashby Normalizer (Requirements 2.4–2.6, 8.1–8.6, 9.2–9.7, 22.2), driven by
// the recorded Fixture `fixtures/ashby/openai.json`. Edge records are copies of a real Fixture
// job with one field changed. The recording has no `isListed: false` job, so that case is a
// Fixture-derived variant; such jobs are kept with `isListed: false` recorded.

type JsonObject = Record<string, unknown>;

function loadJson(relative: string): unknown {
  return JSON.parse(readFileSync(new URL(`./fixtures/${relative}`, import.meta.url), "utf8"));
}

const BODY = loadJson("ashby/openai.json") as { jobs: JsonObject[]; apiVersion: unknown };
const META = loadJson("ashby/openai.meta.json") as { sourceUrl: string; retrievedAt: string };
const SOURCE_URL = META.sourceUrl;
const RETRIEVED_AT = Date.parse(META.retrievedAt);
const FIRST_ID = "240d459b-696d-43eb-8497-fab3e56ecd9b";

function normalize(body: unknown) {
  return normalizeAshby(body, "openai", SOURCE_URL, RETRIEVED_AT);
}

function rawJob(id: string): JsonObject {
  const job = BODY.jobs.find((j) => j.id === id);
  if (job === undefined) throw new Error(`fixture job ${id} not found`);
  return structuredClone(job);
}

/** A copy of the first Fixture job with `changes` applied; `undefined` deletes the key. */
function variant(changes: JsonObject): JsonObject {
  const job = rawJob(FIRST_ID);
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) Reflect.deleteProperty(job, key);
    else job[key] = value;
  }
  return job;
}

function only(job: unknown): Posting {
  const board = normalize({ jobs: [job], apiVersion: BODY.apiVersion });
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

/** Summary components shaped like the Fixture's. */
function salary(minValue: unknown, maxValue: unknown, currencyCode: unknown = "USD"): JsonObject {
  return { compensationType: "Salary", interval: "1 YEAR", currencyCode, minValue, maxValue };
}
const EQUITY = {
  compensationType: "EquityCashValue",
  interval: "1 YEAR",
  currencyCode: "USD",
  minValue: null,
  maxValue: null,
};

function withComponents(summaryComponents: unknown): JsonObject {
  const compensation = structuredClone(rawJob(FIRST_ID).compensation) as JsonObject;
  compensation.summaryComponents = summaryComponents;
  return variant({ compensation });
}

describe("normalizeAshby on the openai Fixture", () => {
  const board = normalize(BODY);

  it("returns a Board with every Fixture job, in order, and no companyName", () => {
    expect(board.provider).toBe("ashby");
    expect(board.board).toBe("openai");
    expect(board.skippedCount).toBe(0);
    expect(board.sourceUrl).toBe(SOURCE_URL);
    expect(board.retrievedAt).toBe(RETRIEVED_AT);
    expect(board).not.toHaveProperty("companyName");
    expect(board.postings.map((p) => p.id)).toEqual(BODY.jobs.map((j) => j.id));
    for (const p of board.postings) {
      expect(p.provider).toBe("ashby");
      expect(p.board).toBe("openai");
      expect(p.sourceUrl).toBe(SOURCE_URL);
      expect(p.retrievedAt).toBe(RETRIEVED_AT);
    }
  });

  it("maps the first job field by field", () => {
    const p = byId(board.postings, FIRST_ID);
    expect(p.title).toBe("Research Engineer");
    expect(p.firstPublishedAt).toBe(Date.UTC(2025, 3, 5, 0, 3, 20, 653)); // …20.653+00:00
    expect(p.isListed).toBe(true);
    expect(p.locations).toEqual(["San Francisco"]);
    expect(p.url).toBe(`https://jobs.ashbyhq.com/openai/${FIRST_ID}`);
    // The Salary component is the second entry here; the EquityCashValue one is skipped.
    expect(p.payRange).toStrictEqual({ min: 250000, max: 445000, currency: "USD" });
    expect(Object.keys(p).sort()).toEqual(
      [
        "board",
        "descriptionText",
        "firstPublishedAt",
        "id",
        "isListed",
        "locations",
        "payRange",
        "provider",
        "retrievedAt",
        "sourceUrl",
        "title",
        "url",
      ].sort(),
    );
  });

  it("parses the +00:00 publishedAt of an old posting", () => {
    expect(byId(board.postings, "2560ed50-5535-42b8-b069-9ebc28ce7493").firstPublishedAt).toBe(
      Date.UTC(2023, 4, 25, 4, 6, 29, 356),
    );
  });

  it("takes payRange from a Salary component in first position", () => {
    expect(byId(board.postings, "0a6f6736-8743-4528-b17c-4e1f4f8ea45c").payRange).toStrictEqual({
      min: 380000,
      max: 500000,
      currency: "USD",
    });
    // Salary in the middle of three components.
    expect(byId(board.postings, "b46ffd99-f9f2-440c-ac13-448eb7911ad6").payRange).toStrictEqual({
      min: 295000,
      max: 345000,
      currency: "USD",
    });
  });

  it("leaves payRange unknown for the jobs with no compensation components", () => {
    const withoutPay = board.postings.filter((p) => p.payRange === undefined).map((p) => p.id);
    expect(withoutPay).toEqual([
      "067788c8-505b-4296-bc05-d5699cb87a1f",
      "45a0886d-a60d-4d5a-9afa-785a75042044",
      "0cbc002e-bd6e-4aa3-9dbc-ed7fe59511ea",
    ]);
    for (const id of withoutPay) expect(byId(board.postings, id)).not.toHaveProperty("payRange");
  });

  it("lists location then each secondaryLocations location", () => {
    expect(byId(board.postings, "f763c6b3-5167-4a67-b691-4c3fa2c44156").locations).toEqual([
      "San Francisco",
      "New York City",
      "Seattle",
      "Mountain View",
    ]);
    const europe = byId(board.postings, "45a0886d-a60d-4d5a-9afa-785a75042044").locations;
    expect(europe).toHaveLength(13);
    expect(europe.slice(0, 3)).toEqual(["London, UK", "Brussels - Remote", "Madrid, Spain"]);
    expect(europe.at(-1)).toBe("Paris, France");
  });

  it("records isListed and leaves updatedAt and requisitionId unknown on every job", () => {
    for (const p of board.postings) {
      expect(p.isListed).toBe(true);
      expect(p).not.toHaveProperty("updatedAt");
      expect(p).not.toHaveProperty("requisitionId");
    }
  });

  it("sets descriptionText to descriptionPlain with whitespace collapsed and case kept", () => {
    for (const p of board.postings) {
      const raw = rawJob(p.id).descriptionPlain as string;
      expect(p.descriptionText).toBe(raw.replace(/\s+/g, " ").trim());
    }
    expect(byId(board.postings, FIRST_ID).descriptionText.startsWith(
      "By applying to this role, you will be considered for Research Engineer roles across all teams at OpenAI. About the Role As a Research Engineer",
    )).toBe(true);
  });

  it("does not mutate the input body", () => {
    const body = structuredClone(BODY);
    const before = structuredClone(body);
    normalize(body);
    expect(body).toStrictEqual(before);
  });
});

describe("normalizeAshby edge records", () => {
  it("parses a publishedAt ending in Z, and a non-zero offset", () => {
    expect(only(variant({ publishedAt: "2025-04-05T00:03:20.653Z" })).firstPublishedAt).toBe(
      Date.UTC(2025, 3, 5, 0, 3, 20, 653),
    );
    expect(only(variant({ publishedAt: "2025-04-04T17:03:20.653-07:00" })).firstPublishedAt).toBe(
      Date.UTC(2025, 3, 5, 0, 3, 20, 653),
    );
  });

  it.each([
    ["no offset", "2025-04-05T00:03:20.653"],
    ["an empty string", ""],
    ["a number", 1743811400653],
    ["null", null],
    ["absent", undefined],
    ["at the epoch", "1970-01-01T00:00:00.000Z"],
  ])("leaves firstPublishedAt unknown for %s", (_label, publishedAt) => {
    expect(only(variant({ publishedAt }))).not.toHaveProperty("firstPublishedAt");
  });

  it("keeps a job with isListed: false and records it", () => {
    const board = normalize({
      jobs: [variant({ isListed: false }), rawJob("2560ed50-5535-42b8-b069-9ebc28ce7493")],
      apiVersion: BODY.apiVersion,
    });
    expect(board.skippedCount).toBe(0);
    expect(board.postings.map((p) => p.isListed)).toEqual([false, true]);
  });

  it.each([
    ["a string", "false"],
    ["null", null],
    ["absent", undefined],
  ])("leaves isListed unknown when it is %s", (_label, isListed) => {
    expect(only(variant({ isListed }))).not.toHaveProperty("isListed");
  });

  it("uses only the first Salary component, even when a later one is valid", () => {
    const p = only(withComponents([EQUITY, salary(null, null), salary(100000, 200000)]));
    expect(p).not.toHaveProperty("payRange");
  });

  it("accepts minValue equal to maxValue", () => {
    expect(only(withComponents([salary(200000, 200000, "EUR")])).payRange).toStrictEqual({
      min: 200000,
      max: 200000,
      currency: "EUR",
    });
  });

  it.each([
    ["minValue above maxValue", [salary(300000, 200000)]],
    ["minValue of 0", [salary(0, 200000)]],
    ["string amounts", [salary("100000", "200000")]],
    ["an empty currencyCode", [salary(100000, 200000, "")]],
    ["a numeric currencyCode", [salary(100000, 200000, 840)]],
    ["only non-Salary components", [EQUITY]],
    ["no components", []],
    ["summaryComponents not an array", { Salary: salary(1, 2) }],
  ])("leaves payRange unknown for %s", (_label, components) => {
    expect(only(withComponents(components))).not.toHaveProperty("payRange");
  });

  it("leaves payRange unknown when compensation is null or absent", () => {
    expect(only(variant({ compensation: null }))).not.toHaveProperty("payRange");
    expect(only(variant({ compensation: undefined }))).not.toHaveProperty("payRange");
  });

  it("de-duplicates locations and drops empty, non-string and non-object entries", () => {
    const secondary = structuredClone(
      rawJob("f763c6b3-5167-4a67-b691-4c3fa2c44156").secondaryLocations,
    ) as JsonObject[];
    const nyc = secondary[0];
    if (nyc === undefined) throw new Error("no secondary location");
    const p = only(
      variant({
        location: "San Francisco",
        secondaryLocations: [
          { ...nyc, location: "San Francisco" },
          nyc,
          null,
          "Seattle",
          { ...nyc, location: "" },
          { ...nyc, location: 5 },
          nyc,
        ],
      }),
    );
    expect(p.locations).toEqual(["San Francisco", "New York City"]);
  });

  it("handles a non-string location and a non-array secondaryLocations", () => {
    expect(only(variant({ location: 5, secondaryLocations: [] })).locations).toEqual([]);
    expect(only(variant({ secondaryLocations: { location: "Seattle" } })).locations).toEqual([
      "San Francisco",
    ]);
  });

  it("gives empty descriptionText, title and url when they are not strings", () => {
    const p = only(variant({ descriptionPlain: undefined, title: 7, jobUrl: null }));
    expect(p.descriptionText).toBe("");
    expect(p.title).toBe("");
    expect(p.url).toBe("");
  });

  it("does not strip tags from descriptionPlain, which is already plain text", () => {
    expect(only(variant({ descriptionPlain: "  a < b\n\nand &amp;  " })).descriptionText).toBe(
      "a < b and &amp;",
    );
  });

  it("stores a numeric id as its decimal string", () => {
    expect(only(variant({ id: 7 })).id).toBe("7");
  });

  it("skips and counts non-object records and records without a usable id", () => {
    const board = normalize({
      jobs: [
        null,
        FIRST_ID,
        3,
        [rawJob(FIRST_ID)],
        variant({ id: "" }),
        variant({ id: null }),
        variant({ id: undefined }),
        variant({ id: false }),
        rawJob("0cbc002e-bd6e-4aa3-9dbc-ed7fe59511ea"),
      ],
      apiVersion: BODY.apiVersion,
    });
    expect(board.skippedCount).toBe(8);
    expect(board.postings.map((p) => p.id)).toEqual(["0cbc002e-bd6e-4aa3-9dbc-ed7fe59511ea"]);
  });

  it("keeps jobs that share an id, in response order", () => {
    const board = normalize({
      jobs: [variant({ title: "first" }), variant({ title: "second" })],
      apiVersion: BODY.apiVersion,
    });
    expect(board.postings.map((p) => [p.id, p.title])).toEqual([
      [FIRST_ID, "first"],
      [FIRST_ID, "second"],
    ]);
  });

  it("gives an empty Board for a body that is not the Ashby shape", () => {
    for (const body of [null, [], "x", { jobs: null }, { jobs: {} }]) {
      const board = normalize(body);
      expect(board.postings).toEqual([]);
      expect(board.skippedCount).toBe(0);
    }
  });

  it("does not mutate edge-record input", () => {
    const body = { jobs: [withComponents([salary(1, 2)]), null], apiVersion: BODY.apiVersion };
    const before = structuredClone(body);
    normalize(body);
    expect(body).toStrictEqual(before);
  });
});
