// Property tests for the Clone_Grouper `groupClones` (design.md, Property 8; tasks 10.11, 10.12).

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { groupClones } from "../src/signals/clones.js";
import type { Posting } from "../src/types.js";
import { arbitraryPosting } from "./arbitraries.js";

/** Titles that collide after Normalized_Text (case, whitespace, entities, tags) and some that don't. */
const TITLE_POOL = ["Software Engineer", "  software   ENGINEER ", "<b>Software</b> Engineer", "Designer", ""];

/** Descriptions, including empty ones (no content group, Requirement 15.4) and normalizing variants. */
const DESCRIPTION_POOL = ["Build things.", "build   THINGS.", "<p>Build things.</p>", "Ship &amp; learn.", "", "  "];

/** Requisition ids, including `""` and `" "` (defined, so they group), or absent. */
const REQUISITION_POOL = ["R-1", "R-2", "", " "];

/**
 * Up to 30 Postings with pairwise distinct ids (assigned from the index, in an order unrelated
 * to the index so Code_Unit_Order sorting matters) and titles, descriptions and requisition ids
 * drawn from small pools so requisition and content groups form.
 */
const distinctPostings: fc.Arbitrary<Posting[]> = fc
  .array(
    fc.record({
      base: arbitraryPosting(),
      title: fc.constantFrom(...TITLE_POOL),
      descriptionText: fc.constantFrom(...DESCRIPTION_POOL),
      requisitionId: fc.option(fc.constantFrom(...REQUISITION_POOL), { nil: undefined }),
    }),
    { maxLength: 30 },
  )
  .map((rows) =>
    rows.map(({ base, title, descriptionText, requisitionId }, i) => {
      const posting: Posting = { ...base, id: `id-${(i * 7) % 31}-${i}`, title, descriptionText };
      if (requisitionId === undefined) delete posting.requisitionId;
      else posting.requisitionId = requisitionId;
      return posting;
    }),
  );

/** Small id pool so duplicate ids are common (exercises dedup by first occurrence, Requirement 15.1). */
const ID_POOL = ["a", "b", "c", "B", "a1", "b-2", "z", "10", "9"];

/**
 * Up to 30 Postings whose ids are drawn from `ID_POOL`, so the same id often appears several
 * times with different titles, descriptions and requisition ids (later copies must be ignored).
 */
const postingsWithRepeatedIds: fc.Arbitrary<Posting[]> = fc.array(
  fc
    .record({
      base: arbitraryPosting(),
      id: fc.constantFrom(...ID_POOL),
      title: fc.constantFrom(...TITLE_POOL),
      descriptionText: fc.constantFrom(...DESCRIPTION_POOL),
      requisitionId: fc.option(fc.constantFrom(...REQUISITION_POOL), { nil: undefined }),
    })
    .map(({ base, id, title, descriptionText, requisitionId }) => {
      const posting: Posting = { ...base, id, title, descriptionText };
      if (requisitionId === undefined) delete posting.requisitionId;
      else posting.requisitionId = requisitionId;
      return posting;
    }),
  { maxLength: 30 },
);

describe("clone grouping properties", () => {
  // Feature: core-engine, Property 8a: For all arrays of Postings with pairwise distinct id values
  // and for all permutations of each array, groupClones returns deeply-equal results.
  /** **Validates: Requirements 15.9, 15.1, 15.2, 15.3, 15.4** */
  it("Property 8a: Clone grouping (confluence)", () => {
    fc.assert(
      fc.property(
        distinctPostings.chain((postings) => fc.tuple(fc.constant(postings), fc.shuffledSubarray(postings, { minLength: postings.length }))),
        ([postings, shuffled]) => {
          expect(new Set(postings.map((p) => p.id)).size).toBe(postings.length);
          expect(groupClones(shuffled)).toEqual(groupClones(postings));
        },
      ),
      { numRuns: 200 },
    );
  });

  // Feature: core-engine, Property 8b: For all arrays of Postings, applying groupClones to the
  // first occurrence of each Posting whose id appears in the first application's output returns
  // deeply-equal groups to the first application.
  /** **Validates: Requirements 15.10, 15.1, 15.2, 15.3, 15.4** */
  it("Property 8b: Clone grouping (idempotence)", () => {
    fc.assert(
      fc.property(postingsWithRepeatedIds, (postings) => {
        const first = groupClones(postings);
        const referenced = new Set(first.flatMap((group) => group.postingIds));

        // First-occurrence posting for each referenced id, in input order.
        const seen = new Set<string>();
        const rebuilt: Posting[] = [];
        for (const posting of postings) {
          if (seen.has(posting.id)) continue;
          seen.add(posting.id);
          if (referenced.has(posting.id)) rebuilt.push(posting);
        }

        expect(rebuilt.length).toBe(referenced.size);
        expect(groupClones(rebuilt)).toEqual(first);
      }),
      { numRuns: 200 },
    );
  });
});
