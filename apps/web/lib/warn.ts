// State WARN layoff notices: parsing `census/data/warn_notices.json` into core's `LayoffNotice`
// and matching notices to a board by employer name (design.md "Check service", requirements
// 10.3, 10.4, 10.5).
//
// Pure: no I/O, no clock ("now" is an argument). The JSON is untrusted, so every field is checked
// by hand-written guards; a record that can't be cited (no `https:` source, no finite notice date
// or retrieval time) is dropped. Matching is conservative on purpose: a wrong attribution would be
// an unsupported claim about an employer.

import type { Board, LayoffNotice, WeightsConfig } from "@apparition/core";

/** One day in milliseconds. */
const DAY_MS = 86_400_000;

/** A calendar date `YYYY-MM-DD`. */
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A two-letter upper-case state or territory code. */
const STATE_RE = /^[A-Z]{2}$/;

/** Combining marks, removed after NFKD so "é" becomes "e". */
const COMBINING_MARKS_RE = /\p{M}/gu;

/** Everything other than letters, digits, whitespace and hyphens (the punctuation removed). */
const PUNCTUATION_RE = /[^\p{L}\p{N}\s-]/gu;

/** Runs of whitespace and hyphens, the word separators. */
const SEPARATOR_RE = /[\s-]+/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * `YYYY-MM-DD` as UTC midnight Epoch_Ms, or `undefined` when the text isn't a real calendar
 * date (for example "2025-02-30").
 */
export function parseIsoDate(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const match = ISO_DATE_RE.exec(value);
  if (match === null) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  if (!Number.isFinite(ms)) return undefined;
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return undefined;
  }
  return ms;
}

/** An ISO 8601 timestamp as Epoch_Ms, or `undefined` when it doesn't parse. */
function parseTimestamp(value: unknown): number | undefined {
  if (typeof value !== "string" || value.length === 0) return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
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
 * Converts the parsed contents of `census/data/warn_notices.json` (`{ meta, notices: [...] }`) to
 * Layoff_Notices. Field mapping: `company` → `employer`, `noticeDate` (`YYYY-MM-DD`) → UTC
 * midnight Epoch_Ms, `sourceUrl`, `retrievedAt` (ISO timestamp; falls back to `meta.retrievedAt`)
 * → Epoch_Ms, `city` → `location`, `employees` → `affectedCount`, `state` → `state`.
 *
 * Records are dropped when they aren't objects, have no employer, no `https:` `sourceUrl`, no
 * finite notice date or no finite retrieval time. Optional fields that fail their guard are left
 * absent ("unknown"). Any input that isn't the expected shape gives `[]`. Never throws.
 */
export function toLayoffNotices(warnJson: unknown): LayoffNotice[] {
  if (!isRecord(warnJson) || !Array.isArray(warnJson.notices)) return [];
  const meta = isRecord(warnJson.meta) ? warnJson.meta : undefined;
  const fallbackRetrievedAt = parseTimestamp(meta?.retrievedAt);

  const result: LayoffNotice[] = [];
  for (const raw of warnJson.notices as readonly unknown[]) {
    if (!isRecord(raw)) continue;
    const employer = nonEmptyString(raw.company);
    const noticeDate = parseIsoDate(raw.noticeDate);
    const sourceUrl = httpsUrl(raw.sourceUrl);
    const retrievedAt = parseTimestamp(raw.retrievedAt) ?? fallbackRetrievedAt;
    if (
      employer === undefined ||
      noticeDate === undefined ||
      sourceUrl === undefined ||
      retrievedAt === undefined
    ) {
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
    result.push(notice);
  }
  return result;
}

/**
 * The normalized employer name used for matching: NFKD with combining marks removed,
 * lower-cased, punctuation removed (removed characters don't split words, so "AT&T" is "att"),
 * split on whitespace and hyphens, then trailing words in `suffixes` removed repeatedly (never
 * the last word, so "Company" stays "company"). Words are joined with one space. Returns `""`
 * for a non-string or a name with no words; `""` never matches anything.
 *
 * "Acme Corp, Inc." → "acme"; "Acme Labs" → "acme labs".
 */
export function normalizeEmployer(name: unknown, suffixes: readonly string[]): string {
  if (typeof name !== "string") return "";
  const words = name
    .normalize("NFKD")
    .replace(COMBINING_MARKS_RE, "")
    .toLowerCase()
    .replace(PUNCTUATION_RE, "")
    .split(SEPARATOR_RE)
    .filter((word) => word.length > 0);
  let end = words.length;
  while (end > 1 && suffixes.includes(words[end - 1] as string)) end -= 1;
  return words.slice(0, end).join(" ");
}

/** Notices grouped by normalized employer, memoized per notices array and suffix list. */
const indexCache = new WeakMap<
  readonly LayoffNotice[],
  { suffixes: readonly string[]; index: Map<string, LayoffNotice[]> }
>();

function indexByEmployer(
  notices: readonly LayoffNotice[],
  suffixes: readonly string[],
): Map<string, LayoffNotice[]> {
  const cached = indexCache.get(notices);
  if (cached !== undefined && cached.suffixes === suffixes) return cached.index;
  const index = new Map<string, LayoffNotice[]>();
  for (const notice of notices) {
    const key = normalizeEmployer(notice.employer, suffixes);
    if (key === "") continue;
    const bucket = index.get(key);
    if (bucket === undefined) index.set(key, [notice]);
    else bucket.push(notice);
  }
  indexCache.set(notices, { suffixes, index });
  return index;
}

/**
 * The notices that belong to `board` (Requirements 10.3–10.5): the normalized `notice.employer`
 * equals the normalized `board.companyName` exactly (no fuzzy or prefix matching, so "Acme Labs"
 * never matches "Acme"), and `noticeDate` is from `now − config.layoffs.windowDays × Day` to `now`
 * inclusive. Ordered by ascending `noticeDate`, then `sourceUrl`. Returns `[]` when the board has
 * no `companyName`, the name normalizes to nothing, or `now` or the window isn't finite.
 */
export function matchLayoffs(
  board: Pick<Board, "companyName">,
  notices: readonly LayoffNotice[],
  config: Pick<WeightsConfig, "layoffs" | "companySuffixes">,
  now: number,
): LayoffNotice[] {
  const windowDays = config.layoffs.windowDays;
  if (!Number.isFinite(now) || !Number.isFinite(windowDays) || windowDays < 0) return [];
  const key = normalizeEmployer(board.companyName, config.companySuffixes);
  if (key === "") return [];

  const windowStart = now - windowDays * DAY_MS;
  const candidates = indexByEmployer(notices, config.companySuffixes).get(key) ?? [];
  return candidates
    .filter((n) => Number.isFinite(n.noticeDate) && n.noticeDate >= windowStart && n.noticeDate <= now)
    .sort(
      (a, b) =>
        a.noticeDate - b.noticeDate ||
        (a.sourceUrl < b.sourceUrl ? -1 : a.sourceUrl > b.sourceUrl ? 1 : 0),
    );
}
