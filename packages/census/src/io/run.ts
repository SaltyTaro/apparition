// The census pipeline orchestrator (census-mcp design.md "run.ts", steps 1–9, and the
// "Census pipeline" error table).
//
// Memory: the real run reads ~487 raw board files, the largest about 41 MB. Boards are handled
// strictly one at a time by `processBoard`: it reads one raw file once (the same bytes are hashed
// and decoded), parses, normalizes, scores, summarizes and appends that board's postings.csv rows
// before it returns. Only the small BoardSummary leaves the function, so the raw text, the parsed
// body, the Board and the BoardReport are unreachable before the next file is read
// (Requirements 2.1, 11.9).
//
// Every failure before step 9 leaves the existing outputs untouched: the postings.csv append
// writer is aborted, and nothing else under census/data/ has been written yet (1.2, 5.4, 6.6,
// 6.7). Raw files fetched for missing boards are inputs, not outputs, and are kept.
//
// Failure messages are returned in `RunReport.message`, already prefixed with "census: ", for the
// CLI to print. Warnings go to `deps.log`. Neither ever includes a response body, a header or an
// environment value (14.3).

import { join } from "node:path";

import {
  AdapterError,
  WEIGHTS,
  boardReport,
  fetchBoard,
  normalizeAshby,
  normalizeGreenhouse,
  normalizeLever,
  type Board,
  type Provider,
} from "@apparition/core";

import { createAccumulator, PROVIDER_ORDER, type Accumulator } from "../pure/aggregate.js";
import type { BoardSummary, summarizeBoard as SummarizeBoard } from "../pure/board-summary.js";
import { validateCensusContract } from "../pure/contract.js";
import { printCsv } from "../pure/csv.js";
import type { EvergreenCalibration } from "../pure/probes.js";
import { parseSeeds, type CensusBoard } from "../pure/seeds.js";
import {
  buildCompaniesFile,
  buildSummary,
  EmptyCensusError,
  serializeJson,
  type SkippedBoard,
  type SkipBoardReason,
} from "../pure/summary.js";
import { renderDataLicense } from "../pure/text.js";
import { isoUtc, parseIsoTimestamp } from "../pure/time.js";
import { buildNoticeIndex, matchCompany, toLayoffNotices, type NoticeIndex, type WarnRead } from "../pure/warn.js";
import type { AppendWriter, CensusFs } from "./census-fs.js";
import { seedUrlAllowed } from "./fetch-stack.js";
import type { RetrievalLog } from "./response-cache.js";

// ---------------------------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------------------------

export interface RunOptions {
  /** Repository root; inputs and outputs live under `{root}/census/`. */
  root: string;
  /** `--now <ISO 8601>`: Census_Now. Absent = the latest valid `probed_at` (5.2, 5.3). */
  now?: string;
  /** `--offline`: no network at all; a missing raw file is recorded as `missing-raw` (2.7). */
  offline: boolean;
}

/** One Fetch_Stack (see fetch-stack.ts `createFetchStack`). */
export interface FetchStack {
  fetch: typeof fetch;
  retrievals: RetrievalLog;
}

export interface RunDeps {
  fs: CensusFs;
  /**
   * Builds the Fetch_Stack. Called at most once per run, lazily, on the first board whose raw
   * file is missing, and never with `offline` (2.7). One stack serves every board, so its
   * per-host rate limit holds across the whole run. The CLI passes `allowUrl` on to
   * `createFetchStack({ hosts: PIPELINE_HOSTS, allowUrl, … })`: it accepts only the current
   * board's seed `api_url` and its Lever EU twin (2.9, 23.10). Absent = no fetching (a missing
   * raw file is then recorded as `missing-raw`).
   */
  fetchStack?: (allowUrl: (url: URL) => boolean) => FetchStack;
  /** Current time, Epoch_Ms; passed to `fetchBoard` only. Census_Now never comes from here. */
  clock(): number;
  /** One stderr line (warnings). */
  log(line: string): void;
  /** Lower-case hex SHA-256 of the bytes, or of the UTF-8 encoding of a string. */
  sha256(bytes: Uint8Array | string): string;
  /** `version` of packages/core/package.json, read by the CLI (12.1). */
  coreVersion: string;
}

