// Pipeline tests for runCensus (census-mcp design.md "run.ts" and the run.test.ts list in
// "Testing strategy"). Every run uses memoryCensusFs (or a temp directory for the temp-and-rename
// check) and, where fetching is on, a fake Fetch_Stack. The global fetch throws (test/setup.ts).

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { WEIGHTS } from "@apparition/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { memoryCensusFs, nodeCensusFs, type AppendWriter, type CensusFs } from "../src/io/census-fs.js";
import { censusPaths, runCensus, type FetchStack, type RunDeps, type RunReport } from "../src/io/run.js";
import { createRetrievalLog } from "../src/io/response-cache.js";
import type { ContractResult } from "../src/pure/contract.js";

// A switch to force the contract check to fail (6.7); otherwise the real validator runs.
const contractControl = vi.hoisted(() => ({ fail: false }));
vi.mock("../src/pure/contract.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/pure/contract.js")>();
  return {
    ...actual,
    validateCensusContract: (value: unknown): ContractResult =>
      contractControl.fail
        ? { ok: false, problems: Array.from({ length: 25 }, (_, i) => `$.forced${i}: expected something`) }
        : actual.validateCensusContract(value),
  };
});

// ---------------------------------------------------------------------------------------------
// Fixtures and helpers
// ---------------------------------------------------------------------------------------------

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const fixture = (rel: string): string => readFileSync(join(FIXTURES, rel), "utf8");

const ROOT = "/r";
const P = censusPaths(ROOT);
const rawPath = (provider: string, token: string): string => join(P.rawDir, provider, `${token}.json`);
const metaPath = (provider: string, token: string): string => join(P.rawDir, provider, `${token}.meta.json`);

const RAW = {
  airbnb: fixture("raw/greenhouse/airbnb.json"),
  palantir: fixture("raw/lever/palantir.json"),
  openai: fixture("raw/ashby/openai.json"),
};
const META = {
  airbnb: fixture("raw/greenhouse/airbnb.meta.json"),
  palantir: fixture("raw/lever/palantir.meta.json"),
  openai: fixture("raw/ashby/openai.meta.json"),
};
const WARN = fixture("warn_notices.json");
const FIXTURE_SEEDS = fixture("seeds.csv");

const SEED_HEADER = "company,source,provider,token,open_postings,probed_at,api_url";
const PROBED_AT = "2026-12-03T18:23:17+00:00";
const URLS = {
  greenhouse: (t: string) => `https://boards-api.greenhouse.io/v1/boards/${t}/jobs?content=true`,
  lever: (t: string) => `https://api.lever.co/v0/postings/${t}?mode=json`,
  leverEu: (t: string) => `https://api.eu.lever.co/v0/postings/${t}?mode=json`,
  ashby: (t: string) => `https://api.ashbyhq.com/posting-api/job-board/${t}?includeCompensation=true`,
};

/** A seeds.csv with one row per [provider, token]; the company name is the token. */
function seedsCsv(boards: readonly (readonly ["greenhouse" | "lever" | "ashby", string])[]): string {
  const rows = boards.map(([provider, token]) => `${token},curated,${provider},${token},1,${PROBED_AT},${URLS[provider](token)}`);
  return [SEED_HEADER, ...rows].join("\n") + "\n";
}

/** The three fixture boards with their raw and meta files, plus WARN. */
function fixtureFiles(seeds: string = seedsCsv([["greenhouse", "airbnb"], ["lever", "palantir"], ["ashby", "openai"]])): Record<string, string> {
  return {
    [P.seeds]: seeds,
    [P.warn]: WARN,
    [rawPath("greenhouse", "airbnb")]: RAW.airbnb,
    [metaPath("greenhouse", "airbnb")]: META.airbnb,
    [rawPath("lever", "palantir")]: RAW.palantir,
    [metaPath("lever", "palantir")]: META.palantir,
    [rawPath("ashby", "openai")]: RAW.openai,
    [metaPath("ashby", "openai")]: META.openai,
  };
}

const sha256 = (data: Uint8Array | string): string => createHash("sha256").update(data).digest("hex");

function makeDeps(fs: CensusFs, extra: Partial<RunDeps> = {}): RunDeps & { logs: string[] } {
  const logs: string[] = [];
  return {
    fs,
    clock: () => Date.UTC(2026, 11, 4, 12, 0, 0),
    log: (line) => logs.push(line),
    sha256,
    coreVersion: "9.9.9-test",
    ...extra,
    logs,
  };
}

