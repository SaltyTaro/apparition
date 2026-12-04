// Validation for census/data/census-summary.json (design.md "Data Models"; Requirements 16.5, 16.6,
// 21.5). Pure: no I/O, no clock. Hand-written guards, no schema dependency. The producer is the
// census-mcp spec; this file codes strictly to the design.md shape and copies only known fields.

import type { Provider } from "@apparition/core";

export interface CensusHeadline {
  pctOver90Days: number;
  pctOver365Days: number;
  pctInCloneGroups: number;
  ontarioNoStatementPct?: number;
}

export interface CensusAgeBucket {
  fromDays: number;
  toDays?: number;
  count: number;
}

export interface CensusProviderRow {
  provider: Provider;
  companies: number;
  postings: number;
  pctOver90Days: number;
}

export interface CensusEvergreenPhrase {
  phrase: string;
  postings: number;
}

export interface CensusOntario {
  postingsInOntario: number;
  withStatement: number;
  withoutStatement: number;
}

export interface CensusCompanyRow {
  provider: Provider;
  board: string;
  companyName?: string;
  postings: number;
  medianAgeDays?: number;
  pctOver90Days?: number;
  /** An `https:` URL. Rows with any other URL are dropped. */
  boardSourceUrl: string;
  /** UTC Epoch_Ms, finite. */
  retrievedAt: number;
}

export interface CensusSummary {
  edition: "2026";
  /** UTC Epoch_Ms. */
  generatedAt: number;
  sourceNote: string;
  companies: number;
  postings: number;
  headline: CensusHeadline;
  ageHistogram: CensusAgeBucket[];
  byProvider: CensusProviderRow[];
  evergreenPhrases: CensusEvergreenPhrase[];
  ontario: CensusOntario;
  companyRows: CensusCompanyRow[];
  /** A plain basename in census/data/, e.g. "census-2026.csv". */
  csvFile: string;
  license: "CC BY 4.0";
}

/** Called once with a message when company rows are dropped. Server log only. */
export type CensusLog = (message: string) => void;

