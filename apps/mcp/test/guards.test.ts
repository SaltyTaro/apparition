// Example tests for src/guards.ts (Requirements 15.6, 16.1, 17.1, 17.2, 18.1, 19.1).
import { describe, expect, it } from "vitest";
import {
  EXPECTED,
  guardCensusLookup,
  guardCheckPosting,
  guardCompanyReport,
  guardLayoffNotices,
} from "../src/guards.js";

const URL = "https://boards.greenhouse.io/acme/jobs/123";

describe("guardCheckPosting", () => {
  it("accepts a url, with or without includeHistory", () => {
    expect(guardCheckPosting({ url: URL })).toEqual({ ok: true, value: { url: URL } });
    expect(guardCheckPosting({ url: URL, includeHistory: true })).toEqual({
      ok: true,
      value: { url: URL, includeHistory: true },
    });
  });

  it("accepts a url of exactly 2,048 characters and rejects 2,049", () => {
    expect(guardCheckPosting({ url: "a".repeat(2048) }).ok).toBe(true);
    expect(guardCheckPosting({ url: "a".repeat(2049) }).ok).toBe(false);
  });

  it.each([
    ["not an object", "https://x"],
    ["null", null],
    ["an array", [URL]],
    ["missing url", {}],
    ["empty url", { url: "" }],
    ["non-string url", { url: 42 }],
    ["non-boolean includeHistory", { url: URL, includeHistory: "yes" }],
    ["an extra key", { url: URL, extra: 1 }],
  ])("rejects %s and names the expected arguments", (_label, args) => {
    const result = guardCheckPosting(args);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.expected).toBe(EXPECTED.check_posting);
    expect(result.message).toContain('"url"');
    expect(result.message).not.toMatch(/Error:|\bat /);
  });
});

describe("guardCompanyReport", () => {
  it("accepts the company form and trims the name", () => {
    expect(guardCompanyReport({ company: "  Acme  " })).toEqual({
      ok: true,
      value: { form: "company", company: "Acme" },
    });
  });

  it("accepts the board form", () => {
    expect(guardCompanyReport({ provider: "lever", board: "acme.io_x-1" })).toEqual({
      ok: true,
      value: { form: "board", provider: "lever", board: "acme.io_x-1" },
    });
  });

  it("counts the 200-character limit after trimming", () => {
    expect(guardCompanyReport({ company: ` ${"a".repeat(200)} ` }).ok).toBe(true);
    expect(guardCompanyReport({ company: "a".repeat(201) }).ok).toBe(false);
    expect(guardCompanyReport({ company: "   " }).ok).toBe(false);
  });

  it.each([
    ["both forms", { company: "Acme", provider: "lever", board: "acme" }],
    ["neither form", {}],
    ["provider without board", { provider: "lever" }],
    ["board without provider", { board: "acme" }],
    ["an unknown provider", { provider: "workday", board: "acme" }],
    ["a board of '..'", { provider: "ashby", board: ".." }],
    ["a board with a slash", { provider: "ashby", board: "a/b" }],
    ["a board over 100 characters", { provider: "ashby", board: "a".repeat(101) }],
    ["an extra key", { company: "Acme", url: URL }],
  ])("rejects %s and shows both forms", (_label, args) => {
    const result = guardCompanyReport(args);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.expected).toBe(EXPECTED.company_report);
    expect(result.message).toContain('{ "company": "Acme" }');
    expect(result.message).toContain('{ "provider": "lever", "board": "acme" }');
  });
});

describe.each([
  ["census_lookup", guardCensusLookup],
  ["layoff_notices", guardLayoffNotices],
] as const)("%s guard", (tool, guard) => {
  it("accepts a company name and trims it", () => {
    expect(guard({ company: " Acme Corp " })).toEqual({ ok: true, value: { company: "Acme Corp" } });
  });

  it.each([
    ["not an object", "Acme"],
    ["missing company", {}],
    ["blank company", { company: " \t " }],
    ["too long company", { company: "a".repeat(201) }],
    ["non-string company", { company: ["Acme"] }],
    ["an extra key", { company: "Acme", state: "CA" }],
  ])("rejects %s", (_label, args) => {
    const result = guard(args);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.expected).toBe(EXPECTED[tool]);
  });
});