export type RunReport =
  | {
      ok: true;
      boards: number;
      skippedSeeds: number;
      skippedBoards: number;
      counted: number;
      dated: number;
      layoffBoards: number;
      outputs: string[];
    }
  | { ok: false; message: string };

// ---------------------------------------------------------------------------------------------
// Paths and constants
// ---------------------------------------------------------------------------------------------

/** Pipeline file locations under the repository root. */
export function censusPaths(root: string): {
  seeds: string;
  warn: string;
  rawDir: string;
  summary: string;
  companies: string;
  postings: string;
  license: string;
} {
  const data = join(root, "census", "data");
  return {
    seeds: join(data, "seeds.csv"),
    warn: join(data, "warn_notices.json"),
    rawDir: join(root, "census", "raw"),
    summary: join(data, "census-summary.json"),
    companies: join(data, "companies.json"),
    postings: join(data, "postings.csv"),
    license: join(data, "DATA_LICENSE.md"),
  };
}

/** The postings.csv header (design.md "census/data/postings.csv", Requirement 11.2). */
export const POSTINGS_CSV_HEADER = [
  "provider",
  "board",
  "id",
  "title",
  "location",
  "first_published",
  "age_days",
  "score",
  "band",
  "signal_ids",
] as const;

const USER_AGENT = "Apparition/0.1 (+https://github.com/SaltyTaro/apparition)";

/** Problems listed in a contract-validation failure message (error table: "up to 20"). */
const MAX_PROBLEMS = 20;

type Normalizer = (body: unknown, board: string, sourceUrl: string, retrievedAt: number) => Board;

const NORMALIZERS: Readonly<Record<Provider, Normalizer>> = {
  greenhouse: normalizeGreenhouse,
  lever: normalizeLever,
  ashby: normalizeAshby,
};

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

/** A failure whose message is ready to print; the run stops with it. */
class RunFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RunFailure";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The provider's top-level shape (Requirement 2.5): `{ jobs: [] }`, or an array for Lever. */
function hasProviderShape(provider: Provider, body: unknown): boolean {
  if (provider === "lever") return Array.isArray(body);
  return isRecord(body) && Array.isArray(body.jobs);
}

function isHttpsUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function compareBoards(a: CensusBoard, b: CensusBoard): number {
  const byProvider = PROVIDER_ORDER.indexOf(a.provider) - PROVIDER_ORDER.indexOf(b.provider);
  if (byProvider !== 0) return byProvider;
  return a.token < b.token ? -1 : a.token > b.token ? 1 : 0;
}

/** The error's `code` (e.g. `EACCES`), never its message, which may hold unrelated detail. */
function errorCode(error: unknown): string {
  if (isRecord(error) && typeof error.code === "string") return error.code;
  return error instanceof Error ? error.name : "unknown error";
}

function rawPathOf(rawDir: string, census: CensusBoard): string {
  return join(rawDir, census.provider, `${census.token}.json`);
}

function metaPathOf(rawDir: string, census: CensusBoard): string {
  return join(rawDir, census.provider, `${census.token}.meta.json`);
}

/** Statuses whose Response may not carry a body (`new Response(text, …)` would throw). */
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);

// ---------------------------------------------------------------------------------------------
// runCensus
// ---------------------------------------------------------------------------------------------

