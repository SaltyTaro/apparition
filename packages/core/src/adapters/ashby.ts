// The Ashby Normalizer (Requirements 8 and 9): turns a parsed Ashby posting-API response into a
// Board of normalized Postings.
//
// Pure_Module: no I/O, no clock, no randomness. The input body is only read, never mutated.
// Field contract (`.kiro/steering/ats-adapters.md`, checked against the recorded Fixture
// `test/fixtures/ashby/openai.json`):
//
//   { jobs: [ { id, title, publishedAt, location, secondaryLocations?: [{ location, ... }],
//               isListed, descriptionPlain?, jobUrl,
//               compensation?: { summaryComponents: [{ compensationType, interval,
//                                                      currencyCode, minValue, maxValue }] } } ] }
//
// The recorded `publishedAt` values use a `+00:00` offset rather than `Z`; both are
// Offset_DateTimes and parse the same way.

import type { Board, PayRange } from "../types.js";
import { collapseWhitespace } from "../text.js";
import {
  dedupeNonEmpty,
  isRecord,
  normalizeRecords,
  parseOffsetDateTime,
  stringOrEmpty,
  type PostingContext,
  type PostingFields,
} from "./shared.js";

/**
 * `location` followed by the `location` of each `secondaryLocations` entry, keeping non-empty
 * strings only, de-duplicated in first-seen order (Requirement 8.4). Entries that are not
 * objects, and a `secondaryLocations` that is not an array, contribute nothing.
 */
function ashbyLocations(job: Readonly<Record<string, unknown>>): string[] {
  const candidates: unknown[] = [job.location];
  const secondary = job.secondaryLocations;
  if (Array.isArray(secondary)) {
    for (const entry of secondary as readonly unknown[]) {
      if (isRecord(entry)) candidates.push(entry.location);
    }
  }
  return dedupeNonEmpty(candidates);
}

/**
 * The Pay_Range from the first `compensation.summaryComponents` entry whose
 * `compensationType` is `"Salary"` (Requirement 8.5). That entry must have finite
 * `0 < minValue ≤ maxValue` and a non-empty string `currencyCode`; otherwise the pay range is
 * unknown. Later `Salary` entries are not consulted when the first one is invalid.
 */
function ashbyPayRange(job: Readonly<Record<string, unknown>>): PayRange | undefined {
  const compensation = job.compensation;
  if (!isRecord(compensation)) return undefined;
  const components = compensation.summaryComponents;
  if (!Array.isArray(components)) return undefined;

  const salary = (components as readonly unknown[]).find(
    (c): c is Record<string, unknown> => isRecord(c) && c.compensationType === "Salary",
  );
  if (salary === undefined) return undefined;

  const { minValue, maxValue, currencyCode } = salary;
  if (typeof minValue !== "number" || typeof maxValue !== "number") return undefined;
  if (!Number.isFinite(minValue) || !Number.isFinite(maxValue)) return undefined;
  if (!(minValue > 0 && minValue <= maxValue)) return undefined;
  if (typeof currencyCode !== "string" || currencyCode.length === 0) return undefined;
  return { min: minValue, max: maxValue, currency: currencyCode };
}

/** Maps one accepted Ashby job record to its provider-specific Posting fields. */
function mapAshbyJob(job: Readonly<Record<string, unknown>>): PostingFields {
  const descriptionPlain = job.descriptionPlain;
  return {
    title: stringOrEmpty(job.title),
    locations: ashbyLocations(job),
    url: stringOrEmpty(job.jobUrl),
    // Plain text already: collapse whitespace only, keeping letter case (Requirement 8.6).
    descriptionText: typeof descriptionPlain === "string" ? collapseWhitespace(descriptionPlain) : "",
    firstPublishedAt: parseOffsetDateTime(job.publishedAt),
    isListed: typeof job.isListed === "boolean" ? job.isListed : undefined,
    payRange: ashbyPayRange(job),
    // `updatedAt` and `requisitionId` are always unknown for Ashby (Requirement 8.2).
  };
}

/**
 * Normalizes a parsed Ashby posting-API response body into a Board (Requirements 8, 9).
 *
 * `body` is expected to be an object whose `jobs` is an array (Requirement 4.13); any other
 * value gives a Board with no postings and a `skippedCount` of 0. Job records that are not
 * objects or have no usable `id` are skipped and counted. Every Posting gets `provider`
 * `"ashby"`, the given `board`, `sourceUrl` and `retrievedAt`. Postings with `isListed: false`
 * are kept, with `isListed` recorded. `Board.companyName` is left unknown: the Ashby response
 * does not report one. Never throws and never mutates `body`.
 */
export function normalizeAshby(
  body: unknown,
  board: string,
  sourceUrl: string,
  retrievedAt: number,
): Board {
  const context: PostingContext = { provider: "ashby", board, sourceUrl, retrievedAt };
  const records = isRecord(body) ? body.jobs : undefined;
  const { postings, skippedCount } = normalizeRecords(records, context, mapAshbyJob);
  return { provider: "ashby", board, postings, skippedCount, sourceUrl, retrievedAt };
}
