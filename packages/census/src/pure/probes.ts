// Deriving census counts from core's public API (design.md "probes.ts: deriving census counts
// from core's public API", Requirements 9.1, 9.3, 9.5, 5.8).
//
// Pure: no I/O, no clock ("now" is an argument). The only module-level state is the two Signals
// looked up once at load, which are frozen functions from core.
//
// Uses only `SIGNALS`, `WEIGHTS` and exported types from `@apparition/core`. Signals are found by
// their result `id`, never by position, so a reordering in core cannot swap them silently. The
// probes only classify postings: every score in the census still comes from
// `boardReport(…, WEIGHTS)` (Requirement 5.8).

import {
  SIGNALS,
  WEIGHTS,
  type Board,
  type Posting,
  type Signal,
  type Verdict,
  type WeightsConfig,
} from "@apparition/core";

/** The stderr text for a core shape change (design.md "Error handling", printed after "census: "). */
export const CORE_SIGNAL_CHANGED = "core's evergreen/ontario signal changed; update probes.ts";

/** Thrown when core's Signals no longer behave the way these probes rely on. */
export class CoreSignalChangedError extends Error {
  /** What exactly did not match, for debugging. Never contains source text. */
  readonly detail: string;

  constructor(detail: string) {
    super(`${CORE_SIGNAL_CHANGED} (${detail})`);
    this.name = "CoreSignalChangedError";
    this.detail = detail;
  }
}

/** An `https:` source used by every synthetic posting and board below. */
const PROBE_SOURCE = "https://apparition.invalid/probe";

/** A fixed posting used only to read each Signal's result id. */
const DUMMY_POSTING: Posting = {
  provider: "greenhouse",
  board: "probe",
  id: "probe",
  title: "",
  locations: [],
  url: "",
  descriptionText: "",
  sourceUrl: PROBE_SOURCE,
  retrievedAt: 0,
};

/** A board holding only `posting`, passed to Signals that ignore the board. */
function boardOf(posting: Posting): Board {
  return {
    provider: posting.provider,
    board: posting.board,
    postings: [posting],
    skippedCount: 0,
    sourceUrl: PROBE_SOURCE,
    retrievedAt: 0,
  };
}

/**
 * The Signal in core's `SIGNALS` whose result `id` is `id`. Each Signal runs once on a fixed
 * dummy posting; a Signal that throws there is not a match. Throws `CoreSignalChangedError` when
 * no Signal, or more than one, reports `id`.
 */
export function findSignal(id: string): Signal {
  const board = boardOf(DUMMY_POSTING);
  const found = SIGNALS.filter((signal) => {
    try {
      return signal(DUMMY_POSTING, board, {}, 0, WEIGHTS).id === id;
    } catch {
      return false;
    }
  });
  if (found.length !== 1) {
    throw new CoreSignalChangedError(
      found.length === 0 ? `no signal with id "${id}"` : `several signals with id "${id}"`,
    );
  }
  return found[0] as Signal;
}

/** Core's `evergreen` Signal, looked up at load so a shape change fails the run early. */
const evergreenSignal: Signal = findSignal("evergreen");
/** Core's `ontario` Signal, looked up at load so a shape change fails the run early. */
const ontarioSignal: Signal = findSignal("ontario");

/** Maps each `evergreen` evidence text to the phrase that produces it. */
export interface EvergreenCalibration {
  /** evidence text → phrase (an entry of `config.evergreen.phrases`). */
  readonly byText: ReadonlyMap<string, string>;
}

/**
 * Runs the `evergreen` Signal once per phrase `p` of `config.evergreen.phrases`, on a synthetic
 * posting whose description is `p` (empty title, `https:` source, `retrievedAt` 0), with the
 * phrase list narrowed to `[p]`, and maps the single evidence text to `p` (Requirement 9.1).
 * Throws `CoreSignalChangedError` when a phrase gives no evidence (or more than one item), or
 * when two phrases give the same text.
 */
export function calibrateEvergreen(config: WeightsConfig): EvergreenCalibration {
  const byText = new Map<string, string>();
  for (const phrase of config.evergreen.phrases) {
    const posting: Posting = { ...DUMMY_POSTING, descriptionText: phrase };
    const probeConfig: WeightsConfig = {
      ...config,
      evergreen: { ...config.evergreen, phrases: [phrase] },
    };
    const result = evergreenSignal(posting, boardOf(posting), {}, 0, probeConfig);
    const [item] = result.evidence;
    if (item === undefined || result.evidence.length !== 1) {
      throw new CoreSignalChangedError(
        `evergreen phrase "${phrase}" gave ${result.evidence.length} evidence items, expected 1`,
      );
    }
    const { text } = item;
    const previous = byText.get(text);
    if (previous !== undefined) {
      throw new CoreSignalChangedError(
        `evergreen phrases "${previous}" and "${phrase}" give the same evidence text`,
      );
    }
    byText.set(text, phrase);
  }
  return { byText };
}

/**
 * The distinct evergreen phrases behind the Verdict's `evergreen` evidence, in evidence order.
 * A posting counts once per phrase. Evidence texts missing from the calibration are ignored
 * (they cannot happen when the Verdict and the calibration both come from `WEIGHTS`).
 */
export function evergreenPhrasesOf(verdict: Verdict, cal: EvergreenCalibration): string[] {
  const result = verdict.signals.find((s) => s.id === "evergreen");
  if (result === undefined) return [];
  const phrases: string[] = [];
  for (const item of result.evidence) {
    const phrase = cal.byText.get(item.text);
    if (phrase !== undefined && !phrases.includes(phrase)) phrases.push(phrase);
  }
  return phrases;
}

/** `WEIGHTS` with no vacancy phrases: the `ontario` Signal then fires on location and date alone. */
const ONTARIO_PROBE_CONFIG: WeightsConfig = {
  ...WEIGHTS,
  affirmativeVacancyPhrases: [],
  negativeVacancyPhrases: [],
};

/**
 * Whether `posting` is an Ontario_Posting (Requirement 9.3): core's `ontario` Signal, run on the
 * posting with an empty title and with both vacancy phrase lists empty, gives nonzero points.
 * That happens exactly when `now ≥ inForceFrom`, some location is an Ontario_Location (core's
 * markers, exclusions and US-state rule) and the description is non-empty as Normalized_Text.
 * Before `inForceFrom` it is always false (Requirement 9.5). A posting with no locations is
 * skipped without running the Signal.
 */
export function isOntarioPosting(posting: Posting, board: Board, now: number): boolean {
  if (!Array.isArray(posting.locations) || posting.locations.length === 0) return false;
  const probe: Posting = { ...posting, title: "" };
  return ontarioSignal(probe, board, {}, now, ONTARIO_PROBE_CONFIG).points !== 0;
}

/**
 * Whether the Verdict marks an Ontario_Missing_Statement: its `ontario` result has nonzero
 * points. The Verdict was scored with `WEIGHTS`, whose conditions include the probe's, so every
 * such posting is also an Ontario_Posting.
 */
export function isOntarioMissingStatement(verdict: Verdict): boolean {
  const result = verdict.signals.find((s) => s.id === "ontario");
  return result !== undefined && result.points !== 0;
}