/** A fake Fetch_Stack builder: honours `allowUrl`, records retrievals and every build. */
function fakeStack(handler: (url: string) => Response | Promise<Response>, retrievedAt = Date.UTC(2026, 11, 4, 9, 30, 0)) {
  const calls: string[] = [];
  const allowUrls: ((url: URL) => boolean)[] = [];
  const retrievals = createRetrievalLog();
  const build = (allowUrl: (url: URL) => boolean): FetchStack => {
    allowUrls.push(allowUrl);
    return {
      retrievals,
      fetch: async (input) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        if (!allowUrl(url)) throw new TypeError("host not allowed");
        calls.push(url.href);
        const response = await handler(url.href);
        if (response.status >= 200 && response.status <= 299) retrievals.record(url.href, retrievedAt);
        return response;
      },
    };
  };
  return { build, calls, allowUrls, retrievedAt };
}

/** A fetchStack builder that fails the test if it is ever called. */
function forbiddenStack(): { build: NonNullable<RunDeps["fetchStack"]>; builds: () => number } {
  let n = 0;
  return {
    build: () => {
      n += 1;
      throw new Error("fetchStack must not be built");
    },
    builds: () => n,
  };
}

function okReport(report: RunReport): Extract<RunReport, { ok: true }> {
  if (!report.ok) throw new Error(`expected ok, got: ${report.message}`);
  return report;
}

interface SummaryJson {
  postings: number;
  companies: number;
  companyRows: { provider: string; board: string; boardSourceUrl: string; retrievedAt: number }[];
  skippedSeeds: unknown[];
  skippedBoards: { provider: string; board: string; reason: string }[];
  inputs: { seedsSha256: string; warnSha256?: string; rawSha256: string; coreVersion: string };
}

function summaryOf(snap: Record<string, string>): SummaryJson {
  return JSON.parse(snap[P.summary] as string) as SummaryJson;
}

const OUTPUTS = [P.summary, P.companies, P.postings, P.license];
const OLD = Object.fromEntries(OUTPUTS.map((p) => [p, `OLD ${p}\n`]));

/** A Greenhouse body whose postings have no publish or update date. */
function undatedGreenhouse(): string {
  const body = JSON.parse(RAW.airbnb) as { jobs: Record<string, unknown>[] };
  for (const job of body.jobs) {
    delete job.first_published;
    delete job.updated_at;
  }
  return JSON.stringify(body);
}

afterEach(() => {
  contractControl.fail = false;
});

// ---------------------------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------------------------

describe("runCensus: fixture run", () => {
  it("produces the four outputs, with headers and one CSV row per counted posting", async () => {
    const fs = memoryCensusFs(fixtureFiles());
    const report = okReport(await runCensus({ root: ROOT, offline: true }, makeDeps(fs)));
    const snap = fs.snapshot();

    for (const path of OUTPUTS) expect(snap[path], path).toBeTypeOf("string");
    expect(report.outputs).toEqual([P.summary, P.companies, P.postings, P.license]);

    const csvLines = (snap[P.postings] as string).trimEnd().split("\n");
    expect(csvLines[0]).toBe("provider,board,id,title,location,first_published,age_days,score,band,signal_ids");
    expect(report.boards).toBe(3);
    expect(report.counted).toBeGreaterThan(0);
    expect(report.dated).toBeGreaterThan(0);

    const summary = summaryOf(snap);
    expect(summary.postings).toBe(report.counted);
    expect(summary.companies).toBe(3);
    expect(JSON.parse(snap[P.companies] as string)).toBeTruthy();
    expect(snap[P.license]).toContain("CC BY 4.0");
  });

  it("reads boards in Provider_Order then token order, appending each board's rows before the next raw read (2.1, 11.9)", async () => {
    const base = memoryCensusFs({ ...fixtureFiles(FIXTURE_SEEDS) });
    const events: string[] = [];
    const rawPrefix = P.rawDir + "/";
    const fs: CensusFs = {
      ...base,
      readBytes: async (path) => {
        if (path.startsWith(rawPrefix)) events.push(`read ${path.slice(rawPrefix.length)}`);
        return base.readBytes(path);
      },
      openAppend: async (path) => {
        const w = await base.openAppend(path);
        const wrapped: AppendWriter = {
          append: async (text) => {
            events.push(text.startsWith("provider,board,") ? "append header" : "append rows");
            return w.append(text);
          },
          commit: () => w.commit(),
          abort: () => w.abort(),
        };
        return wrapped;
      },
    };

    okReport(await runCensus({ root: ROOT, offline: true }, makeDeps(fs)));

    expect(events).toEqual([
      "append header",
      "read greenhouse/aclu.json",
      "read greenhouse/airbnb.json",
      "append rows",
      "read lever/palantir.json",
      "append rows",
      "read lever/voltalabs.json",
      "read ashby/1password.json",
      "read ashby/abacum.json",
      "read ashby/openai.json",
      "append rows",
    ]);
  });
});

