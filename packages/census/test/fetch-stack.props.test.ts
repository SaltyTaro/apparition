// Property test for the Fetch_Stack allowlist (census-mcp design.md, Property 23).
//
// The reference model below states the rule from the design in terms of the WHATWG URL parser
// (the parser `fetch` itself uses), written independently of fetch-stack.ts: `https:`, default
// port, no userinfo, and a host name exactly equal to an allowed host (IP literals and
// trailing-dot or look-alike hosts are never in the allowed set).
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFetchStack, isAllowedUrl, MCP_HOSTS, PIPELINE_HOSTS, seedUrlAllowed } from "../src/io/fetch-stack.js";
import { arbUrlNear, arbUrlString, MCP_ALLOWED_HOSTS } from "./arbitraries.js";

/** The pipeline hosts written out independently of fetch-stack.ts (Requirement 2.9). */
const PIPELINE_ALLOWED_HOSTS: readonly string[] = MCP_ALLOWED_HOSTS.filter((h) => h !== "web.archive.org");

function parse(text: string): URL | undefined {
  try {
    return new URL(text);
  } catch {
    return undefined;
  }
}

/** Reference host rule (Requirements 15.13, 23.10). */
function hostRuleAccepts(text: string, hosts: readonly string[]): boolean {
  const url = parse(text);
  if (url === undefined) return false;
  return (
    url.protocol === "https:" &&
    url.port === "" &&
    url.username === "" &&
    url.password === "" &&
    hosts.includes(url.hostname)
  );
}

/** Reference seed rule (Requirement 2.9): `href` equals `u`, or `u` on the Lever EU host. */
function seedRuleAccepts(text: string, apiUrl: string): boolean {
  const url = parse(text);
  const seed = new URL(apiUrl);
  if (url === undefined) return false;
  if (url.href === seed.href) return true;
  if (seed.hostname !== "api.lever.co") return false;
  return url.href === seed.href.replace("https://api.lever.co/", "https://api.eu.lever.co/");
}

/** A valid seed `api_url` for one of the providers, as seeds.ts would accept it. */
const arbSeedApiUrl: fc.Arbitrary<string> = fc
  .tuple(fc.integer({ min: 0, max: 3 }), fc.stringMatching(/^[a-z0-9][a-z0-9-]{0,15}$/))
  .map(([kind, token]) => {
    switch (kind) {
      case 0:
        return `https://boards-api.greenhouse.io/v1/boards/${token}/jobs?content=true`;
      case 1:
        return `https://api.lever.co/v0/postings/${token}?mode=json`;
      case 2:
        return `https://api.eu.lever.co/v0/postings/${token}?mode=json`;
      default:
        return `https://api.ashbyhq.com/posting-api/job-board/${token}?includeCompensation=true`;
    }
  });

/** A Fetch_Stack over a counting fake network and a virtual clock. */
function countingStack(cacheDir: string, hosts: readonly string[], allowUrl?: (url: URL) => boolean) {
  let clock = Date.UTC(2026, 11, 3, 18, 0, 0);
  let calls = 0;
  const baseFetch: typeof fetch = async () => {
    calls += 1;
    return new Response("{}", { status: 200 });
  };
  const { fetch: stackFetch } = createFetchStack({
    hosts,
    cacheDir,
    offline: false,
    baseFetch,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    ...(allowUrl === undefined ? {} : { allowUrl }),
  });
  return { stackFetch, calls: () => calls };
}

let cacheDir: string;
beforeAll(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), "apparition-fetch-stack-props-"));
});
afterAll(async () => {
  await rm(cacheDir, { recursive: true, force: true });
});

describe("fetch-stack allowlist", () => {
  // Feature: census-mcp, Property 23: The fetch allowlist accepts only permitted URLs
  it("Property 23: The fetch allowlist accepts only permitted URLs (host rule, MCP and pipeline)", () => {
    expect([...MCP_HOSTS].sort()).toEqual([...MCP_ALLOWED_HOSTS].sort());
    expect([...PIPELINE_HOSTS].sort()).toEqual([...PIPELINE_ALLOWED_HOSTS].sort());
    fc.assert(
      fc.property(arbUrlString, (text) => {
        const url = parse(text);
        const mcp = url !== undefined && isAllowedUrl(url, MCP_HOSTS);
        const pipeline = url !== undefined && isAllowedUrl(url, PIPELINE_HOSTS);
        expect(mcp).toBe(hostRuleAccepts(text, MCP_ALLOWED_HOSTS));
        expect(pipeline).toBe(hostRuleAccepts(text, PIPELINE_ALLOWED_HOSTS));
      }),
      { numRuns: 1000 },
    );
  });

  // Feature: census-mcp, Property 23: The fetch allowlist accepts only permitted URLs
  it("Property 23: The fetch allowlist accepts only permitted URLs (pipeline seed rule)", () => {
    fc.assert(
      fc.property(
        arbSeedApiUrl.chain((u) => fc.tuple(fc.constant(u), arbUrlNear(u))),
        ([u, text]) => {
          const url = parse(text);
          const accepted = url !== undefined && isAllowedUrl(url, PIPELINE_HOSTS, seedUrlAllowed(u));
          expect(accepted).toBe(hostRuleAccepts(text, PIPELINE_ALLOWED_HOSTS) && seedRuleAccepts(text, u));
        },
      ),
      { numRuns: 500 },
    );
  });

  // Feature: census-mcp, Property 23: The fetch allowlist accepts only permitted URLs
  it("Property 23: The fetch allowlist accepts only permitted URLs (a refused URL makes no inner call)", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          arbUrlString.map((text) => ({ text, seed: undefined as string | undefined })),
          arbSeedApiUrl.chain((u) => arbUrlNear(u).map((text) => ({ text, seed: u as string | undefined }))),
        ),
        fc.boolean(),
        async ({ text, seed }, asUrlObject) => {
          const hosts = seed === undefined ? MCP_HOSTS : PIPELINE_HOSTS;
          const allowUrl = seed === undefined ? undefined : seedUrlAllowed(seed);
          const expected =
            seed === undefined
              ? hostRuleAccepts(text, MCP_ALLOWED_HOSTS)
              : hostRuleAccepts(text, PIPELINE_ALLOWED_HOSTS) && seedRuleAccepts(text, seed);
          const { stackFetch, calls } = countingStack(cacheDir, hosts, allowUrl);
          const parsed = parse(text);
          const input: string | URL = asUrlObject && parsed !== undefined ? parsed : text;
          if (expected) {
            const response = await stackFetch(input);
            expect(response.status).toBe(200);
          } else {
            await expect(stackFetch(input)).rejects.toThrow("host not allowed");
            expect(calls()).toBe(0);
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});
