// Unit tests for the server services (task 5.10; Requirements 9.5, 18.4, 18.5, 20.2, 20.4, 22.5,
// 22.8, 23.8).
//
// Each test builds ServerDeps from the real Fetch_Stack over a recording fake base fetch that
// serves the recorded fixtures (`createFixtureFetch`), with a no-op sleep, a controllable clock
// and fresh route caches. The global fetch stays stubbed by test/setup.ts.
import { describe, expect, it } from "vitest";
import type { LayoffNotice } from "@apparition/core";
import { createLru } from "../lib/lru";
import { ROUTE_CACHE_TTL_MS } from "../server/caches";
import { checkPosting, type CheckOutcome } from "../server/check-service";
import { companyReport, stripDescription, type CompanyOutcome } from "../server/company-service";
import { createServerDeps } from "../server/deps";
import {
  createFetchStack,
  createRetrievalLog,
  memoryResponseCache,
} from "../server/fetch-stack";
import { createFixtureFetch, loadFixtureIndex } from "../server/fixture-fetch";
import {
  MAX_RESOLVE_CALLS,
  resolveCompany,
  type ResolvedBoard,
} from "../server/resolve-service";
import type { ServerDeps, ServerLog } from "../server/types";

const INDEX = loadFixtureIndex();

const AIRBNB_API = "https://boards-api.greenhouse.io/v1/boards/airbnb/jobs?content=true";
const AIRBNB_POSTING = "https://boards.greenhouse.io/airbnb/jobs/8357059";
const LEVER_POSTING =
  "https://jobs.lever.co/palantir/ac978161-6f46-4f6b-ad9e-a258e642751c";
const ASHBY_POSTING =
  "https://jobs.ashbyhq.com/openai/240d459b-696d-43eb-8497-fab3e56ecd9b";

/** Shortly after the fixtures were recorded (3 Dec 2026). */
const T0 = Date.UTC(2026, 11, 4, 12, 0, 0);

const noNotices = async (): Promise<readonly LayoffNotice[]> => [];

type Override = (url: string) => Response | undefined;

function hrefOf(input: string | URL | Request): string {
  return typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
}

/**
 * ServerDeps over the real Fetch_Stack. The base fetch records every URL it is asked for, lets
 * `override` answer first, and otherwise serves the fixtures (404 for unknown boards).
 */
function harness(override?: Override) {
  let t = T0;
  const now = (): number => t;
  const calls: string[] = [];
  const fixtures = createFixtureFetch(INDEX);
  const baseFetch: typeof fetch = async (input, init) => {
    const url = hrefOf(input);
    calls.push(url);
    return override?.(url) ?? fixtures(input, init);
  };
  const retrievals = createRetrievalLog();
  const warnings: string[] = [];
  const errors: string[] = [];
  const log: ServerLog = {
    warn: (m) => warnings.push(m),
    error: (m) => errors.push(m),
  };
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
    warnings,
    errors,
    advance(ms: number) {
      t += ms;
    },
    checkLru: () => lru<CheckOutcome>(),
    companyLru: () => lru<CompanyOutcome>(),
    resolveLru: () => lru<ResolvedBoard[]>(),
  };
}

/**
 * The `fetchBoard`-equivalent key of a board API URL: `provider:token`. The Lever global and EU
 * URLs for one token share a key, since one `fetchBoard` call may request both.
 */
function boardKey(url: string): string {
  const u = new URL(url);
  const seg = u.pathname.split("/").filter((s) => s !== "");
  if (u.hostname === "boards-api.greenhouse.io") return `greenhouse:${seg[2]}`;
  if (u.hostname === "api.lever.co" || u.hostname === "api.eu.lever.co") return `lever:${seg[2]}`;
  if (u.hostname === "api.ashbyhq.com") return `ashby:${seg[2]}`;
  return `other:${url}`;
}

const status = (code: number) => () => new Response("", { status: code });

