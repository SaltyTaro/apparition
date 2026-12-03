// Polite_Fetch: wraps an injected `fetch` with a per-host rate limit, the Apparition User-Agent,
// a cache-first Response_Cache lookup and bounded backoff on 429/5xx (requirements.md,
// Requirement 5).
//
// This module is part of the I/O layer, but it still does no I/O of its own: the network, the
// clock, waiting and the cache all come in through `PoliteFetchDeps`. It never touches the
// global `fetch`, `Date.now()` or timers.

/** The `User-Agent` sent on every request (Apparition_User_Agent, Requirement 5.3). */
const APPARITION_USER_AGENT = "Apparition/0.1 (+https://github.com/SaltyTaro/apparition)";

/** Minimum time between the starts of two network requests to one host (Requirement 5.2). */
const MIN_SPACING_MS = 1000;

/** Total attempts per request: the first plus two retries (Requirements 5.6, 5.7). */
const MAX_ATTEMPTS = 3;

/** Base of the exponential backoff, `1000 × 2^(n−1)` ms (Requirement 5.6). */
const BACKOFF_BASE_MS = 1000;

/** Upper bound on any single retry wait (Requirement 5.6). */
const MAX_RETRY_WAIT_MS = 60_000;

/** A stored response: what Polite_Fetch needs to rebuild it without the network. */
export interface ResponseCacheEntry {
  status: number;
  headers: [string, string][];
  body: string;
}

/** Injected cache keyed by request URL. The disk implementation under `.cache/` lives elsewhere. */
export interface ResponseCache {
  get(url: string): ResponseCacheEntry | undefined | Promise<ResponseCacheEntry | undefined>;
  set(url: string, entry: ResponseCacheEntry): void | Promise<void>;
}

/** Everything Polite_Fetch needs from the outside world. */
export interface PoliteFetchDeps {
  fetch: typeof fetch;
  /** Current time, Epoch_Ms. */
  now(): number;
  /** Resolves after `ms` milliseconds. */
  sleep(ms: number): Promise<void>;
  cache?: ResponseCache;
}

/** One request after the arguments of `fetch(input, init)` have been read. */
interface PreparedRequest {
  /** Absolute URL (`URL.href`): the cache key and the string passed to `deps.fetch`. */
  url: string;
  /** Lower-cased host name the rate limit applies to. */
  host: string;
  /** Upper-cased method. */
  method: string;
  /** Request headers with the Apparition User-Agent already set. */
  headers: Headers;
  /** The caller's `Request`, kept unconsumed so every attempt can send a fresh clone. */
  request?: Request;
  init?: RequestInit;
}

/**
 * Wraps `deps.fetch` so every request is polite:
 *
 * - request starts to the same lower-cased host are at least 1000 ms apart by `deps.now()`,
 *   waited with `deps.sleep()`; retries count as requests, and concurrent calls to one host are
 *   queued in call order;
 * - the `User-Agent` header is always the Apparition User-Agent;
 * - with `deps.cache`, a GET is answered from the cache when it has the URL (no network, no
 *   wait), and a 2xx GET response is stored;
 * - a 429 or 5xx response is retried up to twice, after `Retry-After` (seconds or HTTP date) or
 *   `1000 × 2^(n−1)` ms, capped at 60000 ms; the third such response is returned as-is;
 * - a rejection from `deps.fetch` propagates unchanged and is not retried.
 */
export function createPoliteFetch(deps: PoliteFetchDeps): typeof fetch {
  const limiter = createHostLimiter(deps);

  return async function politeFetch(
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> {
    const req = prepare(input, init);
    const isGet = req.method === "GET";

    if (isGet && deps.cache !== undefined) {
      const entry = await deps.cache.get(req.url);
      const cached = entry === undefined ? undefined : responseFromEntry(entry, req.url);
      if (cached !== undefined) return cached;
    }

    let response: Response | undefined;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      await limiter.acquire(req.host);
      response = await send(deps.fetch, req);
      if (!isRetryableStatus(response.status) || attempt === MAX_ATTEMPTS) break;

      const waitMs = retryWaitMs(response.headers.get("retry-after"), attempt, deps.now());
      await discardBody(response);
      if (waitMs > 0) await deps.sleep(waitMs);
    }
    // The loop runs at least once, so `response` is set here.
    const final = response as Response;

    if (isGet && deps.cache !== undefined && final.status >= 200 && final.status <= 299) {
      const body = await final.clone().text();
      await deps.cache.set(req.url, {
        status: final.status,
        headers: [...final.headers],
        body,
      });
    }
    return final;
  };
}

/** Reads the arguments of `fetch(input, init)` the way `new Request(input, init)` would. */
function prepare(input: string | URL | Request, init: RequestInit | undefined): PreparedRequest {
  const request = input instanceof Request ? input : undefined;
  const href = request !== undefined ? request.url : input instanceof URL ? input.href : input;
  const parsed = new URL(href);
  // As with `new Request(input, init)`, headers in `init` replace the Request's own headers.
  const headers = new Headers(init?.headers ?? request?.headers);
  headers.set("User-Agent", APPARITION_USER_AGENT);
  const prepared: PreparedRequest = {
    url: parsed.href,
    host: parsed.hostname.toLowerCase(),
    method: (init?.method ?? request?.method ?? "GET").toUpperCase(),
    headers,
  };
  if (request !== undefined) prepared.request = request;
  if (init !== undefined) prepared.init = init;
  return prepared;
}

/** One network attempt. A Request input is cloned so its body is still unread for a retry. */
function send(fetchFn: typeof fetch, req: PreparedRequest): Promise<Response> {
  const init: RequestInit = { ...req.init, method: req.method, headers: req.headers };
  if (req.request !== undefined) return fetchFn(req.request.clone(), init);
  return fetchFn(req.url, init);
}

