// URL_Parser and URL_Formatter (design.md, "parse-url.ts"; Requirement 3).
//
// Pure_Module: no I/O, no clock, no randomness. Every exported function is total: it returns a
// value (never throws) for any input.

import type { PostingRef, Provider } from "./types.js";

/** Longest input string `parsePostingUrl` will look at (Requirement 3.9). */
const MAX_URL_LENGTH = 2048;

const BOARD_SEGMENT = /^[A-Za-z0-9._-]{1,100}$/;
const GREENHOUSE_ID = /^[0-9]{1,20}$/;
const UUID_ANY_CASE = /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;
const UUID_LOWER = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const GREENHOUSE_HOSTS: ReadonlySet<string> = new Set([
  "boards.greenhouse.io",
  "job-boards.greenhouse.io",
]);
const LEVER_HOSTS: ReadonlySet<string> = new Set(["jobs.lever.co", "jobs.eu.lever.co"]);
const ASHBY_HOSTS: ReadonlySet<string> = new Set(["jobs.ashbyhq.com"]);

/**
 * Whether `value` satisfies the Board_Segment_Rule: a string of 1 to 100 characters drawn from
 * ASCII letters, digits, `-`, `_` and `.`, other than `.` and `..`.
 *
 * Shared with the Adapter (`invalid-board` check, Requirement 4.8).
 */
export function isBoardSegment(value: unknown): value is string {
  return typeof value === "string" && BOARD_SEGMENT.test(value) && value !== "." && value !== "..";
}

/**
 * Whether `id` is a valid posting id for `provider`, in the form `PostingRef.id` uses: 1 to 20
 * decimal digits for Greenhouse, a lower-case canonical UUID for Lever and Ashby.
 */
function isCanonicalId(provider: Provider, id: unknown): id is string {
  if (typeof id !== "string") return false;
  return provider === "greenhouse" ? GREENHOUSE_ID.test(id) : UUID_LOWER.test(id);
}

/**
 * Splits a raw (still percent-encoded) pathname into segments, after dropping the leading `/`
 * and at most one trailing `/`. Empty segments stay in the result, so `//` never matches.
 */
function pathSegments(pathname: string): string[] {
  let path = pathname.startsWith("/") ? pathname.slice(1) : pathname;
  if (path.endsWith("/")) path = path.slice(0, -1);
  return path.split("/");
}

/** Matches `/{board}/{uuid}` or `/{board}/{uuid}/{suffix}` (Lever `apply`, Ashby `application`). */
function matchUuidPath(
  provider: "lever" | "ashby",
  segments: string[],
  suffix: string,
): PostingRef | null {
  const [board, id, tail] = segments;
  const shapeOk = segments.length === 2 || (segments.length === 3 && tail === suffix);
  if (!shapeOk || !isBoardSegment(board) || id === undefined || !UUID_ANY_CASE.test(id)) {
    return null;
  }
  return { provider, board, id: id.toLowerCase() };
}

/** Matches `/{token}/jobs/{id}` on a Greenhouse host. */
function matchGreenhousePath(segments: string[]): PostingRef | null {
  const [board, jobs, id] = segments;
  if (segments.length !== 3 || jobs !== "jobs" || !isBoardSegment(board)) return null;
  if (id === undefined || !GREENHOUSE_ID.test(id)) return null;
  return { provider: "greenhouse", board, id };
}

function parseOrNull(input: string): URL | null {
  try {
    return new URL(input);
  } catch {
    return null;
  }
}

/**
 * Recognizes a Greenhouse, Lever or Ashby posting link (Requirement 3.1–3.10).
 *
 * Returns `null` for anything else, including non-string input. Never throws.
 */
export function parsePostingUrl(url: unknown): PostingRef | null {
  try {
    if (typeof url !== "string" || url.length > MAX_URL_LENGTH) return null;
    const parsed = parseOrNull(url.trim());
    if (parsed === null) return null;
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (parsed.username !== "" || parsed.password !== "") return null;
    // WHATWG `URL` empties `port` when it equals the scheme default, so any value is non-default.
    if (parsed.port !== "") return null;

    const host = parsed.hostname.toLowerCase();
    // `pathname` is the serialized path: percent-escapes stay as written (Requirement 3.8).
    if (GREENHOUSE_HOSTS.has(host)) return matchGreenhousePath(pathSegments(parsed.pathname));
    if (LEVER_HOSTS.has(host)) return matchUuidPath("lever", pathSegments(parsed.pathname), "apply");
    if (ASHBY_HOSTS.has(host)) {
      return matchUuidPath("ashby", pathSegments(parsed.pathname), "application");
    }

    // Any other host: only the first `gh_jid` query value counts (Requirement 3.2).
    const ghJid = parsed.searchParams.get("gh_jid");
    if (ghJid !== null && GREENHOUSE_ID.test(ghJid)) return { provider: "greenhouse", id: ghJid };
    return null;
  } catch {
    // Defensive: nothing above is expected to throw, but Requirement 3.10 forbids throwing.
    return null;
  }
}

/**
 * Prints a PostingRef with a known board as its canonical posting URL (Requirement 3.11).
 *
 * Returns `null` when `board` is absent or fails the Board_Segment_Rule, when `id` is not valid
 * for the provider (1 to 20 decimal digits for Greenhouse, a lower-case canonical UUID for Lever
 * and Ashby), or when `provider` is not a Provider (Requirement 3.12). Never throws.
 */
export function formatPostingUrl(ref: PostingRef): string | null {
  if (typeof ref !== "object" || ref === null) return null;
  const { provider, board, id } = ref;
  if (provider !== "greenhouse" && provider !== "lever" && provider !== "ashby") return null;
  if (!isBoardSegment(board) || !isCanonicalId(provider, id)) return null;
  switch (provider) {
    case "greenhouse":
      return `https://job-boards.greenhouse.io/${board}/jobs/${id}`;
    case "lever":
      return `https://jobs.lever.co/${board}/${id}`;
    case "ashby":
      return `https://jobs.ashbyhq.com/${board}/${id}`;
  }
}
