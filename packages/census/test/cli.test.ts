import { describe, expect, it } from "vitest";

import { formatReport, parseArgs } from "../src/io/cli.js";

// Requirements 5.3, 5.4, 14.2: the census command's argument parsing and stderr report.

describe("parseArgs", () => {
  it("defaults to the cwd, online, with no --now", () => {
    expect(parseArgs([], "/repo")).toEqual({ ok: true, help: false, options: { root: "/repo", offline: false } });
  });

  it("reads --now, --offline and --root in both spellings", () => {
    expect(parseArgs(["--now", "2026-12-03T18:00:00Z", "--offline", "--root", "sub"], "/repo")).toEqual({
      ok: true,
      help: false,
      options: { root: "/repo/sub", offline: true, now: "2026-12-03T18:00:00Z" },
    });
    expect(parseArgs(["--now=2026-12-03T18:00:00Z", "--root=/abs"], "/repo")).toEqual({
      ok: true,
      help: false,
      options: { root: "/abs", offline: false, now: "2026-12-03T18:00:00Z" },
    });
  });

  it("passes an unparseable --now through for runCensus to reject before writing", () => {
    const parsed = parseArgs(["--now", "yesterday"], "/repo");
    expect(parsed).toMatchObject({ ok: true, options: { now: "yesterday" } });
  });

  it("rejects missing values, repeats and unknown arguments", () => {
    expect(parseArgs(["--now"], "/r")).toEqual({ ok: false, message: "census: --now needs a value" });
    expect(parseArgs(["--root", "--offline"], "/r")).toEqual({ ok: false, message: "census: --root needs a value" });
    expect(parseArgs(["--now", "a", "--now", "b"], "/r")).toMatchObject({ ok: false });
    expect(parseArgs(["--offline=yes"], "/r")).toMatchObject({ ok: false });
    expect(parseArgs(["--bogus"], "/r")).toEqual({ ok: false, message: "census: unknown option --bogus" });
    expect(parseArgs(["stray"], "/r")).toMatchObject({ ok: false });
  });

  it("recognises --help", () => {
    expect(parseArgs(["--offline", "--help"], "/r")).toEqual({ ok: true, help: true });
  });
});

describe("formatReport", () => {
  it("lists every count and output path", () => {
    const text = formatReport({
      ok: true,
      boards: 3,
      skippedSeeds: 1,
      skippedBoards: 2,
      counted: 40,
      dated: 38,
      layoffBoards: 1,
      outputs: ["/r/census/data/census-summary.json", "/r/census/data/postings.csv"],
    });
    for (const fragment of [
      "included boards:      3",
      "skipped seed rows:    1",
      "skipped boards:       2",
      "counted postings:     40",
      "dated postings:       38",
      "matched layoff boards: 1",
      "/r/census/data/census-summary.json",
      "/r/census/data/postings.csv",
    ]) {
      expect(text).toContain(fragment);
    }
    expect(text.startsWith("census: ")).toBe(true);
  });
});
