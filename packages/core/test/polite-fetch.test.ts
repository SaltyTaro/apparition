import { describe, expect, it } from "vitest";
import {
  createPoliteFetch,
  type ResponseCache,
  type ResponseCacheEntry,
} from "../src/polite-fetch.js";

// Unit tests for Polite_Fetch (requirements.md, Requirement 5). Everything is injected: the fake
// clock's `sleep` advances `now` instantly, and the fake `fetch` records each call with the clock
// time it started at. The global fetch is never used (test/setup.ts would fail the test).

const UA = "Apparition/0.1 (+https://github.com/SaltyTaro/apparition)";
const T0 = Date.UTC(2026, 0, 1, 0, 0, 0); // Thursday, 01 Jan 2026 00:00:00 GMT

interface Call {
  url: string;
  method: string;
  headers: Headers;
  at: number;
}

type Reply = Response | Error | (() => Response);

/** Fake clock, fake sleep and a fake fetch that answers from a reply queue. */
function harness(replies: Reply[] = [], cache?: ResponseCache) {
  let t = T0;
  const sleeps: number[] = [];
  const calls: Call[] = [];
  const queue = [...replies];

  const fakeFetch: typeof fetch = (input, init) => {
    const url = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
    calls.push({
      url,
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      at: t,
    });
    const next = queue.shift() ?? new Response("ok", { status: 200 });
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve(typeof next === "function" ? next() : next);
  };

  const politeFetch = createPoliteFetch({
    fetch: fakeFetch,
    now: () => t,
    sleep: (ms) => {
      sleeps.push(ms);
      t += ms;
      return Promise.resolve();
    },
    ...(cache === undefined ? {} : { cache }),
  });

  return {
    politeFetch,
    calls,
    sleeps,
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
  };
}

/** In-memory Response_Cache that records every `set`. */
function memoryCache(initial: Record<string, ResponseCacheEntry> = {}) {
  const map = new Map(Object.entries(initial));
  const sets: [string, ResponseCacheEntry][] = [];
  const gets: string[] = [];
  const cache: ResponseCache = {
    get: (url) => {
      gets.push(url);
      return map.get(url);
    },
    set: (url, entry) => {
      sets.push([url, entry]);
      map.set(url, entry);
    },
  };
  return { cache, map, sets, gets };
}

const status = (code: number, headers?: Record<string, string>) => () =>
  new Response(code === 204 ? null : `body ${code}`, { status: code, headers });

function gaps(calls: Call[]): number[] {
  return calls.slice(1).map((c, i) => c.at - (calls[i] as Call).at);
}

describe("Polite_Fetch rate limit (Req 5.2)", () => {
  it("spaces sequential requests to the same host at least 1000 ms apart", async () => {
    const h = harness();
    await h.politeFetch("https://boards-api.greenhouse.io/v1/boards/a/jobs");
    await h.politeFetch("https://boards-api.greenhouse.io/v1/boards/b/jobs");
    h.advance(300);
    await h.politeFetch("https://boards-api.greenhouse.io/v1/boards/c/jobs");

    expect(h.calls).toHaveLength(3);
    expect(gaps(h.calls)).toEqual([1000, 1000]);
    expect(h.sleeps).toEqual([1000, 700]);
  });

  it("does not wait when enough time has already passed", async () => {
    const h = harness();
    await h.politeFetch("https://api.lever.co/v0/postings/a");
    h.advance(1500);
    await h.politeFetch("https://api.lever.co/v0/postings/b");
    expect(h.sleeps).toEqual([]);
  });

  it("queues concurrent requests to one host in call order", async () => {
    const h = harness();
    await Promise.all([
      h.politeFetch("https://api.ashbyhq.com/1"),
      h.politeFetch("https://api.ashbyhq.com/2"),
      h.politeFetch("https://api.ashbyhq.com/3"),
    ]);
    expect(h.calls.map((c) => c.url)).toEqual([
      "https://api.ashbyhq.com/1",
      "https://api.ashbyhq.com/2",
      "https://api.ashbyhq.com/3",
    ]);
    expect(h.calls.map((c) => c.at - T0)).toEqual([0, 1000, 2000]);
  });

  it("does not delay requests to different hosts", async () => {
    const h = harness();
    await Promise.all([
      h.politeFetch("https://boards-api.greenhouse.io/v1/boards/a/jobs"),
      h.politeFetch("https://api.lever.co/v0/postings/a"),
      h.politeFetch("https://api.ashbyhq.com/posting-api/job-board/a"),
    ]);
    expect(h.sleeps).toEqual([]);
    expect(h.calls.map((c) => c.at)).toEqual([T0, T0, T0]);
  });

  it("treats host names case-insensitively", async () => {
    const h = harness();
    await h.politeFetch("https://API.LEVER.CO/v0/postings/a");
    await h.politeFetch("https://api.lever.co/v0/postings/b");
    await h.politeFetch(new URL("https://Api.Lever.Co/v0/postings/c"));
    expect(gaps(h.calls)).toEqual([1000, 1000]);
  });
});

