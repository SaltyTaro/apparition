// The whisper: one line of a card's strongest evidence (Requirements 14.9, 14.10, 14.11, 26.2).
// Pure: no I/O, no clock, no DOM. Uses only `EvidenceItem.text` (Apparition-authored), never
// `quote`, the posting title or a company name.

import type { EvidenceItem, SignalResult, Verdict } from "@apparition/core";

import { displayHost, displayPath, isCitable } from "./citations";
import type { Whisper } from "./types";

/** The whisper text when no signal has nonzero points and a Citable_Source (Requirement 14.11). */
export const NO_SIGNALS_WHISPER = "No ghost signals found in this posting's record.";

/** The first evidence item of `signal` with a Citable_Source, if any. */
function firstCitable(signal: SignalResult): EvidenceItem | undefined {
  return signal.evidence.find((item) => isCitable(item));
}

interface Candidate {
  signal: SignalResult;
  item: EvidenceItem;
}

/**
 * The strongest evidence of a verdict:
 * 1. the highest-points signal with points > 0 and a citable evidence item;
 * 2. else the most negative signal with a citable evidence item;
 * 3. else `NO_SIGNALS_WHISPER` with no source.
 * Ties go to the earlier signal in Signal_Order (the order of `verdict.signals`).
 */
export function strongestEvidence(verdict: Pick<Verdict, "signals">): Whisper {
  let best: Candidate | undefined;
  let mostNegative: Candidate | undefined;

  for (const signal of verdict.signals) {
    const { points } = signal;
    if (!Number.isFinite(points) || points === 0) continue;
    const item = firstCitable(signal);
    if (item === undefined) continue;
    if (points > 0) {
      // Strict comparison keeps the earliest signal on ties.
      if (best === undefined || points > best.signal.points) best = { signal, item };
    } else if (mostNegative === undefined || points < mostNegative.signal.points) {
      mostNegative = { signal, item };
    }
  }

  const chosen = best ?? mostNegative;
  if (chosen === undefined) return { text: NO_SIGNALS_WHISPER };
  return {
    text: chosen.item.text,
    sourceUrl: chosen.item.sourceUrl,
    ...(typeof chosen.item.sourceUrl === "string" ? { displayUrl: displayHost(chosen.item.sourceUrl), titleText: displayPath(chosen.item.sourceUrl) } : {}),
    retrievedAt: chosen.item.retrievedAt,
    signalId: chosen.signal.id,
  };
}
