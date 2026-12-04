// The `ontario` Signal (requirements.md, Requirement 17; steering legal-signals.md): an Ontario
// posting with no existing-vacancy statement, a disclosure the Ontario ESA publicly advertised
// job rules have required since 1 Jan 2026. The evidence describes a missing disclosure only.
// Pure_Module: no I/O, no clock (`now` is an argument), no randomness, inputs are never modified.

import { normalizeText, phraseMatch } from "../text.js";
import type { Board, EvidenceItem, ExternalData, Posting, Signal, SignalResult } from "../types.js";
import type { WeightsConfig } from "../weights.js";
import { hasVacancyStatement } from "./vacancy.js";

/** Stable id of this signal. */
const ID = "ontario";
/** Short human-readable label. */
const LABEL = "Ontario disclosure";

/** First sentence of the missing-disclosure evidence text (Requirement 17.5). */
const MISSING_DISCLOSURE_TEXT =
  "Missing disclosure required since 1 Jan 2026: no existing-vacancy statement found.";
/** Lead-in to the list of searched phrases (Requirement 17.5). */
const SEARCHED_PREFIX = " Searched the title and description for: ";
/** Text of the headcount note (Requirement 17.6). */
const HEADCOUNT_TEXT = "Applies to Ontario employers with 25+ employees.";

/** A zero-point result with no evidence. */
function none(): SignalResult {
  return { id: ID, label: LABEL, points: 0, evidence: [] };
}

/** True when `value` is a finite number (anything else is an Unknown_Value). */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Valid_Source: `sourceUrl` parses as an `https:` URL and `retrievedAt` is a finite Epoch_Ms. */
function isValidSource(sourceUrl: unknown, retrievedAt: unknown): boolean {
  if (typeof sourceUrl !== "string" || !isFiniteNumber(retrievedAt)) return false;
  if (!Number.isInteger(retrievedAt)) return false;
  try {
    return new URL(sourceUrl).protocol === "https:";
  } catch {
    return false;
  }
}

/** The string entries of a list; `[]` when it is not an array. */
function stringList(list: unknown): string[] {
  return Array.isArray(list) ? list.filter((s): s is string => typeof s === "string") : [];
}

/** Whether `location` contains a Phrase_Match (case-insensitive) of any of `markers`. */
function matchesAny(location: string, markers: readonly string[]): boolean {
  return markers.some((marker) => phraseMatch(location, marker) !== null);
}

/** A letter, combining mark or decimal digit must not follow a code token. */
const TOKEN_END = "(?![\\p{L}\\p{M}\\p{Nd}])";
/** An upper-case "ON" token after a comma or whitespace (case-sensitive). */
const ON_TOKEN_RE = new RegExp(`(?<=[,\\s])ON${TOKEN_END}`, "u");

/**
 * Builds the case-sensitive matcher for "a comma, optional whitespace, then an upper-case
 * two-letter US state or territory code" (Requirement 17.3). Only codes made of two upper-case
 * ASCII letters are used, so no config value can inject RegExp syntax. `null` when none remain.
 */
function usStateRegExp(codes: readonly string[]): RegExp | null {
  const valid = codes.filter((c) => /^[A-Z]{2}$/.test(c));
  if (valid.length === 0) return null;
  return new RegExp(`,\\s*(?:${valid.join("|")})${TOKEN_END}`, "u");
}

/**
 * Whether `location` is an Ontario_Location: it has a Phrase_Match of an Ontario marker
 * (Requirement 17.1; a bare "London" is not a marker, which gives 17.2) and no exclusion
 * applies (Requirement 17.3): no non-Ontario marker, and no ", XX" US state code unless the
 * string also holds an upper-case "ON" token after a comma or whitespace.
 */
function isOntarioLocation(
  location: string,
  ontarioMarkers: readonly string[],
  nonOntarioMarkers: readonly string[],
  usState: RegExp | null,
): boolean {
  if (!matchesAny(location, ontarioMarkers)) return false;
  if (matchesAny(location, nonOntarioMarkers)) return false;
  if (usState !== null && usState.test(location) && !ON_TOKEN_RE.test(location)) return false;
  return true;
}

/**
 * `ontario`: gives `config.ontario.points` (10) when `now` is on or after
 * `config.ontario.inForceFrom` (2026-01-01T00:00:00Z), at least one of the Posting's `locations`
 * is an Ontario_Location, the description is non-empty, and neither the title nor the
 * description holds a Vacancy_Statement (affirmative or negative). Returns two evidence items:
 * the missing-disclosure sentence with the phrases searched for (cited to the Posting, the first
 * Ontario_Location in `quote`), then the "25+ employees" note cited to the Ontario guide.
 * A non-finite `now`, a non-integer or zero `points` weight, an empty description, or an invalid
 * Posting or Ontario source gives 0 points and no evidence.
 */
export const ontarioSignal: Signal = (
  posting: Posting,
  _board: Board,
  _external: ExternalData,
  now: number,
  config: WeightsConfig,
): SignalResult => {
  const weights = config.ontario;
  const { points, inForceFrom } = weights;
  // Requirement 12.4: points are integers; a zero weight means the signal never fires.
  if (!Number.isSafeInteger(points) || points === 0) return none();
  // Requirements 12.6 and 17.9: a non-finite `now` never meets the in-force condition.
  if (!isFiniteNumber(now) || !isFiniteNumber(inForceFrom) || !(now >= inForceFrom)) return none();

  const p = posting as Partial<Posting> | undefined;
  if (p === undefined || p === null) return none();
  if (!isValidSource(p.sourceUrl, p.retrievedAt)) return none();
  if (!isValidSource(weights.sourceUrl, weights.sourceRetrievedAt)) return none();

  // Requirement 17.4: a description that is empty as Normalized_Text (absent, whitespace or
  // only tags) is empty.
  if (normalizeText(p.descriptionText as string) === "") return none();

  const ontarioMarkers = stringList(weights.markersOntario);
  const nonOntarioMarkers = stringList(weights.markersNonOntario);
  const usState = usStateRegExp(stringList(weights.usStateCodes));
  const matched = stringList(p.locations).find((loc) =>
    isOntarioLocation(loc, ontarioMarkers, nonOntarioMarkers, usState),
  );
  if (matched === undefined) return none();

  // vacancy.ts treats missing or non-string fields as empty.
  const text = { title: p.title as string, descriptionText: p.descriptionText as string };
  if (hasVacancyStatement(text, config)) return none();

  const searched = [
    ...stringList(config.affirmativeVacancyPhrases),
    ...stringList(config.negativeVacancyPhrases),
  ];
  const evidence: EvidenceItem[] = [
    {
      text: `${MISSING_DISCLOSURE_TEXT}${SEARCHED_PREFIX}${searched.join(", ")}.`,
      sourceUrl: p.sourceUrl as string,
      retrievedAt: p.retrievedAt as number,
      quote: matched,
    },
    {
      text: HEADCOUNT_TEXT,
      sourceUrl: weights.sourceUrl,
      retrievedAt: weights.sourceRetrievedAt,
    },
  ];
  return { id: ID, label: LABEL, points, evidence };
};
