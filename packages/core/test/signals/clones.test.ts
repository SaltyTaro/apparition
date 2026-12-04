// Unit tests for the `clones` Signal (Requirement 15.5–15.8; 12.5, 12.8). The Clone_Grouper's
// invariants are covered by test/clone-grouping.props.test.ts (Property 8).
import { describe, expect, it } from "vitest";
import { clonesSignal } from "../../src/signals/clones.js";
import type { Board, Posting } from "../../src/types.js";
import {
  INVALID_SOURCES,
  NO_EXTERNAL,
  NOW,
  WEIGHTS,
  expectNone,
  makeBoard,
  makePosting,
} from "./helpers.js";

const BOARD_SOURCE = "https://api.lever.co/v0/postings/acme?mode=json";
const BOARD_RETRIEVED = Date.UTC(2026, 4, 30, 8);

/** `n` postings sharing requisition id `req`, each with its own title and description. */
function requisitionClones(n: number, req = "R-1"): Posting[] {
  return Array.from({ length: n }, (_, i) =>
    makePosting({
      id: `req-${String(i)}`,
      requisitionId: req,
      title: `Role ${String(i)}`,
      descriptionText: `Unique description ${String(i)}.`,
    }),
  );
}

/** `n` postings with the same title and description and no requisition id. */
function contentClones(n: number, prefix = "c"): Posting[] {
  return Array.from({ length: n }, (_, i) =>
    makePosting({
      id: `${prefix}-${String(i)}`,
      title: "Account Executive",
      descriptionText: "Sell our product to new customers.",
    }),
  );
}

function boardOf(postings: Posting[], overrides: Partial<Board> = {}): Board {
  return makeBoard(postings, { sourceUrl: BOARD_SOURCE, retrievedAt: BOARD_RETRIEVED, ...overrides });
}

/** Scores the first posting of `postings` against a board holding all of them. */
function scoreFirst(postings: Posting[], overrides: Partial<Board> = {}) {
  const [first] = postings;
  if (first === undefined) throw new Error("need at least one posting");
  return clonesSignal(first, boardOf(postings, overrides), NO_EXTERNAL, NOW, WEIGHTS);
}

describe("clones signal: points by clone count (Req 15.6, 15.7)", () => {
  it.each([
    [1, 0],
    [2, 0],
    [3, 10],
    [9, 10],
    [10, 15],
    [25, 15],
  ])("requisition group of %s → %s points", (n, points) => {
    expect(scoreFirst(requisitionClones(n)).points).toBe(points);
  });

  it.each([
    [2, 0],
    [3, 10],
    [9, 10],
    [10, 15],
  ])("content group of %s → %s points", (n, points) => {
    expect(scoreFirst(contentClones(n)).points).toBe(points);
  });

  it("matches content groups on Normalized_Text (case, whitespace, tags, entities)", () => {
    const postings = [
      makePosting({ id: "a", title: "Account Executive", descriptionText: "Sell & grow." }),
      makePosting({ id: "b", title: "ACCOUNT   executive", descriptionText: "<p>Sell &amp; grow.</p>" }),
      makePosting({ id: "c", title: " account executive ", descriptionText: "sell &  GROW." }),
    ];
    expect(scoreFirst(postings).points).toBe(10);
  });

  it("does not put postings with an empty normalized description in a content group (Req 15.4)", () => {
    const postings = contentClones(3).map((p) => ({ ...p, descriptionText: " <br/> " }));
    expectNone(scoreFirst(postings));
  });

  it("uses a clone count of 1 when the posting has no requisition id and a unique content", () => {
    expectNone(scoreFirst([makePosting(), makePosting({ id: "2", title: "Other" })]));
  });
});

