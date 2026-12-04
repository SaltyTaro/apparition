// Unit tests for src/io/fetch-stack.ts (census-mcp design.md "fetch-stack.ts";
// Requirements 2.6, 2.9, 15.8, 15.11, 15.13, 23.10). The network is a recording fake and the
// clock is virtual: `sleep` advances it, so the rate limit is observable without real waiting.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createFetchStack,
  MCP_HOSTS,
  OfflineMissError,
  PIPELINE_HOSTS,
  seedUrlAllowed,
  type FetchStackOptions,
} from "../src/io/fetch-stack.js";

const GH = "https://boards-api.greenhouse.io/v1/boards/airbnb/jobs?content=true";
const LEVER = "https://api.lever.co/v0/postings/palantir?mode=json";
const LEVER_EU = "https://api.eu.lever.co/v0/postings/palantir?mode=json";

interface Call {
  url: string;
  userAgent: string | null;
  at: number;
}

function harness(statuses: number[] = []) {
  let clock = Date.UTC(2026, 11, 3, 18, 0, 0);
  const calls: Call[] = [];
  const queue = [...statuses];
  const baseFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, userAgent: new Headers(init?.headers).get("user-agent"), at: clock });
    return new Response(JSON.stringify({ jobs: [] }), { status: queue.shift() ?? 200 });
  };
  return {
    calls,
    baseFetch,
    now: () => clock,
    sleep: async (ms: number) => {
      clock += ms;
    },
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

let cacheDir: string;
beforeEach(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), "apparition-fetch-stack-"));
});
afterEach(async () => {
  await rm(cacheDir, { recursive: true, force: true });
});

function stack(h: ReturnType<typeof harness>, extra: Partial<FetchStackOptions> = {}) {
  return createFetchStack({
    hosts: PIPELINE_HOSTS,
    cacheDir,
    offline: false,
    baseFetch: h.baseFetch,
    now: h.now,
    sleep: h.sleep,
    ...extra,
  });
}

describe("host lists", () => {
  it("pipeline has the four API hosts and no Internet Archive; MCP adds web.archive.org", () => {
    expect([...PIPELINE_HOSTS]).toEqual([
      "boards-api.greenhouse.io",
      "api.lever.co",
      "api.eu.lever.co",
      "api.ashbyhq.com",
    ]);
    expect(PIPELINE_HOSTS).not.toContain("web.archive.org");
    expect([...MCP_HOSTS]).toEqual([...PIPELINE_HOSTS, "web.archive.org"]);
  });
});

describe("allowlist", () => {
  it.each([
    "http://boards-api.greenhouse.io/v1/boards/a/jobs",
    "https://boards-api.greenhouse.io:8443/v1/boards/a/jobs",
    "https://user:pw@boards-api.greenhouse.io/v1/boards/a/jobs",
    "https://evil.boards-api.greenhouse.io/v1/boards/a/jobs",
    "https://boards-api.greenhouse.io.evil.com/",
    "https://127.0.0.1/",
    "https://[::1]/",
    "https://web.archive.org/web/2026/x",
    "not a url",
  ])("rejects %s with TypeError before any I/O", async (url) => {
    const h = harness();
    await expect(stack(h).fetch(url)).rejects.toThrow(new TypeError("host not allowed"));
    expect(h.calls).toEqual([]);
  });

  it("allows web.archive.org with the MCP host list", async () => {
    const h = harness();
    const res = await stack(h, { hosts: MCP_HOSTS }).fetch("https://web.archive.org/cdx/search/cdx?url=x");
    expect(res.status).toBe(200);
    expect(h.calls).toHaveLength(1);
  });

  it("accepts an explicit default port and an upper-case host", async () => {
    const h = harness();
    await stack(h).fetch("https://BOARDS-API.greenhouse.io:443/v1/boards/airbnb/jobs?content=true");
    expect(h.calls.map((c) => c.url)).toEqual([GH]);
  });

  it("applies allowUrl after the host check; seedUrlAllowed permits the seed and its Lever EU twin", async () => {
    const h = harness();
    const s = stack(h, { allowUrl: seedUrlAllowed(LEVER) });
    await s.fetch(LEVER);
    await s.fetch(LEVER_EU);
    await expect(s.fetch("https://api.lever.co/v0/postings/other?mode=json")).rejects.toThrow(
      "host not allowed",
    );
    expect(h.calls.map((c) => c.url)).toEqual([LEVER, LEVER_EU]);
  });

  it("seedUrlAllowed adds no EU twin for non-Lever seeds and allows nothing for a bad URL", () => {
    const gh = seedUrlAllowed(GH);
    expect(gh(new URL(GH))).toBe(true);
    expect(gh(new URL(GH.replace("boards-api.greenhouse.io", "api.eu.lever.co")))).toBe(false);
    expect(seedUrlAllowed("::nope")(new URL(GH))).toBe(false);
  });
});

