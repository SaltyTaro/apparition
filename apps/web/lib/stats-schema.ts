// Validation for content/stats.json (design.md "Data Models"; Requirements 2.3, 2.4, 2.5).
// Pure: no I/O, no clock. Hand-written guards, no schema dependency.

/** One sourced statistic shown on the home page. */
export interface StatEntry {
  id: string;
  headline: string;
  text: string;
  definition: string;
  source: string;
  /** An `https:` URL. Entries with any other URL are dropped. */
  url: string;
  /**
   * When this stat's source was retrieved, UTC Epoch_Ms. Optional extension to the design.md shape:
   * `undefined` when the entry has no parseable `retrievedAt`; cite with `checkedAt` instead
   * (see {@link statRetrievedAt}).
   */
  retrievedAt?: number;
}

/** The validated stats file. `checkedAt` is always a finite Epoch_Ms. */
export interface StatsFile {
  checkedAt: number;
  stats: StatEntry[];
  /** File-level note, kept as-is when it is a string. */
  note?: string;
  /** File-level `retrievedAt`, UTC Epoch_Ms, when present and parseable. */
  retrievedAt?: number;
}

/** Called once with a message when entries are dropped. Server log only. */
export type StatsLog = (message: string) => void;

// ISO 8601 date (UTC by definition) or date-time with an explicit zone, so the instant is unambiguous.
const ISO_UTC =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2}))?$/;

/** Epoch_Ms for an ISO 8601 string with an explicit zone (or a bare date), else `undefined`. */
export function parseIsoUtc(value: unknown): number | undefined {
  if (typeof value !== "string" || !ISO_UTC.test(value)) return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isHttpsUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function parseEntry(raw: unknown): StatEntry | undefined {
  if (!isRecord(raw)) return undefined;
  const { id, headline, text, definition, source, url } = raw;
  if (
    !isNonEmptyString(id) ||
    !isNonEmptyString(headline) ||
    !isNonEmptyString(text) ||
    !isNonEmptyString(definition) ||
    !isNonEmptyString(source) ||
    !isHttpsUrl(url)
  ) {
    return undefined;
  }
  const entry: StatEntry = { id, headline, text, definition, source, url };
  const retrievedAt = parseIsoUtc(raw.retrievedAt);
  if (retrievedAt !== undefined) entry.retrievedAt = retrievedAt;
  return entry;
}

/**
 * Validates parsed `content/stats.json`. Returns `undefined` when the value is not an object, has no
 * parseable `checkedAt` (Assumption A6), or has no `stats` array. Entries with a non-`https:` `url` or
 * a missing text field are dropped, and `log` is called once with the dropped count.
 */
export function parseStats(json: unknown, log: StatsLog): StatsFile | undefined {
  if (!isRecord(json)) return undefined;
  const checkedAt = parseIsoUtc(json.checkedAt);
  if (checkedAt === undefined) return undefined;
  if (!Array.isArray(json.stats)) return undefined;

  const stats: StatEntry[] = [];
  let dropped = 0;
  for (const raw of json.stats) {
    const entry = parseEntry(raw);
    if (entry === undefined) dropped += 1;
    else stats.push(entry);
  }
  if (dropped > 0) {
    try {
      log(`stats: dropped ${dropped} entr${dropped === 1 ? "y" : "ies"} without an https url or required fields`);
    } catch {
      // A failed log write must not change what is shown.
    }
  }

  const file: StatsFile = { checkedAt, stats };
  if (typeof json.note === "string") file.note = json.note;
  const retrievedAt = parseIsoUtc(json.retrievedAt);
  if (retrievedAt !== undefined) file.retrievedAt = retrievedAt;
  return file;
}

/** The retrieval time to cite for `entry`: its own `retrievedAt`, else the file's `checkedAt`. */
export function statRetrievedAt(entry: StatEntry, file: Pick<StatsFile, "checkedAt">): number {
  return entry.retrievedAt ?? file.checkedAt;
}
