import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type AdapterDeps, fetchBoard } from "../src/adapters/index.js";
import { normalizeAshby } from "../src/adapters/ashby.js";
import { normalizeGreenhouse } from "../src/adapters/greenhouse.js";
import { normalizeLever } from "../src/adapters/lever.js";
import { AdapterError, type AdapterErrorKind } from "../src/types.js";

// Unit tests for the Adapter `fetchBoard` (requirements.md, Requirement 4). A fake `fetch` answers
// from a reply queue with the recorded Fixtures or crafted statuses and records every call. The
// global fetch is never used (test/setup.ts fails any test that calls it).

const UA = "Apparition/0.1 (+https://github.com/SaltyTaro/apparition)";
const T0 = Date.UTC(2026, 11, 3, 19, 0, 0);

const GREENHOUSE_URL = "https://boards-api.greenhouse.io/v1/boards/airbnb/jobs?content=true";
const LEVER_URL = "https://api.lever.co/v0/postings/palantir?mode=json";
const LEVER_EU_URL = "https://api.eu.lever.co/v0/postings/palantir?mode=json";
const ASHBY_URL = "https://api.ashbyhq.com/posting-api/job-board/openai?includeCompensation=true";

function fixtureText(relative: string): string {
  return readFileSync(new URL(`./fixtures/${relative}`, import.meta.url), "utf8");
}

const FIXTURES = {
  greenhouse: { board: "airbnb", text: fixtureText("greenhouse/airbnb.json"), url: GREENHOUSE_URL },
  lever: { board: "palantir", text: fixtureText("lever/palantir.json"), url: LEVER_URL },
  ashby: { board: "openai", text: fixtureText("ashby/openai.json"), url: ASHBY_URL },
} as const;

interface Call {
  url: string;
  method: string | undefined;
  headers: Headers;
  /** Clock value when the call started. */
  at: number;
}

type Reply = Response | Error | (() => Response);

/**
 * Fake deps. `fetch` answers from `replies` in order (a missing reply is a test bug and throws);
 * each call advances the clock by 100 ms so "read after the response" is observable.
 */
function harness(replies: Reply[]) {
  let t = T0;
  const calls: Call[] = [];
  const nowCalls: number[] = [];
  const queue = [...replies];

  const fakeFetch: typeof fetch = (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, method: init?.method, headers: new Headers(init?.headers), at: t });
    t += 100;
    const next = queue.shift();
    if (next === undefined) return Promise.reject(new Error(`unexpected fetch call: ${url}`));
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve(typeof next === "function" ? next() : next);
  };

  const deps: AdapterDeps = {
    fetch: fakeFetch,
    now: () => {
      nowCalls.push(t);
      return t;
    },
  };
  return { deps, calls, nowCalls };
}

const json = (text: string, status = 200) =>
  new Response(text, { status, headers: { "Content-Type": "application/json" } });
/** A crafted status; 204/205/304 are null-body statuses, which `Response` requires bodiless. */
const status = (code: number) =>
  new Response([204, 205, 304].includes(code) ? null : "{}", { status: code });

