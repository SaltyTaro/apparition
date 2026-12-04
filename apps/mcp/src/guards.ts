// Argument guards for the four apparition-mcp tools (design.md "guards.ts and input schemas";
// Requirements 15.6, 16.1, 17.1, 17.2, 18.1, 19.1).
//
// Pure: no I/O, no clock. Each guard takes the raw `arguments` value of a CallTool request and
// returns either the typed arguments or an InvalidArguments description. The tool handler turns
// the description into a Friendly_Error with `friendlyError("invalid-arguments", { expected })`
// (src/errors.ts) before it touches the Context's fetch (15.6, 17.2).
//
// Lengths are counted in UTF-16 code units (`String.prototype.length`), the same way core's
// URL_Parser counts its 2,048-character limit.

import type { Provider } from "@apparition/core";
import { MAX_COMPANY_LENGTH, MAX_URL_LENGTH, type ToolName } from "./schemas.js";

/** Why a tool's arguments were rejected. `expected` spells out the accepted forms. */
export interface InvalidArguments {
  readonly ok: false;
  readonly message: string;
  readonly expected: string;
}

export type GuardResult<T> = { readonly ok: true; readonly value: T } | InvalidArguments;

export interface CheckPostingArgs {
  readonly url: string;
  readonly includeHistory?: boolean;
}

export type CompanyReportArgs =
  | { readonly form: "company"; readonly company: string }
  | { readonly form: "board"; readonly provider: Provider; readonly board: string };

export interface CompanyArgs {
  /** The company name, trimmed. */
  readonly company: string;
}

/** The accepted argument forms of each tool, as shown to the caller (15.6, 17.2). */
export const EXPECTED: Readonly<Record<ToolName, string>> = {
  check_posting:
    '{ "url": "https://boards.greenhouse.io/acme/jobs/123" }, with an optional "includeHistory": true. ' +
    `The url is 1 to ${MAX_URL_LENGTH} characters.`,
  company_report:
    '{ "company": "Acme" } or { "provider": "lever", "board": "acme" }, not both. ' +
    `The company is 1 to ${MAX_COMPANY_LENGTH} characters. The provider is greenhouse, lever or ashby.`,
  census_lookup: `{ "company": "Acme" }, with a company name of 1 to ${MAX_COMPANY_LENGTH} characters.`,
  layoff_notices: `{ "company": "Acme" }, with a company name of 1 to ${MAX_COMPANY_LENGTH} characters.`,
};

const PROVIDERS: ReadonlySet<string> = new Set<Provider>(["greenhouse", "lever", "ashby"]);

function isProvider(value: unknown): value is Provider {
  return typeof value === "string" && PROVIDERS.has(value);
}

/** Core's Board_Segment_Rule (`parse-url.ts`), which core does not export from its index. */
const BOARD_SEGMENT = /^[A-Za-z0-9._-]{1,100}$/;

function isBoardSegment(value: string): boolean {
  return BOARD_SEGMENT.test(value) && value !== "." && value !== "..";
}

function invalid(tool: ToolName, problem: string): InvalidArguments {
  return {
    ok: false,
    message: `${problem} ${tool} expects ${EXPECTED[tool]}`,
    expected: EXPECTED[tool],
  };
}

type Args = Readonly<Record<string, unknown>>;

function isArgsObject(value: unknown): value is Args {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function has(args: Args, key: string): boolean {
  return Object.hasOwn(args, key);
}

/** The first own key not in `allowed`, if any. */
function extraKey(args: Args, allowed: readonly string[]): string | undefined {
  return Object.keys(args).find((key) => !allowed.includes(key));
}

/** A company name that is a string of 1 to 200 characters after trimming, or undefined. */
function trimmedCompany(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length >= 1 && trimmed.length <= MAX_COMPANY_LENGTH ? trimmed : undefined;
}

/** `check_posting`: `{ url: string (1–2,048), includeHistory?: boolean }` (16.1). */
export function guardCheckPosting(args: unknown): GuardResult<CheckPostingArgs> {
  const tool = "check_posting";
  if (!isArgsObject(args)) return invalid(tool, "The arguments are not an object.");
  const extra = extraKey(args, ["url", "includeHistory"]);
  if (extra !== undefined) return invalid(tool, "The arguments include an unknown key.");
  const { url, includeHistory } = args;
  if (typeof url !== "string" || url.length < 1 || url.length > MAX_URL_LENGTH) {
    return invalid(tool, "The url is missing, empty, too long or not a string.");
  }
  if (includeHistory !== undefined && typeof includeHistory !== "boolean") {
    return invalid(tool, "includeHistory is not true or false.");
  }
  return {
    ok: true,
    value: includeHistory === undefined ? { url } : { url, includeHistory },
  };
}

/**
 * `company_report`: exactly one of `{ company }` (1–200 characters after trim) or
 * `{ provider, board }` with `board` passing the Board_Segment_Rule (17.1, 17.2).
 */
export function guardCompanyReport(args: unknown): GuardResult<CompanyReportArgs> {
  const tool = "company_report";
  if (!isArgsObject(args)) return invalid(tool, "The arguments are not an object.");
  const extra = extraKey(args, ["company", "provider", "board"]);
  if (extra !== undefined) return invalid(tool, "The arguments include an unknown key.");
  const companyForm = has(args, "company");
  const boardForm = has(args, "provider") || has(args, "board");
  if (companyForm && boardForm) return invalid(tool, "Both forms were given.");
  if (!companyForm && !boardForm) return invalid(tool, "Neither form was given.");

  if (companyForm) {
    const company = trimmedCompany(args.company);
    if (company === undefined) {
      return invalid(tool, "The company name is missing, empty, too long or not a string.");
    }
    return { ok: true, value: { form: "company", company } };
  }

  const { provider, board } = args;
  if (!isProvider(provider)) {
    return invalid(tool, "The provider is missing or not one of greenhouse, lever or ashby.");
  }
  if (typeof board !== "string" || !isBoardSegment(board)) {
    return invalid(
      tool,
      "The board is missing or is not a board token of letters, digits, '.', '_' or '-'.",
    );
  }
  return { ok: true, value: { form: "board", provider, board } };
}

function guardCompany(tool: ToolName, args: unknown): GuardResult<CompanyArgs> {
  if (!isArgsObject(args)) return invalid(tool, "The arguments are not an object.");
  const extra = extraKey(args, ["company"]);
  if (extra !== undefined) return invalid(tool, "The arguments include an unknown key.");
  const company = trimmedCompany(args.company);
  if (company === undefined) {
    return invalid(tool, "The company name is missing, empty, too long or not a string.");
  }
  return { ok: true, value: { company } };
}

/** `census_lookup`: `{ company: string }`, 1–200 characters after trim (18.1). */
export function guardCensusLookup(args: unknown): GuardResult<CompanyArgs> {
  return guardCompany("census_lookup", args);
}

/** `layoff_notices`: `{ company: string }`, 1–200 characters after trim (19.1). */
export function guardLayoffNotices(args: unknown): GuardResult<CompanyArgs> {
  return guardCompany("layoff_notices", args);
}