/** Mutable per-run state shared by the board loop. */
interface RunState {
  readonly options: RunOptions;
  readonly deps: RunDeps;
  readonly paths: ReturnType<typeof censusPaths>;
  readonly censusNow: number;
  readonly index: NoticeIndex;
  readonly calibration: EvergreenCalibration;
  readonly summarizeBoard: typeof SummarizeBoard;
  readonly accumulator: Accumulator;
  readonly writer: AppendWriter;
  readonly skippedBoards: SkippedBoard[];
  /** `"{provider}/{token} {sha256(raw)}\n"` per included board, processing order (12.1). */
  readonly rawDigestLines: string[];
  /** The board whose seed URL the shared Fetch_Stack currently allows. */
  allow: (url: URL) => boolean;
  stack: FetchStack | undefined;
}

/** Runs the Ghost Census (Requirements 1.2, 2.1–2.10, 4.4, 4.10, 5.1–5.8, 6.6–6.8, 11.9, 12.1). */
export async function runCensus(options: RunOptions, deps: RunDeps): Promise<RunReport> {
  try {
    return await run(options, deps);
  } catch (error) {
    if (error instanceof RunFailure) return { ok: false, message: error.message };
    if (isCoreSignalChanged(error)) return { ok: false, message: `census: ${CORE_SIGNAL_CHANGED_TEXT}` };
    return { ok: false, message: `census: internal error (${errorCode(error)})` };
  }
}

// probes.ts looks core's Signals up when it loads and throws CoreSignalChangedError if they
// changed shape. It (and board-summary.ts, which imports it) is therefore imported dynamically
// inside the run, so that failure becomes a clear message and exit 1 instead of a crash at
// import time. The text is repeated here because the module holding it may be what failed.
const CORE_SIGNAL_CHANGED_TEXT = "core's evergreen/ontario signal changed; update probes.ts";

function isCoreSignalChanged(error: unknown): boolean {
  return error instanceof Error && error.name === "CoreSignalChangedError";
}

