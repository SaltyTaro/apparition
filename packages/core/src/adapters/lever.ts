// Lever Normalizer (Requirements 2.5, 2.6, 7.1–7.6, 9.1–9.7).
//
// Pure_Module: no I/O, no clock, no randomness. Turns the body of
// `GET https://api.lever.co/v0/postings/{company}?mode=json` (a top-level array of postings) into
// a Board. The input body is read only, never mutated.

import type { Board, PayRange } from "../types.js";
import { decodeEntities, collapseWhitespace, stripHtml } from "../text.js";
import {
  dedupeNonEmpty,
  isRecord,
  normalizeRecords,
  stringOrEmpty,
  validEpochMs,
  type PostingFields,
} from "./shared.js";

/**
 * The text of one `lists` entry (`{ text, content }`): the heading `text`, then the HTML
 * `content` with tags removed and entities decoded. Non-string parts and non-object entries
 * give nothing.
 */
function listEntryText(entry: unknown): string[] {
  if (!isRecord(entry)) return [];
  const parts: string[] = [];
  for (const value of [entry.text, entry.content]) {
    if (typeof value === "string") parts.push(decodeEntities(stripHtml(value)));
  }
  return parts;
}

/**
 * `descriptionText` (Requirement 7.3): `descriptionPlain`, the text of each `lists` entry and
 * `additionalPlain`, in that order, joined with single spaces and whitespace-collapsed, letter
 * case unchanged. Values that are not strings are skipped.
 */
function leverDescription(job: Readonly<Record<string, unknown>>): string {
  const parts: string[] = [];
  if (typeof job.descriptionPlain === "string") parts.push(job.descriptionPlain);
  if (Array.isArray(job.lists)) {
    for (const entry of job.lists as readonly unknown[]) parts.push(...listEntryText(entry));
  }
  if (typeof job.additionalPlain === "string") parts.push(job.additionalPlain);
  return collapseWhitespace(parts.join(" "));
}

/**
 * `locations` (Requirement 7.4): the non-empty strings of `categories.allLocations` when there
 * is at least one, otherwise `[categories.location]` when it is a non-empty string, otherwise
 * `[]`. Duplicates are removed in first-seen order.
 */
function leverLocations(categories: unknown): string[] {
  if (!isRecord(categories)) return [];
  const all = dedupeNonEmpty(categories.allLocations);
  if (all.length > 0) return all;
  return dedupeNonEmpty([categories.location]);
}

/**
 * `payRange` (Requirement 7.5): a new `{ min, max, currency }` when `salaryRange` has finite
 * `min` and `max` with `0 < min ≤ max` and a non-empty string `currency`; otherwise `undefined`.
 */
function leverPayRange(salaryRange: unknown): PayRange | undefined {
  if (!isRecord(salaryRange)) return undefined;
  const { min, max, currency } = salaryRange;
  if (typeof min !== "number" || typeof max !== "number") return undefined;
  if (!Number.isFinite(min) || !Number.isFinite(max)) return undefined;
  if (!(min > 0 && min <= max)) return undefined;
  if (typeof currency !== "string" || currency.length === 0) return undefined;
  return { min, max, currency };
}

/** Maps one accepted Lever record to its Posting fields. */
function mapLeverRecord(job: Readonly<Record<string, unknown>>): PostingFields {
  return {
    title: stringOrEmpty(job.text),
    locations: leverLocations(job.categories),
    url: stringOrEmpty(job.hostedUrl),
    descriptionText: leverDescription(job),
    // Lever reports no update time, requisition id or listing flag (Requirements 7.2, 7.6).
    firstPublishedAt: validEpochMs(job.createdAt),
    payRange: leverPayRange(job.salaryRange),
  };
}

/**
 * The Lever Normalizer. `body` is the parsed JSON response (a top-level array of postings);
 * any other top level gives a Board with no postings and a `skippedCount` of 0. Records that are
 * not objects or lack a usable `id` are skipped and counted. `companyName` is never set,
 * because Lever does not report one (Requirement 7.6).
 *
 * @param body        The parsed response body. Read only.
 * @param board       The Board_Token (Lever company slug) the response was fetched for.
 * @param sourceUrl   The API URL the response came from (after any EU fallback).
 * @param retrievedAt When the response was received, as Epoch_Ms.
 */
export function normalizeLever(
  body: unknown,
  board: string,
  sourceUrl: string,
  retrievedAt: number,
): Board {
  const { postings, skippedCount } = normalizeRecords(
    body,
    { provider: "lever", board, sourceUrl, retrievedAt },
    mapLeverRecord,
  );
  return { provider: "lever", board, postings, skippedCount, sourceUrl, retrievedAt };
}
