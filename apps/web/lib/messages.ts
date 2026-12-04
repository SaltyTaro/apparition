// Short, label-sized UI messages (task 4.19). Longer copy lives in `content/ui/*.md`
// (Requirement 26.5).
//
// Voice: "evidence, not accusations". Every string here describes what the record shows or what to
// try next, never intent. The voice property test (Property 11) iterates `ALL_MESSAGES` and calls
// each template with generated values.
//
// Pure: no I/O, no clock, no randomness.

import type { Provider } from "@apparition/core";
import { UNKNOWN } from "./citations";
import type { UiErrorKind } from "./types";

// ---------------------------------------------------------------------------------------------
// Providers

/** Display names for the supported job-board providers. */
export const PROVIDER_LABEL: Readonly<Record<Provider, string>> = Object.freeze({
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
});

const PROVIDERS: readonly Provider[] = ["greenhouse", "lever", "ashby"];

// ---------------------------------------------------------------------------------------------
// UiError messages (Requirements 9.1–9.7, 10.7–10.9, 18–21)

/** Requirement 9.4 / 10.8, for a known provider. */
export function boardNotFoundMessage(provider: Provider): string {
  return `We couldn't find a public board with that name on ${PROVIDER_LABEL[provider]}`;
}

/** The Unsupported_Message (Requirements 9.2, 27.3). Shown with the Coverage_Statement. */
export const UNSUPPORTED_MESSAGE = "We can't read this board yet";

/** Requirement 9.5. */
export const POSTING_NOT_LISTED_MESSAGE = "This posting is no longer listed on the board";

/** Requirement 9.6 (Core_Library `rate-limited` → `upstream-busy`). */
export const UPSTREAM_BUSY_MESSAGE = "The job board asked us to slow down; try again in a minute";

/**
 * Requirement 9.7: `server-error`, `http-error`, `malformed`, `network`. A fixed string, so it can
 * never carry an upstream response body.
 */
export const UPSTREAM_ERROR_MESSAGE = "We couldn't reach the job board just now; try again shortly";

/** Requirements 1.9, 9.3: a `gh_jid` link whose Greenhouse board is unknown. */
export const NEEDS_BOARD_MESSAGE = "Paste the job's boards.greenhouse.io link so we can find its board";

/** Requirements 10.7, 18.2, 19.2, 20.3, 21.4. */
export const BAD_REQUEST_MESSAGE = "We couldn't read that request; check the link and try again";

/** Requirement 20.5: one client sent too many Resolve_API requests. */
export const RATE_LIMITED_MESSAGE = "That's a lot of searches at once; try again in a minute";

/** Data that should be on the server (census, stats) is missing or failed validation. */
export const DATA_UNAVAILABLE_MESSAGE = "This record isn't available right now";

/** One message per UiErrorKind. `board-not-found` here is the provider-less fallback. */
export const UI_ERROR_MESSAGES: Readonly<Record<UiErrorKind, string>> = Object.freeze({
  "bad-request": BAD_REQUEST_MESSAGE,
  "unsupported-url": UNSUPPORTED_MESSAGE,
  "needs-board": NEEDS_BOARD_MESSAGE,
  "board-not-found": "We couldn't find a public board with that name on that job board",
  "posting-not-listed": POSTING_NOT_LISTED_MESSAGE,
  "upstream-busy": UPSTREAM_BUSY_MESSAGE,
  "upstream-error": UPSTREAM_ERROR_MESSAGE,
  "data-unavailable": DATA_UNAVAILABLE_MESSAGE,
  "rate-limited": RATE_LIMITED_MESSAGE,
});

/** The message for a UiErrorKind; `board-not-found` names the provider when it is known. */
export function uiErrorMessage(kind: UiErrorKind, provider?: Provider): string {
  if (kind === "board-not-found" && provider !== undefined) return boardNotFoundMessage(provider);
  return UI_ERROR_MESSAGES[kind];
}

// ---------------------------------------------------------------------------------------------
// Intake, loading and empty states

