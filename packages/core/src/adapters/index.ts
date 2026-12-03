// The Adapter (`fetchBoard`, requirements.md Requirement 4).
//
// I/O layer: fetches one company's job board through the injected `deps.fetch` (normally a
// Polite_Fetch) and hands the parsed body to the provider's pure Normalizer. It never touches the
// global `fetch` or `Date.now()`; time comes from `deps.now()`. Retries, backoff, rate limiting
// and caching are Polite_Fetch's job: this module makes at most two `fetch` calls, the second
// only for the Lever EU fallback.

import { isBoardSegment } from "../parse-url.js";
import { AdapterError, type AdapterErrorDetails, type Board, type Provider } from "../types.js";
import { normalizeAshby } from "./ashby.js";
import { normalizeGreenhouse } from "./greenhouse.js";
import { normalizeLever } from "./lever.js";
import { isRecord } from "./shared.js";

/** The `User-Agent` sent on every request (Apparition_User_Agent, Requirement 4.5). */
const APPARITION_USER_AGENT = "Apparition/0.1 (+https://github.com/SaltyTaro/apparition)";

/** Everything the Adapter needs from the outside world. */
export interface AdapterDeps {
  /** Injected `fetch`, normally a Polite_Fetch. The global `fetch` is never used. */
  fetch: typeof fetch;
  /** Current time, Epoch_Ms. Read once, after the response body arrives. */
  now(): number;
}

type Normalizer = (body: unknown, board: string, sourceUrl: string, retrievedAt: number) => Board;

interface ProviderSpec {
  /** Board API URLs in request order; the second is a fallback used only after a 404. */
  urls(board: string): readonly string[];
  /** Top-level shape check of the parsed body (Requirement 4.13). */
  hasShape(body: unknown): boolean;
  normalize: Normalizer;
}

const hasJobsArray = (body: unknown): boolean => isRecord(body) && Array.isArray(body.jobs);

const PROVIDERS: Readonly<Record<Provider, ProviderSpec>> = {
  greenhouse: {
    urls: (board) => [`https://boards-api.greenhouse.io/v1/boards/${board}/jobs?content=true`],
    hasShape: hasJobsArray,
    normalize: normalizeGreenhouse,
  },
  lever: {
    urls: (board) => [
      `https://api.lever.co/v0/postings/${board}?mode=json`,
      `https://api.eu.lever.co/v0/postings/${board}?mode=json`,
    ],
    hasShape: (body) => Array.isArray(body),
    normalize: normalizeLever,
  },
  ashby: {
    urls: (board) => [
      `https://api.ashbyhq.com/posting-api/job-board/${board}?includeCompensation=true`,
    ],
    hasShape: hasJobsArray,
    normalize: normalizeAshby,
  },
};

function isProvider(value: unknown): value is Provider {
  return typeof value === "string" && Object.hasOwn(PROVIDERS, value);
}

/** Discards an unread response body without letting a cancel failure escape. */
function discardBody(response: Response): void {
  try {
    response.body?.cancel().catch(() => undefined);
  } catch {
    // A body that cannot be cancelled is simply left for garbage collection.
  }
}

function statusError(status: number, details: AdapterErrorDetails): AdapterError {
  const at = `HTTP ${status} from ${details.url ?? "the board API"}`;
  if (status === 404) return new AdapterError("not-found", `Board not found: ${at}`, details);
  if (status === 429) return new AdapterError("rate-limited", `Rate limited: ${at}`, details);
  if (status >= 500 && status <= 599) {
    return new AdapterError("server-error", `Server error: ${at}`, details);
  }
  return new AdapterError("http-error", `Unexpected status: ${at}`, details);
}

/**
 * Fetches and normalizes one job board.
 *
 * Validates `provider` and `board` before any request. Sends one GET with the Apparition
 * User-Agent through `deps.fetch`; for Lever, a 404 from the global host is followed by exactly
 * one request to the EU host, whose response is final. A 2xx response whose body is JSON of the
 * provider's top-level shape resolves with the Normalizer's Board, using the final request URL
 * as `sourceUrl` and `deps.now()` (read after the body arrives) as `retrievedAt`.
 *
 * Rejects only with {@link AdapterError}: `unsupported-provider`, `invalid-board`, `not-found`,
 * `rate-limited`, `server-error`, `http-error`, `malformed` or `network`.
 */
export async function fetchBoard(
  provider: string,
  board: string,
  deps: AdapterDeps,
): Promise<Board> {
  // Arguments come from callers (API routes, MCP tools), so they are checked at runtime too.
  const asked: unknown = provider;
  if (!isProvider(asked)) {
    throw new AdapterError(
      "unsupported-provider",
      `Unsupported provider: ${typeof asked === "string" ? JSON.stringify(asked) : typeof asked}`,
      typeof asked === "string" ? { provider: asked } : {},
    );
  }
  const askedBoard: unknown = board;
  if (!isBoardSegment(askedBoard)) {
    throw new AdapterError(
      "invalid-board",
      `Invalid board: ${typeof askedBoard === "string" ? JSON.stringify(askedBoard) : typeof askedBoard}`,
      typeof askedBoard === "string" ? { provider: asked, board: askedBoard } : { provider: asked },
    );
  }

  const spec = PROVIDERS[asked];
  const base = { provider: asked, board: askedBoard };
  let url: string | undefined;

  try {
    const urls = spec.urls(askedBoard);
    let response: Response | undefined;
    for (const [index, candidate] of urls.entries()) {
      url = candidate;
      response = await deps.fetch(candidate, {
        method: "GET",
        headers: { "User-Agent": APPARITION_USER_AGENT },
      });
      // Only a 404 moves on to the fallback URL (Lever EU, Requirement 4.3).
      if (response.status !== 404 || index === urls.length - 1) break;
      discardBody(response);
    }
    if (response === undefined || url === undefined) throw new Error("no request was made");

    const details: AdapterErrorDetails = { ...base, url, status: response.status };
    if (response.status < 200 || response.status > 299) {
      discardBody(response);
      throw statusError(response.status, details);
    }

    const text = await response.text();
    const retrievedAt = deps.now();

    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch (cause) {
      throw new AdapterError("malformed", `Response body is not JSON: ${url}`, {
        ...details,
        cause,
      });
    }
    if (!spec.hasShape(body)) {
      throw new AdapterError("malformed", `Response body is not a ${asked} board: ${url}`, details);
    }

    return spec.normalize(body, askedBoard, url, retrievedAt);
  } catch (error) {
    if (error instanceof AdapterError) throw error;
    // A `fetch` rejection, a body-read rejection, or anything else unexpected from `deps`.
    throw new AdapterError(
      "network",
      url === undefined ? "Request failed" : `Request failed: ${url}`,
      { ...base, ...(url === undefined ? {} : { url }), cause: error },
    );
  }
}