describe("clones signal: scored posting substituted or appended (Req 15.5)", () => {
  it("appends the scored posting when the board does not hold its id", () => {
    const others = requisitionClones(2);
    const scored = makePosting({ id: "new", requisitionId: "R-1", title: "x", descriptionText: "y" });
    const result = clonesSignal(scored, boardOf(others), NO_EXTERNAL, NOW, WEIGHTS);
    expect(result.points).toBe(10);
    expect(result.evidence[0]?.text).toContain("3");
  });

  it("replaces the board's copy of the scored id with the scored posting", () => {
    // The board's stale copy of "req-0" has a different requisition id; the scored version
    // joins R-1, which has two other members, so the count is 3.
    const board = boardOf([
      makePosting({ id: "req-0", requisitionId: "OLD", title: "x", descriptionText: "y" }),
      ...requisitionClones(3).slice(1),
    ]);
    const scored = makePosting({ id: "req-0", requisitionId: "R-1", title: "x", descriptionText: "y" });
    expect(clonesSignal(scored, board, NO_EXTERNAL, NOW, WEIGHTS).points).toBe(10);

    // The other way round: the board's copy is in R-1, the scored version is not.
    const scoredOut = makePosting({ id: "req-0", requisitionId: "OTHER", title: "x", descriptionText: "y" });
    const board2 = boardOf(requisitionClones(3));
    expectNone(clonesSignal(scoredOut, board2, NO_EXTERNAL, NOW, WEIGHTS));
  });

  it("deduplicates by id: repeated copies of one id count once", () => {
    const dup = makePosting({ id: "d", requisitionId: "R-1", title: "x", descriptionText: "y" });
    const board = boardOf([dup, dup, dup, makePosting({ id: "e", requisitionId: "R-1" })]);
    const scored = makePosting({ id: "s", requisitionId: "R-1", title: "x2", descriptionText: "y2" });
    // Distinct ids in R-1: d, e, s → 3.
    expect(clonesSignal(scored, board, NO_EXTERNAL, NOW, WEIGHTS).points).toBe(10);
  });
});

describe("clones signal: evidence (Req 15.8, 12.8)", () => {
  it("states the count and the requisition kind, cited to the Board's source", () => {
    const result = scoreFirst(requisitionClones(4));
    expect(result.id).toBe("clones");
    expect(result.evidence).toHaveLength(1);
    const [item] = result.evidence;
    expect(item?.text).toContain("4");
    expect(item?.text).toMatch(/requisition/i);
    expect(item?.sourceUrl).toBe(BOARD_SOURCE);
    expect(item?.retrievedAt).toBe(BOARD_RETRIEVED);
  });

  it("states the content kind when the content group is larger", () => {
    const postings = contentClones(5);
    const result = scoreFirst(postings);
    expect(result.points).toBe(10);
    expect(result.evidence[0]?.text).toContain("5");
    expect(result.evidence[0]?.text).toMatch(/title and description/i);
    expect(result.evidence[0]?.text).not.toMatch(/requisition/i);
  });

  it("states the requisition kind on a tie (both groups of 3)", () => {
    // a, b, c share title+description; a, d, e share a requisition id.
    const postings = [
      makePosting({ id: "a", requisitionId: "R-9", title: "Same", descriptionText: "Same text." }),
      makePosting({ id: "b", title: "Same", descriptionText: "Same text." }),
      makePosting({ id: "c", title: "Same", descriptionText: "Same text." }),
      makePosting({ id: "d", requisitionId: "R-9", title: "D", descriptionText: "D text." }),
      makePosting({ id: "e", requisitionId: "R-9", title: "E", descriptionText: "E text." }),
    ];
    const result = scoreFirst(postings);
    expect(result.points).toBe(10);
    expect(result.evidence[0]?.text).toContain("3");
    expect(result.evidence[0]?.text).toMatch(/requisition/i);
  });

  it("uses the larger group's size when the two kinds differ", () => {
    // Requisition group of 3 (a, d, e) and content group of 10 (a + 9 more) → 15 points, content.
    const postings = [
      makePosting({ id: "a", requisitionId: "R-9", title: "Same", descriptionText: "Same text." }),
      makePosting({ id: "d", requisitionId: "R-9", title: "D", descriptionText: "D text." }),
      makePosting({ id: "e", requisitionId: "R-9", title: "E", descriptionText: "E text." }),
      ...Array.from({ length: 9 }, (_, i) =>
        makePosting({ id: `s${String(i)}`, title: "Same", descriptionText: "Same text." }),
      ),
    ];
    const result = scoreFirst(postings);
    expect(result.points).toBe(15);
    expect(result.evidence[0]?.text).toContain("10");
    expect(result.evidence[0]?.text).toMatch(/title and description/i);
  });
});

describe("clones signal: invalid Board source (Req 12.5)", () => {
  it.each(INVALID_SOURCES)("returns 0 points for $name", (src) => {
    expectNone(scoreFirst(requisitionClones(12), { sourceUrl: src.sourceUrl, retrievedAt: src.retrievedAt }));
  });
});