/** Awaits a rejection and asserts it is an AdapterError of `kind`. */
async function rejection(promise: Promise<unknown>, kind: AdapterErrorKind): Promise<AdapterError> {
  const error: unknown = await promise.then(
    () => {
      throw new Error("expected fetchBoard to reject");
    },
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(AdapterError);
  const adapterError = error as AdapterError;
  expect(adapterError.kind).toBe(kind);
  expect(adapterError.name).toBe("AdapterError");
  return adapterError;
}

describe("fetchBoard: request URL, method and User-Agent (4.1, 4.2, 4.4, 4.5, 4.6)", () => {
  const normalizers = {
    greenhouse: normalizeGreenhouse,
    lever: normalizeLever,
    ashby: normalizeAshby,
  } as const;

  for (const provider of ["greenhouse", "lever", "ashby"] as const) {
    it(`${provider}: one GET to the provider URL with the UA, resolving with the Normalizer's Board`, async () => {
      const { board, text, url } = FIXTURES[provider];
      const h = harness([json(text)]);

      const result = await fetchBoard(provider, board, h.deps);

      expect(h.calls).toHaveLength(1);
      expect(h.calls[0]?.url).toBe(url);
      expect(h.calls[0]?.method).toBe("GET");
      expect(h.calls[0]?.headers.get("User-Agent")).toBe(UA);

      const retrievedAt = T0 + 100; // read after the (single) response arrived
      expect(result.sourceUrl).toBe(url);
      expect(result.retrievedAt).toBe(retrievedAt);
      expect(result.provider).toBe(provider);
      expect(result.board).toBe(board);
      expect(result.postings).toHaveLength(15);
      expect(result).toEqual(normalizers[provider](JSON.parse(text), board, url, retrievedAt));
    });
  }

  it("puts the board into the URL as given (no case change)", async () => {
    const h = harness([json(FIXTURES.greenhouse.text)]);
    await fetchBoard("greenhouse", "AirBnB.x_y-1", h.deps);
    expect(h.calls[0]?.url).toBe(
      "https://boards-api.greenhouse.io/v1/boards/AirBnB.x_y-1/jobs?content=true",
    );
  });

  it("uses the URL passed to fetch as sourceUrl, not response.url", async () => {
    const response = json(FIXTURES.ashby.text);
    Object.defineProperty(response, "url", { value: "https://example.com/redirected" });
    const h = harness([response]);
    const result = await fetchBoard("ashby", "openai", h.deps);
    expect(result.sourceUrl).toBe(ASHBY_URL);
  });
});

describe("fetchBoard: retrievedAt from deps.now() after the response (4.6)", () => {
  it("reads now() once, after fetch resolved and the body was read", async () => {
    let bodyRead = false;
    const { text } = FIXTURES.greenhouse;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        bodyRead = true;
        controller.enqueue(new TextEncoder().encode(text));
        controller.close();
      },
    });
    const h = harness([new Response(stream, { status: 200 })]);
    let nowSawBody: boolean | undefined;
    const deps: AdapterDeps = {
      fetch: h.deps.fetch,
      now: () => {
        nowSawBody = bodyRead;
        return h.deps.now();
      },
    };

    const result = await fetchBoard("greenhouse", "airbnb", deps);

    expect(h.nowCalls).toEqual([T0 + 100]);
    expect(nowSawBody).toBe(true);
    expect(result.retrievedAt).toBe(T0 + 100);
  });

  it("after a Lever EU fallback, uses the time after the second response", async () => {
    const h = harness([status(404), json(FIXTURES.lever.text)]);
    const result = await fetchBoard("lever", "palantir", h.deps);
    expect(result.retrievedAt).toBe(T0 + 200);
    expect(h.nowCalls).toHaveLength(1);
  });

  it("does not call now() when no request is made", async () => {
    const h = harness([]);
    await rejection(fetchBoard("workday", "airbnb", h.deps), "unsupported-provider");
    expect(h.nowCalls).toEqual([]);
  });
});

describe("fetchBoard: Lever EU fallback (4.3, 4.15)", () => {
  it("after a global 404, requests the EU host once and resolves with its Board", async () => {
    const h = harness([status(404), json(FIXTURES.lever.text)]);

    const result = await fetchBoard("lever", "palantir", h.deps);

    expect(h.calls.map((c) => c.url)).toEqual([LEVER_URL, LEVER_EU_URL]);
    for (const call of h.calls) {
      expect(call.method).toBe("GET");
      expect(call.headers.get("User-Agent")).toBe(UA);
    }
    expect(result.sourceUrl).toBe(LEVER_EU_URL);
    expect(result.postings).toHaveLength(15);
  });

  it("treats the EU response as final: EU 404 is not-found with the EU URL", async () => {
    const h = harness([status(404), status(404)]);
    const error = await rejection(fetchBoard("lever", "palantir", h.deps), "not-found");
    expect(h.calls).toHaveLength(2);
    expect(error.status).toBe(404);
    expect(error.url).toBe(LEVER_EU_URL);
  });

  it("treats the EU response as final: EU 503 is server-error, no third call", async () => {
    const h = harness([status(404), status(503)]);
    const error = await rejection(fetchBoard("lever", "palantir", h.deps), "server-error");
    expect(h.calls).toHaveLength(2);
    expect(error.status).toBe(503);
    expect(error.url).toBe(LEVER_EU_URL);
  });

  it.each([429, 500, 403])("does not fall back after a global %i", async (code) => {
    const h = harness([status(code)]);
    await expect(fetchBoard("lever", "palantir", h.deps)).rejects.toBeInstanceOf(AdapterError);
    expect(h.calls.map((c) => c.url)).toEqual([LEVER_URL]);
  });

  it.each(["greenhouse", "ashby"] as const)("%s: a 404 is final (one call)", async (provider) => {
    const { board, url } = FIXTURES[provider];
    const h = harness([status(404)]);
    const error = await rejection(fetchBoard(provider, board, h.deps), "not-found");
    expect(h.calls).toHaveLength(1);
    expect(error.url).toBe(url);
  });
});

