// The fixture pipeline against the web app's reader (census-mcp design.md "Testing strategy",
// fixture-summary.test.ts; Requirements 6.9, 9.6, 10.3, 12.2–12.4, 13.3). runCensus runs offline
// on memoryCensusFs seeded from test/fixtures/, then the unchanged parseCensusSummary from
// apps/web/lib/census-schema.ts (imported read-only, test only) reads the written summary.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { WEIGHTS } from "@apparition/core";
import { beforeAll, describe, expect, it } from "vitest";

import { parseCensusSummary } from "../../../apps/web/lib/census-schema.js";
import { memoryCensusFs } from "../src/io/census-fs.js";
import { censusPaths, runCensus } from "../src/io/run.js";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const fixture = (rel: string): string => readFileSync(join(FIXTURES, rel), "utf8");

const ROOT = "/r";
const P = censusPaths(ROOT);
const BOARDS = [
  ["greenhouse", "airbnb"],
  ["lever", "palantir"],
  ["ashby", "openai"],
] as const;

const ONTARIO_SENTENCE = "Applies to Ontario employers with 25+ employees.";
const CORRECTIONS = "https://github.com/SaltyTaro/apparition/issues";
const ABSENT_COMPANY =
  "A company that is absent from the census, or whose postings score low, may still have postings that Apparition can't read.";
const WARN_STATES = (JSON.parse(fixture("warn_notices.json")) as { meta: { states: string[] } }).meta.states;

function fixtureFiles(): Record<string, string> {
  const files: Record<string, string> = {
    [P.seeds]: fixture("seeds.csv"),
    [P.warn]: fixture("warn_notices.json"),
  };
  for (const [provider, token] of BOARDS) {
    files[join(P.rawDir, provider, `${token}.json`)] = fixture(`raw/${provider}/${token}.json`);
    files[join(P.rawDir, provider, `${token}.meta.json`)] = fixture(`raw/${provider}/${token}.meta.json`);
  }
  return files;
}

interface WrittenSummary {
  companies: number;
  companyRows: unknown[];
  warnStates: string[];
  methodology: string[];
}

let json: unknown;
let summary: WrittenSummary;
let license: string;

beforeAll(async () => {
  const fs = memoryCensusFs(fixtureFiles());
  const report = await runCensus(
    { root: ROOT, offline: true },
    {
      fs,
      clock: () => Date.UTC(2026, 11, 4, 12, 0, 0),
      log: () => undefined,
      sha256: (data) => createHash("sha256").update(data).digest("hex"),
      coreVersion: "9.9.9-test",
    },
  );
  if (!report.ok) throw new Error(`fixture run failed: ${report.message}`);
  const snap = fs.snapshot();
  json = JSON.parse(snap[P.summary] as string);
  summary = json as WrittenSummary;
  license = snap[P.license] as string;
});

describe("fixture summary through the web app's parseCensusSummary", () => {
  it("parses to a defined result with no dropped company row (6.9)", () => {
    const logged: string[] = [];
    const parsed = parseCensusSummary(json, (m) => logged.push(m));
    expect(parsed).toBeDefined();
    expect(logged).toEqual([]);
    expect(summary.companies).toBe(BOARDS.length);
    expect(parsed?.companyRows).toHaveLength(summary.companies);
    expect(parsed?.companyRows).toHaveLength(summary.companyRows.length);
  });
});

describe("fixture methodology (9.6, 10.3, 12.2, 12.4, 13.3)", () => {
  const text = (): string => summary.methodology.join("\n");

  it("holds the Ontario sentence and the Ontario source URL", () => {
    const ontario = summary.methodology.find((p) => p.includes(ONTARIO_SENTENCE));
    expect(ontario).toBeDefined();
    expect(ontario).toContain(WEIGHTS.ontario.sourceUrl);
  });

  it("names the WARN states and says matching uses the web app's suffix list, keeping Labs and Technologies", () => {
    expect(summary.warnStates).toEqual(WARN_STATES);
    const layoffs = summary.methodology.find((p) => p.includes("warn-scraper by Big Local News"));
    expect(layoffs).toBeDefined();
    for (const state of WARN_STATES) expect(layoffs).toMatch(new RegExp(`\\b${state}\\b`));
    expect(layoffs).toContain("using the same legal-suffix list as the Apparition web app");
    expect(layoffs).toContain('Other words such as "Labs" or "Technologies" are kept');
  });

  it("holds the corrections URL and the absent-company sentence", () => {
    expect(text()).toContain(CORRECTIONS);
    expect(summary.methodology).toContain(ABSENT_COMPANY);
  });
});

describe("fixture DATA_LICENSE.md (12.3, 12.4)", () => {
  it("states CC BY 4.0, the attribution line and the sources", () => {
    expect(license).toContain("CC BY 4.0");
    expect(license).toContain('Please credit "Apparition Ghost Census 2026"');
    expect(license).toContain("Greenhouse public job board API: https://boards-api.greenhouse.io");
    expect(license).toContain("Lever public postings API: https://api.lever.co");
    expect(license).toContain("Ashby public job board API: https://api.ashbyhq.com");
    expect(license).toContain("collected with warn-scraper by Big Local News: https://github.com/biglocalnews/warn-scraper");
    expect(license).toContain(CORRECTIONS);
  });
});
