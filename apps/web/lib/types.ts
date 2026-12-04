// Shared UI types for apps/web (design.md "Data Models" and "Component: GhostCard").
//
// Types only: no runtime code. Core domain types come from @apparition/core's public API.

import type {
  Band,
  BoardReport,
  ExternalData,
  LayoffNotice,
  Posting,
  Provider,
  Verdict,
  VerdictDescription,
} from "@apparition/core";

/** The board a result came from (design.md "Server services"). */
export interface BoardMeta {
  provider: Provider;
  board: string;
  companyName?: string;
  /** The board's API URL. */
  sourceUrl: string;
  /** When that response was really retrieved, UTC Epoch_Ms. */
  retrievedAt: number;
}

/** What `checkPosting` returns on success (design.md "Server services"). */
export interface CheckResult {
  posting: Posting;
  verdict: Verdict;
  description: VerdictDescription;
  board: BoardMeta;
  external: ExternalData;
}

/** What `companyReport` returns on success (design.md "Server services"). */
export interface CompanyResult {
  board: BoardMeta;
  report: BoardReport;
  /** Counted postings by id, for cards and whispers. */
  postingsById: Record<string, Posting>;
  /** Layoff notices matched to the board (already windowed by `matchLayoffs`). */
  layoffs: LayoffNotice[];
}

/** One posting as a ghost card. Strings are already masked when mask mode is on. */
export interface CardModel {
  /** `${provider}:${board}:${id}`, with the masked board in mask mode. */
  key: string;
  /** `/check?url=…` (plus `&mask=1` in mask mode). */
  href: string;
  /** Posting title, already masked. */
  title: string;
  /** Posting locations, already masked. */
  locations: string[];
  /** `Verdict.score`, an integer 0..100. */
  score: number;
  /** `Verdict.band`. */
  band: Band;
  /** floor(Posting_Age) in days; undefined if unknown. */
  ageDays?: number;
  /** The strongest evidence line and its source. */
  whisper: Whisper;
}

/** The strongest evidence line shown under a card title. */
export interface Whisper {
  text: string;
  sourceUrl?: string;
  /** Visible citation text: the source's host (masked in Mask_Mode with the rest of the card). */
  displayUrl?: string;
  /** Tooltip text: the source's host and path; masked in Mask_Mode, unlike `sourceUrl`. */
  titleText?: string;
  /** UTC epoch milliseconds. */
  retrievedAt?: number;
  signalId?: string;
}

/** Error kinds returned by server services and API routes. */
export type UiErrorKind =
  | "bad-request"
  | "unsupported-url"
  | "needs-board"
  | "board-not-found"
  | "posting-not-listed"
  | "upstream-busy"
  | "upstream-error"
  | "data-unavailable"
  | "rate-limited";

export interface UiError {
  kind: UiErrorKind;
  /** HTTP status the route responds with. */
  status: number;
  message: string;
  detail?: string;
}

export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

/** Board grid sort order. */
export type SortKey = "score" | "age";

export interface BoardQuery {
  sort: SortKey;
  /** Trimmed search text, at most 100 characters. */
  q: string;
  /** "Show only the living": keep only cards in LIVING_BANDS. */
  livingOnly: boolean;
  /** Integer ≥ 1; out-of-range pages clamp to pageCount. */
  page: number;
}

export interface BoardPage<T> {
  items: T[];
  page: number;
  pageCount: number;
  total: number;
  size: number;
}

export type TimelineKind = "first-published" | "refreshed" | "archive-sighting" | "now";

export interface TimelineEvent {
  kind: TimelineKind;
  /** Finite UTC epoch milliseconds. */
  at: number;
  /** Apparition-authored label, e.g. "First published". */
  label: string;
  /** https URL. */
  sourceUrl: string;
  /** Finite UTC epoch milliseconds. */
  retrievedAt: number;
}

export interface Timeline {
  events: TimelineEvent[];
  /** Kinds with no known date; each renders as an "unknown" row. */
  unknown: TimelineKind[];
}
