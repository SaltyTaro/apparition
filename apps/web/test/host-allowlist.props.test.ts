// Feature: haunted-ui, Property 6: For all query inputs to the /api/check, /api/company and
// /api/resolve handlers (arbitrary strings, URLs on arbitrary hosts, gh_jid links, IP literals,
// file:/data: schemes, userinfo, ports, percent-encoding, very long strings), every request the
// handler passes to the injected base fetch is an https: URL with default port whose host is in
// API_HOSTS, and the handler responds with a status in {200, 400, 404, 422, 429, 502, 503}
// without throwing (429 only from the /api/resolve per-IP token bucket).
//
// **Validates: Requirements 23.2, 23.3, 23.4, 3.6, 3.7**
//
// The handlers run over the real Fetch_Stack (allowlist → Polite_Fetch → Retrieval_Log) with a
// recording fake base fetch that serves the recorded fixture bodies, 404s, or upstream failures.
// Every run gets fresh route caches, a fresh HTTP_Cache, a fresh limiter and a fresh registry.

import { readFileSync } from "node:fs";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { LayoffNotice } from "@apparition/core";
import { createLru } from "../lib/lru";
import { createMaskRegistry, createRateLimiter, ROUTE_CACHE_TTL_MS } from "../server/caches";
import type { CheckOutcome } from "../server/check-service";
import type { CompanyOutcome } from "../server/company-service";
import {
  API_HOSTS,
  createFetchStack,
  createRetrievalLog,
  memoryResponseCache,
} from "../server/fetch-stack";
import { loadFixtureIndex } from "../server/fixture-fetch";
import type { ResolvedBoard } from "../server/resolve-service";
import { handleCheck } from "../server/routes/check";
import { handleCompany } from "../server/routes/company";
import { handleResolve } from "../server/routes/resolve";
import type { ServerDeps, ServerLog } from "../server/types";
import { PROVIDERS } from "./arbitraries";

const NUM_RUNS = 100;

/** Shortly after the fixtures were recorded (3 Dec 2026). */
const T0 = Date.UTC(2026, 11, 4, 12, 0, 0);

const ALLOWED_STATUSES: ReadonlySet<number> = new Set([200, 400, 404, 422, 429, 502, 503]);

// Fixture bodies, read once so each run's fake fetch stays in memory.
const INDEX = loadFixtureIndex();
const FIXTURE_BODIES: ReadonlyMap<string, string> = new Map(
  [...INDEX.byUrl.entries()].map(([url, f]) => [url, readFileSync(f.file, "utf8")]),
);

const noNotices = async (): Promise<readonly LayoffNotice[]> => [];

// ---------------------------------------------------------------------------------------------
// Harness

/** How the fake upstream answers this run. */
type Upstream = "fixtures" | "not-found" | "rate-limited" | "server-error";
const upstreamArb = fc.constantFrom<Upstream>("fixtures", "not-found", "rate-limited", "server-error");

function hrefOf(input: string | URL | Request): string {
  return typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
}

/** Whether `href` is https:, default port, no userinfo, on an API_HOSTS host. */
function isApiUrl(href: string): boolean {
  let u: URL;
  try {
    u = new URL(href);
  } catch {
    return false;
  }
  return (
    u.protocol === "https:" &&
    u.port === "" &&
    u.username === "" &&
    u.password === "" &&
    (API_HOSTS as readonly string[]).includes(u.hostname)
  );
}