const PROVIDERS: ReadonlySet<string> = new Set<Provider>(["greenhouse", "lever", "ashby"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** A finite count, at least 0. */
function isCount(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0;
}

/** A finite percentage in [0, 100]. */
function isPct(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0 && value <= 100;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isProvider(value: unknown): value is Provider {
  return typeof value === "string" && PROVIDERS.has(value);
}

function isHttpsUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

/** Optional field: absent is fine; present must pass `guard`. Returns false when present and invalid. */
function optionalOk(record: Record<string, unknown>, key: string, guard: (v: unknown) => boolean): boolean {
  return !(key in record) || record[key] === undefined || guard(record[key]);
}

/**
 * True for a plain file name: non-empty, at most 255 characters, no `/`, `\`, `..`, control
 * characters, and not `.` (Requirement 21.5).
 */
export function isPlainBasename(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 255) return false;
  if (value === "." || value.includes("/") || value.includes("\\") || value.includes("..")) return false;
  return !/[\u0000-\u001f\u007f]/.test(value);
}

function parseHeadline(raw: unknown): CensusHeadline | undefined {
  if (!isRecord(raw)) return undefined;
  const { pctOver90Days, pctOver365Days, pctInCloneGroups } = raw;
  if (!isPct(pctOver90Days) || !isPct(pctOver365Days) || !isPct(pctInCloneGroups)) return undefined;
  if (!optionalOk(raw, "ontarioNoStatementPct", isPct)) return undefined;
  const out: CensusHeadline = { pctOver90Days, pctOver365Days, pctInCloneGroups };
  if (isPct(raw.ontarioNoStatementPct)) out.ontarioNoStatementPct = raw.ontarioNoStatementPct;
  return out;
}

function parseAgeBucket(raw: unknown): CensusAgeBucket | undefined {
  if (!isRecord(raw)) return undefined;
  const { fromDays, count } = raw;
  if (!isCount(fromDays) || !isCount(count)) return undefined;
  if (!optionalOk(raw, "toDays", (v) => isFiniteNumber(v) && v >= fromDays)) return undefined;
  const out: CensusAgeBucket = { fromDays, count };
  if (isFiniteNumber(raw.toDays)) out.toDays = raw.toDays;
  return out;
}

function parseProviderRow(raw: unknown): CensusProviderRow | undefined {
  if (!isRecord(raw)) return undefined;
  const { provider, companies, postings, pctOver90Days } = raw;
  if (!isProvider(provider) || !isCount(companies) || !isCount(postings) || !isPct(pctOver90Days)) {
    return undefined;
  }
  return { provider, companies, postings, pctOver90Days };
}

function parsePhrase(raw: unknown): CensusEvergreenPhrase | undefined {
  if (!isRecord(raw)) return undefined;
  const { phrase, postings } = raw;
  if (!isNonEmptyString(phrase) || !isCount(postings)) return undefined;
  return { phrase, postings };
}

function parseOntario(raw: unknown): CensusOntario | undefined {
  if (!isRecord(raw)) return undefined;
  const { postingsInOntario, withStatement, withoutStatement } = raw;
  if (!isCount(postingsInOntario) || !isCount(withStatement) || !isCount(withoutStatement)) return undefined;
  return { postingsInOntario, withStatement, withoutStatement };
}

function parseCompanyRow(raw: unknown): CensusCompanyRow | undefined {
  if (!isRecord(raw)) return undefined;
  const { provider, board, postings, boardSourceUrl, retrievedAt } = raw;
  if (
    !isProvider(provider) ||
    !isNonEmptyString(board) ||
    !isCount(postings) ||
    !isHttpsUrl(boardSourceUrl) ||
    !isFiniteNumber(retrievedAt)
  ) {
    return undefined;
  }
  if (
    !optionalOk(raw, "companyName", isNonEmptyString) ||
    !optionalOk(raw, "medianAgeDays", isCount) ||
    !optionalOk(raw, "pctOver90Days", isPct)
  ) {
    return undefined;
  }
  const out: CensusCompanyRow = { provider, board, postings, boardSourceUrl, retrievedAt };
  if (isNonEmptyString(raw.companyName)) out.companyName = raw.companyName;
  if (isCount(raw.medianAgeDays)) out.medianAgeDays = raw.medianAgeDays;
  if (isPct(raw.pctOver90Days)) out.pctOver90Days = raw.pctOver90Days;
  return out;
}

/** Every element must pass; one bad element fails the whole list. */
function parseAll<T>(raw: unknown, parse: (v: unknown) => T | undefined): T[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: T[] = [];
  for (const item of raw) {
    const parsed = parse(item);
    if (parsed === undefined) return undefined;
    out.push(parsed);
  }
  return out;
}

/**
 * Validates parsed `census/data/census-summary.json` against the design.md `CensusSummary` shape.
 * Returns `undefined` (the empty state) when any top-level field, the headline, a histogram bucket,
 * a provider row, a phrase or the Ontario block fails, or when `csvFile` is not a plain basename.
 * Company rows that fail (including a non-`https:` `boardSourceUrl` or a non-finite `retrievedAt`)
 * are dropped instead, and `log` is called once with the dropped count. Unknown fields are not copied.
 */
export function parseCensusSummary(json: unknown, log: CensusLog): CensusSummary | undefined {
  if (!isRecord(json)) return undefined;
  const { edition, generatedAt, sourceNote, companies, postings, csvFile, license } = json;
  if (edition !== "2026" || license !== "CC BY 4.0") return undefined;
  if (!isFiniteNumber(generatedAt) || !isNonEmptyString(sourceNote)) return undefined;
  if (!isCount(companies) || !isCount(postings)) return undefined;
  if (!isPlainBasename(csvFile)) return undefined;

  const headline = parseHeadline(json.headline);
  const ageHistogram = parseAll(json.ageHistogram, parseAgeBucket);
  const byProvider = parseAll(json.byProvider, parseProviderRow);
  const evergreenPhrases = parseAll(json.evergreenPhrases, parsePhrase);
  const ontario = parseOntario(json.ontario);
  if (
    headline === undefined ||
    ageHistogram === undefined ||
    byProvider === undefined ||
    evergreenPhrases === undefined ||
    ontario === undefined ||
    !Array.isArray(json.companyRows)
  ) {
    return undefined;
  }

  const companyRows: CensusCompanyRow[] = [];
  let dropped = 0;
  for (const raw of json.companyRows) {
    const row = parseCompanyRow(raw);
    if (row === undefined) dropped += 1;
    else companyRows.push(row);
  }
  if (dropped > 0) {
    try {
      log(`census: dropped ${dropped} company row${dropped === 1 ? "" : "s"} without an https boardSourceUrl, a finite retrievedAt or required fields`);
    } catch {
      // A failed log write must not change what is shown.
    }
  }

  return {
    edition,
    generatedAt,
    sourceNote,
    companies,
    postings,
    headline,
    ageHistogram,
    byProvider,
    evergreenPhrases,
    ontario,
    companyRows,
    csvFile,
    license,
  };
}
