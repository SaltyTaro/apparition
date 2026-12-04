// Route-handler tests (task 7.6; Requirements 31.7, 18.1–18.6, 19.1–19.5, 20.1–20.5, 21.1–21.5,
// 22.1–22.4, 24.8, 27.2).
//
// Each test calls a handler with a real `Request` and injected deps: the real Fetch_Stack over a
// recording fake base fetch that serves the recorded fixtures (same pattern as
// test/services.test.ts), fresh route caches, a fresh Mask_Registry and, for /api/resolve, a fresh
// limiter. The global fetch stays stubbed by test/setup.ts, so nothing touches the network.
import { describe, expect, it } from "vitest";
import { WEIGHTS, type LayoffNotice } from "@apparition/core";
import { createLru } from "../lib/lru";
import { createMaskRegistry, createRateLimiter, RESOLVE_LIMIT, ROUTE_CACHE_TTL_MS } from "../server/caches";
import type { CheckOutcome } from "../server/check-service";
import type { CompanyOutcome } from "../server/company-service";
import { createFetchStack, createRetrievalLog, memoryResponseCache } from "../server/fetch-stack";
import { createFixtureFetch, loadFixtureIndex } from "../server/fixture-fetch";
import { API_LINK_KEYS, NO_STORE, SHORT_CACHE_HEADER, STANDARD_CACHE_HEADER } from "../server/http";
import type { ResolvedBoard } from "../server/resolve-service";
import { CENSUS_UNAVAILABLE_BODY, handleCensus } from "../server/routes/census";
import { handleCheck } from "../server/routes/check";
import { handleCompany } from "../server/routes/company";
import { handleResolve } from "../server/routes/resolve";
import type { ServerDeps, ServerLog } from "../server/types";
import { validCensusSummary } from "./census-fixture";

const INDEX = loadFixtureIndex();

const AIRBNB_API = "https://boards-api.greenhouse.io/v1/boards/airbnb/jobs?content=true";
const AIRBNB_POSTING = "https://boards.greenhouse.io/airbnb/jobs/8357059";
const LEVER_POSTING = "https://jobs.lever.co/palantir/ac978161-6f46-4f6b-ad9e-a258e642751c";
const ASHBY_POSTING = "https://jobs.ashbyhq.com/openai/240d459b-696d-43eb-8497-fab3e56ecd9b";

/** Shortly after the fixtures were recorded (3 Dec 2026). */
const T0 = Date.UTC(2026, 11, 4, 12, 0, 0);

const noNotices = async (): Promise<readonly LayoffNotice[]> => [];

type Override = (url: string) => Response | undefined;

function hrefOf(input: string | URL | Request): string {
  return typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
}

/** ServerDeps over the real Fetch_Stack with a recording fixture base fetch. */
function harness(override?: Override) {
  const now = (): number => T0;
  const calls: string[] = [];
  const fixtures = createFixtureFetch(INDEX);
  const baseFetch: typeof fetch = async (input, init) => {
    const url = hrefOf(input);
    calls.push(url);
    return override?.(url) ?? fixtures(input, init);
  };
  const retrievals = createRetrievalLog();
  const log: ServerLog = { warn: () => {}, error: () => {} };
  const deps: ServerDeps = {
    fetch: createFetchStack({
      baseFetch,
      now,
      sleep: async () => {},
      cache: memoryResponseCache({ now, retrievals }),
      retrievals,
    }),
    now,
    retrievals,
    log,
  };
  const lru = <V>() => createLru<V>({ max: 100, ttlMs: ROUTE_CACHE_TTL_MS, now });
  return {
    deps,
    calls,
    now,
    check: () => ({ cache: lru<CheckOutcome>(), loadNotices: noNotices, registry: createMaskRegistry() }),
    company: () => ({ cache: lru<CompanyOutcome>(), loadNotices: noNotices, registry: createMaskRegistry() }),
    resolve: () => ({
      resolveLru: lru<ResolvedBoard[]>(),
      limiter: createRateLimiter({ now }),
      registry: createMaskRegistry(),
    }),
  };
}

const status = (code: number) => () => new Response("", { status: code });

function req(path: string, headers?: Record<string, string>): Request {
  return new Request(`https://apparition.test${path}`, headers ? { headers } : undefined);
}

const q = encodeURIComponent;

