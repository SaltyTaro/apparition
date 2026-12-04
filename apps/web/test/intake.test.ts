import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { formatPostingUrl } from "@apparition/core";
import type { Provider } from "@apparition/core";
import { describe, expect, it } from "vitest";
import { classifyIntake, MAX_QUERY_LENGTH, parseBoardQuery } from "../lib/intake";
import { at } from "./defined";

// Unit tests for the Intake_Classifier (Requirements 3.1–3.7, 31.5) and the company grid's search
// text (Requirement 11.9). Fixtures are read-only recorded responses from packages/core.

const FIXTURES = new URL("../../../packages/core/test/fixtures/", import.meta.url);

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(fileURLToPath(new URL(path, FIXTURES)), "utf8"));
}

/** The board token, taken from the fixture's recorded source URL. */
function boardOf(metaPath: string, pattern: RegExp): string {
  const meta = readJson(metaPath) as { sourceUrl: string };
  const match = pattern.exec(meta.sourceUrl);
  if (match?.[1] === undefined) throw new Error(`no board in ${meta.sourceUrl}`);
  return match[1];
}

interface FixturePosting {
  provider: Provider;
  board: string;
  id: string;
}

const greenhouseJobs = (readJson("greenhouse/airbnb.json") as {
  jobs: { id: number; absolute_url: string }[];
}).jobs;
const leverPostings = readJson("lever/palantir.json") as { id: string }[];
const ashbyJobs = (readJson("ashby/openai.json") as { jobs: { id: string }[] }).jobs;

const FIXTURE_POSTINGS: FixturePosting[] = [
  {
    provider: "greenhouse",
    board: boardOf("greenhouse/airbnb.meta.json", /\/boards\/([^/]+)\/jobs/),
    id: String(at(greenhouseJobs, 0).id),
  },
  {
    provider: "lever",
    board: boardOf("lever/palantir.meta.json", /\/postings\/([^/?]+)/),
    id: at(leverPostings, 0).id,
  },
  {
    provider: "ashby",
    board: boardOf("ashby/openai.meta.json", /\/job-board\/([^/?]+)/),
    id: at(ashbyJobs, 0).id,
  },
];

describe("classifyIntake: supported posting URLs", () => {
  it.each(FIXTURE_POSTINGS)("$provider fixture posting is a posting with its reference", (p) => {
    const url = formatPostingUrl(p);
    expect(url).not.toBeNull();
    expect(classifyIntake(url)).toEqual({
      kind: "posting",
      ref: { provider: p.provider, board: p.board, id: p.id },
    });
  });

  it("ignores surrounding whitespace", () => {
    const p = at(FIXTURE_POSTINGS, 1);
    expect(classifyIntake(`  ${formatPostingUrl(p)}\n`)).toEqual({ kind: "posting", ref: p });
  });

  it("a gh_jid link on a company's own site needs a board", () => {
    // The Greenhouse fixture's absolute_url points at the company's careers site.
    const job = at(greenhouseJobs, 0);
    expect(new URL(job.absolute_url).hostname).not.toMatch(/greenhouse\.io$/);
    expect(classifyIntake(job.absolute_url)).toEqual({
      kind: "posting-needs-board",
      ref: { provider: "greenhouse", id: String(job.id) },
    });
  });
});

describe("classifyIntake: unsupported URLs", () => {
  it("a board URL without a job id is unsupported, with its host", () => {
    expect(classifyIntake("https://boards.greenhouse.io/airbnb")).toEqual({
      kind: "unsupported-url",
      host: "boards.greenhouse.io",
    });
    expect(classifyIntake("https://jobs.lever.co/palantir")).toEqual({
      kind: "unsupported-url",
      host: "jobs.lever.co",
    });
  });

  it("an https URL on another host is unsupported, with its host", () => {
    expect(classifyIntake("https://www.example.com/careers/123")).toEqual({
      kind: "unsupported-url",
      host: "www.example.com",
    });
  });

  it.each(["javascript:alert(1)", "file:///etc/passwd", "data:text/html,<p>hi</p>"])(
    "%s is an unsupported URL, never a company name",
    (input) => {
      expect(classifyIntake(input).kind).toBe("unsupported-url");
    },
  );
});

describe("classifyIntake: company names and empty input", () => {
  it("a company name comes back trimmed", () => {
    expect(classifyIntake("  Acme Robotics  ")).toEqual({ kind: "company-name", q: "Acme Robotics" });
  });

  it("a 100-character name is a company name; 101 characters is empty", () => {
    expect(classifyIntake("a".repeat(MAX_QUERY_LENGTH))).toEqual({
      kind: "company-name",
      q: "a".repeat(100),
    });
    expect(classifyIntake("a".repeat(101))).toEqual({ kind: "empty" });
  });

  it.each(["", "   \t\n"])("blank input %j is empty", (input) => {
    expect(classifyIntake(input)).toEqual({ kind: "empty" });
  });

  it.each([undefined, null, 42, true, {}, ["https://jobs.lever.co/x"], Symbol("x")])(
    "non-string input %s is empty without throwing",
    (input) => {
      expect(classifyIntake(input)).toEqual({ kind: "empty" });
    },
  );
});

describe("parseBoardQuery: search text", () => {
  it("trims the search text", () => {
    expect(parseBoardQuery({ q: "  engineer \n" }).q).toBe("engineer");
  });

  it("caps the search text at 100 characters", () => {
    const q = parseBoardQuery(new URLSearchParams({ q: "x".repeat(150) })).q;
    expect(q).toBe("x".repeat(100));
  });

  it("trims before capping, so leading spaces do not use up the limit", () => {
    expect(parseBoardQuery({ q: `${" ".repeat(20)}${"y".repeat(100)}` }).q).toBe("y".repeat(100));
  });

  it("drops whitespace left at the end by the cap", () => {
    expect(parseBoardQuery({ q: `${"z".repeat(99)} tail` }).q).toBe("z".repeat(99));
  });

  it("does not split a surrogate pair at the cap", () => {
    expect(parseBoardQuery({ q: `${"g".repeat(99)}👻` }).q).toBe("g".repeat(99));
  });

  it("missing q is the empty string, with the default state", () => {
    expect(parseBoardQuery(undefined)).toEqual({ sort: "score", q: "", livingOnly: false, page: 1 });
  });
});