/** 429 Too Many Requests or any 5xx (Requirement 5.6). */
function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

/**
 * Wait before retrying after attempt `attempt` (1 or 2): the `Retry-After` value when it is a
 * non-negative integer of seconds or an HTTP date, else `1000 × 2^(attempt−1)`; capped at 60000.
 */
function retryWaitMs(retryAfter: string | null, attempt: number, nowMs: number): number {
  let waitMs = BACKOFF_BASE_MS * 2 ** (attempt - 1);
  if (retryAfter !== null) {
    const value = retryAfter.trim();
    if (/^\d+$/.test(value)) {
      waitMs = Number(value) * 1000;
    } else {
      const dateMs = parseHttpDate(value, nowMs);
      if (dateMs !== undefined) waitMs = Math.max(0, dateMs - nowMs);
    }
  }
  return Math.min(waitMs, MAX_RETRY_WAIT_MS);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// The three HTTP-date forms of RFC 9110 §5.6.7. Matched strictly, because `Date.parse` accepts
// almost anything (V8 reads "1.5" as a date).
const IMF_FIXDATE_RE =
  /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), (\d{2}) ([A-Z][a-z]{2}) (\d{4}) (\d{2}):(\d{2}):(\d{2}) GMT$/;
const RFC850_DATE_RE =
  /^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), (\d{2})-([A-Z][a-z]{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) GMT$/;
const ASCTIME_DATE_RE =
  /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) ([A-Z][a-z]{2}) ( \d|\d{2}) (\d{2}):(\d{2}):(\d{2}) (\d{4})$/;

/** Epoch_Ms of an HTTP date, or `undefined` when `value` is not one. */
function parseHttpDate(value: string, nowMs: number): number | undefined {
  let m = IMF_FIXDATE_RE.exec(value);
  if (m !== null) return utc(Number(m[3]), m[2] ?? "", m[1] ?? "", m[4], m[5], m[6]);

  m = RFC850_DATE_RE.exec(value);
  if (m !== null) {
    // Two-digit year: RFC 9110 says a date more than 50 years in the future is in the past century.
    const yy = Number(m[3]);
    const currentYear = Number.isFinite(nowMs) ? new Date(nowMs).getUTCFullYear() : 2000;
    let year = Math.floor(currentYear / 100) * 100 + yy;
    if (year > currentYear + 50) year -= 100;
    return utc(year, m[2] ?? "", m[1] ?? "", m[4], m[5], m[6]);
  }

  m = ASCTIME_DATE_RE.exec(value);
  if (m !== null) return utc(Number(m[6]), m[1] ?? "", (m[2] ?? "").trim(), m[3], m[4], m[5]);

  return undefined;
}

/** Date.UTC with range checks; `undefined` for an impossible date such as 30 Feb. */
function utc(
  year: number,
  monthName: string,
  dayText: string,
  hourText: string | undefined,
  minuteText: string | undefined,
  secondText: string | undefined,
): number | undefined {
  const month = MONTHS.indexOf(monthName);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  // RFC 9110 allows second 60 (a leap second); Date.UTC reads it as the next second.
  if (month < 0 || hour > 23 || minute > 59 || second > 60) return undefined;
  if (day < 1 || day > daysInMonth(year, month)) return undefined;
  const date = new Date(0);
  // setUTCFullYear, because Date.UTC maps years 0–99 to 1900–1999.
  date.setUTCFullYear(year, month, day);
  date.setUTCHours(hour, minute, second, 0);
  return date.getTime();
}

function daysInMonth(year: number, month: number): number {
  const date = new Date(0);
  date.setUTCFullYear(year, month + 1, 0);
  return date.getUTCDate();
}

/** Rebuilds a Response from a cache entry, or `undefined` when the entry can't make one. */
function responseFromEntry(entry: ResponseCacheEntry, url: string): Response | undefined {
  if (!Number.isInteger(entry.status) || entry.status < 200 || entry.status > 599) return undefined;
  // 204, 205 and 304 must have a null body, or the Response constructor throws.
  const nullBody = entry.status === 204 || entry.status === 205 || entry.status === 304;
  let response: Response;
  try {
    response = new Response(nullBody ? null : entry.body, {
      status: entry.status,
      headers: entry.headers,
    });
  } catch {
    // Malformed stored headers: treat as a cache miss and go to the network.
    return undefined;
  }
  // `Response.url` can't be set through the constructor; give the cached copy the request URL.
  Object.defineProperty(response, "url", { value: url });
  return response;
}

/** Releases a response body we won't read, so the connection can be reused. Never throws. */
async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Nothing to release, or already released.
  }
}

/** Per-host queue spacing request starts at least MIN_SPACING_MS apart. */
function createHostLimiter(deps: Pick<PoliteFetchDeps, "now" | "sleep">): {
  acquire(host: string): Promise<void>;
} {
  // For each host: the tail of its queue and the clock time the last request there started.
  const hosts = new Map<string, { tail: Promise<void>; lastStart?: number }>();

  return {
    acquire(host: string): Promise<void> {
      let state = hosts.get(host);
      if (state === undefined) {
        state = { tail: Promise.resolve() };
        hosts.set(host, state);
      }
      const s = state;
      // Queue behind every earlier acquire for this host, so concurrent calls are spaced too.
      // A rejected `sleep` rejects this acquire, but the queue itself carries on.
      const slot = s.tail.then(async () => {
        if (s.lastStart !== undefined) {
          const waitMs = s.lastStart + MIN_SPACING_MS - deps.now();
          if (waitMs > 0) await deps.sleep(waitMs);
        }
        s.lastStart = deps.now();
      });
      s.tail = slot.catch(() => undefined);
      return slot;
    },
  };
}