describe("Polite_Fetch User-Agent (Req 5.1, 5.3)", () => {
  it("sets the Apparition User-Agent when the caller sends none", async () => {
    const h = harness();
    await h.politeFetch("https://api.lever.co/v0/postings/a");
    expect(h.calls[0]?.headers.get("user-agent")).toBe(UA);
  });

  it("replaces a caller-supplied User-Agent and keeps other headers", async () => {
    const h = harness();
    await h.politeFetch("https://api.lever.co/v0/postings/a", {
      headers: { "User-Agent": "curl/8.0", Accept: "application/json" },
    });
    await h.politeFetch(
      new Request("https://api.lever.co/v0/postings/b", { headers: { "user-agent": "bot/1" } }),
    );
    expect(h.calls.map((c) => c.headers.get("user-agent"))).toEqual([UA, UA]);
    expect(h.calls[0]?.headers.get("accept")).toBe("application/json");
  });

  it("sends the User-Agent on retries too", async () => {
    const h = harness([status(503), status(200)]);
    await h.politeFetch("https://api.lever.co/v0/postings/a", { headers: { "User-Agent": "x" } });
    expect(h.calls.map((c) => c.headers.get("user-agent"))).toEqual([UA, UA]);
  });
});

describe("Polite_Fetch cache (Req 5.4, 5.5)", () => {
  const url = "https://api.lever.co/v0/postings/acme?mode=json";

  it("answers a GET from the cache without a network request or a wait", async () => {
    const mem = memoryCache({
      [url]: { status: 200, headers: [["content-type", "application/json"]], body: '[{"id":1}]' },
    });
    const h = harness([], mem.cache);
    // A network request to the same host just now: a cache miss here would have to wait.
    await h.politeFetch("https://api.lever.co/v0/postings/other");
    const res = await h.politeFetch(url);

    expect(h.calls).toHaveLength(1);
    expect(h.sleeps).toEqual([]);
    expect(mem.gets).toContain(url);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(res.url).toBe(url);
    expect(await res.json()).toEqual([{ id: 1 }]);
  });

  it("stores a 2xx GET response keyed by URL and still returns a readable body", async () => {
    const mem = memoryCache();
    const h = harness(
      [new Response("hello", { status: 200, headers: { "x-board": "acme" } })],
      mem.cache,
    );
    const res = await h.politeFetch(url);

    expect(await res.text()).toBe("hello");
    expect(mem.sets).toHaveLength(1);
    const [key, entry] = mem.sets[0] as [string, ResponseCacheEntry];
    expect(key).toBe(url);
    expect(entry.status).toBe(200);
    expect(entry.body).toBe("hello");
    expect(entry.headers).toContainEqual(["x-board", "acme"]);

    // The next GET for that URL comes from the cache.
    const again = await h.politeFetch(url);
    expect(await again.text()).toBe("hello");
    expect(h.calls).toHaveLength(1);
  });

  it("does not store non-2xx responses", async () => {
    const mem = memoryCache();
    const h = harness([status(404), status(301), status(503), status(503), status(503)], mem.cache);
    expect((await h.politeFetch(url)).status).toBe(404);
    expect((await h.politeFetch(url)).status).toBe(301);
    expect((await h.politeFetch(url)).status).toBe(503);
    expect(mem.sets).toEqual([]);
    expect(h.calls).toHaveLength(5);
  });

  it("neither reads nor stores the cache for non-GET requests", async () => {
    const mem = memoryCache({ [url]: { status: 200, headers: [], body: "cached" } });
    const h = harness([status(201)], mem.cache);
    const res = await h.politeFetch(url, { method: "POST", body: "{}" });
    expect(res.status).toBe(201);
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]?.method).toBe("POST");
    expect(mem.gets).toEqual([]);
    expect(mem.sets).toEqual([]);
  });
});