async function run(options: RunOptions, deps: RunDeps): Promise<RunReport> {
  const { fs } = deps;
  const paths = censusPaths(options.root);

  // 1. Seeds, read and validated before any write (1.2).
  const seedsBytes = await readInput(fs, paths.seeds);
  if (seedsBytes === undefined) throw new RunFailure(`census: ${paths.seeds}: file not found`);
  const seedsSha256 = deps.sha256(seedsBytes);
  const seeds = parseSeeds(new TextDecoder().decode(seedsBytes));
  if (!seeds.ok) throw new RunFailure(`census: ${paths.seeds}: ${seeds.message}`);
  if (seeds.boards.length === 0) {
    throw new RunFailure(`census: ${paths.seeds}: no valid seed row, so there is nothing to census`);
  }

  // 2. Census_Now (5.2–5.4).
  let censusNow: number | undefined;
  if (options.now !== undefined) {
    censusNow = parseIsoTimestamp(options.now);
    if (censusNow === undefined) {
      throw new RunFailure(
        "census: --now must be an ISO 8601 timestamp with seconds and a Z or ±hh:mm offset, e.g. 2026-12-03T18:00:00Z",
      );
    }
  } else {
    censusNow = seeds.latestProbedAt;
    if (censusNow === undefined) {
      throw new RunFailure(`census: ${paths.seeds}: no valid probed_at to use as the snapshot time; pass --now`);
    }
  }

  // 3. WARN notices (4.4): any problem means no notices and one warning; the run continues.
  const { warn, warnSha256 } = await readWarn(fs, paths.warn, deps);
  const index = buildNoticeIndex(warn.notices);

  // 4. Calibration (CoreSignalChangedError → the error table's message).
  const probes = await import("../pure/probes.js");
  const { summarizeBoard } = await import("../pure/board-summary.js");
  const calibration = probes.calibrateEvergreen(WEIGHTS);

  // 5. The postings.csv append target, header first.
  const writer = await openWriter(fs, paths.postings);
  try {
    await writer.append(printCsv([POSTINGS_CSV_HEADER]));

    const state: RunState = {
      options,
      deps,
      paths,
      censusNow,
      index,
      calibration,
      summarizeBoard,
      accumulator: createAccumulator(censusNow),
      writer,
      skippedBoards: [],
      rawDigestLines: [],
      allow: () => false,
      stack: undefined,
    };

    // 6. One board at a time, Provider_Order then token in code-unit order (2.1).
    const boards = [...seeds.boards].sort(compareBoards);
    for (const census of boards) {
      await processBoard(state, census);
    }

    // 7. Zero counted or zero dated postings (6.6).
    const agg = state.accumulator.result();
    if (agg.totals.postings === 0 || agg.totals.datedPostings === 0) {
      throw new RunFailure(
        agg.totals.postings === 0
          ? "census: no counted postings were read, so no output was written"
          : "census: no posting has a known publish date, so no output was written",
      );
    }

    // 8. Summary, companies file and license, then the contract check (6.7).
    let summaryText: string;
    let companiesText: string;
    let licenseText: string;
    try {
      const summary = buildSummary(agg, {
        now: censusNow,
        skippedSeeds: [...seeds.skipped].sort((a, b) => a.row - b.row),
        skippedBoards: state.skippedBoards,
        warn,
        inputs: {
          seedsSha256,
          ...(warnSha256 === undefined ? {} : { warnSha256 }),
          rawSha256: deps.sha256(state.rawDigestLines.join("")),
          coreVersion: deps.coreVersion,
        },
      });
      const check = validateCensusContract(summary);
      if (!check.ok) {
        const shown = check.problems.slice(0, MAX_PROBLEMS);
        const more = check.problems.length - shown.length;
        throw new RunFailure(
          [
            `census: the summary does not match the census contract, so no output was written (${check.problems.length} problem(s)):`,
            ...shown.map((p) => `  - ${p}`),
            ...(more > 0 ? [`  … and ${more} more`] : []),
          ].join("\n"),
        );
      }
      summaryText = serializeJson(summary);
      companiesText = serializeJson(buildCompaniesFile(agg));
      licenseText = renderDataLicense(agg, warn, censusNow);
    } catch (error) {
      if (error instanceof EmptyCensusError) throw new RunFailure(`census: ${error.message}`);
      if (error instanceof RunFailure || isCoreSignalChanged(error)) throw error;
      throw new RunFailure(`census: could not build the summary (${errorCode(error)}), so no output was written`);
    }

    // 9. Atomic writes; the summary last, so a crash never pairs a new summary with old files.
    await writeOutput(fs, paths.companies, companiesText);
    await writeOutput(fs, paths.license, licenseText);
    try {
      await writer.commit();
    } catch (error) {
      throw new RunFailure(`census: could not write ${paths.postings} (${errorCode(error)})`);
    }
    await writeOutput(fs, paths.summary, summaryText);

    return {
      ok: true,
      boards: agg.boards.length,
      skippedSeeds: seeds.skipped.length,
      skippedBoards: state.skippedBoards.length,
      counted: agg.totals.postings,
      dated: agg.totals.datedPostings,
      layoffBoards: agg.layoffsStillPosting.length,
      outputs: [paths.summary, paths.companies, paths.postings, paths.license],
    };
  } finally {
    // After a successful commit this is a no-op; on any failure it removes the temp file and
    // leaves the existing postings.csv untouched.
    await writer.abort().catch(() => undefined);
  }
}

// ---------------------------------------------------------------------------------------------
// Inputs and outputs
// ---------------------------------------------------------------------------------------------

async function readInput(fs: CensusFs, path: string): Promise<Uint8Array | undefined> {
  try {
    return await fs.readBytes(path);
  } catch (error) {
    throw new RunFailure(`census: ${path}: could not be read (${errorCode(error)})`);
  }
}

async function openWriter(fs: CensusFs, path: string): Promise<AppendWriter> {
  try {
    return await fs.openAppend(path);
  } catch (error) {
    throw new RunFailure(`census: could not write ${path} (${errorCode(error)})`);
  }
}

