// Greenhouse Normalizer (Requirements 2.5, 2.6, 6.1–6.8, 9.1–9.7).
//
// Pure_Module: no I/O, no clock, no randomness. Converts a parsed Greenhouse board response
// (`GET https://boards-api.greenhouse.io/v1/boards/{token}/jobs?content=true`) into a Board.
// The input body is only read, never mutated.

import type { Board } from "../types.js";
import { collapseWhitespace, decodeEntities, stripHtml } from "../text.js";
import {
  coerceId,
  isRecord,
  normalizeRecords,
  parseOffsetDateTime,
  stringOrEmpty,
  type PostingFields,
} from "./shared.js";

/**
 * Greenhouse `content` is HTML-escaped HTML. Decode entities (giving real tags), strip the tags,
 * decode a second time (entities that were inside the original HTML text, e.g. `&amp;amp;`),
 * then collapse whitespace and trim (Requirement 6.5). Letter case is kept. A non-string
 * gives `""`.
 */
function greenhouseDescription(content: unknown): string {
  if (typeof content !== "string") return "";
  return collapseWhitespace(decodeEntities(stripHtml(decodeEntities(content))));
}

/** `[location.name]` when it is a non-empty string, else `[]` (Requirement 6.6). */
function greenhouseLocations(location: unknown): string[] {
  if (!isRecord(location)) return [];
  const name = location.name;
  return typeof name === "string" && name.length > 0 ? [name] : [];
}

/** Maps one accepted Greenhouse job record to its Posting fields. */
function mapGreenhouseJob(job: Readonly<Record<string, unknown>>): PostingFields {
  return {
    requisitionId: coerceId(job.internal_job_id),
    title: stringOrEmpty(job.title),
    locations: greenhouseLocations(job.location),
    url: stringOrEmpty(job.absolute_url),
    firstPublishedAt: parseOffsetDateTime(job.first_published),
    updatedAt: parseOffsetDateTime(job.updated_at),
    descriptionText: greenhouseDescription(job.content),
    // payRange and isListed are always Unknown_Values for Greenhouse (Requirement 6.8).
  };
}

/**
 * The first non-empty string `company_name` among the job records of `jobs`, in response order
 * (Requirement 6.7). Every object entry is considered, including one later skipped for a bad
 * `id`. Gives `undefined` when none has one or `jobs` is not an array.
 */
function greenhouseCompanyName(jobs: unknown): string | undefined {
  if (!Array.isArray(jobs)) return undefined;
  for (const job of jobs as readonly unknown[]) {
    if (isRecord(job) && typeof job.company_name === "string" && job.company_name.length > 0) {
      return job.company_name;
    }
  }
  return undefined;
}

/**
 * Normalizes a parsed Greenhouse board response into a Board.
 *
 * - Each `jobs` entry that is an object with a usable `id` becomes one Posting, in response
 *   order; other entries add 1 to `skippedCount` (Requirement 9.2).
 * - `firstPublishedAt`/`updatedAt` come from the Offset_DateTime strings `first_published` and
 *   `updated_at`, with the offset applied; anything else is unknown (Requirements 6.1–6.3).
 * - `requisitionId` is `internal_job_id` as a decimal string (Requirement 6.4).
 * - `descriptionText` is `content` decoded, tag-stripped, decoded again and collapsed
 *   (Requirement 6.5).
 * - `locations` is `[location.name]` or `[]` (Requirement 6.6); `url` is `absolute_url` or `""`
 *   (Requirement 2.6); `title` is `title` or `""` (Requirement 9.3).
 * - `companyName` is the first non-empty `company_name` (Requirement 6.7).
 * - `payRange` and `isListed` are left unknown (Requirement 6.8).
 *
 * Total: never throws. A `body` that is not an object, or whose `jobs` is not an array, gives a
 * Board with no postings and a `skippedCount` of 0 (the Adapter rejects such bodies earlier as
 * `malformed`, Requirement 4.13).
 *
 * @param body The parsed JSON response body.
 * @param board The Board_Token the response was fetched for.
 * @param sourceUrl The API URL the response came from, copied unchanged onto every Posting.
 * @param retrievedAt When the response was received (Epoch_Ms), copied unchanged.
 */
export function normalizeGreenhouse(
  body: unknown,
  board: string,
  sourceUrl: string,
  retrievedAt: number,
): Board {
  const jobs = isRecord(body) ? body.jobs : undefined;
  const { postings, skippedCount } = normalizeRecords(
    jobs,
    { provider: "greenhouse", board, sourceUrl, retrievedAt },
    mapGreenhouseJob,
  );
  const result: Board = {
    provider: "greenhouse",
    board,
    postings,
    skippedCount,
    sourceUrl,
    retrievedAt,
  };
  const companyName = greenhouseCompanyName(jobs);
  if (companyName !== undefined) result.companyName = companyName;
  return result;
}
