import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Requirement 10: conformance of the recorded provider fixtures and their `*.meta.json` sidecars.
// "Old" is computed from the raw provider date field relative to the sidecar's `retrievedAt`, so
// this test does not depend on the normalizers.

const DAY = 86_400_000;
const OLD_AFTER_DAYS = 365;
const MAX_STRING = 2000;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

interface FixtureSpec {
  name: string;
  file: string;
  sourceUrl: string;
  /** The array of raw postings in the parsed response. */
  postings: (body: Json) => Json[];
  /** The raw first-published field of one posting, as epoch ms (NaN when absent or unparsable). */
  publishedMs: (posting: Json) => number;
}

function isObject(value: Json | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function field(value: Json, key: string): Json | undefined {
  return isObject(value) ? value[key] : undefined;
}

function arrayAt(value: Json, key: string): Json[] {
  const found = field(value, key);
  return Array.isArray(found) ? found : [];
}

function parseDate(value: Json | undefined): number {
  if (typeof value === "number") return value;
  if (typeof value === "string") return Date.parse(value);
  return Number.NaN;
}

const FIXTURES: FixtureSpec[] = [
  {
    name: "greenhouse/airbnb",
    file: "greenhouse/airbnb",
    sourceUrl: "https://boards-api.greenhouse.io/v1/boards/airbnb/jobs?content=true",
    postings: (body) => arrayAt(body, "jobs"),
    publishedMs: (p) => parseDate(field(p, "first_published")),
  },
  {
    name: "lever/palantir",
    file: "lever/palantir",
    sourceUrl: "https://api.lever.co/v0/postings/palantir?mode=json",
    postings: (body) => (Array.isArray(body) ? body : []),
    // Lever's `createdAt` is already epoch ms (a number); parseDate passes numbers through.
    publishedMs: (p) => parseDate(field(p, "createdAt")),
  },
  {
    name: "ashby/openai",
    file: "ashby/openai",
    sourceUrl: "https://api.ashbyhq.com/posting-api/job-board/openai?includeCompensation=true",
    postings: (body) => arrayAt(body, "jobs"),
    publishedMs: (p) => parseDate(field(p, "publishedAt")),
  },
];

function readJson(relative: string): Json {
  const url = new URL(`./fixtures/${relative}`, import.meta.url);
  return JSON.parse(readFileSync(url, "utf8")) as Json;
}

/** Every string value (not key) in a JSON tree, with its path, for the 2000-char check. */
function longStrings(value: Json, path: string, out: string[]): string[] {
  if (typeof value === "string") {
    if (value.length > MAX_STRING) out.push(`${path} (${value.length})`);
  } else if (Array.isArray(value)) {
    value.forEach((item, i) => longStrings(item, `${path}[${i}]`, out));
  } else if (isObject(value)) {
    for (const [key, item] of Object.entries(value)) longStrings(item, `${path}.${key}`, out);
  }
  return out;
}

describe.each(FIXTURES)("fixture $name", (spec) => {
  const body = readJson(`${spec.file}.json`);
  const meta = readJson(`${spec.file}.meta.json`);
  const postings = spec.postings(body);
  const retrievedAtRaw = field(meta, "retrievedAt");
  const retrievedAt = typeof retrievedAtRaw === "string" ? Date.parse(retrievedAtRaw) : Number.NaN;

  it("has a sidecar with the https sourceUrl it was recorded from (Req 10.6)", () => {
    const sourceUrl = field(meta, "sourceUrl");
    expect(typeof sourceUrl).toBe("string");
    expect(new URL(String(sourceUrl)).protocol).toBe("https:");
    expect(sourceUrl).toBe(spec.sourceUrl);
  });

  it("has a sidecar with an ISO UTC retrievedAt (Req 10.6)", () => {
    expect(typeof retrievedAtRaw).toBe("string");
    expect(String(retrievedAtRaw)).toMatch(ISO_UTC);
    expect(Number.isFinite(retrievedAt)).toBe(true);
    // Round-trips, so the string names a real calendar instant.
    expect(new Date(retrievedAt).toISOString().slice(0, 19)).toBe(String(retrievedAtRaw).slice(0, 19));
  });

  it("holds 10 to 20 postings (Req 10.2)", () => {
    expect(postings.length).toBeGreaterThanOrEqual(10);
    expect(postings.length).toBeLessThanOrEqual(20);
    expect(postings.every(isObject)).toBe(true);
    const kept = field(meta, "keptPostingCount");
    if (kept !== undefined) expect(kept).toBe(postings.length);
  });

  it("keeps at least 2 postings first published more than 365 days before recording, where the original had any (Req 10.3)", () => {
    const old = postings.filter((p) => {
      const published = spec.publishedMs(p);
      return Number.isFinite(published) && retrievedAt - published > OLD_AFTER_DAYS * DAY;
    });
    const inOriginal = field(meta, "oldPostingsInOriginal");
    expect(typeof inOriginal).toBe("number");
    if (typeof inOriginal === "number" && inOriginal > 0) {
      expect(old.length).toBeGreaterThanOrEqual(Math.min(2, inOriginal));
    }
    const kept = field(meta, "oldPostingsKept");
    if (kept !== undefined) expect(old.length).toBe(kept);
  });

  it("has no string value longer than 2000 characters (Req 10.5)", () => {
    expect(longStrings(body, "$", [])).toEqual([]);
  });
});

describe("fixture greenhouse/airbnb clones", () => {
  it("keeps at least 3 postings sharing one internal_job_id, since the original had such a group (Req 10.4)", () => {
    const meta = readJson("greenhouse/airbnb.meta.json");
    const groups = arrayAt(meta, "internalJobIdGroupsOf3PlusInOriginal");
    expect(groups.length).toBeGreaterThan(0);

    const counts = new Map<number, number>();
    for (const job of arrayAt(readJson("greenhouse/airbnb.json"), "jobs")) {
      const id = field(job, "internal_job_id");
      if (typeof id === "number") counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    expect(Math.max(0, ...counts.values())).toBeGreaterThanOrEqual(3);

    const shared = field(meta, "sharedInternalJobId");
    expect(typeof shared).toBe("number");
    expect(counts.get(Number(shared))).toBeGreaterThanOrEqual(3);
  });
});