describe("runCensus: raw and meta files", () => {
  it("does not fetch when the raw file exists (2.2)", async () => {
    const fs = memoryCensusFs(fixtureFiles());
    const stack = forbiddenStack();
    okReport(await runCensus({ root: ROOT, offline: false }, makeDeps(fs, { fetchStack: stack.build })));
    expect(stack.builds()).toBe(0);
  });

  it("uses a valid meta file's sourceUrl and retrievedAt over the seed's (2.4), and the seed's when the meta is invalid", async () => {
    const files = fixtureFiles();
    const metaUrl = "https://boards-api.greenhouse.io/v1/boards/airbnb/jobs?content=true&from=meta";
    files[metaPath("greenhouse", "airbnb")] = JSON.stringify({ sourceUrl: metaUrl, retrievedAt: "2026-12-01T10:00:00Z" });
    files[metaPath("lever", "palantir")] = JSON.stringify({ sourceUrl: "http://api.lever.co/x", retrievedAt: "2026-12-01T10:00:00Z" });
    const fs = memoryCensusFs(files);
    const deps = makeDeps(fs);
    okReport(await runCensus({ root: ROOT, offline: true }, deps));

    const rows = summaryOf(fs.snapshot()).companyRows;
    const airbnb = rows.find((r) => r.board === "airbnb");
    const palantir = rows.find((r) => r.board === "palantir");
    expect(airbnb).toMatchObject({ boardSourceUrl: metaUrl, retrievedAt: Date.UTC(2026, 11, 1, 10, 0, 0) });
    expect(palantir).toMatchObject({ boardSourceUrl: URLS.lever("palantir"), retrievedAt: Date.parse(PROBED_AT) });
    expect(deps.logs.some((l) => l.includes(metaPath("lever", "palantir")))).toBe(true);
  });

  it("skips a malformed raw file, as non-JSON or the wrong shape (2.5)", async () => {
    const files = fixtureFiles(
      seedsCsv([["greenhouse", "airbnb"], ["greenhouse", "broken"], ["lever", "shape"], ["ashby", "openai"]]),
    );
    files[rawPath("greenhouse", "broken")] = "{ not json";
    files[rawPath("lever", "shape")] = JSON.stringify({ jobs: [] });
    const fs = memoryCensusFs(files);
    const report = okReport(await runCensus({ root: ROOT, offline: true }, makeDeps(fs)));

    expect(report.boards).toBe(2);
    expect(report.skippedBoards).toBe(2);
    expect(summaryOf(fs.snapshot()).skippedBoards).toEqual([
      { provider: "greenhouse", board: "broken", reason: "malformed" },
      { provider: "lever", board: "shape", reason: "malformed" },
    ]);
  });
});