describe("polite fetch, cache and retrieval log", () => {
  it("sends the Apparition User-Agent and spaces requests to one host by 1 s", async () => {
    const h = harness();
    const s = stack(h);
    await s.fetch(GH);
    await s.fetch(GH.replace("airbnb", "aclu"));
    expect(h.calls.every((c) => c.userAgent === "Apparition/0.1 (+https://github.com/SaltyTaro/apparition)")).toBe(true);
    const [a, b] = h.calls.map((c) => c.at);
    expect((b ?? 0) - (a ?? Infinity)).toBeGreaterThanOrEqual(1000);
  });

  it("records the network time, and a later stack reports the first-received time from the disk cache", async () => {
    const h = harness();
    const first = stack(h);
    const receivedAt = h.now();
    await (await first.fetch(GH)).text();
    expect(first.retrievals.get(GH)).toBe(receivedAt);

    h.advance(60_000);
    const second = stack(h);
    const res = await second.fetch(GH);
    expect(await res.json()).toEqual({ jobs: [] });
    expect(h.calls).toHaveLength(1);
    expect(second.retrievals.get(GH)).toBe(receivedAt);
  });

  it("treats an entry older than ttlMs as a miss", async () => {
    const h = harness();
    await stack(h, { ttlMs: 1000 }).fetch(GH);
    h.advance(5000);
    await stack(h, { ttlMs: 1000 }).fetch(GH);
    expect(h.calls).toHaveLength(2);
  });

  it("retries a 503 through core's backoff and does not log a retrieval for non-2xx", async () => {
    const h = harness([503, 503, 503]);
    const s = stack(h);
    const res = await s.fetch(GH);
    expect(res.status).toBe(503);
    expect(h.calls).toHaveLength(3);
    expect(s.retrievals.get(GH)).toBeUndefined();
  });
});

describe("offline", () => {
  it("never calls baseFetch: a miss rejects with OfflineMissError", async () => {
    const h = harness();
    const err = await stack(h, { offline: true }).fetch(GH).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OfflineMissError);
    expect((err as Error).name).toBe("OfflineMissError");
    expect(h.calls).toEqual([]);
  });

  it("answers from the cache regardless of TTL", async () => {
    const h = harness();
    const receivedAt = h.now();
    await stack(h, { ttlMs: 1000 }).fetch(GH);
    h.advance(10 * 24 * 3_600_000);
    const off = stack(h, { ttlMs: 1000, offline: true });
    const res = await off.fetch(GH);
    expect(res.status).toBe(200);
    expect(h.calls).toHaveLength(1);
    expect(off.retrievals.get(GH)).toBe(receivedAt);
  });

  it("still refuses disallowed hosts with TypeError", async () => {
    const h = harness();
    await expect(stack(h, { offline: true }).fetch("https://example.com/")).rejects.toBeInstanceOf(TypeError);
  });
});
