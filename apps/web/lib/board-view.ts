// Board view: filter, search, sort and paginate a board's ghost cards (design.md "Board view:
// filter, search, sort, paginate"; Requirements 11.2–11.8; Property 7).
//
// Pure: no I/O, no clock. The query is expected to be already normalized by the caller
// (search text trimmed and capped at 100 characters, Requirement 11.9); `q` is trimmed again here
// so a stray space never empties the grid.

import { LIVING_BANDS } from "./bands";
import type { BoardPage, BoardQuery, CardModel, SortKey } from "./types";

export type { BoardPage, BoardQuery, SortKey } from "./types";

/** Cards per page (Page_Size, Requirement 11.2). */
export const PAGE_SIZE = 60;

/** Code-unit order, so the tie-break never depends on the runtime's locale. */
function compareKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function hasAge(c: CardModel): c is CardModel & { ageDays: number } {
  return typeof c.ageDays === "number" && Number.isFinite(c.ageDays);
}

/** score: score desc, then key asc. age: ageDays desc with unknown age last, then key asc. */
function comparatorFor(sort: SortKey): (a: CardModel, b: CardModel) => number {
  if (sort === "age") {
    return (a, b) => {
      const aKnown = hasAge(a);
      const bKnown = hasAge(b);
      if (aKnown && bKnown) {
        if (a.ageDays !== b.ageDays) return b.ageDays - a.ageDays;
      } else if (aKnown !== bKnown) {
        return aKnown ? -1 : 1;
      }
      return compareKeys(a.key, b.key);
    };
  }
  return (a, b) => (a.score !== b.score ? b.score - a.score : compareKeys(a.key, b.key));
}

function matches(card: CardModel, needle: string): boolean {
  return (
    card.title.toLowerCase().includes(needle) ||
    card.locations.some((l) => l.toLowerCase().includes(needle))
  );
}

/**
 * Filters (living bands), searches (title or any location, case-insensitive), sorts (stable,
 * ties by key asc) and returns one page of at most PAGE_SIZE cards.
 */
export function boardView(cards: readonly CardModel[], query: BoardQuery): BoardPage<CardModel> {
  const living = query.livingOnly ? cards.filter((c) => LIVING_BANDS.has(c.band)) : cards;
  const needle = query.q.trim().toLowerCase();
  const found = needle === "" ? living : living.filter((c) => matches(c, needle));
  const sorted = [...found].sort(comparatorFor(query.sort));
  return paginate(sorted, query.page, PAGE_SIZE);
}

/**
 * One page of `items`. `pageCount = max(1, ceil(n / size))`; the requested page is floored and
 * clamped into 1..pageCount, and a non-finite page is treated as 1 (Requirement 11.8).
 * Precondition: `size ≥ 1`.
 */
export function paginate<T>(items: readonly T[], page: number, size: number): BoardPage<T> {
  const pageCount = Math.max(1, Math.ceil(items.length / size));
  const requested = Number.isFinite(page) ? Math.floor(page) : 1;
  const p = Math.min(pageCount, Math.max(1, requested));
  return {
    items: items.slice((p - 1) * size, p * size),
    page: p,
    pageCount,
    total: items.length,
    size,
  };
}
