// The committed dataset against the web app's reader (census-mcp task 17.1; Requirements 6.1,
// 6.9, 12.5, 14.1). Reads census/data/census-summary.json as written by `npm run census`, then
// runs the unchanged parseCensusSummary from apps/web/lib/census-schema.ts (imported read-only,
// test only) and the producer-side validateCensusContract over the same value.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { parseCensusSummary } from "../../../apps/web/lib/census-schema.js";
import { validateCensusContract } from "../src/pure/contract.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const SUMMARY_PATH = join(REPO_ROOT, "census", "data", "census-summary.json");

describe("committed census/data/census-summary.json", () => {
  const json: unknown = JSON.parse(readFileSync(SUMMARY_PATH, "utf8"));

  it("is accepted by the unchanged web parser with every company row kept", () => {
    const logged: string[] = [];
    const parsed = parseCensusSummary(json, (message) => logged.push(message));
    expect(parsed).toBeDefined();
    expect(logged).toEqual([]);
    expect(parsed?.companyRows.length).toBe(parsed?.companies);
  });

  it("satisfies the producer-side census contract", () => {
    expect(validateCensusContract(json)).toEqual({ ok: true });
  });
});
