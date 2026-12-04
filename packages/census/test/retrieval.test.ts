import type { Board, Posting } from "@apparition/core";
import { describe, expect, it } from "vitest";
import { withRetrievalTime } from "../src/pure/retrieval.js";

const FETCHED_AT = Date.UTC(2025, 9, 31, 12, 0, 0);
const CACHED_AT = Date.UTC(2025, 9, 30, 8, 15, 0);

function posting(id: string, extra: Partial<Posting> = {}): Posting {
  return {
    provider: "greenhouse",
    board: "acme",
    id,
    title: `Engineer ${id}`,
    locations: ["Toronto, ON"],
    url: `https://job-boards.greenhouse.io/acme/jobs/${id}`,
    firstPublishedAt: Date.UTC(2025, 0, 1),
    descriptionText: "Build things.",
    sourceUrl: "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true",
    retrievedAt: FETCHED_AT,
    ...extra,
  };
}

function board(postings: Posting[]): Board {
  return {
    provider: "greenhouse",
    board: "acme",
    companyName: "Acme",
    postings,
    skippedCount: 1,
    sourceUrl: "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true",
    retrievedAt: FETCHED_AT,
  };
}

describe("withRetrievalTime", () => {
  it("sets the board's and every posting's retrievedAt", () => {
    const input = board([
      posting("1"),
      posting("2", { payRange: { min: 1, max: 2, currency: "USD" } }),
      posting("3"),
    ]);
    const out = withRetrievalTime(input, CACHED_AT);
    expect(out.retrievedAt).toBe(CACHED_AT);
    expect(out.postings).toHaveLength(3);
    for (const p of out.postings) expect(p.retrievedAt).toBe(CACHED_AT);
  });

  it("keeps every other field", () => {
    const input = board([posting("1", { requisitionId: "R-9", isListed: true })]);
    const out = withRetrievalTime(input, CACHED_AT);
    expect(out).toEqual({
      ...input,
      retrievedAt: CACHED_AT,
      postings: [{ ...input.postings[0], retrievedAt: CACHED_AT }],
    });
  });

  it("leaves the input board, its postings array and each posting unchanged", () => {
    const input = board([posting("1"), posting("2")]);
    const snapshot = structuredClone(input);
    const postingsRef = input.postings;
    const out = withRetrievalTime(input, CACHED_AT);
    expect(input).toEqual(snapshot);
    expect(input.postings).toBe(postingsRef);
    expect(out).not.toBe(input);
    expect(out.postings).not.toBe(input.postings);
    out.postings.forEach((p, i) => expect(p).not.toBe(input.postings[i]));
  });

  it("handles a board with no postings", () => {
    const input = board([]);
    const out = withRetrievalTime(input, CACHED_AT);
    expect(out.retrievedAt).toBe(CACHED_AT);
    expect(out.postings).toEqual([]);
    expect(input.retrievedAt).toBe(FETCHED_AT);
  });
});
