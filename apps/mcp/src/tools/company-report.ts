// The `company_report` tool (census-mcp design.md "tools/company-report.ts"; Requirements
// 17.1–17.9, 15.14, 15.15).
//
// 1. Guard the arguments before touching the Context's fetch (17.1, 17.2).
// 2. Find boards: `{ provider, board }` is used as given; `{ company }` first matches census
//    Seed_Rows (17.3), else guesses up to 3 `candidateBoardTokens` per provider and keeps the
//    boards that load (17.4), else returns `no-board-found` (17.6).
// 3. Keep at most 3 boards in Provider_Order, then board order (17.5); correct each board's
//    retrieval time, match Layoff_Notices, run core's `boardReport` and format (17.7–17.9).
//
// The clock is read once per call (15.14). Every request goes through `ctx.fetch`.
import {
  AdapterError,
  WEIGHTS,
  boardReport,
  candidateBoardTokens,
  fetchBoard,
  type Board,
  type Provider,
} from "@apparition/core";
import {
  PROVIDER_ORDER,
  inLayoffWindow,
  matchCompany,
  normalizeCompanyName,
  withRetrievalTime,
  type CensusBoard,
} from "@apparition/census";

import type { Context } from "../context.js";
import { adapterErrorResult, friendlyError, type ToolResult } from "../errors.js";
import { toToolResult } from "../format/common.js";
import { formatCompanyReport, type CompanyBoardData, type Resolution } from "../format/company-report.js";
import { guardCompanyReport } from "../guards.js";

/** At most this many boards per call (17.5). */
export const MAX_BOARDS = 3;

/** At most this many token guesses per provider (17.4). */
export const MAX_GUESSES_PER_PROVIDER = 3;

/** A board to fetch, with the company name known for it (seed `company`), if any. */
interface Target {
  provider: Provider;
  board: string;
  companyName?: string;
}

