/**
 * Census_Contract validation for `census/data/census-summary.json` (design.md "contract.ts";
 * Requirements 6.1, 6.2, 6.7). Pure: no I/O, no clock.
 *
 * Applies the rules of `parseCensusSummary` (apps/web/lib/census-schema.ts) in a stricter form:
 * wherever the web parser would drop a company row, this reports a problem instead, so "passes
 * this validator" implies "the web parser keeps every row" (Property 14). It also rejects `null`
 * anywhere in the value, and an own key whose value is `undefined` (an Unknown_Value is an absent
 * key, never a present one). Extra fields beyond the contract block are allowed; the web parser
 * ignores them.
 */

export type ContractResult = { ok: true } | { ok: false; problems: string[] };

const PROVIDERS: ReadonlySet<string> = new Set(["greenhouse", "lever", "ashby"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isCount(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0;
}

function isPct(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0 && value <= 100;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isProvider(value: unknown): boolean {
  return typeof value === "string" && PROVIDERS.has(value);
}

function isHttpsUrl(value: unknown): boolean {
  if (typeof value !== "string") return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

/** Same rule as the web's `isPlainBasename` (Requirement 21.5 of haunted-ui). */
function isPlainBasename(value: unknown): boolean {
  if (typeof value !== "string" || value.length === 0 || value.length > 255) return false;
  if (value === "." || value.includes("/") || value.includes("\\") || value.includes("..")) return false;
  return !/[\u0000-\u001f\u007f]/.test(value);
}

type Guard = (value: unknown) => boolean;

/** Collects problems for one object against required and optional field guards. */
class Checker {
  readonly problems: string[] = [];

  required(record: Record<string, unknown>, path: string, key: string, guard: Guard, what: string): void {
    if (!(key in record)) this.problems.push(`${path}.${key}: missing (expected ${what})`);
    else if (!guard(record[key])) this.problems.push(`${path}.${key}: expected ${what}`);
  }

  /** Absent is fine; present (own `undefined` included) must pass `guard`. */
  optional(record: Record<string, unknown>, path: string, key: string, guard: Guard, what: string): void {
    if (key in record && !guard(record[key])) this.problems.push(`${path}.${key}: expected ${what} or absent`);
  }

  /** Runs `check` on every element of an array field. */
  list(
    record: Record<string, unknown>,
    path: string,
    key: string,
    check: (item: unknown, itemPath: string) => void,
  ): void {
    const value = record[key];
    if (!Array.isArray(value)) {
      this.problems.push(`${path}.${key}: expected an array`);
      return;
    }
    value.forEach((item, i) => check(item, `${path}.${key}[${i}]`));
  }

  object(value: unknown, path: string): value is Record<string, unknown> {
    if (isRecord(value)) return true;
    this.problems.push(`${path}: expected an object`);
    return false;
  }
}

const PCT = "a finite percentage in [0, 100]";
const COUNT = "a finite count ≥ 0";
const NON_EMPTY = "a non-empty string";
const PROVIDER = 'one of "greenhouse", "lever", "ashby"';

function checkHeadline(c: Checker, raw: unknown, path: string): void {
  if (!c.object(raw, path)) return;
  c.required(raw, path, "pctOver90Days", isPct, PCT);
  c.required(raw, path, "pctOver365Days", isPct, PCT);
  c.required(raw, path, "pctInCloneGroups", isPct, PCT);
  c.optional(raw, path, "ontarioNoStatementPct", isPct, PCT);
}

function checkAgeBucket(c: Checker, raw: unknown, path: string): void {
  if (!c.object(raw, path)) return;
  c.required(raw, path, "fromDays", isCount, COUNT);
  c.required(raw, path, "count", isCount, COUNT);
  const fromDays = raw.fromDays;
  c.optional(
    raw,
    path,
    "toDays",
    (v) => isFiniteNumber(v) && isCount(fromDays) && v >= fromDays,
    "a finite number ≥ fromDays",
  );
}

function checkProviderRow(c: Checker, raw: unknown, path: string): void {
  if (!c.object(raw, path)) return;
  c.required(raw, path, "provider", isProvider, PROVIDER);
  c.required(raw, path, "companies", isCount, COUNT);
  c.required(raw, path, "postings", isCount, COUNT);
  c.required(raw, path, "pctOver90Days", isPct, PCT);
}

function checkPhrase(c: Checker, raw: unknown, path: string): void {
  if (!c.object(raw, path)) return;
  c.required(raw, path, "phrase", isNonEmptyString, NON_EMPTY);
  c.required(raw, path, "postings", isCount, COUNT);
}

function checkOntario(c: Checker, raw: unknown, path: string): void {
  if (!c.object(raw, path)) return;
  c.required(raw, path, "postingsInOntario", isCount, COUNT);
  c.required(raw, path, "withStatement", isCount, COUNT);
  c.required(raw, path, "withoutStatement", isCount, COUNT);
}

function checkCompanyRow(c: Checker, raw: unknown, path: string): void {
  if (!c.object(raw, path)) return;
  c.required(raw, path, "provider", isProvider, PROVIDER);
  c.required(raw, path, "board", isNonEmptyString, NON_EMPTY);
  c.required(raw, path, "postings", isCount, COUNT);
  c.required(raw, path, "boardSourceUrl", isHttpsUrl, "an https: URL");
  c.required(raw, path, "retrievedAt", isFiniteNumber, "a finite Epoch_Ms");
  c.optional(raw, path, "companyName", isNonEmptyString, NON_EMPTY);
  c.optional(raw, path, "medianAgeDays", isCount, COUNT);
  c.optional(raw, path, "pctOver90Days", isPct, PCT);
}

/** Reports every `null` and every own-`undefined` property or array element (Requirement 6.2). */
function checkNoNull(value: unknown, path: string, problems: string[], seen: Set<object>): void {
  if (value === null) {
    problems.push(`${path}: null is not allowed`);
    return;
  }
  if (typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const item: unknown = value[i];
      if (item === undefined) problems.push(`${path}[${i}]: undefined is not allowed`);
      else checkNoNull(item, `${path}[${i}]`, problems, seen);
    }
    return;
  }
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined) problems.push(`${path}.${key}: undefined is not allowed (omit the key)`);
    else checkNoNull(item, `${path}.${key}`, problems, seen);
  }
}

/**
 * Validates a Census_Summary value against the Census_Contract. Returns `{ ok: true }` only when
 * the web parser would accept the file and keep every company row, and no `null` appears.
 */
export function validateCensusContract(value: unknown): ContractResult {
  const c = new Checker();
  const root = "$";
  if (!c.object(value, root)) return { ok: false, problems: c.problems };

  c.required(value, root, "edition", (v) => v === "2026", '"2026"');
  c.required(value, root, "license", (v) => v === "CC BY 4.0", '"CC BY 4.0"');
  c.required(value, root, "generatedAt", isFiniteNumber, "a finite Epoch_Ms");
  c.required(value, root, "sourceNote", isNonEmptyString, NON_EMPTY);
  c.required(value, root, "companies", isCount, COUNT);
  c.required(value, root, "postings", isCount, COUNT);
  c.required(value, root, "csvFile", isPlainBasename, "a plain file name");

  checkHeadline(c, value.headline, `${root}.headline`);
  c.list(value, root, "ageHistogram", (item, p) => checkAgeBucket(c, item, p));
  c.list(value, root, "byProvider", (item, p) => checkProviderRow(c, item, p));
  c.list(value, root, "evergreenPhrases", (item, p) => checkPhrase(c, item, p));
  checkOntario(c, value.ontario, `${root}.ontario`);
  c.list(value, root, "companyRows", (item, p) => checkCompanyRow(c, item, p));

  checkNoNull(value, root, c.problems, new Set());

  return c.problems.length === 0 ? { ok: true } : { ok: false, problems: c.problems };
}
