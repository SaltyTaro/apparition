// The `evergreen` Signal (requirements.md, Requirement 16): wording that describes a talent pool
// rather than one opening. Pure_Module: no I/O, no clock, no randomness, inputs are never
// modified.

import { collapseWhitespace, normalizeText, phraseMatch } from "../text.js";
import type { Board, EvidenceItem, ExternalData, Posting, Signal, SignalResult } from "../types.js";
import type { WeightsConfig } from "../weights.js";

/** Stable id of this signal. */
const ID = "evergreen";
/** Short human-readable label. */
const LABEL = "Talent-pool wording";

/** A zero-point result with no evidence. */
function none(): SignalResult {
  return { id: ID, label: LABEL, points: 0, evidence: [] };
}

/** Valid_Source: `sourceUrl` parses as an `https:` URL and `retrievedAt` is finite. */
function isValidSource(sourceUrl: unknown, retrievedAt: unknown): boolean {
  if (typeof sourceUrl !== "string") return false;
  if (typeof retrievedAt !== "number" || !Number.isFinite(retrievedAt)) return false;
  try {
    return new URL(sourceUrl).protocol === "https:";
  } catch {
    return false;
  }
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/**
 * The substring of `text` from up to `radius` UTF-16 code units before the match to up to
 * `radius` after its end. A window edge that would split a surrogate pair moves one unit
 * inward, so the quote never holds a lone surrogate the source did not have.
 */
function quoteWindow(text: string, index: number, length: number, radius: number): string {
  let start = Math.max(0, index - radius);
  let end = Math.min(text.length, index + length + radius);
  if (start > 0 && start < index && isLowSurrogate(text.charCodeAt(start)) &&
      isHighSurrogate(text.charCodeAt(start - 1))) {
    start++;
  }
  if (end < text.length && end > index + length && isLowSurrogate(text.charCodeAt(end)) &&
      isHighSurrogate(text.charCodeAt(end - 1))) {
    end--;
  }
  return text.slice(start, end);
}

/**
 * `evergreen`: gives `config.evergreen.points` (15) when the Posting's title or
 * `descriptionText` contains a Phrase_Match of any evergreen phrase, however many match.
 * Returns one evidence item per matched phrase in config order, cited to the Posting's source,
 * with `quote` holding the Normalized_Text from up to `quoteRadius` characters before to up to
 * `quoteRadius` after the first occurrence (title searched before description). Empty title and
 * description, or an invalid source, give 0 points and no evidence.
 */
export const evergreenSignal: Signal = (
  posting: Posting,
  _board: Board,
  _external: ExternalData,
  _now: number,
  config: WeightsConfig,
): SignalResult => {
  if (!isValidSource(posting.sourceUrl, posting.retrievedAt)) return none();

  const points = config.evergreen.points;
  if (!Number.isSafeInteger(points) || points === 0) return none();

  // normalizeText returns "" for a non-string, so a malformed title or description is empty.
  const texts = [normalizeText(posting.title), normalizeText(posting.descriptionText)].filter(
    (t) => t !== "",
  );
  if (texts.length === 0) return none();

  const r = config.evergreen.quoteRadius;
  const radius = Number.isFinite(r) && r > 0 ? Math.floor(r) : 0;

  const evidence: EvidenceItem[] = [];
  const seen = new Set<string>();
  for (const rawPhrase of config.evergreen.phrases) {
    const phrase = collapseWhitespace(rawPhrase).toLowerCase();
    if (phrase === "" || seen.has(phrase)) continue;
    seen.add(phrase);
    for (const text of texts) {
      const match = phraseMatch(text, phrase);
      if (match === null) continue;
      evidence.push({
        text: `The posting uses the phrase "${phrase}", wording often used for a pool of future candidates rather than one open role.`,
        sourceUrl: posting.sourceUrl,
        retrievedAt: posting.retrievedAt,
        quote: quoteWindow(text, match.index, match.length, radius),
      });
      break;
    }
  }

  if (evidence.length === 0) return none();
  return { id: ID, label: LABEL, points, evidence };
};