/** A fetched board with its company name, if any. */
interface Found {
  board: Board;
  companyName?: string;
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Provider_Order, then board token in code-unit order (17.5). */
function compareTargets(a: { provider: Provider; board: string }, b: { provider: Provider; board: string }): number {
  return PROVIDER_ORDER.indexOf(a.provider) - PROVIDER_ORDER.indexOf(b.provider) || compareCodeUnits(a.board, b.board);
}

/** Seed `company` when it is not blank. */
function seedCompany(seed: CensusBoard): string | undefined {
  return seed.company.trim() === "" ? undefined : seed.company;
}

/**
 * Seed_Rows whose normalized `company` (non-empty) equals the normalized input, or whose token
 * equals the input case-insensitively (17.3). `company` is already trimmed by the guard.
 */
export function matchSeeds(seeds: readonly CensusBoard[], company: string): CensusBoard[] {
  const wanted = normalizeCompanyName(company);
  const lower = company.trim().toLowerCase();
  return seeds.filter((seed) => {
    const name = normalizeCompanyName(seed.company);
    return (name !== "" && name === wanted) || seed.token.toLowerCase() === lower;
  });
}

/** The seed for `(provider, lower(board))`, if any. */
function seedFor(seeds: readonly CensusBoard[], provider: Provider, board: string): CensusBoard | undefined {
  const lower = board.toLowerCase();
  return seeds.find((s) => s.provider === provider && s.token.toLowerCase() === lower);
}

function describeFailure(err: unknown): string {
  return err instanceof AdapterError ? `AdapterError(${err.kind})` : err instanceof Error ? err.name : "unknown error";
}

/**
 * Fetches each target in order. Returns the boards that load, and the first failure so the
 * caller can report it when nothing loads (design.md step 4).
 */
async function fetchTargets(
  targets: readonly Target[],
  ctx: Context,
  now: number,
): Promise<{ found: Found[]; firstError?: unknown }> {
  const found: Found[] = [];
  let firstError: unknown;
  let failed = false;
  for (const t of targets) {
    try {
      const board = await fetchBoard(t.provider, t.board, { fetch: ctx.fetch, now: () => now });
      found.push(t.companyName === undefined ? { board } : { board, companyName: t.companyName });
    } catch (err) {
      ctx.log(`apparition-mcp: company_report could not load ${t.provider} board: ${describeFailure(err)}`);
      if (!failed) {
        failed = true;
        firstError = err;
      }
    }
  }
  return failed ? { found, firstError } : { found };
}

/**
 * Token guesses for `company` (17.4): up to 3 candidates per provider, providers in parallel and
 * tokens in sequence (the Fetch_Stack's per-host limiter spaces the requests). Keeps every board
 * that loads. A failure that is not an AdapterError is a bug and is rethrown.
 */
async function guessBoards(company: string, ctx: Context, now: number): Promise<Found[]> {
  const tokens = candidateBoardTokens(company).slice(0, MAX_GUESSES_PER_PROVIDER);
  const perProvider = await Promise.all(
    PROVIDER_ORDER.map(async (provider) => {
      const found: Found[] = [];
      for (const token of tokens) {
        try {
          found.push({ board: await fetchBoard(provider, token, { fetch: ctx.fetch, now: () => now }) });
        } catch (err) {
          if (!(err instanceof AdapterError)) throw err;
        }
      }
      return found;
    }),
  );
  return perProvider.flat();
}

/** Runs the `company_report` tool. Never throws for bad input or a failed board request. */
export async function companyReport(args: unknown, ctx: Context): Promise<ToolResult> {
  const guarded = guardCompanyReport(args);
  if (!guarded.ok) return friendlyError("invalid-arguments", { expected: guarded.expected });
  const input = guarded.value;

  const now = ctx.clock();
  const seeds = await ctx.data.seeds();

  let resolution: Resolution;
  let found: Found[];
  if (input.form === "board") {
    resolution = "given";
    const seed = seedFor(seeds, input.provider, input.board);
    const name = seed === undefined ? undefined : seedCompany(seed);
    const target: Target = { provider: input.provider, board: input.board };
    if (name !== undefined) target.companyName = name;
    const result = await fetchTargets([target], ctx, now);
    if (result.found.length === 0) return adapterErrorResult(result.firstError);
    found = result.found;
  } else {
    const matched = matchSeeds(seeds, input.company);
    if (matched.length > 0) {
      resolution = "census-seed";
      const targets: Target[] = matched
        .map((s): Target => {
          const t: Target = { provider: s.provider, board: s.token };
          const name = seedCompany(s);
          if (name !== undefined) t.companyName = name;
          return t;
        })
        .sort(compareTargets)
        .slice(0, MAX_BOARDS);
      const result = await fetchTargets(targets, ctx, now);
      if (result.found.length === 0) return adapterErrorResult(result.firstError);
      found = result.found;
    } else {
      resolution = "token-guess";
      found = await guessBoards(input.company, ctx, now);
      if (found.length === 0) return friendlyError("no-board-found", { company: input.company });
    }
  }

  const chosen = [...found]
    .sort((a, b) => compareTargets(a.board, b.board))
    .slice(0, MAX_BOARDS);

  const { index } = await ctx.data.notices();
  const boards: CompanyBoardData[] = chosen.map(({ board: fetched, companyName }) => {
    const t = ctx.retrievals.get(fetched.sourceUrl);
    const board = t === undefined ? fetched : withRetrievalTime(fetched, t);
    const name =
      companyName ??
      (board.companyName !== undefined && board.companyName.trim() !== "" ? board.companyName : undefined) ??
      (input.form === "company" ? input.company : undefined);
    const notices = name === undefined ? [] : matchCompany(name, index);
    const layoffs = notices.filter((m) => inLayoffWindow(m.notice.noticeDate, now)).map((m) => m.notice);
    const report = boardReport(board, { layoffs }, now, WEIGHTS);
    const data: CompanyBoardData = { board, report, notices };
    if (name !== undefined) data.companyName = name;
    return data;
  });

  const formatted = formatCompanyReport(
    input.form === "company" ? { resolution, company: input.company, boards } : { resolution, boards },
    now,
  );
  return toToolResult(formatted);
}