describe("fetchBoard: HTTP status → kind (4.9–4.12)", () => {
  const cases: [number, AdapterErrorKind][] = [
    [404, "not-found"],
    [429, "rate-limited"],
    [500, "server-error"],
    [502, "server-error"],
    [599, "server-error"],
    [301, "http-error"],
    [304, "http-error"],
    [400, "http-error"],
    [401, "http-error"],
    [403, "http-error"],
    [410, "http-error"],
    [418, "http-error"],
  ];

  it.each(cases)("status %i → %s with status, url, provider and board", async (code, kind) => {
    const h = harness([status(code)]);
    const error = await rejection(fetchBoard("greenhouse", "airbnb", h.deps), kind);
    expect(error.status).toBe(code);
    expect(error.url).toBe(GREENHOUSE_URL);
    expect(error.provider).toBe("greenhouse");
    expect(error.board).toBe("airbnb");
    expect(h.calls).toHaveLength(1);
    expect(h.nowCalls).toEqual([]);
  });

  it("2xx other than 200 with a well-formed body resolves", async () => {
    const h = harness([json(FIXTURES.ashby.text, 203)]);
    const result = await fetchBoard("ashby", "openai", h.deps);
    expect(result.postings).toHaveLength(15);
  });
});

describe("fetchBoard: malformed bodies (4.13)", () => {
  const notJson = ["", "not json", "{", "<html>Service</html>", '{"jobs": [}'];

  it.each(notJson)("non-JSON body %j → malformed with the 2xx status and a cause", async (text) => {
    const h = harness([new Response(text, { status: 200 })]);
    const error = await rejection(fetchBoard("greenhouse", "airbnb", h.deps), "malformed");
    expect(error.status).toBe(200);
    expect(error.url).toBe(GREENHOUSE_URL);
    expect(error.cause).toBeInstanceOf(SyntaxError);
  });

  it("204 with an empty body → malformed", async () => {
    const h = harness([status(204)]);
    const error = await rejection(fetchBoard("lever", "palantir", h.deps), "malformed");
    expect(error.status).toBe(204);
  });

  const wrongShapes: [string, string][] = [
    ["greenhouse", "[]"],
    ["greenhouse", "{}"],
    ["greenhouse", '{"jobs": {}}'],
    ["greenhouse", '{"jobs": null}'],
    ["greenhouse", "null"],
    ["greenhouse", '"jobs"'],
    ["lever", "{}"],
    ["lever", '{"jobs": []}'],
    ["lever", "null"],
    ["lever", "42"],
    ["ashby", "[]"],
    ["ashby", '{"jobs": "x"}'],
    ["ashby", "true"],
  ];

  it.each(wrongShapes)("%s: top level %s → malformed", async (provider, text) => {
    const board = FIXTURES[provider as keyof typeof FIXTURES].board;
    const h = harness([json(text)]);
    const error = await rejection(fetchBoard(provider, board, h.deps), "malformed");
    expect(error.status).toBe(200);
    expect(error.provider).toBe(provider);
    expect(error.board).toBe(board);
  });

  it("each provider rejects another provider's Fixture shape where shapes differ", async () => {
    await rejection(
      fetchBoard("lever", "palantir", harness([json(FIXTURES.greenhouse.text)]).deps),
      "malformed",
    );
    await rejection(
      fetchBoard("ashby", "openai", harness([json(FIXTURES.lever.text)]).deps),
      "malformed",
    );
  });

  it("empty but well-shaped bodies resolve with no postings", async () => {
    const gh = await fetchBoard("greenhouse", "airbnb", harness([json('{"jobs": []}')]).deps);
    const lv = await fetchBoard("lever", "palantir", harness([json("[]")]).deps);
    expect(gh.postings).toEqual([]);
    expect(lv.postings).toEqual([]);
  });
});

