// Property tests for seed parsing and strict timestamps (census-mcp design.md, Properties 6–7).

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseSeeds } from "../src/pure/seeds.js";
import type { SkipReason } from "../src/pure/seeds.js";
import { parseIsoTimestamp } from "../src/pure/time.js";
import { arbInvalidTimestamp, arbOffsetTimestamp, arbSeedRows, seedsCsvText } from "./arbitraries.js";

/** API hosts per provider, written out independently of seeds.ts (Requirement 1.5). */
const API_HOSTS: Record<string, readonly string[]> = {
  greenhouse: ["boards-api.greenhouse.io"],
  lever: ["api.lever.co", "api.eu.lever.co"],
  ashby: ["api.ashbyhq.com"],
};

/** Reference api_url rule: `https://<host>` written literally (no userinfo, no port), then a path. */
function apiUrlOk(provider: string, text: string): boolean {
  const hosts = API_HOSTS[provider] ?? [];
  const m = /^https:\/\/([a-z0-9.-]+)(?:[/?#]|$)/.exec(text);
  if (m === null || !hosts.includes(m[1] ?? "")) return false;
  try {
    return new URL(text).hostname === m[1];
  } catch {
    return false;
  }
}

/** Reference model: the outcome of each row in file order (Requirements 1.3–1.6, 1.8). */
function expectedOutcomes(rows: readonly (readonly string[])[]): ({ board: true } | { board: false; reason: SkipReason })[] {
  const seen = new Set<string>();
  return rows.map((row) => {
    const [, , provider = "", token = "", , probedAt = "", apiUrl = ""] = row;
    if (row.length !== 7 || !(provider in API_HOSTS)) return { board: false, reason: "unsupported-provider" };
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(token)) return { board: false, reason: "invalid-token" };
    if (!apiUrlOk(provider, apiUrl)) return { board: false, reason: "invalid-api-url" };
    if (parseIsoTimestamp(probedAt) === undefined) return { board: false, reason: "invalid-probed-at" };
    const key = `${provider}\u0000${token.toLowerCase()}`;
    if (seen.has(key)) return { board: false, reason: "duplicate" };
    seen.add(key);
    return { board: true };
  });
}

describe("parseSeeds properties", () => {
  // Feature: census-mcp, Property 6: Seed rows are partitioned by the validation rules
  // **Validates: Requirements 1.3, 1.4, 1.5, 1.6, 1.8, 1.9, 1.10**
  it("Property 6: Seed rows are partitioned by the validation rules", () => {
    fc.assert(
      fc.property(arbSeedRows(), (rows) => {
        const result = parseSeeds(seedsCsvText(rows));
        if (!result.ok) throw new Error(`parseSeeds failed: ${result.message}`);
        const expected = expectedOutcomes(rows);

        // Every data row lands in exactly one place, boards and skips each in file order.
        const boardRows = result.boards.map((b) => b.seedRow);
        const skipRows = result.skipped.map((s) => s.row);
        expect([...boardRows, ...skipRows].sort((a, b) => a - b)).toEqual(rows.map((_, i) => i + 1));
        expect(boardRows).toEqual([...boardRows].sort((a, b) => a - b));
        expect(skipRows).toEqual([...skipRows].sort((a, b) => a - b));

        // Each row's outcome matches the reference model (first failing rule names the reason).
        const expectedBoards = expected.flatMap((o, i) => (o.board ? [i + 1] : []));
        const expectedSkips = expected.flatMap((o, i) => (o.board ? [] : [{ row: i + 1, reason: o.reason }]));
        expect(boardRows).toEqual(expectedBoards);
        expect(result.skipped).toEqual(expectedSkips);

        // Boards satisfy every rule, carry their row's fields and have unique keys.
        const keys = new Set<string>();
        for (const board of result.boards) {
          const row = rows[board.seedRow - 1] ?? [];
          expect(board.provider).toBe(row[2]);
          expect(board.token).toBe(row[3]);
          expect(board.company).toBe((row[0] ?? "").trim());
          expect(board.sourceUrl).toBe(row[6]);
          expect(board.retrievedAt).toBe(parseIsoTimestamp(row[5] ?? ""));
          expect(apiUrlOk(board.provider, board.sourceUrl)).toBe(true);
          const key = `${board.provider}\u0000${board.token.toLowerCase()}`;
          expect(keys.has(key)).toBe(false);
          keys.add(key);
        }

        // latestProbedAt is the latest board time, absent with no boards.
        const times = result.boards.map((b) => b.retrievedAt);
        expect(result.latestProbedAt).toBe(times.length === 0 ? undefined : Math.max(...times));
      }),
      { numRuns: 300 },
    );
  });
});


describe("parseIsoTimestamp properties", () => {
  // Feature: census-mcp, Property 7: Offset timestamps parse to the same UTC instant
  // **Validates: Requirements 1.6, 1.7, 5.3**
  it("Property 7: Offset timestamps parse to the same UTC instant", () => {
    fc.assert(
      fc.property(arbOffsetTimestamp(), (sample) => {
        expect(parseIsoTimestamp(sample.text)).toBe(sample.epochMs);
      }),
      { numRuns: 500 },
    );
    fc.assert(
      fc.property(arbInvalidTimestamp, (text) => {
        expect(parseIsoTimestamp(text)).toBeUndefined();
      }),
      { numRuns: 500 },
    );
  });
});
