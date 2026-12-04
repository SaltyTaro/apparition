// Shared builders for the per-signal unit tests in test/signals/. Values are plain literals so
// each test states its inputs; nothing here computes an expected result.
import { expect } from "vitest";
import type { Board, ExternalData, Posting, SignalResult } from "../../src/types.js";
import { WEIGHTS } from "../../src/weights.js";

/** One Day, in milliseconds (requirements.md assumption). */
export const DAY = 86_400_000;

/** A fixed "now" after the Ontario in-force date: 2026-06-01T00:00:00Z. */
export const NOW = Date.UTC(2026, 5, 1);

/** The source every test posting cites. */
export const POSTING_SOURCE = "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true";
/** When the test posting's source was retrieved: 2026-05-31T12:00:00Z. */
export const POSTING_RETRIEVED = Date.UTC(2026, 4, 31, 12);

/** A Posting with known, valid defaults; override any field. */
export function makePosting(overrides: Partial<Posting> = {}): Posting {
  return {
    provider: "greenhouse",
    board: "acme",
    id: "1001",
    title: "Software Engineer",
    locations: [],
    url: "https://job-boards.greenhouse.io/acme/jobs/1001",
    descriptionText: "Build and run our services.",
    sourceUrl: POSTING_SOURCE,
    retrievedAt: POSTING_RETRIEVED,
    ...overrides,
  };
}

/** A Board with a valid source holding `postings`; override any field. */
export function makeBoard(postings: Posting[] = [], overrides: Partial<Board> = {}): Board {
  return {
    provider: "greenhouse",
    board: "acme",
    postings,
    skippedCount: 0,
    sourceUrl: POSTING_SOURCE,
    retrievedAt: POSTING_RETRIEVED,
    ...overrides,
  };
}

/** No External_Data at all. */
export const NO_EXTERNAL: ExternalData = {};

/** The zero result every signal returns when it does not fire (Requirements 12.5, 12.7). */
export function expectNone(result: SignalResult): void {
  expect(result.points).toBe(0);
  expect(result.evidence).toEqual([]);
}

/** Sources that are not a Valid_Source (Glossary): not https, not a URL, or a bad time. */
export const INVALID_SOURCES: readonly { name: string; sourceUrl: string; retrievedAt: number }[] = [
  { name: "http: URL", sourceUrl: "http://example.com/jobs", retrievedAt: POSTING_RETRIEVED },
  { name: "ftp: URL", sourceUrl: "ftp://example.com/jobs", retrievedAt: POSTING_RETRIEVED },
  { name: "not a URL", sourceUrl: "not a url", retrievedAt: POSTING_RETRIEVED },
  { name: "empty URL", sourceUrl: "", retrievedAt: POSTING_RETRIEVED },
  { name: "NaN retrievedAt", sourceUrl: POSTING_SOURCE, retrievedAt: NaN },
  { name: "Infinity retrievedAt", sourceUrl: POSTING_SOURCE, retrievedAt: Infinity },
];

export { WEIGHTS };