/** Requirement 9.1: the check page got no usable posting link. */
export const PASTE_POSTING_LINK = "Paste a posting link";
/** Requirement 1.10: the home intake was submitted empty. */
export const PASTE_LINK_OR_COMPANY = "Paste a posting link or type a company name";
/** Requirement 1.7: the Resolve_API found zero boards. Shown with the Coverage_Statement. */
export const NO_SUPPORTED_BOARD = "No supported board found";
/** Requirement 4.7. */
export const SUMMONING = "Summoning the record…";
/** Requirement 5.4. */
export const NO_EVIDENCE_FOR_SIGNAL = "No evidence found for this signal";

/** Lead-in of the Check_Page row that groups the zero-point signals with no evidence. */
export const NO_EVIDENCE_FOR_SIGNALS = "No evidence found for these signals:";
/** Requirement 6.7. */
export const NO_ARCHIVE_SIGHTINGS = "No archive sightings checked yet";
/** Requirement 11.12. */
export const NO_MATCHING_POSTINGS = "No postings match these filters";
/** Requirement 11.12: the control that clears the search and the Living_Switch. */
export const CLEAR_FILTERS = "Clear filters";
/** Requirement 11.13. */
export const NO_OPEN_POSTINGS = "This board has no open postings right now";
/** Requirements 2.2, 16.5. */
export const CENSUS_EMPTY = "The Ghost Census is still being counted";
/** Requirement 7.7, announced through the Verdict_Announcer. */
export const EMAIL_COPIED = "Email copied";
/** Requirement 14.11: the whisper when no signal has a citable nonzero evidence item. */
export const NO_SIGNALS_WHISPER = "No ghost signals found in this posting's record.";

// ---------------------------------------------------------------------------------------------
// Error and not-found pages (Requirements 9.8, 9.9). Fixed strings: they never carry the thrown
// error's message, digest or stack.

/** `app/error.tsx` heading. */
export const RENDER_ERROR_TITLE = "Something went bump in the night";
/** `app/error.tsx` body. */
export const RENDER_ERROR_MESSAGE =
  "This page stumbled while we were drawing it. Nothing you did caused it; try again, or head back home.";
/** `app/error.tsx`: the button that calls `reset()`. */
export const TRY_AGAIN = "Try again";
/** `app/not-found.tsx` heading. */
export const NOT_FOUND_TITLE = "Nothing haunts this hallway";
/** `app/not-found.tsx` body. */
export const NOT_FOUND_MESSAGE =
  "We couldn't find a page at this address. The link may be mistyped, or the page may have moved.";
/** Link back to the Home_Page from the error and not-found pages. */
export const BACK_HOME = "Back to the front door";

// ---------------------------------------------------------------------------------------------
// Announcer templates

/** Requirement 4.6: `Verdict: <Score_Label>. <first prose sentence>`. */
export function verdictAnnouncement(scoreLabel: string, firstSentence?: string): string {
  const sentence = firstSentence?.trim() ?? "";
  return sentence === "" ? `Verdict: ${scoreLabel}.` : `Verdict: ${scoreLabel}. ${sentence}`;
}

/** Requirement 11.11: "Showing X of Y postings, page P of N". */
export function resultsAnnouncement(shown: number, total: number, page: number, pageCount: number): string {
  return `Showing ${shown} of ${total} postings, page ${page} of ${pageCount}`;
}

// ---------------------------------------------------------------------------------------------
// Company page header stat lines (Requirements 10.1–10.3). Unknown values read "unknown", never 0.