async function writeOutput(fs: CensusFs, path: string, text: string): Promise<void> {
  try {
    await fs.writeAtomic(path, text);
  } catch (error) {
    throw new RunFailure(`census: could not write ${path} (${errorCode(error)})`);
  }
}

async function readWarn(
  fs: CensusFs,
  path: string,
  deps: RunDeps,
): Promise<{ warn: WarnRead; warnSha256?: string }> {
  const bytes = await readInput(fs, path);
  if (bytes === undefined) {
    deps.log(`census: ${path} not found; continuing without layoff notices`);
    return { warn: toLayoffNotices(undefined) };
  }
  const warnSha256 = deps.sha256(bytes);
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    deps.log(`census: ${path} is not valid JSON; continuing without layoff notices`);
    return { warn: toLayoffNotices(undefined), warnSha256 };
  }
  const warn = toLayoffNotices(json);
  if (!warn.available) deps.log(`census: ${path} is not in the expected shape; continuing without layoff notices`);
  return { warn, warnSha256 };
}

/**
 * The Raw_Meta_File's source URL and retrieval time (2.4), `undefined` when the file is absent,
 * or `"invalid"` when it exists but fails the guards (then the seed values are used).
 */
function parseMeta(text: string | undefined): { sourceUrl: string; retrievedAt: number } | "invalid" | undefined {
  if (text === undefined) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return "invalid";
  }
  if (!isRecord(json) || !isHttpsUrl(json.sourceUrl)) return "invalid";
  const retrievedAt = parseIsoTimestamp(json.retrievedAt);
  if (retrievedAt === undefined) return "invalid";
  return { sourceUrl: json.sourceUrl, retrievedAt };
}

// ---------------------------------------------------------------------------------------------
// One board
// ---------------------------------------------------------------------------------------------

function skip(state: RunState, census: CensusBoard, reason: SkipBoardReason): void {
  state.skippedBoards.push({ provider: census.provider, board: census.token, reason });
}

/**
 * Reads, scores and summarizes one board, appends its rows, and adds its summary to the
 * accumulator. Everything large stays local to this call.
 */
async function processBoard(state: RunState, census: CensusBoard): Promise<void> {
  const { deps } = state;
  const rawPath = rawPathOf(state.paths.rawDir, census);
  const metaPath = metaPathOf(state.paths.rawDir, census);

  // 6.1 The raw file, fetched first when missing and fetching is enabled (2.2, 2.6, 2.7, 2.8).
  let bytes = await readInput(deps.fs, rawPath);
  if (bytes === undefined) {
    if (state.options.offline || deps.fetchStack === undefined) {
      skip(state, census, "missing-raw");
      return;
    }
    const failure = await fetchMissing(state, census, rawPath, metaPath);
    if (failure !== undefined) {
      skip(state, census, failure);
      return;
    }
    // Processed from the file just written, so an offline rerun gives the same bytes (5.6).
    bytes = await readInput(deps.fs, rawPath);
    if (bytes === undefined) {
      skip(state, census, "missing-raw");
      return;
    }
  }

  // One read: the same bytes are hashed and decoded; the byte buffer is then released.
  const rawSha = deps.sha256(bytes);
  let text: string | undefined = new TextDecoder().decode(bytes);
  bytes = undefined;

  // 6.2 Parse and shape check (2.5).
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    skip(state, census, "malformed");
    return;
  }
  text = undefined;
  if (!hasProviderShape(census.provider, body)) {
    skip(state, census, "malformed");
    return;
  }

  // 6.3 Source URL and retrieval time: the meta file when valid (2.4), else the seed (2.3).
  let sourceUrl = census.sourceUrl;
  let retrievedAt = census.retrievedAt;
  const meta = parseMeta(await readMetaText(deps.fs, metaPath));
  if (meta === "invalid") {
    deps.log(`census: ignoring invalid ${metaPath}; using the seed's api_url and probed_at`);
  } else if (meta !== undefined) {
    sourceUrl = meta.sourceUrl;
    retrievedAt = meta.retrievedAt;
  }

  // 6.4 Normalize (2.3, 2.10: board.skippedCount travels in the summary).
  let board: Board | undefined = NORMALIZERS[census.provider](body, census.token, sourceUrl, retrievedAt);
  body = undefined;

  // 6.5 Layoff matches and core's board report, with no history (4.10, 5.1, 5.8, 23.10).
  const matched = matchCompany(census.company, state.index);
  let summary: BoardSummary;
  let rows: (string | undefined)[][];
  try {
    const report = boardReport(board, { layoffs: matched.map((m) => m.notice) }, state.censusNow, WEIGHTS);
    ({ summary, rows } = state.summarizeBoard({
      census,
      board,
      report,
      matched,
      now: state.censusNow,
      calibration: state.calibration,
    }));
  } catch (error) {
    if (isCoreSignalChanged(error)) throw error;
    throw new RunFailure(`census: internal error on ${census.provider}/${census.token}`);
  }
  board = undefined;

  // 6.6 Rows appended before the next raw file is read (11.9), then the summary.
  if (rows.length > 0) {
    try {
      await state.writer.append(printCsv(rows));
    } catch (error) {
      throw new RunFailure(`census: could not write ${state.paths.postings} (${errorCode(error)})`);
    }
  }
  state.accumulator.add(summary);
  state.rawDigestLines.push(`${census.provider}/${census.token} ${rawSha}\n`);
}