/** Asserts the shared API headers for `res` and returns the parsed JSON body. */
async function expectJson(res: Response, code: number): Promise<Record<string, unknown>> {
  expect(res.status).toBe(code);
  const expected =
    code === 429 ? NO_STORE : code === 502 || code === 503 ? SHORT_CACHE_HEADER : STANDARD_CACHE_HEADER;
  expect(res.headers.get("Cache-Control")).toBe(expected);
  expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(res.headers.get("Content-Type")).toMatch(/^application\/json/);
  return (await res.json()) as Record<string, unknown>;
}

async function expectError(res: Response, code: number, kind: string): Promise<Record<string, unknown>> {
  const body = await expectJson(res, code);
  expect(body.error).toMatchObject({ kind, message: expect.any(String) });
  expect(body).not.toHaveProperty("coverage");
  return body;
}

/** Every string at a non-link key of `value`, with its path. */
function nonLinkStrings(value: unknown, path = "$", out: [string, string][] = []): [string, string][] {
  if (typeof value === "string") out.push([path, value]);
  else if (Array.isArray(value)) value.forEach((v, i) => nonLinkStrings(v, `${path}[${i}]`, out));
  else if (value !== null && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (API_LINK_KEYS.has(k)) continue;
      nonLinkStrings(v, `${path}.${k}`, out);
    }
  }
  return out;
}

/** Every string at a link key of `value`. */
function linkStrings(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((v) => linkStrings(v, out));
  else if (value !== null && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (API_LINK_KEYS.has(k) && typeof v === "string") out.push(v);
      else linkStrings(v, out);
    }
  }
  return out;
}

/** A bounded, case-insensitive occurrence of `name` (the Masker's matching rule). */
const bounded = (name: string) => new RegExp(`(?<![\\p{L}\\p{N}])${name}(?![\\p{L}\\p{N}])`, "iu");

function expectMasked(body: unknown, name: string): void {
  const leaks = nonLinkStrings(body).filter(([, s]) => bounded(name).test(s));
  expect(leaks).toEqual([]);
  expect(JSON.stringify(body)).toContain("Company A");
}

// ---------------------------------------------------------------------------------------------

