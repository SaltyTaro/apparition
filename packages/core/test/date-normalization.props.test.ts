// Property test for date normalization across the three normalizers (design.md, Property 5; task 6.8).

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { normalizeAshby } from "../src/adapters/ashby.js";
import { normalizeGreenhouse } from "../src/adapters/greenhouse.js";
import { normalizeLever } from "../src/adapters/lever.js";
import { msBetween } from "./arbitraries.js";

const MIN_MS = Date.UTC(1970, 0, 1, 0, 0, 1);
const MAX_MS = Date.UTC(2100, 0, 1, 0, 0, 0);
const RETRIEVED_AT = Date.UTC(2026, 11, 3, 19, 3, 0);

const pad = (n: number, width = 2): string => String(n).padStart(width, "0");

/**
 * Formats `epochMs` as an Offset_DateTime with three fractional digits, written in local time
 * for `offsetMinutes` (`Z` when `zulu` is true, which requires an offset of 0).
 */
function formatOffsetDateTime(epochMs: number, offsetMinutes: number, zulu = false): string {
  const local = new Date(epochMs + offsetMinutes * 60_000);
  const abs = Math.abs(offsetMinutes);
  const zone = zulu ? "Z" : `${offsetMinutes < 0 ? "-" : "+"}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
  return (
    `${pad(local.getUTCFullYear(), 4)}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}` +
    `T${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}` +
    `.${pad(local.getUTCMilliseconds(), 3)}${zone}`
  );
}

describe("Date normalization properties", () => {
  // Feature: core-engine, Property 5: For all instants between 1970-01-01T00:00:01Z and
  // 2100-01-01T00:00:00Z at millisecond precision, and for all UTC offsets from −14:00 to +14:00
  // in whole minutes, the Greenhouse Normalizer given the instant as an Offset_DateTime with that
  // offset (three fractional digits), the Lever Normalizer given the instant as Epoch_Ms, and the
  // Ashby Normalizer given the instant as an Offset_DateTime ending in `Z`, all produce the same
  // `firstPublishedAt`.
  // **Validates: Requirements 9.8, 6.1, 7.1, 8.1, 2.3**
  it("Property 5: Date normalization", () => {
    fc.assert(
      fc.property(
        msBetween(MIN_MS, MAX_MS),
        fc.integer({ min: -840, max: 840 }),
        (epochMs, offsetMinutes) => {
          const greenhouseIso = formatOffsetDateTime(epochMs, offsetMinutes);
          const ashbyIso = formatOffsetDateTime(epochMs, 0, true);

          const greenhouse = normalizeGreenhouse(
            { jobs: [{ id: 1, title: "Engineer", first_published: greenhouseIso }] },
            "acme",
            "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true",
            RETRIEVED_AT,
          );
          const lever = normalizeLever(
            [{ id: "0b6a3c5e-1f2d-4a7b-9c8d-123456789abc", text: "Engineer", createdAt: epochMs }],
            "acme",
            "https://api.lever.co/v0/postings/acme?mode=json",
            RETRIEVED_AT,
          );
          const ashby = normalizeAshby(
            { jobs: [{ id: "0b6a3c5e-1f2d-4a7b-9c8d-123456789abc", title: "Engineer", publishedAt: ashbyIso }] },
            "acme",
            "https://api.ashbyhq.com/posting-api/job-board/acme?includeCompensation=true",
            RETRIEVED_AT,
          );

          for (const board of [greenhouse, lever, ashby]) {
            expect(board.skippedCount).toBe(0);
            expect(board.postings).toHaveLength(1);
          }
          expect(greenhouse.postings[0]?.firstPublishedAt).toBe(epochMs);
          expect(lever.postings[0]?.firstPublishedAt).toBe(epochMs);
          expect(ashby.postings[0]?.firstPublishedAt).toBe(epochMs);
        },
      ),
      { numRuns: 200 },
    );
  });
});
