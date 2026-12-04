// State WARN layoff notices for the Ghost Census and the MCP server: converting
// `census/data/warn_notices.json` into core's `LayoffNotice`, and matching notices to a company by
// exact normalized name (design.md "warn.ts (census)", Requirements 4.1–4.5, 4.7–4.9, 10.1, 19.3).
//
// Pure: no I/O, no clock ("now" is an argument), no module-level state. The approach follows
// `apps/web/lib/warn.ts`, with the differences listed in design.md "Layoff matching: differences
// from apps/web/lib/warn.ts": both names must be Matchable_Names, matches are not windowed,
// matches carry the original and normalized names, retrieval times are parsed strictly, dropped
// records are counted, and the index is an explicit value.
//
// Matching is conservative on purpose: a wrong attribution would be an unsupported claim about an
// employer.

import { WEIGHTS, type LayoffNotice } from "@apparition/core";

import { isMatchableName, normalizeCompanyName } from "./names.js";
import { DAY_MS, parseIsoDate, parseIsoTimestamp } from "./time.js";

/** A two-letter upper-case state or territory code. */
const STATE_RE = /^[A-Z]{2}$/;

/** The result of reading a WARN file. */
export interface WarnRead {
  /** The notices that can be cited, in file order. */
  notices: LayoffNotice[];
  /** Records dropped because they could not be cited (Requirement 4.2). */
  dropped: number;
  /** The valid two-letter codes in `meta.states`, in file order. */
  states: string[];
  /** `false` when the input is not of the expected shape (Requirement 4.4). */
  available: boolean;
}

/** Notices grouped by normalized employer. Only Matchable_Name keys are present. */
export interface NoticeIndex {
  readonly byName: ReadonlyMap<string, readonly LayoffNotice[]>;
}

/** One notice paired with a company, with the names that were compared (Requirement 4.8). */
export interface MatchedNotice {
  notice: LayoffNotice;
  /** The notice's original employer name. */
  employerName: string;
  /** The normalized name shared by the company and the notice employer. */
  normalizedName: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The string when it has at least one non-whitespace character, else `undefined`. */
function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

/** The URL when it parses as an absolute `https:` URL, else `undefined`. */
function httpsUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    return new URL(value).protocol === "https:" ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Converts the parsed contents of a WARN file (`{ meta, notices: [...] }`) to Layoff_Notices
 * (Requirement 4.1): `company` → `employer`, `noticeDate` (`YYYY-MM-DD`) → UTC midnight Epoch_Ms,
 * `sourceUrl`, `retrievedAt` (strict ISO timestamp, falling back to `meta.retrievedAt`) →
 * Epoch_Ms, `city` → `location`, `employees` → `affectedCount`, `state` → `state`.
 * `effectiveDate` is not read.
 *
 * A record is dropped and counted in `dropped` when it is not an object or has no non-empty
 * `company`, no `https:` `sourceUrl`, no real calendar `noticeDate` or no parseable retrieval time
 * (4.2). `city`, `employees` and `state` that fail their guards are left absent (4.3). A
 * non-object, or an object without a `notices` array, gives `available: false` and no notices
 * (4.4). Never throws.
 */
export function toLayoffNotices(json: unknown): WarnRead {
  if (!isRecord(json) || !Array.isArray(json.notices)) {
    return { notices: [], dropped: 0, states: [], available: false };
  }
  const meta = isRecord(json.meta) ? json.meta : undefined;
  const fallbackRetrievedAt = parseIsoTimestamp(meta?.retrievedAt);
  const states = Array.isArray(meta?.states)
    ? (meta.states as readonly unknown[]).filter(
        (s): s is string => typeof s === "string" && STATE_RE.test(s),
      )
    : [];

  const notices: LayoffNotice[] = [];
  let dropped = 0;
  for (const raw of json.notices as readonly unknown[]) {
    if (!isRecord(raw)) {
      dropped += 1;
      continue;
    }
    const employer = nonEmptyString(raw.company);
    const noticeDate = parseIsoDate(raw.noticeDate);
    const sourceUrl = httpsUrl(raw.sourceUrl);
    const retrievedAt = parseIsoTimestamp(raw.retrievedAt) ?? fallbackRetrievedAt;
    if (
      employer === undefined ||
      noticeDate === undefined ||
      sourceUrl === undefined ||
      retrievedAt === undefined
    ) {
      dropped += 1;
      continue;
    }

    const notice: LayoffNotice = { employer, noticeDate, sourceUrl, retrievedAt };
    const location = nonEmptyString(raw.city);
    if (location !== undefined) notice.location = location;
    const employees = raw.employees;
    if (typeof employees === "number" && Number.isSafeInteger(employees) && employees >= 0) {
      notice.affectedCount = employees;
    }
    const state = raw.state;
    if (typeof state === "string" && STATE_RE.test(state)) notice.state = state;
    notices.push(notice);
  }
  return { notices, dropped, states, available: true };
}

/**
 * Groups notices by `normalizeCompanyName(notice.employer)`. Notices whose normalized employer is
 * not a Matchable_Name are left out, so they can never be matched (Requirement 4.5). Each bucket
 * keeps input order; {@link matchCompany} sorts.
 */
export function buildNoticeIndex(notices: readonly LayoffNotice[]): NoticeIndex {
  const byName = new Map<string, LayoffNotice[]>();
  for (const notice of notices) {
    const key = normalizeCompanyName(notice.employer);
    if (!isMatchableName(key)) continue;
    const bucket = byName.get(key);
    if (bucket === undefined) byName.set(key, [notice]);
    else bucket.push(notice);
  }
  return { byName };
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * All notices whose normalized employer equals `normalizeCompanyName(company)` exactly, when that
 * is a Matchable_Name (Requirements 4.5–4.7); no prefix or fuzzy matching, so "Acme" never
 * matches "Acme Labs". Each match records the notice's original employer name and the shared
 * normalized name (4.8). Sorted by ascending `noticeDate`, then `sourceUrl` in code-unit order
 * (4.9). Not windowed: use {@link inLayoffWindow}.
 */
export function matchCompany(company: unknown, index: NoticeIndex): MatchedNotice[] {
  const normalizedName = normalizeCompanyName(company);
  if (!isMatchableName(normalizedName)) return [];
  const bucket = index.byName.get(normalizedName) ?? [];
  return [...bucket]
    .sort((a, b) => a.noticeDate - b.noticeDate || compareCodeUnits(a.sourceUrl, b.sourceUrl))
    .map((notice) => ({ notice, employerName: notice.employer, normalizedName }));
}

/**
 * Whether `noticeDate` is in the Layoff_Window ending at `now`:
 * `now − WEIGHTS.layoffs.windowDays × Day ≤ noticeDate ≤ now`, both ends inclusive
 * (Requirements 10.1, 19.3). Non-finite `noticeDate` or `now` gives `false`.
 */
export function inLayoffWindow(noticeDate: number, now: number): boolean {
  if (!Number.isFinite(noticeDate) || !Number.isFinite(now)) return false;
  const windowStart = now - WEIGHTS.layoffs.windowDays * DAY_MS;
  return noticeDate >= windowStart && noticeDate <= now;
}