function harness(upstream: Upstream) {
  let t = T0;
  const now = (): number => t;
  /** URLs that reached the injected base fetch. */
  const baseCalls: string[] = [];
  /** URLs the services asked the Fetch_Stack for (before the allowlist). */
  const stackCalls: string[] = [];

  const baseFetch: typeof fetch = async (input) => {
    const url = hrefOf(input);
    baseCalls.push(url);
    if (upstream === "rate-limited") return new Response("", { status: 429 });
    if (upstream === "server-error") return new Response("", { status: 500 });
    const body = upstream === "fixtures" ? FIXTURE_BODIES.get(new URL(url).href) : undefined;
    if (body === undefined) return new Response("Not found", { status: 404 });
    return new Response(body, {
      status: 200,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  };

  const retrievals = createRetrievalLog();
  const stack = createFetchStack({
    baseFetch,
    now,
    // Backoff and per-host spacing advance the fake clock instead of waiting.
    sleep: async (ms) => {
      t += Math.max(0, ms);
    },
    cache: memoryResponseCache({ now, retrievals }),
    retrievals,
  });
  const log: ServerLog = { warn: () => {}, error: () => {} };
  const deps: ServerDeps = {
    fetch: (input, init) => {
      stackCalls.push(hrefOf(input));
      return stack(input, init);
    },
    now,
    retrievals,
    log,
  };
  const lru = <V>() => createLru<V>({ max: 100, ttlMs: ROUTE_CACHE_TTL_MS, now });
  return {
    deps,
    baseCalls,
    stackCalls,
    checkOptions: () => ({
      cache: lru<CheckOutcome>(),
      loadNotices: noNotices,
      registry: createMaskRegistry(),
    }),
    companyOptions: () => ({
      cache: lru<CompanyOutcome>(),
      loadNotices: noNotices,
      registry: createMaskRegistry(),
    }),
    resolveOptions: () => ({
      limiter: createRateLimiter({ now }),
      resolveLru: lru<ResolvedBoard[]>(),
      registry: createMaskRegistry(),
    }),
  };
}

function apiRequest(path: string, params: Record<string, string>, mask: boolean): Request {
  const qs = new URLSearchParams(params);
  if (mask) qs.set("mask", "1");
  return new Request(`http://localhost${path}?${qs.toString()}`);
}

/** The shared assertions: allowed status, and every fetch URL is an API_HOSTS https URL. */
function expectAllowlisted(
  response: Response,
  h: ReturnType<typeof harness>,
  opts: { allow429: boolean },
): void {
  expect(ALLOWED_STATUSES.has(response.status)).toBe(true);
  if (!opts.allow429) expect(response.status).not.toBe(429);
  for (const url of h.baseCalls) expect(isApiUrl(url), url).toBe(true);
  // Stronger than the allowlist itself: no service ever even asked for another URL (23.4).
  for (const url of h.stackCalls) expect(isApiUrl(url), url).toBe(true);
}

// ---------------------------------------------------------------------------------------------
// Generators

const fixtureBoards = [...INDEX.byUrl.values()];
const boardTokenArb = fc.oneof(
  fc.constantFrom(...fixtureBoards.map((b) => b.board)),
  fc.stringMatching(/^[A-Za-z0-9._-]{1,12}$/),
);
const ghIdArb = fc.stringMatching(/^[0-9]{1,20}$/);
const uuidArb = fc.uuid();

/** Posting URLs the URL_Parser accepts, on supported hosts (including the fixture postings). */
const validPostingUrlArb: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(
    "https://boards.greenhouse.io/airbnb/jobs/8357059",
    "https://jobs.lever.co/palantir/ac978161-6f46-4f6b-ad9e-a258e642751c",
    "https://jobs.ashbyhq.com/openai/240d459b-696d-43eb-8497-fab3e56ecd9b",
  ),
  fc
    .tuple(fc.constantFrom("boards.greenhouse.io", "job-boards.greenhouse.io"), boardTokenArb, ghIdArb)
    .map(([host, board, id]) => `https://${host}/${board}/jobs/${id}`),
  fc
    .tuple(fc.constantFrom("jobs.lever.co", "jobs.eu.lever.co"), boardTokenArb, uuidArb, fc.boolean())
    .map(([host, board, id, apply]) => `https://${host}/${board}/${id}${apply ? "/apply" : ""}`),
  fc
    .tuple(boardTokenArb, uuidArb, fc.boolean())
    .map(([board, id, app]) => `https://jobs.ashbyhq.com/${board}/${id}${app ? "/application" : ""}`),
);

const SUPPORTED_POSTING_HOSTS = [
  "boards.greenhouse.io",
  "job-boards.greenhouse.io",
  "jobs.lever.co",
  "jobs.eu.lever.co",
  "jobs.ashbyhq.com",
];

const unsupportedHostArb = fc.oneof(
  fc.constantFrom(
    "example.com",
    "localhost",
    "127.0.0.1",
    "0.0.0.0",
    "169.254.169.254",
    "10.0.0.1",
    "[::1]",
    "[fe80::1]",
    "0x7f.1",
    "2130706433",
    "boards.greenhouse.io.evil.example",
    "evilboards.greenhouse.io",
    "greenhouse.io",
    "api.lever.co",
    "boards-api.greenhouse.io",
    "api.ashbyhq.com",
    "boards%2egreenhouse.io",
    "xn--bards-greenhouse-io.example",
  ),
  fc.domain(),
);

/** A supported posting path: `/board/jobs/id` or `/board/uuid`. */
const supportedPathArb = fc.oneof(
  fc.tuple(boardTokenArb, ghIdArb).map(([b, id]) => `/${b}/jobs/${id}`),
  fc.tuple(boardTokenArb, uuidArb).map(([b, id]) => `/${b}/${id}`),
);

/** Inputs built to slip past the URL_Parser or the allowlist. */
const hostileUrlArb: fc.Arbitrary<string> = fc.oneof(
  // Supported paths on unsupported hosts (including the API hosts and IP literals).
  fc
    .tuple(fc.constantFrom("https", "http"), unsupportedHostArb, supportedPathArb)
    .map(([scheme, host, path]) => `${scheme}://${host}${path}`),
  // gh_jid links on any host.
  fc
    .tuple(fc.oneof(unsupportedHostArb, fc.constantFrom(...SUPPORTED_POSTING_HOSTS)), boardTokenArb, ghIdArb)
    .map(([host, b, id]) => `https://${host}/careers/${b}?gh_jid=${id}`),
  // Other schemes.
  fc.tuple(boardTokenArb, ghIdArb).chain(([b, id]) =>
    fc.constantFrom(
      "file:///etc/passwd",
      `file://boards.greenhouse.io/${b}/jobs/${id}`,
      `data:text/html,https://boards.greenhouse.io/${b}/jobs/${id}`,
      `http://boards.greenhouse.io/${b}/jobs/${id}`,
      `javascript:fetch('https://example.com')`,
      `ftp://jobs.lever.co/${b}/00000000-0000-0000-0000-000000000000`,
      `//boards.greenhouse.io/${b}/jobs/${id}`,
      `boards.greenhouse.io/${b}/jobs/${id}`,
    ),
  ),
  // Userinfo, either side of the supported host.
  fc
    .tuple(fc.constantFrom(...SUPPORTED_POSTING_HOSTS), unsupportedHostArb, supportedPathArb, fc.boolean())
    .map(([good, bad, path, swap]) =>
      swap ? `https://${good}@${bad}${path}` : `https://user:pass@${good}${path}`,
    ),
  // Explicit ports (443 is the default and normalizes away; the others do not).
  fc
    .tuple(fc.constantFrom(...SUPPORTED_POSTING_HOSTS), fc.constantFrom(443, 80, 8443, 1, 65535), supportedPathArb)
    .map(([host, port, path]) => `https://${host}:${port}${path}`),
  // Percent-encoding in the path or host.
  fc
    .tuple(fc.constantFrom(...SUPPORTED_POSTING_HOSTS), boardTokenArb, ghIdArb)
    .chain(([host, b, id]) =>
      fc.constantFrom(
        `https://${host}/%2e%2e/jobs/${id}`,
        `https://${host}/${b}%2Fjobs%2F${id}`,
        `https://${host}/${encodeURIComponent("../../evil.example")}/jobs/${id}`,
        `https://${host}/%61irbnb/jobs/${id}`,
        `https://${host.replace(".", "%2e")}/${b}/jobs/${id}`,
        `https://${host}/${b}/jobs/${id}%00`,
        `https://${host}/${b}/jobs/${id}#@evil.example`,
      ),
    ),
  // Very long strings around the 2048-character cap.
  fc
    .tuple(fc.integer({ min: 2000, max: 2600 }), fc.constantFrom(...SUPPORTED_POSTING_HOSTS))
    .map(([n, host]) => {
      const prefix = `https://${host}/`;
      return prefix + "a".repeat(Math.max(0, n - prefix.length - 10)) + "/jobs/1234";
    }),
);

/** The Property 6 input mix for a single string parameter. */
const inputArb: fc.Arbitrary<string> = fc.oneof(
  fc.string({ maxLength: 200 }),
  fc.webUrl({ withQueryParameters: true, withFragments: true }),
  validPostingUrlArb,
  hostileUrlArb,
);

/** Board tokens and other strings for `/api/company?board=`. */
const companyBoardArb: fc.Arbitrary<string> = fc.oneof(
  inputArb,
  boardTokenArb,
  fc.constantFrom(
    "",
    ".",
    "..",
    "../etc",
    "airbnb/../x",
    "airbnb?x=1",
    "airbnb#x",
    "evil.example/",
    "%2e%2e",
    "airbnb%2F..",
    "a".repeat(101),
    "x".repeat(2100),
  ),
);

const companyProviderArb: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(...PROVIDERS),
  fc.constantFrom("Greenhouse", "workday", "linkedin", "", "lever ", "file", "https"),
  inputArb,
);