describe("Polite_Fetch backoff (Req 5.2, 5.6, 5.7)", () => {
  const url = "https://boards-api.greenhouse.io/v1/boards/acme/jobs";

  it("waits Retry-After seconds × 1000 before retrying", async () => {
    const h = harness([status(429, { "Retry-After": "3" }), status(200)]);
    const res = await h.politeFetch(url);
    expect(res.status).toBe(200);
    expect(h.sleeps).toEqual([3000]);
    expect(gaps(h.calls)).toEqual([3000]);
  });

  it("waits until a Retry-After HTTP date by the injected clock", async () => {
    const h = harness([
      status(503, { "Retry-After": "Thu, 01 Jan 2026 00:00:05 GMT" }),
      status(200),
    ]);
    const res = await h.politeFetch(url);
    expect(res.status).toBe(200);
    expect(h.sleeps).toEqual([5000]);
  });

  it("treats a past Retry-After date or 0 seconds as no backoff but keeps 1000 ms spacing", async () => {
    const h = harness([
      status(503, { "Retry-After": "Wed, 31 Dec 2025 23:00:00 GMT" }),
      status(429, { "Retry-After": "0" }),
      status(200),
    ]);
    const res = await h.politeFetch(url);
    expect(res.status).toBe(200);
    // No backoff sleeps; only the rate limiter's waits, because retries count as requests.
    expect(h.sleeps).toEqual([1000, 1000]);
    expect(gaps(h.calls)).toEqual([1000, 1000]);
  });

  it("uses exponential backoff 1000 × 2^(n−1) without Retry-After", async () => {
    const h = harness([status(500), status(502), status(200)]);
    const res = await h.politeFetch(url);
    expect(res.status).toBe(200);
    expect(h.sleeps).toEqual([1000, 2000]);
    expect(gaps(h.calls)).toEqual([1000, 2000]);
  });

  it("falls back to exponential backoff for an unparseable Retry-After", async () => {
    const h = harness([
      status(503, { "Retry-After": "1.5" }),
      status(503, { "Retry-After": "soon" }),
      status(200),
    ]);
    await h.politeFetch(url);
    expect(h.sleeps).toEqual([1000, 2000]);
  });

  it("caps every wait at 60000 ms", async () => {
    const h = harness([
      status(429, { "Retry-After": "3600" }),
      status(503, { "Retry-After": "Fri, 02 Jan 2026 00:00:00 GMT" }),
      status(200),
    ]);
    const res = await h.politeFetch(url);
    expect(res.status).toBe(200);
    expect(h.sleeps).toEqual([60000, 60000]);
  });

  it("returns the third 429/5xx response without a further request", async () => {
    const third = new Response("still down", { status: 599 });
    const h = harness([status(503), status(429), third, status(200)]);
    const res = await h.politeFetch(url);
    expect(res).toBe(third);
    expect(await res.text()).toBe("still down");
    expect(h.calls).toHaveLength(3);
    expect(h.sleeps).toEqual([1000, 2000]);
  });

  it("does not retry other statuses", async () => {
    for (const code of [200, 204, 400, 404, 428]) {
      const h = harness([status(code)]);
      expect((await h.politeFetch(url)).status).toBe(code);
      expect(h.calls).toHaveLength(1);
      expect(h.sleeps).toEqual([]);
    }
  });
});

describe("Polite_Fetch rejections (Req 5.8)", () => {
  it("rejects with the same error and does not retry", async () => {
    const err = new TypeError("fetch failed");
    const h = harness([err, status(200)]);
    await expect(h.politeFetch("https://api.ashbyhq.com/x")).rejects.toBe(err);
    expect(h.calls).toHaveLength(1);
    expect(h.sleeps).toEqual([]);
  });

  it("passes through a rejection on a retry attempt", async () => {
    const err = new Error("socket hang up");
    const h = harness([status(503), err, status(200)]);
    await expect(h.politeFetch("https://api.ashbyhq.com/x")).rejects.toBe(err);
    expect(h.calls).toHaveLength(2);
  });

  it("keeps rate limiting the host after a rejection", async () => {
    const h = harness([new Error("boom"), status(200)]);
    await expect(h.politeFetch("https://api.ashbyhq.com/x")).rejects.toThrow("boom");
    await h.politeFetch("https://api.ashbyhq.com/y");
    expect(gaps(h.calls)).toEqual([1000]);
  });
});