describe("runCensus: fetching missing boards", () => {
  it("fetches a missing raw file, writes it with its meta, and builds one stack for the whole run (2.6)", async () => {
    const files = fixtureFiles(seedsCsv([["greenhouse", "acme"], ["greenhouse", "airbnb"], ["lever", "beta"]]));
    const fs = memoryCensusFs(files);
    const stack = fakeStack((url) => {
      if (url === URLS.greenhouse("acme")) return new Response(RAW.airbnb, { status: 200 });
      if (url === URLS.lever("beta")) return new Response(RAW.palantir, { status: 200 });
      return new Response("", { status: 404 });
    });
    const report = okReport(await runCensus({ root: ROOT, offline: false }, makeDeps(fs, { fetchStack: stack.build })));

    expect(stack.allowUrls).toHaveLength(1);
    expect(stack.calls).toEqual([URLS.greenhouse("acme"), URLS.lever("beta")]);
    expect(report.boards).toBe(3);

    const snap = fs.snapshot();
    expect(snap[rawPath("greenhouse", "acme")]).toBe(RAW.airbnb);
    expect(snap[rawPath("lever", "beta")]).toBe(RAW.palantir);
    const meta = JSON.parse(snap[metaPath("greenhouse", "acme")] as string) as Record<string, unknown>;
    expect(meta).toMatchObject({
      sourceUrl: URLS.greenhouse("acme"),
      retrievedAt: new Date(stack.retrievedAt).toISOString(),
      httpStatus: 200,
    });
    const acme = summaryOf(snap).companyRows.find((r) => r.board === "acme");
    expect(acme).toMatchObject({ boardSourceUrl: URLS.greenhouse("acme"), retrievedAt: stack.retrievedAt });

    // The shared stack's allowUrl is closed again after the board's fetch.
    const allow = stack.allowUrls[0] as (url: URL) => boolean;
    expect(allow(new URL(URLS.greenhouse("acme")))).toBe(false);
  });

  it("allows only the current board's seed URL (and its Lever EU twin) while fetching", async () => {
    const files = fixtureFiles(seedsCsv([["greenhouse", "airbnb"], ["lever", "gone"]]));
    const fs = memoryCensusFs(files);
    const seen: Record<string, boolean>[] = [];
    let allowRef: ((url: URL) => boolean) | undefined;
    const stack = fakeStack((url) => {
      const allow = allowRef as (url: URL) => boolean;
      seen.push({
        [url]: true,
        us: allow(new URL(URLS.lever("gone"))),
        eu: allow(new URL(URLS.leverEu("gone"))),
        other: allow(new URL(URLS.greenhouse("airbnb"))),
      });
      return new Response("", { status: 404 });
    });
    const build = (allowUrl: (url: URL) => boolean): FetchStack => {
      allowRef = allowUrl;
      return stack.build(allowUrl);
    };
    await runCensus({ root: ROOT, offline: false }, makeDeps(fs, { fetchStack: build }));

    expect(stack.calls).toEqual([URLS.lever("gone"), URLS.leverEu("gone")]);
    for (const s of seen) expect(s).toMatchObject({ us: true, eu: true, other: false });
    expect(summaryOf(fs.snapshot()).skippedBoards).toEqual([{ provider: "lever", board: "gone", reason: "not-found" }]);
  });

  it("records missing-raw with --offline and never builds a fetch stack (2.7)", async () => {
    const fs = memoryCensusFs(fixtureFiles(seedsCsv([["greenhouse", "airbnb"], ["greenhouse", "nothere"]])));
    const stack = forbiddenStack();
    const report = okReport(await runCensus({ root: ROOT, offline: true }, makeDeps(fs, { fetchStack: stack.build })));

    expect(stack.builds()).toBe(0);
    expect(report.skippedBoards).toBe(1);
    const snap = fs.snapshot();
    expect(summaryOf(snap).skippedBoards).toEqual([{ provider: "greenhouse", board: "nothere", reason: "missing-raw" }]);
    expect(snap[rawPath("greenhouse", "nothere")]).toBeUndefined();
  });

  it("records each fetch failure kind and writes no raw file for it (2.8)", async () => {
    const cases = {
      "a-notfound": () => new Response("", { status: 404 }),
      "b-ratelimited": () => new Response("", { status: 429 }),
      "c-servererror": () => new Response("", { status: 503 }),
      "d-httperror": () => new Response("", { status: 418 }),
      "e-notjson": () => new Response("<html>", { status: 200 }),
      "f-wrongshape": () => new Response(JSON.stringify({ nope: true }), { status: 200 }),
      "g-network": () => {
        throw new TypeError("socket hang up");
      },
    } as const;
    const tokens = Object.keys(cases) as (keyof typeof cases)[];
    const files = fixtureFiles(seedsCsv([["greenhouse", "airbnb"], ...tokens.map((t) => ["greenhouse", t] as const)]));
    const fs = memoryCensusFs(files);
    const stack = fakeStack((url) => {
      const token = tokens.find((t) => url === URLS.greenhouse(t));
      if (token === undefined) throw new Error(`unexpected ${url}`);
      return cases[token]();
    });
    const report = okReport(await runCensus({ root: ROOT, offline: false }, makeDeps(fs, { fetchStack: stack.build })));

    expect(report.skippedBoards).toBe(tokens.length);
    const snap = fs.snapshot();
    expect(summaryOf(snap).skippedBoards).toEqual([
      { provider: "greenhouse", board: "a-notfound", reason: "not-found" },
      { provider: "greenhouse", board: "b-ratelimited", reason: "rate-limited" },
      { provider: "greenhouse", board: "c-servererror", reason: "server-error" },
      { provider: "greenhouse", board: "d-httperror", reason: "http-error" },
      { provider: "greenhouse", board: "e-notjson", reason: "malformed" },
      { provider: "greenhouse", board: "f-wrongshape", reason: "malformed" },
      { provider: "greenhouse", board: "g-network", reason: "network" },
    ]);
    for (const t of tokens) {
      expect(snap[rawPath("greenhouse", t)], t).toBeUndefined();
      expect(snap[metaPath("greenhouse", t)], t).toBeUndefined();
    }
  });
});