function isNum(n: number | undefined): n is number {
  return typeof n === "number" && Number.isFinite(n);
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/** Rounds a percentage for display; keeps one decimal only below 10. */
function pct(n: number): string {
  const r = n < 10 ? Math.round(n * 10) / 10 : Math.round(n);
  return `${r}%`;
}

export function postingCountLine(count: number | undefined): string {
  if (!isNum(count)) return `Open postings: ${UNKNOWN}`;
  return `${count} open ${plural(count, "posting", "postings")}`;
}

export function medianAgeLine(days: number | undefined): string {
  if (!isNum(days)) return `Median age: ${UNKNOWN}`;
  const d = Math.floor(days);
  return `Median age: ${d} ${plural(d, "day", "days")}`;
}

export function over90DaysLine(percent: number | undefined): string {
  return `Open over 90 days: ${isNum(percent) ? pct(percent) : UNKNOWN}`;
}

export function over365DaysLine(percent: number | undefined): string {
  return `Open over 365 days: ${isNum(percent) ? pct(percent) : UNKNOWN}`;
}

export function cloneGroupsLine(groups: number | undefined): string {
  if (!isNum(groups)) return `Clone groups: ${UNKNOWN}`;
  return `${groups} clone ${plural(groups, "group", "groups")}`;
}

/** A header stat as a tile: a big figure and a short label ("41" / "days median age"). */
export interface StatTile {
  figure: string;
  label: string;
}

export type HeaderStatId = "postings" | "median-age" | "over-90" | "over-365" | "clone-groups";

/** The tile for one header stat. Unknown values show "unknown" as the figure, never 0. */
export function statTile(id: HeaderStatId, value: number | undefined): StatTile {
  const known = isNum(value);
  switch (id) {
    case "postings":
      return { figure: known ? String(value) : UNKNOWN, label: known && value === 1 ? "open posting" : "open postings" };
    case "median-age": {
      const d = known ? Math.floor(value) : undefined;
      return { figure: d === undefined ? UNKNOWN : String(d), label: d === 1 ? "day median age" : "days median age" };
    }
    case "over-90":
      return { figure: known ? pct(value) : UNKNOWN, label: "open over 90 days" };
    case "over-365":
      return { figure: known ? pct(value) : UNKNOWN, label: "open over 365 days" };
    case "clone-groups":
      return { figure: known ? String(value) : UNKNOWN, label: known && value === 1 ? "clone group" : "clone groups" };
  }
}

/** Requirement 10.3: "N state layoff notices in the last <windowDays> days". */
export function layoffLine(count: number, windowDays: number): string {
  return `${count} state layoff ${plural(count, "notice", "notices")} in the last ${windowDays} days`;
}

// ---------------------------------------------------------------------------------------------
// Every static string above, for the voice property test (Property 11).

/** A short next step under each Check_Page error message (components/CheckError.tsx). */
export const CHECK_ERROR_HINTS: Readonly<Partial<Record<UiErrorKind, string>>> = Object.freeze({
  "bad-request": "Copy the link from the job's page on its Greenhouse, Lever or Ashby board.",
  "unsupported-url": "Look for an “Apply” link that opens a Greenhouse, Lever or Ashby page.",
  "needs-board": "Open the job's “Apply” button; the address often starts with boards.greenhouse.io.",
  "board-not-found": "Check the spelling of the board name in the link.",
  "posting-not-listed": "The role may have been filled or closed. The board still shows what is open now.",
  "upstream-busy": "Nothing is wrong with your link.",
  "upstream-error": "Nothing is wrong with your link.",
});

export const ALL_MESSAGES: readonly string[] = Object.freeze([
  ...Object.values(UI_ERROR_MESSAGES),
  ...PROVIDERS.map(boardNotFoundMessage),
  ...Object.values(PROVIDER_LABEL),
  PASTE_POSTING_LINK,
  PASTE_LINK_OR_COMPANY,
  NO_SUPPORTED_BOARD,
  SUMMONING,
  NO_EVIDENCE_FOR_SIGNAL,
  NO_ARCHIVE_SIGHTINGS,
  NO_MATCHING_POSTINGS,
  CLEAR_FILTERS,
  NO_OPEN_POSTINGS,
  CENSUS_EMPTY,
  EMAIL_COPIED,
  NO_SIGNALS_WHISPER,
  RENDER_ERROR_TITLE,
  RENDER_ERROR_MESSAGE,
  TRY_AGAIN,
  NOT_FOUND_TITLE,
  NOT_FOUND_MESSAGE,
  BACK_HOME,
  ...Object.values(CHECK_ERROR_HINTS),
]);
