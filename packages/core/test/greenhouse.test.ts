import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { normalizeGreenhouse } from "../src/adapters/greenhouse.js";
import type { Posting } from "../src/types.js";

// Unit tests for the Greenhouse Normalizer (Requirements 2.4–2.6, 6.1–6.8, 9.2–9.7, 22.2), driven
// by the recorded Fixture `fixtures/greenhouse/airbnb.json`. Edge records are copies of a real
// Fixture job with one field changed, so no field name outside the recording is introduced
// (Requirement 10.7).

type JsonObject = Record<string, unknown>;

function loadJson(relative: string): unknown {
  return JSON.parse(readFileSync(new URL(`./fixtures/${relative}`, import.meta.url), "utf8"));
}

const BODY = loadJson("greenhouse/airbnb.json") as { jobs: JsonObject[]; meta: JsonObject };
const META = loadJson("greenhouse/airbnb.meta.json") as { sourceUrl: string; retrievedAt: string };
const SOURCE_URL = META.sourceUrl;
const RETRIEVED_AT = Date.parse(META.retrievedAt);

/** Postings whose `content` was cut at 2000 chars inside a tag (see the 6.4 note in tasks.md). */
const PARTIAL_TAG_IDS = new Set(["8357059", "8275416", "8318152", "8381734"]);

function normalize(body: unknown) {
  return normalizeGreenhouse(body, "airbnb", SOURCE_URL, RETRIEVED_AT);
}

function rawJob(id: number): JsonObject {
  const job = BODY.jobs.find((j) => j.id === id);
  if (job === undefined) throw new Error(`fixture job ${String(id)} not found`);
  return structuredClone(job);
}

/** A copy of Fixture job 8357059 with `changes` applied; a value of `undefined` deletes the key. */
function variant(changes: JsonObject): JsonObject {
  const job = rawJob(8357059);
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) Reflect.deleteProperty(job, key);
    else job[key] = value;
  }
  return job;
}