describe("runCensus: failures leave the targets untouched", () => {
  it("exits with ok: false when no posting is dated (6.6)", async () => {
    const files = { ...fixtureFiles(seedsCsv([["greenhouse", "airbnb"]])), ...OLD };
    files[rawPath("greenhouse", "airbnb")] = undatedGreenhouse();
    const fs = memoryCensusFs(files);
    const report = await runCensus({ root: ROOT, offline: true }, makeDeps(fs));

    expect(report).toEqual({ ok: false, message: "census: no posting has a known publish date, so no output was written" });
    const snap = fs.snapshot();
    for (const path of OUTPUTS) expect(snap[path]).toBe(OLD[path]);
  });

  it("exits with ok: false when nothing is counted (6.6)", async () => {
    const fs = memoryCensusFs({ [P.seeds]: seedsCsv([["greenhouse", "nothere"]]), [P.warn]: WARN, ...OLD });
    const report = await runCensus({ root: ROOT, offline: true }, makeDeps(fs));

    expect(report).toEqual({ ok: false, message: "census: no counted postings were read, so no output was written" });
    const snap = fs.snapshot();
    for (const path of OUTPUTS) expect(snap[path]).toBe(OLD[path]);
  });

  it("exits with ok: false on a forced contract-validation failure, listing up to 20 problems (6.7)", async () => {
    contractControl.fail = true;
    const fs = memoryCensusFs({ ...fixtureFiles(), ...OLD });
    const report = await runCensus({ root: ROOT, offline: true }, makeDeps(fs));

    expect(report.ok).toBe(false);
    const message = report.ok ? "" : report.message;
    expect(message).toMatch(/^census: the summary does not match the census contract, so no output was written \(25 problem\(s\)\):/);
    expect(message.split("\n").filter((l) => l.startsWith("  - "))).toHaveLength(20);
    expect(message).toContain("… and 5 more");
    const snap = fs.snapshot();
    for (const path of OUTPUTS) expect(snap[path]).toBe(OLD[path]);
  });
});

describe("runCensus: temp files and rename (6.8)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "census-run-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function writeTree(files: Record<string, string>): Promise<void> {
    for (const [path, text] of Object.entries(files)) {
      const real = join(dir, path.slice(ROOT.length));
      await mkdir(dirname(real), { recursive: true });
      await writeFile(real, text, "utf8");
    }
  }

  function recordingNodeFs(): { fs: CensusFs; writes: string[] } {
    const base = nodeCensusFs();
    const writes: string[] = [];
    return {
      writes,
      fs: {
        ...base,
        writeAtomic: async (path, text) => {
          writes.push(`atomic ${path}`);
          return base.writeAtomic(path, text);
        },
        openAppend: async (path) => {
          writes.push(`append ${path}`);
          const w = await base.openAppend(path);
          return {
            append: (t) => w.append(t),
            commit: async () => {
              writes.push(`commit ${path}`);
              return w.commit();
            },
            abort: () => w.abort(),
          };
        },
      },
    };
  }

  it("writes every output through a temp file and rename, the summary last, leaving no temp file", async () => {
    await writeTree(fixtureFiles());
    const paths = censusPaths(dir);
    const { fs, writes } = recordingNodeFs();
    okReport(await runCensus({ root: dir, offline: true }, makeDeps(fs)));

    expect(writes).toEqual([
      `append ${paths.postings}`,
      `atomic ${paths.companies}`,
      `atomic ${paths.license}`,
      `commit ${paths.postings}`,
      `atomic ${paths.summary}`,
    ]);
    const names = await readdir(join(dir, "census", "data"));
    expect(names.filter((n) => n.includes(".tmp-"))).toEqual([]);
    expect(names.sort()).toEqual(["DATA_LICENSE.md", "census-summary.json", "companies.json", "postings.csv", "seeds.csv", "warn_notices.json"]);
  });

  it("removes the postings.csv temp file and keeps the old outputs on failure", async () => {
    await writeTree({ ...fixtureFiles(seedsCsv([["greenhouse", "airbnb"]])), ...OLD });
    await writeFile(join(dir, "census", "raw", "greenhouse", "airbnb.json"), undatedGreenhouse(), "utf8");
    const paths = censusPaths(dir);
    const report = await runCensus({ root: dir, offline: true }, makeDeps(nodeCensusFs()));

    expect(report.ok).toBe(false);
    const names = await readdir(join(dir, "census", "data"));
    expect(names.filter((n) => n.includes(".tmp-"))).toEqual([]);
    for (const [memPath, real] of [
      [P.summary, paths.summary],
      [P.companies, paths.companies],
      [P.postings, paths.postings],
      [P.license, paths.license],
    ] as const) {
      expect(await readFile(real, "utf8")).toBe(OLD[memPath]);
    }
  });
});