async function readMetaText(fs: CensusFs, path: string): Promise<string | undefined> {
  try {
    return await fs.readText(path);
  } catch {
    // An unreadable meta file is treated like an invalid one.
    return "";
  }
}

/** The shared Fetch_Stack, built on first use with an `allowUrl` that follows `state.allow`. */
function stackOf(state: RunState): FetchStack {
  if (state.stack === undefined) {
    const build = state.deps.fetchStack;
    if (build === undefined) throw new Error("fetching is disabled");
    state.stack = build((url) => state.allow(url));
  }
  return state.stack;
}

/**
 * Fetches a board whose raw file is missing (2.6) through the Fetch_Stack, then writes the
 * captured 2xx body as the raw file and its source URL and receive time as the meta file.
 * Returns the AdapterError kind on failure (2.8), or `undefined` on success. The Board that
 * `fetchBoard` returns is dropped; the caller reads the file just written.
 */
async function fetchMissing(
  state: RunState,
  census: CensusBoard,
  rawPath: string,
  metaPath: string,
): Promise<SkipBoardReason | undefined> {
  const stack = stackOf(state);
  state.allow = seedUrlAllowed(census.sourceUrl);

  let captured: { status: number; text: string } | undefined;
  const capturing: typeof fetch = async (input, init) => {
    captured = undefined;
    const response = await stack.fetch(input, init);
    if (response.status < 200 || response.status > 299 || NULL_BODY_STATUSES.has(response.status)) {
      return response;
    }
    const body = await response.text();
    captured = { status: response.status, text: body };
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  };

  let sourceUrl: string;
  let boardRetrievedAt: number;
  try {
    const board = await fetchBoard(census.provider, census.token, { fetch: capturing, now: () => state.deps.clock() });
    sourceUrl = board.sourceUrl;
    boardRetrievedAt = board.retrievedAt;
  } catch (error) {
    state.allow = () => false;
    if (error instanceof AdapterError) return error.kind;
    return "network";
  }
  state.allow = () => false;

  const got = captured as { status: number; text: string } | undefined;
  captured = undefined;
  if (got === undefined) return "malformed";

  const retrievedAt = stack.retrievals.get(sourceUrl) ?? boardRetrievedAt;
  await writeOutput(state.deps.fs, rawPath, got.text);
  await writeOutput(
    state.deps.fs,
    metaPath,
    serializeJson({ sourceUrl, retrievedAt: isoUtc(retrievedAt), httpStatus: got.status, userAgent: USER_AGENT }),
  );
  return undefined;
}
