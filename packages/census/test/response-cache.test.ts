import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ResponseCacheEntry } from "@apparition/core";
import {
  cacheFileName,
  createRetrievalLog,
  fileResponseCache,
} from "../src/io/response-cache.js";

const URL_A = "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true";
const ENTRY: ResponseCacheEntry = {
  status: 200,
  headers: [["content-type", "application/json"]],
  body: '{"jobs":[]}',
};
const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 0, 15, 12, 0, 0);

function sha256Name(href: string): string {
  return `${createHash("sha256").update(href).digest("hex")}.json`;
}

describe("fileResponseCache", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "response-cache-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  /** Writes an entry through a cache whose clock reads `storedAt`. */
  async function seed(storedAt: number, retrievedAt: number): Promise<void> {
    const retrievals = createRetrievalLog();
    retrievals.record(URL_A, retrievedAt);
    await fileResponseCache(dir, { now: () => storedAt, retrievals }).set(URL_A, ENTRY);
  }

  it("hits within the TTL and misses once now − storedAt exceeds it (15.10)", async () => {
    await seed(T0, T0 - 1000);
    let now = T0 + HOUR;
    const cache = fileResponseCache(dir, { now: () => now, ttlMs: HOUR, retrievals: createRetrievalLog() });
    expect(await cache.get(URL_A)).toEqual(ENTRY); // exactly at the TTL is still a hit
    now = T0 + HOUR + 1;
    expect(await cache.get(URL_A)).toBeUndefined();
  });

  it("misses when nothing is stored", async () => {
    const cache = fileResponseCache(dir, { now: () => T0, ttlMs: HOUR, retrievals: createRetrievalLog() });
    expect(await cache.get(URL_A)).toBeUndefined();
  });

  it("never expires when ttlMs is undefined", async () => {
    await seed(T0, T0);
    const cache = fileResponseCache(dir, { now: () => T0 + 1000 * HOUR, retrievals: createRetrievalLog() });
    expect(await cache.get(URL_A)).toEqual(ENTRY);
  });

  it("offline mode ignores the TTL (15.11)", async () => {
    await seed(T0, T0);
    const cache = fileResponseCache(dir, {
      now: () => T0 + 365 * 24 * HOUR,
      ttlMs: HOUR,
      offline: true,
      retrievals: createRetrievalLog(),
    });
    expect(await cache.get(URL_A)).toEqual(ENTRY);
  });

  it("records the stored retrievedAt in the Retrieval_Log on a hit, not the read time (15.9)", async () => {
    const firstReceived = T0 - 5 * HOUR;
    await seed(T0, firstReceived);
    const retrievals = createRetrievalLog();
    const cache = fileResponseCache(dir, { now: () => T0 + 10, ttlMs: HOUR, retrievals });
    expect(retrievals.get(URL_A)).toBeUndefined();
    await cache.get(URL_A);
    expect(retrievals.get(URL_A)).toBe(firstReceived);
  });

  it("does not record anything on a TTL miss", async () => {
    await seed(T0, T0);
    const retrievals = createRetrievalLog();
    const cache = fileResponseCache(dir, { now: () => T0 + 2 * HOUR, ttlMs: HOUR, retrievals });
    expect(await cache.get(URL_A)).toBeUndefined();
    expect(retrievals.get(URL_A)).toBeUndefined();
  });

  it("treats an entry without retrievedAt as a miss", async () => {
    // Retrieval_Log has no time for the URL, so the file is written without retrievedAt.
    await fileResponseCache(dir, { now: () => T0, retrievals: createRetrievalLog() }).set(URL_A, ENTRY);
    const cache = fileResponseCache(dir, { now: () => T0, offline: true, retrievals: createRetrievalLog() });
    expect(await cache.get(URL_A)).toBeUndefined();
  });

  it("falls back to memory with exactly one warning when the directory is unwritable", async () => {
    // A directory path under a regular file can't be created, even when running as root.
    const blocker = join(dir, "blocker");
    await writeFile(blocker, "not a directory", "utf8");
    const badDir = join(blocker, "cache");
    const warnings: string[] = [];
    const retrievals = createRetrievalLog();
    retrievals.record(URL_A, T0);
    const urlB = "https://api.lever.co/v0/postings/acme?mode=json";
    retrievals.record(urlB, T0);
    const cache = fileResponseCache(badDir, {
      now: () => T0,
      ttlMs: HOUR,
      retrievals,
      warn: (line) => warnings.push(line),
    });

    await expect(cache.set(URL_A, ENTRY)).resolves.toBeUndefined();
    await expect(cache.set(urlB, ENTRY)).resolves.toBeUndefined();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(badDir);
    expect(warnings[0]).not.toContain(URL_A);
    expect(await cache.get(URL_A)).toEqual(ENTRY);
    expect(await cache.get(urlB)).toEqual(ENTRY);
  });

  describe("compatibility with the web app's cache files", () => {
    it("writes <sha256(href)>.json holding { entry, storedAt, retrievedAt }", async () => {
      await seed(T0, T0 - 42);
      const href = new URL(URL_A).href;
      expect(cacheFileName(URL_A)).toBe(sha256Name(href));
      expect(cacheFileName(URL_A)).toMatch(/^[0-9a-f]{64}\.json$/);

      const files = await readdir(dir);
      expect(files).toEqual([sha256Name(href)]); // no temp file left behind
      const parsed: unknown = JSON.parse(await readFile(join(dir, sha256Name(href)), "utf8"));
      expect(parsed).toEqual({
        entry: { status: ENTRY.status, headers: ENTRY.headers, body: ENTRY.body },
        storedAt: T0,
        retrievedAt: T0 - 42,
      });
    });

    it("reads a file written in the web app's format", async () => {
      // Shape and naming as in apps/web/server/fetch-stack.ts: JSON.stringify(StoredEntry)
      // at <dir>/<sha256(new URL(url).href)>.json.
      const unnormalized = "HTTPS://Jobs.Ashbyhq.com/api/non-user-graphql";
      const href = new URL(unnormalized).href;
      const webEntry = {
        entry: { status: 200, headers: [["etag", '"abc"']], body: "{}" },
        storedAt: T0,
        retrievedAt: T0 - 7,
      };
      await writeFile(join(dir, sha256Name(href)), JSON.stringify(webEntry), "utf8");

      const retrievals = createRetrievalLog();
      const cache = fileResponseCache(dir, { now: () => T0 + 1, ttlMs: HOUR, retrievals });
      expect(await cache.get(unnormalized)).toEqual(webEntry.entry);
      expect(retrievals.get(href)).toBe(T0 - 7);
    });

    it("treats a corrupt file as a miss", async () => {
      await writeFile(join(dir, cacheFileName(URL_A)), "{not json", "utf8");
      const cache = fileResponseCache(dir, { now: () => T0, offline: true, retrievals: createRetrievalLog() });
      expect(await cache.get(URL_A)).toBeUndefined();
    });
  });
});