describe("GET /api/check", () => {
  it("answers 200 { verdict, posting, description, board, coverage } (18.1, 22.1, 22.4, 27.2)", async () => {
    const h = harness();
    const res = await handleCheck(req(`/api/check?url=${q(AIRBNB_POSTING)}`), h.deps, h.check());
    const body = await expectJson(res, 200);
    expect(Object.keys(body).sort()).toEqual(["board", "coverage", "description", "posting", "verdict"]);
    expect(body.coverage).toBe(WEIGHTS.coverageStatement);
    expect(body.verdict).toMatchObject({ ref: { provider: "greenhouse", board: "airbnb", id: "8357059" } });
    expect(body.posting).toMatchObject({ id: "8357059" });
    expect(body.board).toMatchObject({ provider: "greenhouse", board: "airbnb", sourceUrl: AIRBNB_API });
    expect(body).not.toHaveProperty("external");
  });

  it.each([LEVER_POSTING, ASHBY_POSTING])("answers 200 for the fixture posting %s", async (url) => {
    const h = harness();
    const body = await expectJson(await handleCheck(req(`/api/check?url=${q(url)}`), h.deps, h.check()), 200);
    expect(body.coverage).toBe(WEIGHTS.coverageStatement);
  });

  it("serves the second call from the route cache without a base fetch (22.5)", async () => {
    const h = harness();
    const opts = h.check();
    const path = `/api/check?url=${q(AIRBNB_POSTING)}`;
    const first = await (await handleCheck(req(path), h.deps, opts)).json();
    const callsAfterFirst = h.calls.length;
    expect(callsAfterFirst).toBeGreaterThan(0);
    const second = await expectJson(await handleCheck(req(path), h.deps, opts), 200);
    expect(h.calls).toHaveLength(callsAfterFirst);
    expect(second).toEqual(first);
  });

  it("masks company names and board tokens with mask=1 but keeps link fields (24.8)", async () => {
    const h = harness();
    const res = await handleCheck(req(`/api/check?url=${q(AIRBNB_POSTING)}&mask=1`), h.deps, h.check());
    const body = await expectJson(res, 200);
    expectMasked(body, "airbnb");
    expect(body.board).toMatchObject({ sourceUrl: AIRBNB_API });
    const links = linkStrings(body);
    expect(links).toContain(AIRBNB_API);
    expect(links.some((l) => l.includes("airbnb"))).toBe(true);
    expect(body.coverage).toBe(WEIGHTS.coverageStatement);
  });

  it.each([
    ["missing url", "/api/check"],
    ["empty url", "/api/check?url="],
    ["a company name", "/api/check?url=Airbnb"],
    ["an over-long url", `/api/check?url=${q(`${AIRBNB_POSTING}?x=${"a".repeat(2100)}`)}`],
  ])("answers 400 bad-request for %s without fetching (18.2)", async (_, path) => {
    const h = harness();
    await expectError(await handleCheck(req(path), h.deps, h.check()), 400, "bad-request");
    expect(h.calls).toEqual([]);
  });

  it("answers 422 unsupported-url for an unsupported host without fetching (18.3)", async () => {
    const h = harness();
    const res = await handleCheck(req(`/api/check?url=${q("https://example.com/jobs/1")}`), h.deps, h.check());
    await expectError(res, 422, "unsupported-url");
    expect(h.calls).toEqual([]);
  });

  it("answers 404 board-not-found for an unknown board (18.4)", async () => {
    const h = harness();
    const url = "https://boards.greenhouse.io/nosuchboard/jobs/42";
    const body = await expectError(await handleCheck(req(`/api/check?url=${q(url)}`), h.deps, h.check()), 404, "board-not-found");
    expect(body).not.toHaveProperty("board");
  });

  it("answers 404 posting-not-listed with the board record (18.4)", async () => {
    const h = harness();
    const url = "https://boards.greenhouse.io/airbnb/jobs/1";
    const body = await expectError(await handleCheck(req(`/api/check?url=${q(url)}`), h.deps, h.check()), 404, "posting-not-listed");
    expect(body.board).toMatchObject({ provider: "greenhouse", board: "airbnb", sourceUrl: AIRBNB_API });
  });

  it("answers 503 upstream-busy when the board API rate-limits (18.5, 22.2)", async () => {
    const h = harness((url) => (url === AIRBNB_API ? status(429)() : undefined));
    const res = await handleCheck(req(`/api/check?url=${q(AIRBNB_POSTING)}`), h.deps, h.check());
    await expectError(res, 503, "upstream-busy");
  });

  it("answers 502 upstream-error with no upstream body on a server error (18.6, 22.2)", async () => {
    const h = harness((url) =>
      url === AIRBNB_API ? new Response("UPSTREAM-SECRET-BODY", { status: 500 }) : undefined,
    );
    const res = await handleCheck(req(`/api/check?url=${q(AIRBNB_POSTING)}`), h.deps, h.check());
    const text = await res.clone().text();
    await expectError(res, 502, "upstream-error");
    expect(text).not.toContain("UPSTREAM-SECRET-BODY");
  });
});

// ---------------------------------------------------------------------------------------------