describe("runCensus: provenance, weights and report", () => {
  it("records the input hashes and coreVersion (12.1)", async () => {
    const files = fixtureFiles();
    const fs = memoryCensusFs(files);
    okReport(await runCensus({ root: ROOT, offline: true }, makeDeps(fs)));

    const rawLines =
      `greenhouse/airbnb ${sha256(RAW.airbnb)}\n` + `lever/palantir ${sha256(RAW.palantir)}\n` + `ashby/openai ${sha256(RAW.openai)}\n`;
    expect(summaryOf(fs.snapshot()).inputs).toEqual({
      seedsSha256: sha256(files[P.seeds] as string),
      warnSha256: sha256(WARN),
      rawSha256: sha256(rawLines),
      coreVersion: "9.9.9-test",
    });
  });

  it("omits warnSha256 and logs a warning when the WARN file is missing", async () => {
    const { [P.warn]: _warn, ...files } = fixtureFiles();
    void _warn;
    const fs = memoryCensusFs(files);
    const deps = makeDeps(fs);
    okReport(await runCensus({ root: ROOT, offline: true }, deps));

    expect(summaryOf(fs.snapshot()).inputs.warnSha256).toBeUndefined();
    expect(deps.logs).toEqual([`census: ${P.warn} not found; continuing without layoff notices`]);
  });

  it("leaves WEIGHTS deep-equal to a snapshot taken before the run (5.8)", async () => {
    const before = structuredClone(WEIGHTS);
    okReport(await runCensus({ root: ROOT, offline: true }, makeDeps(memoryCensusFs(fixtureFiles()))));
    expect(WEIGHTS).toEqual(before);
  });

  it("reports the counts and output paths for the stderr report (14.2)", async () => {
    const fs = memoryCensusFs(fixtureFiles(FIXTURE_SEEDS));
    const deps = makeDeps(fs);
    const report = okReport(await runCensus({ root: ROOT, offline: true }, deps));
    const summary = summaryOf(fs.snapshot());
    const csvRows = (fs.snapshot()[P.postings] as string).trimEnd().split("\n").length - 1;

    expect(report).toMatchObject({
      ok: true,
      boards: 3,
      skippedSeeds: summary.skippedSeeds.length,
      skippedBoards: 4,
      counted: summary.postings,
      outputs: [P.summary, P.companies, P.postings, P.license],
    });
    expect(report.skippedSeeds).toBeGreaterThan(0);
    expect(report.dated).toBeGreaterThan(0);
    expect(report.dated).toBeLessThanOrEqual(report.counted);
    expect(report.layoffBoards).toBeGreaterThanOrEqual(0);
    expect(csvRows).toBe(report.counted);
    // Warnings never carry a response body.
    for (const line of deps.logs) expect(line).not.toContain("Palantir");
  });

  it("fails clearly when seeds.csv is missing, before any write (1.2)", async () => {
    const fs = memoryCensusFs({ ...OLD });
    const report = await runCensus({ root: ROOT, offline: true }, makeDeps(fs));
    expect(report).toEqual({ ok: false, message: `census: ${P.seeds}: file not found` });
    expect(fs.snapshot()).toEqual(Object.fromEntries(Object.entries(OLD).sort(([a], [b]) => (a < b ? -1 : 1))));
  });
});
