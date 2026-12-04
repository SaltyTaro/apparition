// Shared types of @apparition/core (design.md, "Data Models").
//
// Conventions that hold for every type in this file:
// - Every "maybe unknown" value is an optional property. Its absence (`undefined`) means
//   "unknown". Unknown is never `0` and never `null` (Requirement 2.2).
// - Every time value is an Epoch_Ms: an integer count of milliseconds since
//   1970-01-01T00:00:00Z, in UTC (Requirement 2.3).
// - A number field holding `NaN` or `±Infinity` is treated as unknown by every consumer.

import type { WeightsConfig } from "./weights.js";

/** A supported job-board provider (Applicant Tracking System). */
export type Provider = "greenhouse" | "lever" | "ashby";

/**
 * Identifies one posting at a Provider.
 *
 * Returned by `parsePostingUrl` and copied into every {@link Verdict}.
 */
export interface PostingRef {
  /** The Provider that hosts the posting. */
  provider: Provider;
  /**
   * The Board_Token (Greenhouse board token, Lever company slug, Ashby organization slug), in
   * the case it appeared in the URL. Absent when unknown, for example for `gh_jid` links on a
   * company's own careers site.
   */
  board?: string;
  /**
   * The posting id: 1 to 20 decimal digits for Greenhouse, a lower-case canonical UUID for
   * Lever and Ashby.
   */
  id: string;
}

/**
 * A pay range published with a posting.
 *
 * Valid only when `min` and `max` are finite numbers with `0 < min <= max` and `currency` is a
 * non-empty string. Every Signal treats an invalid `PayRange` as unknown.
 */
export interface PayRange {
  /** Lower bound, in units of `currency`. */
  min: number;
  /** Upper bound, in units of `currency`. */
  max: number;
  /** Currency code as reported by the Provider (for example `"USD"`). */
  currency: string;
}

/** One normalized job posting, the same shape for every Provider. */
export interface Posting {
  /** The Provider the posting was read from. */
  provider: Provider;
  /** The Board_Token of the board the posting was read from. */
  board: string;
  /** The Provider's posting id, as a string. */
  id: string;
  /** The employer's internal requisition id (Greenhouse `internal_job_id`). Absent when unknown. */
  requisitionId?: string;
  /** The posting title as published. */
  title: string;
  /** Location names as published, de-duplicated; empty when none are reported. */
  locations: string[];
  /** The public posting page link reported by the Provider; empty string when not reported. */
  url: string;
  /** When the posting was first published, as Epoch_Ms. Absent when unknown. */
  firstPublishedAt?: number;
  /** When the Provider last reported an update, as Epoch_Ms. Absent when unknown. */
  updatedAt?: number;
  /** The description as plain text (entities decoded, tags stripped); empty when none. */
  descriptionText: string;
  /** The published pay range. Absent when unknown. */
  payRange?: PayRange;
  /** Whether the posting is listed on the public board (Ashby `isListed`). Absent when unknown. */
  isListed?: boolean;
  /** The API URL the posting was fetched from. */
  sourceUrl: string;
  /** When that API response was received, as Epoch_Ms. */
  retrievedAt: number;
}

/** One company's normalized job board, as returned by the Adapter. */
export interface Board {
  /** The Provider the board was read from. */
  provider: Provider;
  /** The Board_Token. */
  board: string;
  /** The company name, when the Provider reports one. Absent when unknown. */
  companyName?: string;
  /** The postings that normalized successfully, in the Provider's order. */
  postings: Posting[];
  /** How many raw records were skipped because they could not be normalized. */
  skippedCount: number;
  /** The API URL the board was fetched from (the final URL, after any Lever EU fallback). */
  sourceUrl: string;
  /** When that API response was received, as Epoch_Ms. */
  retrievedAt: number;
}

/**
 * One cited fact supporting a Signal_Result.
 *
 * It is a Valid_Source only when `sourceUrl` parses as an `https:` URL and `retrievedAt` is a
 * finite Epoch_Ms.
 */
export interface EvidenceItem {
  /** Apparition-authored prose describing what the record shows. Never contains banned terms. */
  text: string;
  /** Where the fact comes from. */
  sourceUrl: string;
  /** When the source was retrieved, as Epoch_Ms. */
  retrievedAt: number;
  /** Verbatim text from the source, when quoted. Source-derived text goes here, never in `text`. */
  quote?: string;
}

/** The outcome of one Signal for one posting. */
export interface SignalResult {
  /** Stable signal id (for example `"age"`). */
  id: string;
  /** Short human-readable label for the signal. */
  label: string;
  /** Integer points this signal adds to the raw score (negative for signs of life). */
  points: number;
  /** The evidence for the points; at least one Valid_Source item whenever `points` is nonzero. */
  evidence: EvidenceItem[];
}

/** One Internet Archive capture of a posting. */
export interface HistoryCapture {
  /** The posting id seen in the capture. */
  postingId: string;
  /** The posting title seen in the capture. */
  title: string;
  /** When the Internet Archive captured the page, as Epoch_Ms. */
  capturedAt: number;
  /** The archived capture's URL. */
  archiveUrl: string;
  /** When Apparition retrieved the capture record, as Epoch_Ms. */
  retrievedAt: number;
}

/** Internet Archive history for one posting, supplied by the caller. */
export interface HistorySummary {
  /** Captures of the posting (or of postings with the same title on the same board). */
  captures: HistoryCapture[];
  /**
   * A continuous span during which the posting was observed listed. Absent when unknown.
   * `from` and `to` are Epoch_Ms; `retrievedAt` is when the span record was retrieved.
   */
  continuousListing?: { from: number; to: number; archiveUrl: string; retrievedAt: number };
}