describe("GET /api/company", () => {
  it("answers 200 { board, report, layoffs, cards, coverage } (19.1, 27.2)", async () => {
    const h = harness();
    const res = await handleCompany(req("/api/company?provider=greenhouse&board=airbnb"), h.deps, h.company());
    const body = await expectJson(res, 200);
    expect(Object.keys(body).sort()).toEqual(["board", "cards", "coverage", "layoffs", "report"]);
    expect(body.coverage).toBe(WEIGHTS.coverageStatement);
    expect(body.board).toMatchObject({ provider: "greenhouse", board: "airbnb", sourceUrl: AIRBNB_API });
    expect(Array.isArray(body.cards)).toBe(true);
    expect((body.cards as unknown[]).length).toBeGreaterThan(0);
    expect(Array.isArray(body.layoffs)).toBe(true);
    // No posting description is sent (29.5).
    expect(JSON.stringify(body)).not.toMatch(/"description"\s*:\s*"[^"]{200,}/);
  });

  it.each([
    ["lever", "palantir"],
    ["ashby", "openai"],
  ])("answers 200 for the fixture board %s/%s", async (provider, board) => {
    const h = harness();
    const res = await handleCompany(req(`/api/company?provider=${provider}&board=${board}`), h.deps, h.company());
    const body = await expectJson(res, 200);
    expect(body.board).toMatchObject({ provider, board });
  });

  it("serves the second call from the route cache without a base fetch (22.5)", async () => {
    const h = harness();
    const opts = h.company();
    const path = "/api/company?provider=greenhouse&board=airbnb";
    const first = await (await handleCompany(req(path), h.deps, opts)).json();
    const callsAfterFirst = h.calls.length;
    expect(callsAfterFirst).toBeGreaterThan(0);
    const second = await expectJson(await handleCompany(req(path), h.deps, opts), 200);
    expect(h.calls).toHaveLength(callsAfterFirst);
    expect(second).toEqual(first);
  });

  it("masks the company with mask=1, keeps links and adds mask=1 to card hrefs (24.8)", async () => {
    const h = harness();
    const res = await handleCompany(req("/api/company?provider=greenhouse&board=airbnb&mask=1"), h.deps, h.company());
    const body = await expectJson(res, 200);
    expectMasked(body, "airbnb");
    expect(body.board).toMatchObject({ sourceUrl: AIRBNB_API });
    for (const card of body.cards as { href: string }[]) expect(card.href).toMatch(/[?&]mask=1(&|$)/);
  });

  it.each([
    ["missing params", "/api/company"],
    ["an unknown provider", "/api/company?provider=workday&board=airbnb"],
    ["an invalid board", `/api/company?provider=greenhouse&board=${q("../etc")}`],
  ])("answers 400 bad-request for %s without fetching (19.2)", async (_, path) => {
    const h = harness();
    await expectError(await handleCompany(req(path), h.deps, h.company()), 400, "bad-request");
    expect(h.calls).toEqual([]);
  });

  it("answers 404 board-not-found for an unknown board (19.3)", async () => {
    const h = harness();
    const res = await handleCompany(req("/api/company?provider=greenhouse&board=nosuchboard"), h.deps, h.company());
    await expectError(res, 404, "board-not-found");
  });

  it("answers 503 upstream-busy when rate-limited (19.4)", async () => {
    const h = harness((url) => (url === AIRBNB_API ? status(429)() : undefined));
    const res = await handleCompany(req("/api/company?provider=greenhouse&board=airbnb"), h.deps, h.company());
    await expectError(res, 503, "upstream-busy");
  });

  it("answers 502 upstream-error with no upstream body on a server error (19.5)", async () => {
    const h = harness((url) =>
      url === AIRBNB_API ? new Response("UPSTREAM-SECRET-BODY", { status: 500 }) : undefined,
    );
    const res = await handleCompany(req("/api/company?provider=greenhouse&board=airbnb"), h.deps, h.company());
    const text = await res.clone().text();
    await expectError(res, 502, "upstream-error");
    expect(text).not.toContain("UPSTREAM-SECRET-BODY");
  });
});

// ---------------------------------------------------------------------------------------------

describe("GET /api/resolve", () => {
  it("answers 200 { boards, coverage } listing the boards found (20.1, 27.2)", async () => {
    const h = harness();
    const body = await expectJson(await handleResolve(req("/api/resolve?q=Airbnb"), h.deps, h.resolve()), 200);
    expect(Object.keys(body).sort()).toEqual(["boards", "coverage"]);
    expect(body.coverage).toBe(WEIGHTS.coverageStatement);
    const boards = body.boards as ResolvedBoard[];
    expect(boards).toContainEqual(
      expect.objectContaining({ provider: "greenhouse", board: "airbnb", sourceUrl: AIRBNB_API }),
    );
    for (const b of boards) expect(b.postingCount).toBeGreaterThan(0);
  });

  it("serves the second call from the route cache without a base fetch (22.5)", async () => {
    const h = harness();
    const opts = h.resolve();
    const first = await (await handleResolve(req("/api/resolve?q=Airbnb"), h.deps, opts)).json();
    const callsAfterFirst = h.calls.length;
    expect(callsAfterFirst).toBeGreaterThan(0);
    const second = await expectJson(await handleResolve(req("/api/resolve?q=Airbnb"), h.deps, opts), 200);
    expect(h.calls).toHaveLength(callsAfterFirst);
    expect(second).toEqual(first);
  });

  it("masks found boards with mask=1 but keeps sourceUrl (24.8)", async () => {
    const h = harness();
    const body = await expectJson(await handleResolve(req("/api/resolve?q=Airbnb&mask=1"), h.deps, h.resolve()), 200);
    expectMasked(body, "airbnb");
    expect(linkStrings(body)).toContain(AIRBNB_API);
  });

  it.each([
    ["missing q", "/api/resolve"],
    ["blank q", "/api/resolve?q=%20%20"],
    ["over-long q", `/api/resolve?q=${"a".repeat(101)}`],
  ])("answers 400 bad-request for %s without fetching (20.3)", async (_, path) => {
    const h = harness();
    await expectError(await handleResolve(req(path), h.deps, h.resolve()), 400, "bad-request");
    expect(h.calls).toEqual([]);
  });

  it("answers 503 upstream-busy when nothing is found and a board API failed (20.4)", async () => {
    const h = harness((url) => (url.includes("greenhouse") ? status(500)() : undefined));
    const res = await handleResolve(req("/api/resolve?q=Nobody%20Here"), h.deps, h.resolve());
    await expectError(res, 503, "upstream-busy");
  });

  it(`answers 429 with no-store after ${RESOLVE_LIMIT} requests from one IP, without fetching (20.5, 22.3)`, async () => {
    const h = harness();
    const opts = h.resolve();
    const ip = { "x-forwarded-for": "203.0.113.7" };
    // The limiter runs before `q` is read, so cheap 400s count toward the limit.
    for (let i = 0; i < RESOLVE_LIMIT; i++) {
      expect((await handleResolve(req("/api/resolve", ip), h.deps, opts)).status).toBe(400);
    }
    const res = await handleResolve(req("/api/resolve?q=Airbnb", ip), h.deps, opts);
    await expectError(res, 429, "rate-limited");
    expect(h.calls).toEqual([]);

    // Another client IP is not limited.
    const other = await handleResolve(req("/api/resolve?q=Airbnb", { "x-forwarded-for": "198.51.100.1" }), h.deps, opts);
    expect(other.status).toBe(200);
  });
});