/** Normalizes a body holding just `jobs` and returns its single Posting. */
function only(job: unknown): Posting {
  const board = normalize({ jobs: [job], meta: { total: 1 } });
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

describe("normalizeGreenhouse on the airbnb Fixture", () => {
  const board = normalize(BODY);

  it("returns a Board with every Fixture job, in order, and the board-level fields", () => {
    expect(board.provider).toBe("greenhouse");
    expect(board.board).toBe("airbnb");
    expect(board.companyName).toBe("Airbnb");
    expect(board.skippedCount).toBe(0);
    expect(board.sourceUrl).toBe(SOURCE_URL);
    expect(board.retrievedAt).toBe(RETRIEVED_AT);
    expect(board.postings.map((p) => p.id)).toEqual(BODY.jobs.map((j) => String(j.id)));
    for (const p of board.postings) {
      expect(p.provider).toBe("greenhouse");
      expect(p.board).toBe("airbnb");
      expect(p.sourceUrl).toBe(SOURCE_URL);
      expect(p.retrievedAt).toBe(RETRIEVED_AT);
    }
  });

  it("maps posting 8357059 field by field, applying the -05:00 offset", () => {
    const p = byId(board.postings, "8357059");
    expect(p.requisitionId).toBe("3611913");
    expect(p.firstPublishedAt).toBe(Date.UTC(2026, 10, 6, 9, 52, 49)); // 04:52:49-05:00
    expect(p.updatedAt).toBe(Date.UTC(2026, 11, 3, 6, 52, 23)); // 01:52:23-05:00
    expect(p.locations).toEqual(["Berlin, Germany "]); // kept as written, untrimmed
    expect(p.url).toBe("https://careers.airbnb.com/positions/8357059?gh_jid=8357059");
    expect(p.title).toBe(rawJob(8357059).title);
    expect(Object.keys(p).sort()).toEqual(
      [
        "board",
        "descriptionText",
        "firstPublishedAt",
        "id",
        "locations",
        "provider",
        "requisitionId",
        "retrievedAt",
        "sourceUrl",
        "title",
        "updatedAt",
        "url",
      ].sort(),
    );
  });

  it("applies a -04:00 (daylight time) offset", () => {
    expect(byId(board.postings, "7826337").firstPublishedAt).toBe(
      Date.UTC(2026, 3, 20, 23, 45, 42), // 2026-04-20T19:45:42-04:00
    );
    expect(byId(board.postings, "6757302").firstPublishedAt).toBe(
      Date.UTC(2025, 2, 30, 23, 1, 4), // 2025-03-30T19:01:04-04:00
    );
  });

  it("sets requisitionId from internal_job_id, so the three 3590031 postings share one", () => {
    const shared = board.postings.filter((p) => p.requisitionId === "3590031").map((p) => p.id);
    expect(shared).toEqual(["8304162", "8303047", "8304183"]);
    expect(byId(board.postings, "8318152").requisitionId).toBe("3596039");
  });

  it("leaves payRange and isListed unknown on every posting", () => {
    for (const p of board.postings) {
      expect(p).not.toHaveProperty("payRange");
      expect(p).not.toHaveProperty("isListed");
    }
  });

  it("decodes, strips and collapses content into plain descriptionText", () => {
    const intro = byId(board.postings, "8304162").descriptionText;
    expect(intro.startsWith("Airbnb was born in 2007 when two hosts welcomed three guests")).toBe(
      true,
    );
    for (const p of board.postings) {
      expect(p.descriptionText.length).toBeGreaterThan(0);
      expect(p.descriptionText).toBe(p.descriptionText.trim());
      expect(p.descriptionText).not.toMatch(/\s{2}/);
      expect(p.descriptionText).not.toMatch(/&(lt|gt|quot|nbsp|#\d+);/);
      // Four Fixture postings end in a partial tag because the Fixture cut `content` at 2000
      // chars; stripHtml keeps a `<` that does not start a complete tag.
      if (!PARTIAL_TAG_IDS.has(p.id)) expect(p.descriptionText).not.toContain("<");
    }
  });

  it("does not mutate the input body", () => {
    const body = structuredClone(BODY);
    const before = structuredClone(body);
    normalize(body);
    expect(body).toStrictEqual(before);
  });
});

describe("normalizeGreenhouse edge records", () => {
  it("parses first_published and updated_at given with Z or a +HH:MM offset", () => {
    const p = only(
      variant({
        first_published: "2026-11-06T09:52:49Z",
        updated_at: "2026-12-03T12:22:23.999+05:30",
      }),
    );
    expect(p.firstPublishedAt).toBe(Date.UTC(2026, 10, 6, 9, 52, 49));
    expect(p.updatedAt).toBe(Date.UTC(2026, 11, 3, 6, 52, 23, 999));
  });

  it.each([
    ["no offset", "2026-11-06T04:52:49"],
    ["date only", "2026-11-06"],
    ["empty string", ""],
    ["invalid calendar date", "2026-02-30T04:52:49-05:00"],
    ["a number", 1762422769000],
    ["null", null],
  ])("leaves the dates unknown for %s", (_label, value) => {
    const p = only(variant({ first_published: value, updated_at: value }));
    expect(p).not.toHaveProperty("firstPublishedAt");
    expect(p).not.toHaveProperty("updatedAt");
  });

  it("leaves the dates unknown when the fields are absent", () => {
    const p = only(variant({ first_published: undefined, updated_at: undefined }));
    expect(p).not.toHaveProperty("firstPublishedAt");
    expect(p).not.toHaveProperty("updatedAt");
  });

  it("leaves a date at or before the epoch unknown (Requirement 2.4)", () => {
    const p = only(
      variant({ first_published: "1970-01-01T00:00:00Z", updated_at: "1969-12-31T19:00:00-05:00" }),
    );
    expect(p).not.toHaveProperty("firstPublishedAt");
    expect(p).not.toHaveProperty("updatedAt");
  });

  it("stores a numeric id and a string id as the same decimal string", () => {
    expect(only(variant({ id: 8357059 })).id).toBe("8357059");
    expect(only(variant({ id: "8357059" })).id).toBe("8357059");
  });

  it.each([
    ["a string internal_job_id", "3611913", "3611913"],
    ["a numeric internal_job_id", 3611913, "3611913"],
  ])("sets requisitionId from %s", (_label, value, expected) => {
    expect(only(variant({ internal_job_id: value })).requisitionId).toBe(expected);
  });

  it.each([
    ["null", null],
    ["an empty string", ""],
    ["an object", { id: 3611913 }],
    ["absent", undefined],
  ])("leaves requisitionId unknown when internal_job_id is %s", (_label, value) => {
    expect(only(variant({ internal_job_id: value }))).not.toHaveProperty("requisitionId");
  });

  it("gives empty descriptionText when content is missing or not a string", () => {
    expect(only(variant({ content: undefined })).descriptionText).toBe("");
    expect(only(variant({ content: 42 })).descriptionText).toBe("");
    expect(only(variant({ content: null })).descriptionText).toBe("");
  });

  it("decodes entities, strips tags and decodes a second time", () => {
    const content =
      "&lt;p&gt;Fish &amp;amp; Chips&lt;/p&gt;&lt;p&gt;Two\n\n  lines&lt;/p&gt;&lt;ul&gt;&lt;li&gt;A&lt;/li&gt;&lt;/ul&gt;";
    expect(only(variant({ content })).descriptionText).toBe("Fish & Chips Two lines A");
  });

  it.each([
    ["location null", null],
    ["location.name empty", { name: "" }],
    ["location.name a number", { name: 5 }],
    ["location a string", "Berlin, Germany"],
  ])("gives empty locations for %s", (_label, location) => {
    expect(only(variant({ location })).locations).toEqual([]);
  });

  it("gives empty title and url when they are not strings", () => {
    const p = only(variant({ title: undefined, absolute_url: 123 }));
    expect(p.title).toBe("");
    expect(p.url).toBe("");
  });

  it("skips and counts non-object records and records without a usable id", () => {
    const board = normalize({
      jobs: [
        null,
        "8357059",
        8357059,
        [rawJob(8357059)],
        variant({ id: "" }),
        variant({ id: null }),
        variant({ id: undefined }),
        variant({ id: true }),
        variant({ id: 8394407 }),
      ],
      meta: { total: 9 },
    });
    expect(board.skippedCount).toBe(8);
    expect(board.postings.map((p) => p.id)).toEqual(["8394407"]);
  });

  it("keeps postings that share an id, in response order", () => {
    const board = normalize({
      jobs: [
        variant({ title: "first" }),
        rawJob(8394407),
        variant({ title: "second" }),
      ],
      meta: { total: 3 },
    });
    expect(board.postings.map((p) => [p.id, p.title])).toEqual([
      ["8357059", "first"],
      ["8394407", rawJob(8394407).title],
      ["8357059", "second"],
    ]);
  });

  it("takes companyName from the first non-empty company_name, and leaves it unknown otherwise", () => {
    const named = normalize({
      jobs: [variant({ company_name: "" }), variant({ company_name: 7 }), rawJob(8394407)],
      meta: { total: 3 },
    });
    expect(named.companyName).toBe("Airbnb");

    const unnamed = normalize({ jobs: [variant({ company_name: undefined })], meta: { total: 1 } });
    expect(unnamed).not.toHaveProperty("companyName");
  });

  it("returns a Board without throwing when every field has the wrong type", () => {
    const job: JsonObject = { id: 1 };
    for (const key of Object.keys(rawJob(8357059))) {
      if (key !== "id") job[key] = [{ wrong: true }];
    }
    const p = only(job);
    expect(p).toStrictEqual({
      provider: "greenhouse",
      board: "airbnb",
      id: "1",
      title: "",
      locations: [],
      url: "",
      descriptionText: "",
      sourceUrl: SOURCE_URL,
      retrievedAt: RETRIEVED_AT,
    });
  });

  it("gives an empty Board for a body that is not the Greenhouse shape", () => {
    for (const body of [null, [], "x", { jobs: null }, { jobs: {} }]) {
      const board = normalize(body);
      expect(board.postings).toEqual([]);
      expect(board.skippedCount).toBe(0);
      expect(board).not.toHaveProperty("companyName");
    }
  });

  it("does not mutate edge-record input", () => {
    const body = { jobs: [variant({ content: "&lt;b&gt;x&lt;/b&gt;" }), null], meta: { total: 2 } };
    const before = structuredClone(body);
    normalize(body);
    expect(body).toStrictEqual(before);
  });
});