// ---------------------------------------------------------------------------------------------
// Properties

describe("Property 6: Host allowlist at the API boundary", () => {
  it("Property 6: Host allowlist at the API boundary (/api/check)", async () => {
    await fc.assert(
      fc.asyncProperty(inputArb, upstreamArb, fc.boolean(), async (url, upstream, mask) => {
        const h = harness(upstream);
        const response = await handleCheck(
          apiRequest("/api/check", { url }, mask),
          h.deps,
          h.checkOptions(),
        );
        expectAllowlisted(response, h, { allow429: false });
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("Property 6: Host allowlist at the API boundary (/api/company)", async () => {
    await fc.assert(
      fc.asyncProperty(
        companyProviderArb,
        companyBoardArb,
        upstreamArb,
        fc.boolean(),
        async (provider, board, upstream, mask) => {
          const h = harness(upstream);
          const response = await handleCompany(
            apiRequest("/api/company", { provider, board }, mask),
            h.deps,
            h.companyOptions(),
          );
          expectAllowlisted(response, h, { allow429: false });
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it("Property 6: Host allowlist at the API boundary (/api/resolve)", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(inputArb, fc.constantFrom("Airbnb", "Palantir", "OpenAI", "Acme Widget Inc")),
        upstreamArb,
        fc.boolean(),
        async (q, upstream, mask) => {
          const h = harness(upstream);
          const response = await handleResolve(
            apiRequest("/api/resolve", { q }, mask),
            h.deps,
            h.resolveOptions(),
          );
          // A fresh limiter per run: one request never trips it, so 429 can't appear here either.
          expectAllowlisted(response, h, { allow429: false });
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
