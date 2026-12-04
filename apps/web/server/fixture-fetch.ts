// Fixture_Mode base fetch (design.md "Integration and end-to-end testing", Requirement 33.1).
//
// `fixtureFetch` stands in for `globalThis.fetch` underneath the real Fetch_Stack, so the
// allowlist, Polite_Fetch, Retrieval_Log and cache all still run. It answers a GET for a board
// API URL with the recorded response in `packages/core/test/fixtures/<provider>/<board>.json`
// and every other request with a 404. It never touches the network and never writes.
//
// Which URL maps to which file comes from each fixture's sidecar `<board>.meta.json`, whose
// `sourceUrl` is exactly the URL core's `fetchBoard` builds for that board (for example
// `https://boards-api.greenhouse.io/v1/boards/airbnb/jobs?content=true`). Building the index
// from the sidecars means no part of a request URL is ever used as a file path.
//
// server/ is the Web_App's I/O layer, so this file may touch the disk (read-only).

import { readdirSync, readFileSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Provider } from "@apparition/core";
import { repoRoot } from "./data";

/** The fixture directory, relative to the repo root. */
export const FIXTURE_DIR = path.join("packages", "core", "test", "fixtures");

const PROVIDERS: readonly Provider[] = ["greenhouse", "lever", "ashby"];

/** One recorded board response. */
export interface FixtureBoard {
  provider: Provider;
  /** Board token: the fixture file name without `.json`. */
  board: string;
  /** The board API URL the response was recorded from (`URL.href`). */
  sourceUrl: string;
  /** When the response was recorded, Epoch_Ms (UTC). */
  retrievedAt: number;
  /** Absolute path of the recorded body. */
  file: string;
}

export interface FixtureIndex {
  /** Fixture boards keyed by normalized `sourceUrl`. */
  byUrl: ReadonlyMap<string, FixtureBoard>;
  /** The latest sidecar `retrievedAt`, or `undefined` when no fixture was found. */
  latestRetrievedAt: number | undefined;
}

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

function listJson(dir: string): string[] {
  try {
    return readdirSync(dir).filter((name) => name.endsWith(".json") && !name.endsWith(".meta.json"));
  } catch {
    return [];
  }
}

/** Reads `{ sourceUrl, retrievedAt }` from a sidecar, or `undefined` when it is unusable. */
function readSidecar(file: string): { sourceUrl: string; retrievedAt: number } | undefined {
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
  if (typeof json !== "object" || json === null) return undefined;
  const { sourceUrl, retrievedAt } = json as Record<string, unknown>;
  if (typeof sourceUrl !== "string" || typeof retrievedAt !== "string") return undefined;
  let href: string;
  try {
    href = new URL(sourceUrl).href;
  } catch {
    return undefined;
  }
  const ms = Date.parse(retrievedAt);
  if (!Number.isFinite(ms)) return undefined;
  return { sourceUrl: href, retrievedAt: ms };
}

/**
 * Indexes `<dir>/<provider>/<board>.json` files that have a usable `<board>.meta.json` sidecar.
 * Files without a sidecar (and directories that are not providers) are ignored. Synchronous and
 * small: it reads only the sidecars, once per process.
 */
export function loadFixtureIndex(dir: string = path.join(repoRoot(), FIXTURE_DIR)): FixtureIndex {
  const byUrl = new Map<string, FixtureBoard>();
  let latest: number | undefined;
  for (const provider of PROVIDERS) {
    const providerDir = path.join(dir, provider);
    for (const name of listJson(providerDir)) {
      const board = name.slice(0, -".json".length);
      const file = path.join(providerDir, name);
      const sidecar = readSidecar(path.join(providerDir, `${board}.meta.json`));
      if (sidecar === undefined || !isFile(file)) continue;
      byUrl.set(sidecar.sourceUrl, { provider, board, file, ...sidecar });
      if (latest === undefined || sidecar.retrievedAt > latest) latest = sidecar.retrievedAt;
    }
  }
  return { byUrl, latestRetrievedAt: latest };
}

/** The URL and method of `fetch(input, init)`, or `undefined` when the URL does not parse. */
function requestOf(
  input: string | URL | Request,
  init?: RequestInit,
): { href: string; method: string } | undefined {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  try {
    return { href: new URL(raw).href, method };
  } catch {
    return undefined;
  }
}

function notFound(): Response {
  return new Response("Not found (fixture mode)", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

/**
 * A `fetch` over `index`: a GET whose URL equals a fixture's `sourceUrl` resolves with a 200
 * carrying the recorded body; anything else (another URL, another method, an unreadable file)
 * resolves with a 404. Never rejects for a well-formed call.
 */
export function createFixtureFetch(index: FixtureIndex): typeof fetch {
  return async function fixtureFetch(
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> {
    const req = requestOf(input, init);
    if (req === undefined || req.method !== "GET") return notFound();
    const fixture = index.byUrl.get(req.href);
    if (fixture === undefined) return notFound();
    let body: string;
    try {
      body = await readFile(fixture.file, "utf8");
    } catch {
      return notFound();
    }
    return new Response(body, {
      status: 200,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  };
}

let defaultIndex: FixtureIndex | undefined;

/** The process-wide index over the repo's fixtures, read on first use. */
export function fixtureIndex(): FixtureIndex {
  defaultIndex ??= loadFixtureIndex();
  return defaultIndex;
}

/** `createFixtureFetch` over the repo's `packages/core/test/fixtures/` (Fixture_Mode base fetch). */
export const fixtureFetch: typeof fetch = (input, init) =>
  createFixtureFetch(fixtureIndex())(input, init);
