// Unit tests for the `company_report` tool (Requirements 17.1–17.9). A fake Context with an
// in-memory fetch; the network is never touched.
import { describe, expect, it } from "vitest";
import { buildNoticeIndex, type CensusBoard } from "@apparition/census";
import { createRetrievalLog } from "@apparition/census/io";

import type { Config, Context } from "../src/context.js";
import type { DataStore } from "../src/data.js";
import { companyReport, matchSeeds } from "../src/tools/company-report.js";

const NOW = Date.UTC(2026, 5, 1);
const DAY = 86_400_000;

function greenhouseBody(company: string, ids: number[]): string {
  return JSON.stringify({
    jobs: ids.map((id, i) => ({
      id,
      title: `Engineer ${i}`,
      absolute_url: `https://boards.greenhouse.io/x/jobs/${id}`,
      updated_at: new Date(NOW - 10 * DAY).toISOString(),
      first_published: new Date(NOW - (400 - i) * DAY).toISOString(),
      company_name: company,
      location: { name: "Remote" },
      content: "",
    })),
    meta: { total: ids.length },
  });
}

interface Fake {
  ctx: Context;
  calls: string[];
  clockReads: () => number;
}

function fakeContext(opts: { seeds?: CensusBoard[]; boards?: Record<string, string> }): Fake {
  const calls: string[] = [];
  let reads = 0;
  const retrievals = createRetrievalLog();
  const fakeFetch: typeof fetch = async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    const body = opts.boards?.[url];
    if (body === undefined) return new Response("not found", { status: 404 });
    retrievals.record(url, NOW - 5_000);
    return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
  };
  const data: DataStore = {
    seeds: async () => opts.seeds ?? [],
    companies: async () => undefined,
    summary: async () => undefined,
    notices: async () => ({
      read: { notices: [], dropped: 0, states: [], available: false },
      index: buildNoticeIndex([]),
    }),
  } as unknown as DataStore; // only the methods the tool calls are faked
  const ctx: Context = {
    clock: () => {
      reads++;
      return NOW;
    },
    fetch: fakeFetch,
    retrievals,
    log: () => {},
    data,
    config: {} as Config,
  };
  return { ctx, calls, clockReads: () => reads };
}

const ghUrl = (token: string): string => `https://boards-api.greenhouse.io/v1/boards/${token}/jobs?content=true`;

const SEED: CensusBoard = {
  provider: "greenhouse",
  token: "acmeco",
  company: "Acme Corp",
  seedRow: 1,
  sourceUrl: ghUrl("acmeco"),
  retrievedAt: NOW - DAY,
};

describe("company_report", () => {
  it("rejects both forms without fetching (17.2)", async () => {
    const { ctx, calls } = fakeContext({});
    const result = await companyReport({ company: "Acme", provider: "lever", board: "acme" }, ctx);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ error: { kind: "invalid-arguments" } });
    expect(calls).toEqual([]);
  });

  it("resolves from a census seed and reads the clock once (17.3, 17.9)", async () => {
    const { ctx, calls, clockReads } = fakeContext({
      seeds: [SEED],
      boards: { [ghUrl("acmeco")]: greenhouseBody("Acme Corp", [1, 2]) },
    });
    const result = await companyReport({ company: "ACME corp, inc." }, ctx);
    expect(result.isError).toBeUndefined();
    expect(calls).toEqual([ghUrl("acmeco")]);
    expect(clockReads()).toBe(1);
    const out = result.structuredContent as { resolution: string; boards: { board: string; retrievedAt: string; topPostings: unknown[] }[] };
    expect(out.resolution).toBe("census-seed");
    expect(out.boards).toHaveLength(1);
    expect(out.boards[0]?.board).toBe("acmeco");
    expect(out.boards[0]?.retrievedAt).toBe(new Date(NOW - 5_000).toISOString());
    expect(out.boards[0]?.topPostings).toHaveLength(2);
  });

  it("guesses tokens, at most 3 per provider, when no seed matches (17.4)", async () => {
    const { ctx, calls } = fakeContext({ boards: { [ghUrl("globex")]: greenhouseBody("Globex", [7]) } });
    const result = await companyReport({ company: "Globex" }, ctx);
    expect(result.isError).toBeUndefined();
    expect((result.structuredContent as { resolution: string }).resolution).toBe("token-guess");
    const hosts = new Map<string, number>();
    for (const url of calls) hosts.set(new URL(url).host, (hosts.get(new URL(url).host) ?? 0) + 1);
    expect(hosts.get("boards-api.greenhouse.io")).toBeLessThanOrEqual(3);
    expect(hosts.get("api.ashbyhq.com")).toBeLessThanOrEqual(3);
  });

  it("returns no-board-found when no guess loads (17.6)", async () => {
    const { ctx } = fakeContext({});
    const result = await companyReport({ company: "Nobody Here" }, ctx);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ error: { kind: "no-board-found" } });
    expect(result.content[0].text).toContain("Nobody Here");
  });

  it("uses the given board directly and maps a 404 to board-not-found", async () => {
    const ok = fakeContext({ boards: { [ghUrl("acme")]: greenhouseBody("Acme", [3]) } });
    const found = await companyReport({ provider: "greenhouse", board: "acme" }, ok.ctx);
    expect((found.structuredContent as { resolution: string }).resolution).toBe("given");
    expect(ok.calls).toEqual([ghUrl("acme")]);

    const missing = fakeContext({});
    const result = await companyReport({ provider: "greenhouse", board: "gone" }, missing.ctx);
    expect(result.structuredContent).toMatchObject({ error: { kind: "board-not-found" } });
  });

  it("matches seeds by normalized name or token, case-insensitively", () => {
    expect(matchSeeds([SEED], "acme")).toHaveLength(1);
    expect(matchSeeds([SEED], "ACMECO")).toHaveLength(1);
    expect(matchSeeds([SEED], "Acme Labs")).toHaveLength(0);
  });
});