describe("checkPosting", () => {
  it("scores a fixture posting and cites the board API", async () => {
    const h = harness();
    const result = await checkPosting(AIRBNB_POSTING, h.deps, {
      cache: h.checkLru(),
      loadNotices: noNotices,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { posting, verdict, board } = result.value;
    expect(posting.id).toBe("8357059");
    expect(verdict.ref).toMatchObject({ provider: "greenhouse", board: "airbnb", id: "8357059" });
    expect(verdict.score).toBeGreaterThanOrEqual(0);
    expect(verdict.score).toBeLessThanOrEqual(100);
    expect(verdict.computedAt).toBe(T0);
    expect(board).toMatchObject({ provider: "greenhouse", board: "airbnb", sourceUrl: AIRBNB_API });
    expect(board.retrievedAt).toBe(T0);
    expect(h.calls).toEqual([AIRBNB_API]);
  });

  it.each([LEVER_POSTING, ASHBY_POSTING])("scores the fixture posting %s", async (url) => {
    const h = harness();
    const result = await checkPosting(url, h.deps, { cache: h.checkLru(), loadNotices: noNotices });
    expect(result.ok).toBe(true);
  });

  it("answers posting-not-listed (404) with the board's source link (9.5)", async () => {
    const h = harness();
    const cache = h.checkLru();
    const url = "https://boards.greenhouse.io/airbnb/jobs/1";
    const result = await checkPosting(url, h.deps, { cache, loadNotices: noNotices });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatchObject({ kind: "posting-not-listed", status: 404 });
    expect(result.error.board).toMatchObject({ sourceUrl: AIRBNB_API, retrievedAt: T0 });

    // 404 results are cached (22.8).
    await checkPosting(url, h.deps, { cache, loadNotices: noNotices });
    expect(h.calls).toHaveLength(1);
  });

  it("answers board-not-found (404) for an unknown board (18.4)", async () => {
    const h = harness();
    const result = await checkPosting("https://boards.greenhouse.io/nosuchboard/jobs/42", h.deps, {
      cache: h.checkLru(),
      loadNotices: noNotices,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatchObject({ kind: "board-not-found", status: 404 });
    expect(result.error.board).toBeUndefined();
  });

  it("answers 503 upstream-busy when the board API rate-limits, and does not cache it (18.5)", async () => {
    let limited = true;
    const h = harness((url) => (limited && url === AIRBNB_API ? status(429)() : undefined));
    const cache = h.checkLru();
    const result = await checkPosting(AIRBNB_POSTING, h.deps, { cache, loadNotices: noNotices });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatchObject({ kind: "upstream-busy", status: 503 });

    limited = false;
    const again = await checkPosting(AIRBNB_POSTING, h.deps, { cache, loadNotices: noNotices });
    expect(again.ok).toBe(true);
  });

  it("serves a second call from the LRU without fetching (22.5)", async () => {
    const h = harness();
    const cache = h.checkLru();
    const first = await checkPosting(AIRBNB_POSTING, h.deps, { cache, loadNotices: noNotices });
    const callsAfterFirst = h.calls.length;
    // Without an LRU hit this deps.fetch would throw, so any fetchBoard call would fail the test.
    const second = await checkPosting(
      AIRBNB_POSTING,
      { ...h.deps, fetch: () => Promise.reject(new Error("fetchBoard called")) },
      { cache, loadNotices: noNotices },
    );
    expect(second).toBe(first);
    expect(h.calls).toHaveLength(callsAfterFirst);
  });

  it("cites the original retrieval time on an HTTP_Cache hit (23.8, Assumption A2)", async () => {
    const h = harness();
    await checkPosting(AIRBNB_POSTING, h.deps, { cache: h.checkLru(), loadNotices: noNotices });
    h.advance(20 * 60 * 1000);

    // A fresh route cache forces fetchBoard, which the HTTP_Cache answers.
    const result = await checkPosting(AIRBNB_POSTING, h.deps, {
      cache: h.checkLru(),
      loadNotices: noNotices,
    });
    expect(h.calls).toEqual([AIRBNB_API]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.board.retrievedAt).toBe(T0);
    expect(result.value.posting.retrievedAt).toBe(T0);
    expect(result.value.verdict.computedAt).toBe(T0 + 20 * 60 * 1000);
    const evidence = result.value.verdict.signals.flatMap((s) => s.evidence);
    for (const item of evidence.filter((e) => e.sourceUrl === AIRBNB_API)) {
      expect(item.retrievedAt).toBe(T0);
    }
  });

  it("returns intake errors without any fetch", async () => {
    const h = harness();
    const opts = { cache: h.checkLru(), loadNotices: noNotices };
    expect(await checkPosting("", h.deps, opts)).toMatchObject({ ok: false, error: { status: 400 } });
    expect(await checkPosting("https://example.com/jobs/1", h.deps, opts)).toMatchObject({
      ok: false,
      error: { kind: "unsupported-url", status: 422 },
    });
    expect(h.calls).toEqual([]);
  });
});

describe("companyReport", () => {
  it("reports a fixture board with every description stripped", async () => {
    const h = harness();
    const result = await companyReport("greenhouse", "airbnb", h.deps, {
      cache: h.companyLru(),
      loadNotices: noNotices,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const postings = Object.values(result.value.postingsById);
    expect(postings.length).toBeGreaterThan(0);
    for (const p of postings) expect(p.descriptionText).toBe("");
    expect(result.value.board).toMatchObject({ sourceUrl: AIRBNB_API, retrievedAt: T0 });
    expect(result.value.layoffs).toEqual([]);
  });

  it("stripDescription blanks only the description and leaves the input alone", async () => {
    const h = harness();
    const result = await checkPosting(AIRBNB_POSTING, h.deps, {
      cache: h.checkLru(),
      loadNotices: noNotices,
    });
    if (!result.ok) throw new Error("expected a result");
    const original = result.value.posting;
    expect(original.descriptionText.length).toBeGreaterThan(0);
    const stripped = stripDescription(original);
    expect(stripped).toEqual({ ...original, descriptionText: "" });
    expect(original.descriptionText.length).toBeGreaterThan(0);
  });

  it.each([
    ["an unknown provider", "workday", "airbnb"],
    ["a non-string provider", 42, "airbnb"],
    ["an invalid board", "greenhouse", "../etc"],
  ])("answers 400 for %s without fetching", async (_label, provider, board) => {
    const h = harness();
    const result = await companyReport(provider, board, h.deps, {
      cache: h.companyLru(),
      loadNotices: noNotices,
    });
    expect(result).toMatchObject({ ok: false, error: { kind: "bad-request", status: 400 } });
    expect(h.calls).toEqual([]);
  });

  it("answers board-not-found (404) after trying both Lever hosts", async () => {
    const h = harness();
    const result = await companyReport("lever", "nosuchboard", h.deps, {
      cache: h.companyLru(),
      loadNotices: noNotices,
    });
    expect(result).toMatchObject({ ok: false, error: { kind: "board-not-found", status: 404 } });
    expect(h.calls.map((u) => new URL(u).hostname)).toEqual(["api.lever.co", "api.eu.lever.co"]);
  });

  it("names a board without a feed company name from the census seed list (C6)", async () => {
    const h = harness();
    const result = await companyReport("lever", "palantir", h.deps, {
      cache: h.companyLru(),
      loadNotices: noNotices,
      loadSeedNames: async () => new Map([["lever:palantir", "Palantir Technologies"]]),
    });
    if (!result.ok) throw new Error("expected a result");
    expect(result.value.board.companyName).toBe("Palantir Technologies");
  });

  it("serves an LRU hit that still cites the original retrieval time", async () => {
    const h = harness();
    const cache = h.companyLru();
    const first = await companyReport("greenhouse", "airbnb", h.deps, { cache, loadNotices: noNotices });
    h.advance(10 * 60 * 1000);
    const second = await companyReport("greenhouse", "AirBnB", h.deps, { cache, loadNotices: noNotices });
    expect(second).toBe(first);
    expect(h.calls).toHaveLength(1);
    if (!second.ok) throw new Error("expected a result");
    expect(second.value.board.retrievedAt).toBe(T0);
  });

  it("answers 503 when rate-limited", async () => {
    const h = harness((url) => (url === AIRBNB_API ? status(429)() : undefined));
    const result = await companyReport("greenhouse", "airbnb", h.deps, {
      cache: h.companyLru(),
      loadNotices: noNotices,
    });
    expect(result).toMatchObject({ ok: false, error: { kind: "upstream-busy", status: 503 } });
  });
});

describe("resolveCompany", () => {
  it("finds the fixture board for a company name", async () => {
    const h = harness();
    const result = await resolveCompany("Airbnb", h.deps, { resolveLru: h.resolveLru() });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual([
      expect.objectContaining({
        provider: "greenhouse",
        board: "airbnb",
        sourceUrl: AIRBNB_API,
        retrievedAt: T0,
      }),
    ]);
    expect(result.value[0]?.postingCount).toBeGreaterThan(0);
  });

  it(`makes at most ${MAX_RESOLVE_CALLS} fetchBoard calls for a long name (20.2)`, async () => {
    const h = harness();
    // Four distinct candidate tokens: words joined, hyphenated, and both without the suffixes.
    const result = await resolveCompany("Acme Widget Holdings Inc", h.deps, {
      resolveLru: h.resolveLru(),
    });
    expect(result).toEqual({ ok: true, value: [] });
    const boardCalls = new Set(h.calls.map(boardKey));
    expect(boardCalls.size).toBeGreaterThan(3);
    expect(boardCalls.size).toBeLessThanOrEqual(MAX_RESOLVE_CALLS);
    // Raw requests: one per board call, plus at most one Lever EU fallback per Lever call.
    const leverCalls = [...boardCalls].filter((k) => k.startsWith("lever:")).length;
    expect(h.calls.length).toBeLessThanOrEqual(boardCalls.size + leverCalls);
  });

  it("answers an empty 200 when every board is simply missing, and caches it", async () => {
    const h = harness();
    const lru = h.resolveLru();
    const result = await resolveCompany("Nobody Here", h.deps, { resolveLru: lru });
    expect(result).toEqual({ ok: true, value: [] });
    const callsAfterFirst = h.calls.length;
    expect(await resolveCompany("  nobody   HERE ", h.deps, { resolveLru: lru })).toEqual({
      ok: true,
      value: [],
    });
    expect(h.calls).toHaveLength(callsAfterFirst);
  });

  it("answers 503 when nothing is found and a board API failed, and does not cache it (20.4)", async () => {
    let busy = true;
    const h = harness((url) => (busy && url.includes("api.ashbyhq.com") ? status(503)() : undefined));
    const lru = h.resolveLru();
    const result = await resolveCompany("Nobody Here", h.deps, { resolveLru: lru });
    expect(result).toMatchObject({ ok: false, error: { kind: "upstream-busy", status: 503 } });
    expect(h.warnings.length).toBeGreaterThan(0);

    busy = false;
    expect(await resolveCompany("Nobody Here", h.deps, { resolveLru: lru })).toEqual({
      ok: true,
      value: [],
    });
  });

  it("lists the boards found even when another provider failed", async () => {
    const h = harness((url) => (url.includes("api.ashbyhq.com") ? status(429)() : undefined));
    const result = await resolveCompany("Airbnb", h.deps, { resolveLru: h.resolveLru() });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.map((b) => `${b.provider}:${b.board}`)).toEqual(["greenhouse:airbnb"]);
  });

  it("cites the original retrieval time when the board comes from the HTTP_Cache", async () => {
    const h = harness();
    await resolveCompany("Airbnb", h.deps, { resolveLru: h.resolveLru() });
    h.advance(15 * 60 * 1000);
    const result = await resolveCompany("Airbnb", h.deps, { resolveLru: h.resolveLru() });
    if (!result.ok) throw new Error("expected a result");
    expect(result.value[0]?.retrievedAt).toBe(T0);
    expect(h.calls.filter((u) => u === AIRBNB_API)).toHaveLength(1);
  });

  it("answers 400 for an empty or over-long query without fetching", async () => {
    const h = harness();
    for (const q of ["", "   ", "x".repeat(101), 7]) {
      expect(await resolveCompany(q, h.deps, { resolveLru: h.resolveLru() })).toMatchObject({
        ok: false,
        error: { status: 400 },
      });
    }
    expect(h.calls).toEqual([]);
  });
});

describe("createServerDeps in fixture mode", () => {
  it("checks a fixture posting and cites the fixture's recorded time", async () => {
    const log: ServerLog = { warn: () => {}, error: () => {} };
    const deps = createServerDeps({ fixtures: "1", index: INDEX, log });
    const recordedAt = INDEX.byUrl.get(AIRBNB_API)?.retrievedAt;
    expect(recordedAt).toBeDefined();
    const result = await checkPosting(AIRBNB_POSTING, deps, {
      cache: createLru<CheckOutcome>({ max: 10, ttlMs: ROUTE_CACHE_TTL_MS, now: deps.now }),
      loadNotices: noNotices,
    });
    if (!result.ok) throw new Error("expected a result");
    expect(result.value.board.retrievedAt).toBe(recordedAt);
    expect(deps.now()).toBe(INDEX.latestRetrievedAt);
  });
});