/** One WARN layoff notice, already matched by the caller to the posting's employer. */
export interface LayoffNotice {
  /** The employer named on the notice. */
  employer: string;
  /** The notice date, as Epoch_Ms. */
  noticeDate: number;
  /** Where the notice was published. */
  sourceUrl: string;
  /** When the notice was retrieved, as Epoch_Ms. */
  retrievedAt: number;
  /** The location named on the notice. Absent when unknown. */
  location?: string;
  /** The number of affected workers. Absent when unknown. */
  affectedCount?: number;
  /**
   * The two-letter US state or territory code of the notice (for example "CA"), as listed in
   * `WEIGHTS.ontario.usStateCodes`. Absent when unknown; any other value is treated as unknown.
   */
  state?: string;
}

/** Data from outside the job board, supplied by the caller. Either member may be absent. */
export interface ExternalData {
  /** Internet Archive history for the posting. Absent when unknown. */
  history?: HistorySummary;
  /** Matched layoff notices. Absent when unknown. */
  layoffs?: LayoffNotice[];
}

/**
 * The score band. Thresholds: `alive` 0–24, `restless` 25–49, `haunted` 50–74,
 * `likely-ghost` 75–100. Displayed as Alive, Restless, Haunted, Likely ghost. Bands describe the
 * evidence, never the people behind the posting.
 */
export type Band = "alive" | "restless" | "haunted" | "likely-ghost";

/** The Scorer's deterministic result for one posting. */
export interface Verdict {
  /** The posting that was scored. */
  ref: PostingRef;
  /** The sum of every Signal_Result's `points`, before clamping. */
  rawScore: number;
  /** `rawScore` clamped to an integer from 0 to 100. */
  score: number;
  /** The band that `score` falls in. */
  band: Band;
  /** One result per Signal, in Signal_Order, including zero-point results. */
  signals: SignalResult[];
  /** The `now` the posting was scored at, as Epoch_Ms. */
  computedAt: number;
}

/**
 * Two or more postings on one board, deduplicated by `id`, that share a defined `requisitionId`
 * (`kind` `"requisition"`) or share a normalized title and non-empty normalized description
 * (`kind` `"content"`).
 */
export interface CloneGroup {
  /** How the postings were grouped. */
  kind: "requisition" | "content";
  /** The shared value the group was formed on. */
  key: string;
  /** The ids of the postings in the group, in code-unit order. */
  postingIds: string[];
}

/** Statistics and verdicts for one board, computed over its listed postings. */
export interface BoardReport {
  /** How many postings were counted (those whose `isListed` is not `false`). */
  postingCount: number;
  /** How many counted postings have a known age (finite `firstPublishedAt` not after `now`). */
  ageKnownCount: number;
  /** Median Posting_Age in days. Absent when no counted posting has a known age. */
  medianAgeDays?: number;
  /** Percentage (0–100) of age-known postings open more than 90 days. Absent when unknown. */
  percentOver90Days?: number;
  /** Percentage (0–100) of age-known postings open more than 365 days. Absent when unknown. */
  percentOver365Days?: number;
  /** Every Clone_Group among the counted postings, in canonical order. */
  cloneGroups: CloneGroup[];
  /** How many verdicts fall in each band. */
  bandCounts: Record<Band, number>;
  /** One verdict per counted posting. */
  verdicts: Verdict[];
}

/** Why the Adapter could not return a board. */
export type AdapterErrorKind =
  | "unsupported-provider"
  | "invalid-board"
  | "not-found"
  | "rate-limited"
  | "server-error"
  | "http-error"
  | "malformed"
  | "network";

/**
 * A pure scoring rule. Reads its inputs and returns one Signal_Result; performs no I/O, reads no
 * clock (`now` is an Epoch_Ms argument) and never mutates its inputs.
 */
export type Signal = (
  posting: Posting,
  board: Board,
  external: ExternalData,
  now: number,
  config: WeightsConfig,
) => SignalResult;

/** Optional details attached to an {@link AdapterError}. */
export interface AdapterErrorDetails {
  /** The provider the caller asked for. */
  provider?: string;
  /** The board the caller asked for. */
  board?: string;
  /** The last URL requested. Leave absent when no request was made. */
  url?: string;
  /** The HTTP status of the response, when there was one. */
  status?: number;
  /** The underlying error (for example a `fetch` rejection). */
  cause?: unknown;
}

/**
 * The only error the Adapter rejects with. Absent optional fields mean unknown or not
 * applicable; they are not set as own properties.
 */
export class AdapterError extends Error {
  /** Always `"AdapterError"`. */
  override readonly name = "AdapterError";
  /** Why the board could not be returned. */
  readonly kind: AdapterErrorKind;
  /** The provider the caller asked for. */
  declare readonly provider?: string;
  /** The board the caller asked for. */
  declare readonly board?: string;
  /** The last URL requested; absent when no request was made. */
  declare readonly url?: string;
  /** The HTTP status of the response, when there was one. */
  declare readonly status?: number;

  constructor(kind: AdapterErrorKind, message: string, details: AdapterErrorDetails = {}) {
    super(message, details.cause === undefined ? undefined : { cause: details.cause });
    this.kind = kind;
    // Assign only known values so an unknown field stays absent instead of an own `undefined`.
    const self = this as { provider?: string; board?: string; url?: string; status?: number };
    if (details.provider !== undefined) self.provider = details.provider;
    if (details.board !== undefined) self.board = details.board;
    if (details.url !== undefined) self.url = details.url;
    if (details.status !== undefined) self.status = details.status;
  }
}
