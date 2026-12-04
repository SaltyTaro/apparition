// Lazy, mtime-cached access to the census data directory (census-mcp design.md, "context.ts"):
// `seeds.csv`, `companies.json`, `census-summary.json` and `warn_notices.json` (Requirement
// 15.12).
//
// Nothing is read at start-up. Each getter checks the file's `mtimeMs` and re-reads and re-parses
// the file only when it changed, so a fresh `npm run census` is picked up without a restart.
// Parsing uses the census pure parsers (`parseSeeds`, `toLayoffNotices`, `buildNoticeIndex`) plus
// a guard for `companies.json`. A missing or invalid file never throws: each getter returns the
// "not available" value the tools turn into their documented results (design.md, Error Handling).

import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Band, Provider } from "@apparition/core";
import {
  buildNoticeIndex,
  parseSeeds,
  toLayoffNotices,
  type CensusBoard,
  type CompanyFileRow,
  type NoticeIndex,
  type WarnRead,
} from "@apparition/census";

/** The four data files, by basename. */
export const DATA_FILES = {
  seeds: "seeds.csv",
  companies: "companies.json",
  summary: "census-summary.json",
  warn: "warn_notices.json",
} as const;

/** The file access the DataStore needs. Default: `node:fs/promises`. */
export interface DataFiles {
  /** `mtimeMs` of `path`, or `undefined` when it does not exist or cannot be read. */
  mtimeMs(path: string): Promise<number | undefined>;
  /** UTF-8 text of `path`, or `undefined` when it does not exist or cannot be read. */
  readText(path: string): Promise<string | undefined>;
}

export const nodeDataFiles: DataFiles = {
  async mtimeMs(path) {
    try {
      return (await stat(path)).mtimeMs;
    } catch {
      return undefined;
    }
  },
  async readText(path) {
    try {
      return await readFile(path, "utf8");
    } catch {
      return undefined;
    }
  },
};

/** `census-summary.json` when it is a JSON object with `edition === "2026"` (18.5, 18.6). */
export interface CensusSummaryFile {
  /** The file text exactly as stored, for the `census://summary` resource. */
  text: string;
  /** The parsed object. */
  value: Record<string, unknown>;
  /** `generatedAt` (Epoch_Ms) when it is a finite number. */
  generatedAt?: number;
}

/** The WARN notices and their match index. A missing file reads as `available: false`. */
export interface NoticeData {
  read: WarnRead;
  index: NoticeIndex;
}

export interface DataStore {
  /** Validated seeds; `[]` when `seeds.csv` is missing or invalid (design.md, Error Handling). */
  seeds(): Promise<readonly CensusBoard[]>;
  /** `companies.json` rows; `undefined` when missing, not JSON or not of the expected shape. */
  companies(): Promise<readonly CompanyFileRow[] | undefined>;
  /** `census-summary.json`; `undefined` when missing, not JSON or not the 2026 edition. */
  summary(): Promise<CensusSummaryFile | undefined>;
  /** WARN notices plus index; never `undefined`. */
  notices(): Promise<NoticeData>;
}

// ---------------------------------------------------------------------------------------------
// companies.json guard
// ---------------------------------------------------------------------------------------------

