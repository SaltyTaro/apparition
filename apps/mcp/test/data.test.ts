// Unit tests for src/data.ts: the lazy, mtime-cached DataStore over the census data directory
// (Requirement 15.12) and the companies.json guard.
import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDataStore, guardCompanies, type DataFiles } from "../src/data.js";

const SEEDS =
  "company,source,provider,token,open_postings,probed_at,api_url\n" +
  "Acme,curated,greenhouse,acme,3,2026-12-03T18:20:03+00:00,https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true\n";

const ROW = {
  provider: "lever",
  board: "acme",
  companyName: "Acme",
  postings: 4,
  medianAgeDays: 40.5,
  pctOver90Days: 25,
  boardSourceUrl: "https://api.lever.co/v0/postings/acme?mode=json",
  retrievedAt: 1_764_000_000_000,
  datedPostings: 4,
  pctOver365Days: 0,
  bandCounts: { alive: 2, restless: 1, haunted: 1, "likely-ghost": 0 },
  clonePostings: 0,
  matchedNotices: 1,
  inWindowNotices: 0,
  ontario: { postingsInOntario: 0, withStatement: 0, withoutStatement: 0 },
  skippedPostings: 0,
};

const WARN = {
  meta: { states: ["CA", "NY"], retrievedAt: "2026-12-01T00:00:00Z" },
  notices: [
    { company: "Acme Corporation", noticeDate: "2026-06-01", sourceUrl: "https://example.gov/warn.pdf", city: null },
    { company: "", noticeDate: "2026-06-01", sourceUrl: "https://example.gov/warn.pdf" },
  ],
};

const SUMMARY = { edition: "2026", generatedAt: 1_764_800_000_000, license: "CC BY 4.0" };

describe("guardCompanies", () => {
  it("accepts a valid companies file", () => {
    expect(guardCompanies([ROW])).toEqual([ROW]);
    expect(guardCompanies([])).toEqual([]);
  });

  it("rejects non-arrays and files with any invalid row", () => {
    expect(guardCompanies({ rows: [ROW] })).toBeUndefined();
    expect(guardCompanies([ROW, { ...ROW, provider: "workday" }])).toBeUndefined();
    expect(guardCompanies([{ ...ROW, boardSourceUrl: "http://api.lever.co/x" }])).toBeUndefined();
    expect(guardCompanies([{ ...ROW, pctOver90Days: 101 }])).toBeUndefined();
    expect(guardCompanies([{ ...ROW, bandCounts: { alive: 1 } }])).toBeUndefined();
    expect(guardCompanies([{ ...ROW, companyName: null }])).toBeUndefined();
  });
});

describe("createDataStore on disk", () => {
  let dir: string;
  let logs: string[];
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "apparition-mcp-data-"));
    logs = [];
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("returns the not-available values when the directory is empty", async () => {
    const store = createDataStore(dir, { log: (l) => logs.push(l) });
    expect(await store.seeds()).toEqual([]);
    expect(await store.companies()).toBeUndefined();
    expect(await store.summary()).toBeUndefined();
    const notices = await store.notices();
    expect(notices.read.available).toBe(false);
    expect(notices.index.byName.size).toBe(0);
    expect(logs).toEqual([]);
  });

  it("parses every file with the census parsers", async () => {
    await writeFile(join(dir, "seeds.csv"), SEEDS);
    await writeFile(join(dir, "companies.json"), JSON.stringify([ROW]));
    const summaryText = JSON.stringify(SUMMARY, null, 2);
    await writeFile(join(dir, "census-summary.json"), summaryText);
    await writeFile(join(dir, "warn_notices.json"), JSON.stringify(WARN));
    const store = createDataStore(dir, { log: (l) => logs.push(l) });

    const seeds = await store.seeds();
    expect(seeds.map((s) => [s.provider, s.token, s.company])).toEqual([["greenhouse", "acme", "Acme"]]);
    expect(await store.companies()).toEqual([ROW]);
    const summary = await store.summary();
    expect(summary?.text).toBe(summaryText);
    expect(summary?.generatedAt).toBe(SUMMARY.generatedAt);
    const notices = await store.notices();
    expect(notices.read).toMatchObject({ available: true, dropped: 1, states: ["CA", "NY"] });
    expect(notices.read.notices[0]?.location).toBeUndefined();
    expect(notices.index.byName.size).toBe(1);
  });

  it("logs and reports invalid files as unavailable", async () => {
    await writeFile(join(dir, "seeds.csv"), "wrong,header\n");
    await writeFile(join(dir, "companies.json"), "{not json");
    await writeFile(join(dir, "census-summary.json"), JSON.stringify({ ...SUMMARY, edition: "2025" }));
    await writeFile(join(dir, "warn_notices.json"), "nope");
    const store = createDataStore(dir, { log: (l) => logs.push(l) });
    expect(await store.seeds()).toEqual([]);
    expect(await store.companies()).toBeUndefined();
    expect(await store.summary()).toBeUndefined();
    expect((await store.notices()).read.available).toBe(false);
    expect(logs).toHaveLength(3);
  });

  it("re-reads a file when its mtimeMs changes", async () => {
    const file = join(dir, "companies.json");
    await writeFile(file, JSON.stringify([ROW]));
    await utimes(file, 1_000, 1_000);
    const store = createDataStore(dir, { log: (l) => logs.push(l) });
    expect(await store.companies()).toHaveLength(1);

    await writeFile(file, JSON.stringify([ROW, { ...ROW, board: "acme2" }]));
    await utimes(file, 2_000, 2_000);
    expect(await store.companies()).toHaveLength(2);
  });
});

describe("createDataStore caching", () => {
  function memoryFiles(initial: Record<string, { text: string; mtimeMs: number }>) {
    const state = new Map(Object.entries(initial));
    const reads: string[] = [];
    const files: DataFiles = {
      mtimeMs: async (path) => state.get(path)?.mtimeMs,
      async readText(path) {
        reads.push(path);
        return state.get(path)?.text;
      },
    };
    return { files, state, reads };
  }

  it("reads nothing until asked and reads each unchanged file once", async () => {
    const path = join("/data", "seeds.csv");
    const mem = memoryFiles({ [path]: { text: SEEDS, mtimeMs: 5 } });
    const store = createDataStore("/data", { files: mem.files, log: () => undefined });
    expect(mem.reads).toEqual([]);
    await store.seeds();
    const again = await store.seeds();
    expect(again).toHaveLength(1);
    expect(mem.reads).toEqual([path]);

    mem.state.set(path, { text: SEEDS.split("\n")[0] + "\n", mtimeMs: 6 });
    expect(await store.seeds()).toEqual([]);
    expect(mem.reads).toEqual([path, path]);

    mem.state.delete(path);
    expect(await store.seeds()).toEqual([]);
    expect(mem.reads).toHaveLength(2);
  });
});