describe("fetchBoard: network failures (4.14, 4.15)", () => {
  it("a fetch rejection → network with the URL and the original cause", async () => {
    const cause = new TypeError("fetch failed");
    const h = harness([cause]);
    const error = await rejection(fetchBoard("ashby", "openai", h.deps), "network");
    expect(error.cause).toBe(cause);
    expect(error.url).toBe(ASHBY_URL);
    expect(error.status).toBeUndefined();
    expect(error.provider).toBe("ashby");
    expect(error.board).toBe("openai");
  });

  it("a fetch rejection on the Lever EU request → network with the EU URL", async () => {
    const h = harness([status(404), new TypeError("ECONNRESET")]);
    const error = await rejection(fetchBoard("lever", "palantir", h.deps), "network");
    expect(error.url).toBe(LEVER_EU_URL);
    expect(h.calls).toHaveLength(2);
  });

  it("a body-read rejection → network with the cause, and now() is not read", async () => {
    const cause = new Error("socket hang up");
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(cause);
      },
    });
    const h = harness([new Response(stream, { status: 200 })]);
    const error = await rejection(fetchBoard("greenhouse", "airbnb", h.deps), "network");
    expect(error.cause).toBe(cause);
    expect(error.url).toBe(GREENHOUSE_URL);
    expect(h.nowCalls).toEqual([]);
  });

  it("a synchronous throw from fetch → network", async () => {
    const cause = new Error("boom");
    const deps: AdapterDeps = {
      fetch: () => {
        throw cause;
      },
      now: () => T0,
    };
    const error = await rejection(fetchBoard("greenhouse", "airbnb", deps), "network");
    expect(error.cause).toBe(cause);
  });

  it("a fetch resolving with a non-Response → network (only AdapterError escapes)", async () => {
    const deps: AdapterDeps = {
      fetch: (() => Promise.resolve({})) as unknown as typeof fetch,
      now: () => T0,
    };
    const error = await rejection(fetchBoard("greenhouse", "airbnb", deps), "network");
    expect(error.cause).toBeInstanceOf(Error);
  });

  it("a throwing now() → network with the cause", async () => {
    const cause = new Error("clock broke");
    const h = harness([json(FIXTURES.greenhouse.text)]);
    const deps: AdapterDeps = {
      fetch: h.deps.fetch,
      now: () => {
        throw cause;
      },
    };
    const error = await rejection(fetchBoard("greenhouse", "airbnb", deps), "network");
    expect(error.cause).toBe(cause);
  });
});

describe("fetchBoard: argument validation without fetch (4.7, 4.8)", () => {
  const badProviders: unknown[] = [
    "workday",
    "Greenhouse",
    "LEVER",
    "",
    "__proto__",
    "toString",
    "constructor",
    "hasOwnProperty",
    undefined,
    null,
    42,
    {},
  ];

  it.each(badProviders)("provider %j → unsupported-provider, no fetch", async (provider) => {
    const h = harness([]);
    const error = await rejection(
      fetchBoard(provider as string, "airbnb", h.deps),
      "unsupported-provider",
    );
    expect(h.calls).toEqual([]);
    expect(error.url).toBeUndefined();
    expect(error.status).toBeUndefined();
    expect(error.board).toBeUndefined();
    if (typeof provider === "string") expect(error.provider).toBe(provider);
    else expect(error.provider).toBeUndefined();
  });

  it("checks the provider before the board", async () => {
    const h = harness([]);
    await rejection(fetchBoard("workday", "", h.deps), "unsupported-provider");
  });

  const badBoards: unknown[] = [
    "",
    ".",
    "..",
    "a/b",
    "../etc",
    "air bnb",
    "airbnb?x=1",
    "airbnb#x",
    "%2e%2e",
    "café",
    "a".repeat(101),
    undefined,
    null,
    7,
    ["airbnb"],
  ];

  it.each(badBoards)("board %j → invalid-board, no fetch", async (board) => {
    const h = harness([]);
    const error = await rejection(
      fetchBoard("greenhouse", board as string, h.deps),
      "invalid-board",
    );
    expect(h.calls).toEqual([]);
    expect(error.provider).toBe("greenhouse");
    expect(error.url).toBeUndefined();
    if (typeof board === "string") expect(error.board).toBe(board);
    else expect(error.board).toBeUndefined();
  });

  it("accepts a 100-character board", async () => {
    const h = harness([json('{"jobs": []}')]);
    await fetchBoard("ashby", "a".repeat(100), h.deps);
    expect(h.calls).toHaveLength(1);
  });

  it("rejects asynchronously (never throws synchronously)", () => {
    const h = harness([]);
    let promise: Promise<unknown> | undefined;
    expect(() => {
      promise = fetchBoard("workday", "airbnb", h.deps);
    }).not.toThrow();
    return expect(promise).rejects.toBeInstanceOf(AdapterError);
  });
});

describe("fetchBoard: at most two fetch calls (4.15)", () => {
  it("never makes a third call, whatever the replies", async () => {
    const sequences: Reply[][] = [
      [status(404), status(404), status(404)],
      [status(404), status(500), status(500)],
      [status(500), status(500), status(500)],
      [new TypeError("x"), new TypeError("y"), new TypeError("z")],
      [status(404), new TypeError("y"), new TypeError("z")],
    ];
    for (const provider of ["greenhouse", "lever", "ashby"] as const) {
      for (const replies of sequences) {
        const h = harness(replies);
        await expect(
          fetchBoard(provider, FIXTURES[provider].board, h.deps),
        ).rejects.toBeInstanceOf(AdapterError);
        expect(h.calls.length).toBeLessThanOrEqual(provider === "lever" ? 2 : 1);
      }
    }
  });
});
