// Unit tests for src/tools/check-posting.ts (Requirements 15.14, 15.15, 16.1–16.9). The fetch
// is a fake that serves the recorded Greenhouse Airbnb fixture; the network is never used.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createRetrievalLog } from "@apparition/census/io";
import { describe, expect, it } from "vitest";

import type { Context } from "../src/context.js";
import { parseNoticesText, type DataStore } from "../src/data.js";
import { checkPosting } from "../src/tools/check-posting.js";

const FIXTURE = readFileSync(
  fileURLToPath(new URL("../../../packages/core/test/fixtures/greenhouse/airbnb.json", import.meta.url)),
  "utf8",
);
const API = "https://boards-api.greenhouse.io/v1/boards/airbnb/jobs?content=true";
const NOW = Date.UTC(2026, 11, 3, 20, 0, 0);
const RETRIEVED = Date.UTC(2026, 11, 3, 19, 3, 20);
const POSTING = "https://boards.greenhouse.io/airbnb/jobs/8357059";

const WARN = JSON.stringify({
  meta: { states: ["CA"], retrievedAt: "2026-12-01T12:00:00Z" },
  notices: [{ company: "Airbnb, Inc.", noticeDate: "2026-10-01", state: "CA", sourceUrl: "https://example.org/ca/9" }],
});

interface Fake {
  ctx: Context;
  fetched: string[];
  clockReads: () => number;
}

function fakeContext(opts: { status?: number; seedCompany?: string } = {}): Fake {
  const fetched: string[] = [];
  let reads = 0;
  const retrievals = createRetrievalLog();
  const fakeFetch = ((input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    fetched.push(url);
    retrievals.record(url, RETRIEVED);
    const status = opts.status ?? 200;
    return Promise.resolve(
      new Response(status === 200 ? FIXTURE : "{}", { status, headers: { "content-type": "application/json" } }),
    );
  }) as typeof fetch;
  const data: DataStore = {
    seeds: () =>
      Promise.resolve(
        opts.seedCompany === undefined
          ? []
          : [{ provider: "greenhouse", token: "AirBnB", company: opts.seedCompany, seedRow: 1, sourceUrl: API, retrievedAt: RETRIEVED }],
      ),
    companies: () => Promise.resolve(undefined),
    summary: () => Promise.resolve(undefined),
    notices: () => Promise.resolve(parseNoticesText(WARN)),
  };
  const ctx = {
    clock: () => {
      reads += 1;
      return NOW;
    },
    fetch: fakeFetch,
    retrievals,
    log: () => undefined,
    data,
  } as unknown as Context; // config is never read by the tool.
  return { ctx, fetched, clockReads: () => reads };
}

type Out = {
  posting: { id: string; notListed?: true };
  verdict: { score: number; band: string };
  board: { sourceUrl: string; retrievedAt: string; companyName?: string; companyNameFrom?: string };
  layoffNotices: { sourceUrl: string }[];
  history: { status: string };
  coverageStatement: string;
};

describe("checkPosting", () => {
  it("scores a listed posting from the board, with the logged retrieval time", async () => {
    const { ctx, fetched, clockReads } = fakeContext({ seedCompany: "Airbnb" });
    const result = await checkPosting({ url: POSTING }, ctx);
    expect(result.isError).toBeUndefined();
    expect(clockReads()).toBe(1);
    expect(fetched).toEqual([API]);
    const out = result.structuredContent as Out;
    expect(out.posting.id).toBe("8357059");
    expect(out.board.sourceUrl).toBe(API);
    expect(out.board.retrievedAt).toBe(new Date(RETRIEVED).toISOString());
    expect(out.board.companyNameFrom).toBe("census-seed");
    expect(out.layoffNotices.map((n) => n.sourceUrl)).toEqual(["https://example.org/ca/9"]);
    expect(out.history.status).toBe("not-requested");
    expect(out.verdict.score).toBeGreaterThanOrEqual(0);
    expect(result.content[0].text).toContain(out.coverageStatement);
  });

  it("reports history as unavailable when it is requested", async () => {
    const { ctx } = fakeContext();
    const result = await checkPosting({ url: POSTING, includeHistory: true }, ctx);
    expect((result.structuredContent as Out).history.status).toBe("unavailable");
  });

  it("rejects bad arguments and unsupported links without fetching", async () => {
    const { ctx, fetched } = fakeContext();
    const kinds: string[] = [];
    for (const args of [{}, { url: "https://example.com/jobs/1" }, { url: "https://careers.airbnb.com/positions/1?gh_jid=8357059" }]) {
      const result = await checkPosting(args, ctx);
      expect(result.isError).toBe(true);
      kinds.push((result.structuredContent as { error: { kind: string } }).error.kind);
    }
    expect(kinds).toEqual(["invalid-arguments", "unsupported-board", "need-board-link"]);
    expect(fetched).toEqual([]);
  });

  it("gives posting-not-listed with the board source when the id is absent", async () => {
    const { ctx } = fakeContext();
    const result = await checkPosting({ url: "https://boards.greenhouse.io/airbnb/jobs/1" }, ctx);
    expect(result.isError).toBe(true);
    expect((result.structuredContent as { error: { kind: string } }).error.kind).toBe("posting-not-listed");
    expect(result.content[0].text).toContain(API);
  });

  it("maps a missing board to board-not-found", async () => {
    const { ctx } = fakeContext({ status: 404 });
    const result = await checkPosting({ url: POSTING }, ctx);
    expect((result.structuredContent as { error: { kind: string } }).error.kind).toBe("board-not-found");
  });
});
