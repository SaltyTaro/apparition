// The Clone_Grouper (`groupClones`) and the `clones` Signal (requirements.md, Requirement 15):
// the same role posted several times on one board. Pure_Module: no I/O, no clock, no randomness,
// inputs are never modified. Both functions run in O(n) map passes plus an O(n log n) sort, so a
// 5,000-posting board needs no pairwise comparison.

import { normalizeText } from "../text.js";
import type {
  Board,
  CloneGroup,
  EvidenceItem,
  ExternalData,
  Posting,
  Signal,
  SignalResult,
} from "../types.js";
import type { WeightsConfig } from "../weights.js";

/** Stable id of this signal. */
const ID = "clones";
/** Short human-readable label. */
const LABEL = "Copies on the board";
/** Separator between the normalized title and description in a content group `key`. */
const KEY_SEPARATOR = "\n";

/** A zero-point result with no evidence. */
function none(): SignalResult {
  return { id: ID, label: LABEL, points: 0, evidence: [] };
}

/** Code_Unit_Order comparison (plain `<`, not `localeCompare`), total over strings. */
function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** True when `value` is a finite number (anything else is an Unknown_Value). */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Valid_Source: `sourceUrl` parses as an `https:` URL and `retrievedAt` is finite. */
function isValidSource(sourceUrl: unknown, retrievedAt: unknown): boolean {
  if (typeof sourceUrl !== "string" || !isFiniteNumber(retrievedAt)) return false;
  try {
    return new URL(sourceUrl).protocol === "https:";
  } catch {
    return false;
  }
}

/** The requisition group key of a posting, or `undefined` when its `requisitionId` is unknown. */
export function requisitionKey(posting: Posting): string | undefined {
  return typeof posting.requisitionId === "string" ? posting.requisitionId : undefined;
}

/**
 * The content group key of a posting: Normalized_Text title, a line feed, Normalized_Text
 * description. `undefined` when the normalized description is empty (Requirement 15.4).
 * Normalized_Text never contains a line feed, so distinct (title, description) pairs never share a key.
 */
export function contentKey(posting: Posting): string | undefined {
  const description = normalizeText(posting.descriptionText);
  if (description === "") return undefined;
  return normalizeText(posting.title) + KEY_SEPARATOR + description;
}

/** Adds `id` to the list stored under `key`, creating the list on first use. */
function addTo(map: Map<string, string[]>, key: string, id: string): void {
  const ids = map.get(key);
  if (ids === undefined) map.set(key, [id]);
  else ids.push(id);
}

/** Turns a key → ids map into sorted groups of 2 or more postings. */
function toGroups(map: Map<string, string[]>, kind: CloneGroup["kind"]): CloneGroup[] {
  const groups: CloneGroup[] = [];
  for (const [key, ids] of map) {
    if (ids.length >= 2) groups.push({ kind, key, postingIds: [...ids].sort(compareCodeUnits) });
  }
  return groups.sort((a, b) => compareCodeUnits(a.key, b.key));
}

/**
 * Clone_Grouper. Deduplicates `postings` by `id` (first occurrence wins), then returns every
 * group of 2 or more postings that share a defined `requisitionId` (`kind` `"requisition"`, `key`
 * the requisition id) or share a Normalized_Text title and a non-empty Normalized_Text
 * description (`kind` `"content"`, `key` title + `"\n"` + description). `postingIds` are in
 * Code_Unit_Order; requisition groups come before content groups, each kind sorted by `key` in
 * Code_Unit_Order. The result depends only on the set of first-occurrence postings, not their order.
 */
export function groupClones(postings: readonly Posting[]): CloneGroup[] {
  const list: readonly Posting[] = Array.isArray(postings) ? postings : [];
  const seen = new Set<string>();
  const byRequisition = new Map<string, string[]>();
  const byContent = new Map<string, string[]>();

  for (const posting of list) {
    if (seen.has(posting.id)) continue;
    seen.add(posting.id);
    const req = requisitionKey(posting);
    if (req !== undefined) addTo(byRequisition, req, posting.id);
    const content = contentKey(posting);
    if (content !== undefined) addTo(byContent, content, posting.id);
  }

  return [...toGroups(byRequisition, "requisition"), ...toGroups(byContent, "content")];
}

/**
 * Sizes of the scored posting's requisition group and content group within `board.postings`,
 * with every board posting that has the scored posting's `id` replaced by the scored posting (or
 * the scored posting appended when none has it), deduplicated by `id`. A size of 1 means the
 * scored posting is alone (in no group of that kind).
 */
function cloneSizes(posting: Posting, board: Board): { requisition: number; content: number } {
  const others: readonly Posting[] = Array.isArray(board.postings) ? board.postings : [];
  const req = requisitionKey(posting);
  const content = contentKey(posting);
  const title = content === undefined ? "" : normalizeText(posting.title);

  // The scored posting is always counted once, whether substituted or appended.
  const seen = new Set<string>([posting.id]);
  let requisition = 1;
  let contentSize = 1;

  for (const other of others) {
    if (seen.has(other.id)) continue;
    seen.add(other.id);
    if (req !== undefined && requisitionKey(other) === req) requisition += 1;
    // Compare the short normalized title first. Equal raw descriptions normalize equally, so the
    // longer description is normalized only when the raw texts differ.
    if (
      content !== undefined &&
      normalizeText(other.title) === title &&
      (other.descriptionText === posting.descriptionText || contentKey(other) === content)
    ) {
      contentSize += 1;
    }
  }
  return { requisition, content: contentSize };
}

/**
 * `clones`: the clone count is the larger of the scored posting's requisition-group and
 * content-group sizes (1 when it is in neither). A count from `smallMin` to `largeMin − 1` gives
 * `smallPoints`; `largeMin` or more gives `largePoints`. Returns one evidence item stating the
 * count and the grouping kind (requisition on a tie), cited to the Board's source. An invalid
 * Board source gives 0 points and no evidence.
 */
export const clonesSignal: Signal = (
  posting: Posting,
  board: Board,
  _external: ExternalData,
  _now: number,
  config: WeightsConfig,
): SignalResult => {
  const sizes = cloneSizes(posting, board);
  const kind: CloneGroup["kind"] = sizes.requisition >= sizes.content ? "requisition" : "content";
  const count = Math.max(sizes.requisition, sizes.content);

  const { smallMin, largeMin, smallPoints, largePoints } = config.clones;
  const points = count >= largeMin ? largePoints : count >= smallMin ? smallPoints : 0;
  if (points === 0) return none();

  const { sourceUrl, retrievedAt } = board;
  if (!isValidSource(sourceUrl, retrievedAt)) return none();

  const shared = kind === "requisition" ? "the same requisition ID" : "the same title and description";
  const evidence: EvidenceItem = {
    text:
      `This posting is one of ${count} postings on this board that share ${shared}, ` +
      `so each copy may not be a separate opening.`,
    sourceUrl,
    retrievedAt,
  };
  return { id: ID, label: LABEL, points, evidence: [evidence] };
};
