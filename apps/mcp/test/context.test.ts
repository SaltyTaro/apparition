// Unit tests for src/context.ts: readEnv (Requirements 15.8, 15.10, 15.11, 15.12) and the
// Context's single Fetch_Stack (15.8, 15.11, 15.13). Env objects are plain literals; nothing reads
// process.env. The network is an injected fake.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createContext, defaultRepoRoot, readEnv, type Config } from "../src/context.js";

const ROOT = resolve("/repo");
const HOUR_MS = 3_600_000;

describe("readEnv", () => {
  it("uses the documented defaults when nothing is set", () => {
    const warnings: string[] = [];
    const config = readEnv({}, ROOT, (l) => warnings.push(l));
    expect(config).toEqual({
      dataDir: join(ROOT, "census/data"),
      cacheDir: join(ROOT, ".cache"),
      ttlMs: 6 * HOUR_MS,
      offline: false,
      repoRoot: ROOT,
    });
    expect(warnings).toEqual([]);
  });

  it("reads every variable, resolving relative paths against the repo root", () => {
    const config = readEnv(
      {
        APPARITION_DATA_DIR: "fixtures/data",
        APPARITION_CACHE_DIR: "/tmp/apparition-cache",
        APPARITION_CACHE_TTL_HOURS: "0.5",
        APPARITION_OFFLINE: "1",
      },
      ROOT,
      () => undefined,
    );
    expect(config.dataDir).toBe(join(ROOT, "fixtures/data"));
    expect(config.cacheDir).toBe(resolve("/tmp/apparition-cache"));
    expect(config.ttlMs).toBe(0.5 * HOUR_MS);
    expect(config.offline).toBe(true);
  });

  it("treats blank values as unset", () => {
    const warnings: string[] = [];
    const config = readEnv(
      { APPARITION_DATA_DIR: "  ", APPARITION_CACHE_TTL_HOURS: "", APPARITION_OFFLINE: " " },
      ROOT,
      (l) => warnings.push(l),
    );
    expect(config.dataDir).toBe(join(ROOT, "census/data"));
    expect(config.ttlMs).toBe(6 * HOUR_MS);
    expect(config.offline).toBe(false);
    expect(warnings).toEqual([]);
  });

  it.each(["abc", "0", "-3", "1e3", "0x10", "Infinity", "6h"])(
    "falls back to 6 hours with one warning for TTL %j",
    (value) => {
      const warnings: string[] = [];
      const config = readEnv({ APPARITION_CACHE_TTL_HOURS: value }, ROOT, (l) => warnings.push(l));
      expect(config.ttlMs).toBe(6 * HOUR_MS);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain("APPARITION_CACHE_TTL_HOURS");
    },
  );

  it("turns on Offline_Mode only for the exact value 1", () => {
    for (const value of ["true", "yes", "0", "11"]) {
      expect(readEnv({ APPARITION_OFFLINE: value }, ROOT, () => undefined).offline).toBe(false);
    }
    expect(readEnv({ APPARITION_OFFLINE: " 1 " }, ROOT, () => undefined).offline).toBe(true);
  });
});

describe("defaultRepoRoot", () => {
  it("is three levels above the module, for both the bundle and the source", () => {
    expect(defaultRepoRoot("file:///repo/apps/mcp/dist/server.mjs")).toBe("/repo/");
    expect(defaultRepoRoot("file:///repo/apps/mcp/src/context.ts")).toBe("/repo/");
  });
});

describe("createContext", () => {
  const BOARD_URL = "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true";
  let cacheDir: string;
  let calls: { url: string; userAgent: string | null }[];
  const baseFetch: typeof fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    calls.push({ url, userAgent: new Headers(init?.headers).get("user-agent") });
    return new Response('{"jobs":[]}', { status: 200, headers: { "content-type": "application/json" } });
  };

  function config(offline: boolean): Config {
    return { dataDir: join(cacheDir, "data"), cacheDir, ttlMs: 6 * HOUR_MS, offline, repoRoot: cacheDir };
  }

  beforeEach(async () => {
    cacheDir = await mkdtemp(join(tmpdir(), "apparition-mcp-ctx-"));
    calls = [];
  });
  afterEach(async () => {
    await rm(cacheDir, { recursive: true, force: true });
  });

  it("sends allowed requests through the injected fetch with the Apparition User-Agent", async () => {
    const ctx = createContext(config(false), { baseFetch, now: () => 1_000, sleep: async () => undefined });
    const res = await ctx.fetch(BOARD_URL);
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.userAgent).toMatch(/^Apparition\/0\.1 /);
    expect(ctx.retrievals.get(BOARD_URL)).toBe(1_000);
    expect(ctx.clock()).toBe(1_000);
    expect(ctx.history).toBeUndefined();
  });

  it("answers a repeat request from the Response_Cache with the first retrieval time", async () => {
    let t = 1_000;
    const deps = { baseFetch, now: () => t, sleep: async () => undefined };
    await createContext(config(false), deps).fetch(BOARD_URL);
    t = 2_000;
    const second = createContext(config(false), deps);
    await (await second.fetch(BOARD_URL)).text();
    expect(calls).toHaveLength(1);
    expect(second.retrievals.get(BOARD_URL)).toBe(1_000);
  });

  it("refuses hosts outside the MCP allowlist without calling the network", async () => {
    const ctx = createContext(config(false), { baseFetch, now: () => 0, sleep: async () => undefined });
    await expect(ctx.fetch("https://example.com/jobs")).rejects.toThrow("host not allowed");
    await expect(ctx.fetch("https://www.linkedin.com/jobs/view/1")).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  it("makes no network request in Offline_Mode when the cache has no entry", async () => {
    const ctx = createContext(config(true), { baseFetch, now: () => 0, sleep: async () => undefined });
    await expect(ctx.fetch(BOARD_URL)).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  it("routes log lines to the injected logger", () => {
    const lines: string[] = [];
    const ctx = createContext(config(false), { baseFetch, log: (l) => lines.push(l) });
    ctx.log("hello");
    expect(lines).toEqual(["hello"]);
  });
});