// ---------------------------------------------------------------------------------------------

describe("GET /api/census", () => {
  const CSV = "provider,board,postings\ngreenhouse,acme,60\n";

  function census(opts: { summary?: boolean; csv?: string | undefined } = {}) {
    const csvRequests: string[] = [];
    const summary = opts.summary === false ? undefined : validCensusSummary();
    return {
      csvRequests,
      options: {
        loadSummary: async () => summary,
        loadCsv: async (name: string) => {
          csvRequests.push(name);
          return "csv" in opts ? opts.csv : CSV;
        },
        log: { warn: () => {}, error: () => {} } satisfies ServerLog,
        registry: createMaskRegistry(),
      },
    };
  }

  it.each(["/api/census", "/api/census?format=json"])("answers 200 with the summary unchanged for %s (21.1)", async (path) => {
    const c = census();
    const body = await expectJson(await handleCensus(req(path), c.options), 200);
    expect(body).toEqual(JSON.parse(JSON.stringify(validCensusSummary())));
    expect(body).not.toHaveProperty("coverage");
  });

  it("answers 200 text/csv with the file named by csvFile (21.2, 21.5)", async () => {
    const c = census();
    const res = await handleCensus(req(`/api/census?format=csv&file=${q("../../etc/passwd")}`), c.options);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toMatch(/^text\/csv/);
    expect(res.headers.get("Cache-Control")).toBe(STANDARD_CACHE_HEADER);
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="census-2026.csv"');
    expect(await res.text()).toBe(CSV);
    expect(c.csvRequests).toEqual(["census-2026.csv"]);
  });

  it("answers 404 { available: false } with no valid summary (21.3)", async () => {
    for (const path of ["/api/census", "/api/census?format=csv"]) {
      const c = census({ summary: false });
      const body = await expectJson(await handleCensus(req(path), c.options), 404);
      expect(body).toEqual(CENSUS_UNAVAILABLE_BODY);
    }
  });

  it("answers 404 { available: false } when the named CSV is missing (21.3)", async () => {
    const c = census({ csv: undefined });
    const body = await expectJson(await handleCensus(req("/api/census?format=csv"), c.options), 404);
    expect(body).toEqual({ available: false });
  });

  it("answers 400 bad-request for another format (21.4)", async () => {
    const c = census();
    await expectError(await handleCensus(req("/api/census?format=xml"), c.options), 400, "bad-request");
    expect(c.csvRequests).toEqual([]);
  });

  it("masks company rows with mask=1 but keeps boardSourceUrl (24.8)", async () => {
    const c = census();
    const body = await expectJson(await handleCensus(req("/api/census?mask=1"), c.options), 200);
    for (const name of ["acme", "globex", "initech"]) {
      const leaks = nonLinkStrings(body).filter(([, s]) => bounded(name).test(s));
      expect(leaks).toEqual([]);
    }
    const rows = body.companyRows as { boardSourceUrl: string }[];
    expect(rows.map((r) => r.boardSourceUrl)).toEqual(
      validCensusSummary().companyRows.map((r) => r.boardSourceUrl),
    );
  });
});
