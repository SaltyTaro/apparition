// Unit tests for the Fetch_Stack (Requirements 23.2, 23.6, 23.7, 23.9).
//
// Every test injects a fake base fetch and a fake clock; the global fetch stays stubbed by
// test/setup.ts. `sleep` is a no-op so core's per-host rate limiter doesn't slow the tests.
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  HTTP_CACHE_TTL_MS,
  allowlistedFetch,
  cacheFileName,
  createFetchStack,
  createRetrievalLog,
  fileResponseCache,
  memoryResponseCache,
  type RetrievalLog,
} from "../server/fetch-stack";

const BOARD_URL = "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true";
const T0 = Date.UTC(2026, 0, 15, 12, 0, 0);

/** A fake network: records each URL it was asked for and answers 200 with a numbered body. */
function fakeBase() {
  const calls: string[] = [];
  const base: typeof fetch = async (input) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    return new Response(JSON.stringify({ call: calls.length }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  return { base, calls };
}

function fakeClock(start = T0) {
  let t = start;
  return {
    now: () => t,
    advance(ms: number) {
      t += ms;
    },
  };
}

const noSleep = async (): Promise<void> => {};

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "apparition-fetch-stack-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function diskStack(opts: { retrievals?: RetrievalLog; cacheDir?: string } = {}) {
  const clock = fakeClock();
  const { base, calls } = fakeBase();
  const retrievals = opts.retrievals ?? createRetrievalLog();
  const fallbacks: unknown[] = [];
  const cache = fileResponseCache(opts.cacheDir ?? dir, {
    now: clock.now,
    retrievals,
    onFallback: (e) => fallbacks.push(e),
  });
  const fetchFn = createFetchStack({ baseFetch: base, now: clock.now, sleep: noSleep, cache, retrievals });
  return { clock, calls, retrievals, cache, fetchFn, fallbacks };
}

describe("host allowlist (23.2)", () => {
  const refused = [
    ["http: scheme", "http://boards-api.greenhouse.io/v1/boards/acme/jobs"],
    ["another host", "https://example.com/v1/boards/acme/jobs"],
    ["a look-alike subdomain", "https://boards-api.greenhouse.io.example.com/x"],
    ["port 8443", "https://boards-api.greenhouse.io:8443/v1/boards/acme/jobs"],
    ["userinfo", "https://user:pw@boards-api.greenhouse.io/v1/boards/acme/jobs"],
    ["a username only", "https://user@api.lever.co/v0/postings/acme"],
    ["an IPv4 literal", "https://192.0.2.1/v1/boards/acme/jobs"],
    ["an IPv6 literal", "https://[2001:db8::1]/v1/boards/acme/jobs"],
    ["an unparseable URL", "not a url"],
  ] as const;

  it.each(refused)("refuses %s without calling the base fetch", async (_label, url) => {
    const { fetchFn, calls } = diskStack();
    await expect(fetchFn(url)).rejects.toThrow(new TypeError("host not allowed"));
    await expect(fetchFn(new URL("https://example.com/"))).rejects.toThrow("host not allowed");
    expect(calls).toEqual([]);
  });

  it("refuses a Request object for another host before the inner fetch", async () => {
    const { base, calls } = fakeBase();
    const guarded = allowlistedFetch(["api.lever.co"], base);
    await expect(guarded(new Request("https://evil.example/"))).rejects.toThrow("host not allowed");
    expect(calls).toEqual([]);
  });

  it("lets an allowed board API URL through", async () => {
    const { fetchFn, calls } = diskStack();
    const res = await fetchFn(BOARD_URL);
    expect(res.status).toBe(200);
    expect(calls).toEqual([BOARD_URL]);
  });
});

describe("HTTP_Cache expiry (23.6)", () => {
  it("serves a hit just inside 1 h and refetches once the entry is older than 1 h", async () => {
    expect(HTTP_CACHE_TTL_MS).toBe(60 * 60 * 1000);
    const { fetchFn, calls, clock } = diskStack();

    expect(await (await fetchFn(BOARD_URL)).json()).toEqual({ call: 1 });
    expect(await readdir(dir)).toEqual([cacheFileName(BOARD_URL)]);

    clock.advance(HTTP_CACHE_TTL_MS - 1);
    expect(await (await fetchFn(BOARD_URL)).json()).toEqual({ call: 1 });
    expect(calls).toHaveLength(1);

    clock.advance(2); // now 1 h + 1 ms after the write
    expect(await (await fetchFn(BOARD_URL)).json()).toEqual({ call: 2 });
    expect(calls).toHaveLength(2);
  });

  it("applies the same TTL in the memory cache", async () => {
    const clock = fakeClock();
    const retrievals = createRetrievalLog();
    retrievals.record(BOARD_URL, T0);
    const cache = memoryResponseCache({ now: clock.now, retrievals });
    await cache.set(BOARD_URL, { status: 200, headers: [], body: "{}" });
    clock.advance(HTTP_CACHE_TTL_MS + 1);
    expect(await cache.get(BOARD_URL)).toBeUndefined();
  });
});

describe("entries without a retrieval time (23.9)", () => {
  it("treats a stored entry with no retrievedAt as a miss and refetches", async () => {
    const stored = {
      entry: { status: 200, headers: [["content-type", "application/json"]], body: '{"old":true}' },
      storedAt: T0,
    };
    await writeFile(join(dir, cacheFileName(BOARD_URL)), JSON.stringify(stored), "utf8");

    const { fetchFn, calls, retrievals } = diskStack();
    expect(await (await fetchFn(BOARD_URL)).json()).toEqual({ call: 1 });
    expect(calls).toHaveLength(1);
    expect(retrievals.get(BOARD_URL)).toBe(T0);
  });

  it("misses when set() ran with nothing in the Retrieval_Log", async () => {
    const clock = fakeClock();
    const retrievals = createRetrievalLog();
    const cache = fileResponseCache(dir, { now: clock.now, retrievals });
    await cache.set(BOARD_URL, { status: 200, headers: [], body: "{}" });
    expect(await cache.get(BOARD_URL)).toBeUndefined();
    expect(retrievals.get(BOARD_URL)).toBeUndefined();
  });
});

describe("read-only cache directory (23.7)", () => {
  it("falls back to memory when the directory can't be written, and still serves hits", async () => {
    // A regular file where the directory should be: mkdir fails even for root.
    const blocked = join(dir, "not-a-dir");
    await writeFile(blocked, "occupied", "utf8");

    const { fetchFn, calls, fallbacks, clock } = diskStack({ cacheDir: blocked });
    expect(await (await fetchFn(BOARD_URL)).json()).toEqual({ call: 1 });
    expect(fallbacks).toHaveLength(1);
    expect(await readFile(blocked, "utf8")).toBe("occupied");

    clock.advance(1000);
    expect(await (await fetchFn(BOARD_URL)).json()).toEqual({ call: 1 });
    expect(calls).toHaveLength(1);

    // A second URL is stored in memory without another fallback notice.
    const other = "https://api.lever.co/v0/postings/acme?mode=json";
    await fetchFn(other);
    await fetchFn(other);
    expect(calls).toEqual([BOARD_URL, other]);
    expect(fallbacks).toHaveLength(1);
  });
});

describe("retrieval time across cache hits", () => {
  it("keeps the first network retrieval time on a later hit, including after a restart", async () => {
    const first = diskStack();
    await fetchAndDrain(first.fetchFn, BOARD_URL);
    expect(first.retrievals.get(BOARD_URL)).toBe(T0);

    first.clock.advance(20 * 60 * 1000);
    await fetchAndDrain(first.fetchFn, BOARD_URL);
    expect(first.calls).toHaveLength(1);
    expect(first.retrievals.get(BOARD_URL)).toBe(T0);

    // A fresh process: new log, same .cache/ directory, clock 30 min later.
    const clock = fakeClock(T0 + 30 * 60 * 1000);
    const retrievals = createRetrievalLog();
    const { base, calls } = fakeBase();
    const cache = fileResponseCache(dir, { now: clock.now, retrievals });
    const fetchFn = createFetchStack({ baseFetch: base, now: clock.now, sleep: noSleep, cache, retrievals });
    await fetchAndDrain(fetchFn, BOARD_URL);
    expect(calls).toEqual([]);
    expect(retrievals.get(BOARD_URL)).toBe(T0);
  });
});

async function fetchAndDrain(fetchFn: typeof fetch, url: string): Promise<void> {
  const res = await fetchFn(url);
  await res.text();
}
