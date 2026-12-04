// Feature: haunted-ui, Property 7: For all arrays of CardModel (0–1,000 cards, unique keys), for
// all queries (sort, q, livingOnly, any integer page), let L be the filtered, searched, sorted
// list. Then: collecting boardView(cards, {...query, page: p}).items for p = 1..pageCount yields
// exactly L in order (each card once); every page has at most 60 items; pageCount =
// max(1, ceil(|L| / 60)); and when livingOnly is true, L contains exactly the matching cards whose
// band is in LIVING_BANDS. L is ordered by the query's sort (score desc, or age desc with unknown
// age last, ties by key asc), and any requested page (including < 1, > pageCount, non-integer) is
// clamped into 1..pageCount.
//
// **Validates: Requirements 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8**

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { LIVING_BANDS } from "../lib/bands";
import { boardView, PAGE_SIZE } from "../lib/board-view";
import type { BoardQuery, CardModel, SortKey } from "../lib/types";
import { cardModelsArb, nonFinite, TITLE_VOCAB } from "./arbitraries";

/** Assumption A4: "Show only the living" keeps Alive and Restless. */
const LIVING = new Set<string>(["alive", "restless"]);

// ---------------------------------------------------------------------------------------------
// Independent reference: filter → search → sort (L)
// ---------------------------------------------------------------------------------------------

/** Sort tuple: larger first on `primary`, unknown age last, then key ascending (code units). */
function sortTuple(c: CardModel, sort: SortKey): [number, number] {
  if (sort === "score") return [0, -c.score];
  return c.ageDays === undefined || !Number.isFinite(c.ageDays) ? [1, 0] : [0, -c.ageDays];
}

function referenceList(cards: readonly CardModel[], query: BoardQuery): CardModel[] {
  const needle = query.q.trim().toLowerCase();
  const kept = cards.filter((c) => {
    if (query.livingOnly && !LIVING.has(c.band)) return false;
    if (needle === "") return true;
    const hay = [c.title, ...c.locations].map((s) => s.toLowerCase());
    return hay.some((s) => s.includes(needle));
  });
  return kept
    .map((c) => ({ c, t: sortTuple(c, query.sort) }))
    .sort((a, b) => {
      if (a.t[0] !== b.t[0]) return a.t[0] - b.t[0];
      if (a.t[1] !== b.t[1]) return a.t[1] - b.t[1];
      if (a.c.key === b.c.key) return 0;
      return a.c.key < b.c.key ? -1 : 1;
    })
    .map((x) => x.c);
}

// ---------------------------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------------------------

/** Cards with bands either derived from the score or picked independently of it. */
const cardsArb: fc.Arbitrary<CardModel[]> = fc.boolean().chain((bandFromScore) => cardModelsArb({ bandFromScore }));

/** Search text that often hits titles and locations (mixed case, padded), sometimes misses. */
const qArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 2, arbitrary: fc.constant("") },
  { weight: 3, arbitrary: fc.constantFrom(...TITLE_VOCAB, "engineer", "ENGINEER", "data", "toronto", "ON", "ca", "remote", "e") },
  {
    weight: 2,
    arbitrary: fc
      .tuple(fc.constantFrom(...TITLE_VOCAB.filter((t) => t.trim() !== "")), fc.nat(), fc.nat(), fc.boolean())
      .map(([t, a, b, upper]) => {
        const s = t.slice(Math.min(a, b) % t.length, (Math.max(a, b) % t.length) + 1);
        return upper ? ` ${s.toUpperCase()} ` : s;
      }),
  },
  { weight: 1, arbitrary: fc.string({ maxLength: 6 }) },
);

/** A requested page relative to a list of `n` cards: in range, < 1, > pageCount, fractional, non-finite. */
function pageArb(): fc.Arbitrary<number> {
  return fc.oneof(
    { weight: 4, arbitrary: fc.integer({ min: -3, max: 20 }) },
    { weight: 1, arbitrary: fc.integer({ min: -1_000_000, max: 1_000_000 }) },
    { weight: 2, arbitrary: fc.double({ min: -5, max: 25, noNaN: true }) },
    { weight: 1, arbitrary: nonFinite },
  );
}

const queryArb: fc.Arbitrary<BoardQuery> = fc.record({
  sort: fc.constantFrom<SortKey>("score", "age"),
  q: qArb,
  livingOnly: fc.boolean(),
  page: pageArb(),
});

// ---------------------------------------------------------------------------------------------
// Property
// ---------------------------------------------------------------------------------------------

describe("board view", () => {
  it("LIVING_BANDS is Alive and Restless (Assumption A4)", () => {
    expect([...LIVING_BANDS].sort()).toEqual([...LIVING].sort());
  });

  it("Property 7: Board view partition", () => {
    fc.assert(
      fc.property(cardsArb, queryArb, (cards, query) => {
        const L = referenceList(cards, query);
        const expectedPageCount = Math.max(1, Math.ceil(L.length / PAGE_SIZE));
        expect(PAGE_SIZE).toBe(60);

        // Living filter: L holds exactly the matching cards in LIVING_BANDS.
        if (query.livingOnly) {
          expect(L.every((c) => LIVING_BANDS.has(c.band))).toBe(true);
        }

        // Pages 1..pageCount partition L in order.
        const collected: string[] = [];
        for (let p = 1; p <= expectedPageCount; p++) {
          const page = boardView(cards, { ...query, page: p });
          expect(page.pageCount).toBe(expectedPageCount);
          expect(page.page).toBe(p);
          expect(page.total).toBe(L.length);
          expect(page.size).toBe(PAGE_SIZE);
          expect(page.items.length).toBeLessThanOrEqual(PAGE_SIZE);
          if (p < expectedPageCount) expect(page.items.length).toBe(PAGE_SIZE);
          collected.push(...page.items.map((c) => c.key));
        }
        expect(collected).toEqual(L.map((c) => c.key));
        expect(new Set(collected).size).toBe(collected.length);

        // The requested page is clamped into 1..pageCount (non-finite → 1).
        const got = boardView(cards, query);
        const expectedPage = Number.isFinite(query.page)
          ? Math.min(expectedPageCount, Math.max(1, Math.floor(query.page)))
          : 1;
        expect(got.page).toBe(expectedPage);
        expect(got.pageCount).toBe(expectedPageCount);
        expect(got.items.map((c) => c.key)).toEqual(
          L.slice((expectedPage - 1) * PAGE_SIZE, expectedPage * PAGE_SIZE).map((c) => c.key),
        );
      }),
      { numRuns: 150 },
    );
  });
});