const PROVIDERS: ReadonlySet<string> = new Set<Provider>(["greenhouse", "lever", "ashby"]);
const BANDS: readonly Band[] = ["alive", "restless", "haunted", "likely-ghost"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isPercentage(value: unknown): boolean {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
}

function optional(value: unknown, check: (v: unknown) => boolean): boolean {
  return value === undefined || check(value);
}

function isHttpsUrl(value: unknown): boolean {
  if (typeof value !== "string") return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

/** True when `value` has every CompanyFileRow field with a valid value (Requirement 11.1). */
export function isCompanyFileRow(value: unknown): value is CompanyFileRow {
  if (!isRecord(value)) return false;
  const r = value;
  const bandCounts = r.bandCounts;
  const ontario = r.ontario;
  return (
    typeof r.provider === "string" &&
    PROVIDERS.has(r.provider) &&
    typeof r.board === "string" &&
    r.board.trim() !== "" &&
    optional(r.companyName, (v) => typeof v === "string") &&
    isCount(r.postings) &&
    optional(r.medianAgeDays, (v) => typeof v === "number" && Number.isFinite(v) && v >= 0) &&
    optional(r.pctOver90Days, isPercentage) &&
    isHttpsUrl(r.boardSourceUrl) &&
    typeof r.retrievedAt === "number" &&
    Number.isFinite(r.retrievedAt) &&
    isCount(r.datedPostings) &&
    optional(r.pctOver365Days, isPercentage) &&
    isRecord(bandCounts) &&
    BANDS.every((band) => isCount(bandCounts[band])) &&
    isCount(r.clonePostings) &&
    isCount(r.matchedNotices) &&
    isCount(r.inWindowNotices) &&
    isRecord(ontario) &&
    isCount(ontario.postingsInOntario) &&
    isCount(ontario.withStatement) &&
    isCount(ontario.withoutStatement) &&
    isCount(r.skippedPostings)
  );
}

/**
 * The rows of a parsed `companies.json`, or `undefined` unless it is an array whose every entry
 * passes {@link isCompanyFileRow}. The pipeline validates the file before writing it, so one bad
 * row means the file was edited or damaged; the whole file is then treated as unavailable rather
 * than quietly answering from part of it.
 */
export function guardCompanies(json: unknown): CompanyFileRow[] | undefined {
  if (!Array.isArray(json)) return undefined;
  return json.every(isCompanyFileRow) ? (json as CompanyFileRow[]) : undefined;
}

// ---------------------------------------------------------------------------------------------
// Parsers (pure: text or "missing" → value)
// ---------------------------------------------------------------------------------------------

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

/** Parses `census-summary.json` text; see {@link CensusSummaryFile}. */
export function parseSummaryText(text: string | undefined): CensusSummaryFile | undefined {
  if (text === undefined) return undefined;
  const parsed = parseJson(text);
  if (!parsed.ok || !isRecord(parsed.value) || parsed.value.edition !== "2026") return undefined;
  const generatedAt = parsed.value.generatedAt;
  const summary: CensusSummaryFile = { text, value: parsed.value };
  if (typeof generatedAt === "number" && Number.isFinite(generatedAt)) {
    summary.generatedAt = generatedAt;
  }
  return summary;
}

/** Parses `warn_notices.json` text; missing or non-JSON reads as `available: false`. */
export function parseNoticesText(text: string | undefined): NoticeData {
  const parsed = text === undefined ? undefined : parseJson(text);
  const read = toLayoffNotices(parsed?.ok === true ? parsed.value : undefined);
  return { read, index: buildNoticeIndex(read.notices) };
}

// ---------------------------------------------------------------------------------------------
// The store
// ---------------------------------------------------------------------------------------------

/**
 * One file's parsed value, re-read only when its `mtimeMs` changes. A missing file is parsed as
 * `undefined` and is not cached, so the file is picked up as soon as it appears.
 */
function cachedFile<T>(
  files: DataFiles,
  path: string,
  parse: (text: string | undefined) => T,
): () => Promise<T> {
  let cached: { mtimeMs: number; value: T } | undefined;
  return async () => {
    const mtimeMs = await files.mtimeMs(path);
    if (mtimeMs === undefined) {
      cached = undefined;
      return parse(undefined);
    }
    if (cached !== undefined && cached.mtimeMs === mtimeMs) return cached.value;
    const text = await files.readText(path);
    const value = parse(text);
    // A read that failed after a successful stat is not cached, so the next call retries.
    cached = text === undefined ? undefined : { mtimeMs, value };
    return value;
  };
}

export interface DataStoreDeps {
  /** Default: {@link nodeDataFiles}. */
  files?: DataFiles;
  /** Where parse warnings go (standard error in production). Paths only, no file contents. */
  log(line: string): void;
}

/** A lazy DataStore over `dataDir`. Reads nothing until a getter is called. */
export function createDataStore(dataDir: string, deps: DataStoreDeps): DataStore {
  const files = deps.files ?? nodeDataFiles;
  const path = (name: string): string => join(dataDir, name);

  const seedsPath = path(DATA_FILES.seeds);
  const seeds = cachedFile(files, seedsPath, (text): readonly CensusBoard[] => {
    if (text === undefined) return [];
    const result = parseSeeds(text);
    if (!result.ok) {
      deps.log(`apparition-mcp: ${seedsPath}: ${result.error}; continuing without seeds.`);
      return [];
    }
    return result.boards;
  });

  const companiesPath = path(DATA_FILES.companies);
  const companies = cachedFile(files, companiesPath, (text) => {
    if (text === undefined) return undefined;
    const parsed = parseJson(text);
    const rows = parsed.ok ? guardCompanies(parsed.value) : undefined;
    if (rows === undefined) deps.log(`apparition-mcp: ${companiesPath}: not a valid companies file.`);
    return rows;
  });

  const summaryPath = path(DATA_FILES.summary);
  const summary = cachedFile(files, summaryPath, (text) => {
    const result = parseSummaryText(text);
    if (text !== undefined && result === undefined) {
      deps.log(`apparition-mcp: ${summaryPath}: not a valid 2026 census summary.`);
    }
    return result;
  });

  const notices = cachedFile(files, path(DATA_FILES.warn), parseNoticesText);

  return { seeds, companies, summary, notices };
}
