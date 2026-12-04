// The check-page timeline (Requirements 6.1–6.7; design.md "Timeline").
// Pure: no I/O, no clock, no DOM. "Now" is `verdict.computedAt`, passed in through the verdict.

import type { ExternalData, Posting, Verdict } from "@apparition/core";

import { isCitable } from "./citations";
import type { Timeline, TimelineEvent, TimelineKind } from "./types";

/** Apparition-authored labels, one per kind. */
export const TIMELINE_LABEL: Readonly<Record<TimelineKind, string>> = {
  "first-published": "First published",
  refreshed: "Refreshed",
  "archive-sighting": "Archive sighting",
  now: "Now",
};

/** Tie-break order for events at the same time (Requirement 6.5). */
export const TIMELINE_KIND_ORDER: readonly TimelineKind[] = [
  "first-published",
  "refreshed",
  "archive-sighting",
  "now",
];

/** The timeline plus whether an archive history was supplied at all (Requirement 6.7). */
export interface BuiltTimeline extends Timeline {
  /** False when `external.history` is absent: show "No archive sightings checked yet". */
  historyChecked: boolean;
}

function isFiniteNumber(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n);
}

/**
 * An event when `at` is finite and the source is citable (`https:` URL, finite retrieval time);
 * otherwise `undefined`. A claim without a source does not ship, and an unknown time is never 0.
 */
function makeEvent(
  kind: TimelineKind,
  at: unknown,
  sourceUrl: unknown,
  retrievedAt: unknown,
): TimelineEvent | undefined {
  if (!isFiniteNumber(at)) return undefined;
  const source = {
    sourceUrl: typeof sourceUrl === "string" ? sourceUrl : undefined,
    retrievedAt: isFiniteNumber(retrievedAt) ? retrievedAt : undefined,
  };
  if (!isCitable(source)) return undefined;
  return {
    kind,
    at,
    label: TIMELINE_LABEL[kind],
    sourceUrl: source.sourceUrl,
    retrievedAt: source.retrievedAt,
  };
}

/**
 * Builds the timeline for one posting.
 *
 * - First published at `posting.firstPublishedAt`, cited to the board source.
 * - Refreshed at `posting.updatedAt` when it differs from `firstPublishedAt`, same source.
 * - One archive sighting per capture with a finite `capturedAt`, an `https:` `archiveUrl` and a
 *   finite `retrievedAt`, cited to that capture.
 * - Now at `verdict.computedAt`, cited to the board source.
 *
 * Events are sorted by time ascending, ties in `TIMELINE_KIND_ORDER`. A first-published or refreshed
 * date that is absent or non-finite (or that has no citable board source) is listed in `unknown`
 * and not plotted. A refreshed date equal to the first-published date is neither plotted nor unknown.
 */
export function buildTimeline(
  posting: Posting,
  verdict: Verdict,
  external: ExternalData | undefined,
): BuiltTimeline {
  const events: TimelineEvent[] = [];
  const unknown: TimelineKind[] = [];
  const { firstPublishedAt, updatedAt, sourceUrl, retrievedAt } = posting;

  const first = makeEvent("first-published", firstPublishedAt, sourceUrl, retrievedAt);
  if (first) events.push(first);
  else unknown.push("first-published");

  if (!isFiniteNumber(updatedAt)) {
    unknown.push("refreshed");
  } else if (updatedAt !== firstPublishedAt) {
    const refreshed = makeEvent("refreshed", updatedAt, sourceUrl, retrievedAt);
    if (refreshed) events.push(refreshed);
    else unknown.push("refreshed");
  }

  const history = external?.history;
  const captures = Array.isArray(history?.captures) ? history.captures : [];
  for (const capture of captures) {
    const sighting = makeEvent(
      "archive-sighting",
      capture.capturedAt,
      capture.archiveUrl,
      capture.retrievedAt,
    );
    if (sighting) events.push(sighting);
  }

  const now = makeEvent("now", verdict.computedAt, sourceUrl, retrievedAt);
  if (now) events.push(now);

  const rank = (k: TimelineKind): number => TIMELINE_KIND_ORDER.indexOf(k);
  events.sort((a, b) => a.at - b.at || rank(a.kind) - rank(b.kind));

  return { events, unknown, historyChecked: history !== undefined };
}
