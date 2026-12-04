// Intake classification and query parsing (design.md "lib/intake.ts"; Requirements 3, 10.7,
// 11.9, 18.2, 19.2).
//
// Pure: no I/O, no clock. Every exported function is total and never throws. User input never
// becomes a fetch URL here: a posting is reduced to core's `{ provider, board, id }`.

import { formatPostingUrl, parsePostingUrl } from "@apparition/core";
import type { PostingRef, Provider } from "@apparition/core";
import type { BoardQuery, SortKey } from "./types";

/** What the user pasted into the intake box (or sent as `/api/check?url=`). */
export type Intake =
  | { kind: "posting"; ref: PostingRef & { board: string } }
  /** A `gh_jid` link on a company's own site: Greenhouse id known, board unknown. */
  | { kind: "posting-needs-board"; ref: PostingRef }
  | { kind: "unsupported-url"; host: string }
  | { kind: "company-name"; q: string }
  | { kind: "empty" };

/** Longest `url` the check page and Check API accept (Requirement 18.2). */
export const MAX_CHECK_URL_LENGTH = 2048;
/** Longest company name or search text, after trimming (Requirements 3.4, 11.9). */
export const MAX_QUERY_LENGTH = 100;

const PROVIDERS: ReadonlySet<string> = new Set<Provider>(["greenhouse", "lever", "ashby"]);

/**
 * A posting id that passes core's id rule for each provider. Only used to ask
 * `formatPostingUrl` whether a board token passes the Board_Segment_Rule (Assumption A8).
 */
const DUMMY_ID: Readonly<Record<Provider, string>> = {
  greenhouse: "1",
  lever: "00000000-0000-0000-0000-000000000000",
  ashby: "00000000-0000-0000-0000-000000000000",
};

function parseUrlOrNull(input: string): URL | null {
  try {
    return new URL(input);
  } catch {
    return null;
  }
}

/** Classifies intake input (Requirement 3). Never throws. */
export function classifyIntake(input: unknown): Intake {
  try {
    if (typeof input !== "string") return { kind: "empty" };
    const trimmed = input.trim();
    if (trimmed === "") return { kind: "empty" };

    const ref = parsePostingUrl(trimmed);
    if (ref !== null) {
      const { board } = ref;
      if (board !== undefined) return { kind: "posting", ref: { ...ref, board } };
      return { kind: "posting-needs-board", ref };
    }

    // Anything the WHATWG parser accepts counts as a URL, whatever its scheme
    // (`javascript:`, `file:`, `data:`, …), so it is never treated as a company name.
    const url = parseUrlOrNull(trimmed);
    if (url !== null) return { kind: "unsupported-url", host: url.host };

    if (trimmed.length <= MAX_QUERY_LENGTH) return { kind: "company-name", q: trimmed };
    return { kind: "empty" };
  } catch {
    // Defensive: nothing above is expected to throw (Requirement 3.7).
    return { kind: "empty" };
  }
}

/** Query parameters as Next.js passes them to pages, or as a route handler reads them. */
export type QueryParams =
  | URLSearchParams
  | Readonly<Record<string, string | readonly string[] | undefined>>
  | null
  | undefined;

/** The first string value of `key`, or undefined. Never throws. */
function first(params: QueryParams, key: string): string | undefined {
  try {
    if (params === null || params === undefined) return undefined;
    if (params instanceof URLSearchParams) return params.get(key) ?? undefined;
    if (!Object.prototype.hasOwnProperty.call(params, key)) return undefined;
    const value: unknown = params[key];
    if (typeof value === "string") return value;
    if (Array.isArray(value)) {
      const head: unknown = value[0];
      return typeof head === "string" ? head : undefined;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/** Whether mask mode is on (`mask=1`). */
export function parseMask(params: QueryParams): boolean {
  return first(params, "mask") === "1";
}

export interface CheckQuery {
  /** The raw `url` parameter; undefined when missing or longer than 2,048 characters. */
  url?: string;
  masked: boolean;
}

/**
 * Reads `/check` and `/api/check` parameters. A missing or over-long `url` comes back as
 * undefined, which `classifyIntake` turns into `empty` ⇒ bad-request (Requirement 18.2).
 */
export function parseCheckQuery(params: QueryParams): CheckQuery {
  const url = first(params, "url");
  const masked = parseMask(params);
  if (url === undefined || url.length > MAX_CHECK_URL_LENGTH) return { masked };
  return { url, masked };
}

export function isProvider(value: unknown): value is Provider {
  return typeof value === "string" && PROVIDERS.has(value);
}

/**
 * Validates the company page's `provider` and `board` (Requirements 10.7, 19.2). Returns null
 * when `provider` is not a core Provider or `board` fails core's Board_Segment_Rule, checked
 * through `formatPostingUrl` with a valid dummy id (Assumption A8).
 */
export function parseCompanyParams(
  params: QueryParams,
): { provider: Provider; board: string } | null {
  const provider = first(params, "provider");
  const board = first(params, "board");
  if (!isProvider(provider) || board === undefined) return null;
  if (formatPostingUrl({ provider, board, id: DUMMY_ID[provider] }) === null) return null;
  return { provider, board };
}

/** Trims `text` and caps it at `max` UTF-16 units without splitting a surrogate pair. */
function trimAndCap(text: string, max: number): string {
  let out = text.trim();
  if (out.length > max) {
    out = out.slice(0, max);
    const last = out.charCodeAt(out.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) out = out.slice(0, -1);
    out = out.trimEnd();
  }
  return out;
}

function parseSort(value: string | undefined): SortKey {
  return value === "age" ? "age" : "score";
}

/** A page number ≥ 1 after flooring; anything unparseable is page 1. `boardView` clamps the top. */
function parsePage(value: string | undefined): number {
  if (value === undefined || value.trim() === "") return 1;
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  const page = Math.floor(n);
  return page >= 1 ? page : 1;
}

/** Reads the company grid state from `?sort=&q=&living=1&page=` (Requirement 11.9). */
export function parseBoardQuery(params: QueryParams): BoardQuery {
  return {
    sort: parseSort(first(params, "sort")),
    q: trimAndCap(first(params, "q") ?? "", MAX_QUERY_LENGTH),
    livingOnly: first(params, "living") === "1",
    page: parsePage(first(params, "page")),
  };
}
