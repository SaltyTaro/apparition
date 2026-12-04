// Unit tests for the core probes (census-mcp design.md "Unit tests", probes.test.ts;
// Requirements 9.1, 9.3, 9.4).

import { score, WEIGHTS, type Board, type Posting } from "@apparition/core";
import { describe, expect, it } from "vitest";
import {
  calibrateEvergreen,
  CoreSignalChangedError,
  evergreenPhrasesOf,
  findSignal,
  isOntarioMissingStatement,
  isOntarioPosting,
} from "../src/pure/probes.js";

const NOW = Date.UTC(2026, 11, 3, 18, 15, 0);
const SOURCE = "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true";

function posting(overrides: Partial<Posting> = {}): Posting {
  return {
    provider: "greenhouse",
    board: "acme",
    id: "1",
    title: "Software Engineer",
    locations: ["Toronto"],
    url: "https://boards.greenhouse.io/acme/jobs/1",
    descriptionText: "Build things with us.",
    sourceUrl: SOURCE,
    retrievedAt: NOW,
    ...overrides,
  };
}

function boardOf(p: Posting): Board {
  return {
    provider: p.provider,
    board: p.board,
    postings: [p],
    skippedCount: 0,
    sourceUrl: SOURCE,
    retrievedAt: NOW,
  };
}

/** The census's three-way Ontario classification of one posting. */
function ontarioClass(p: Posting, now: number): "notOntario" | "missing" | "withStatement" {
  const board = boardOf(p);
  if (!isOntarioPosting(p, board, now)) return "notOntario";
  return isOntarioMissingStatement(score(p, board, {}, now, WEIGHTS)) ? "missing" : "withStatement";
}

describe("calibrateEvergreen", () => {
  it("maps a distinct evidence text to every phrase in WEIGHTS.evergreen.phrases", () => {
    const cal = calibrateEvergreen(WEIGHTS);
    expect(WEIGHTS.evergreen.phrases).toHaveLength(9);
    expect(cal.byText.size).toBe(9);
    expect(new Set(cal.byText.values())).toEqual(new Set(WEIGHTS.evergreen.phrases));
  });

  it("recovers the phrases of a scored posting from its evidence", () => {
    const cal = calibrateEvergreen(WEIGHTS);
    const p = posting({ descriptionText: "Join our talent community for future opportunities." });
    const phrases = evergreenPhrasesOf(score(p, boardOf(p), {}, NOW, WEIGHTS), cal);
    expect([...phrases].sort()).toEqual(["future opportunities", "talent community"]);
  });
});

describe("Ontario probes", () => {
  it("counts a Toronto posting with no statement as an Ontario_Posting missing the statement", () => {
    expect(ontarioClass(posting({ locations: ["Toronto"] }), NOW)).toBe("missing");
  });

  it("does not count a bare \"London\" as Ontario", () => {
    expect(ontarioClass(posting({ locations: ["London"] }), NOW)).toBe("notOntario");
  });

  it("counts \"Toronto, ON\" with an existing-vacancy sentence as withStatement", () => {
    const p = posting({
      locations: ["Toronto, ON"],
      descriptionText: `Build things with us. ${WEIGHTS.canonicalVacancySentence}`,
    });
    expect(ontarioClass(p, NOW)).toBe("withStatement");
  });

  it("is false for every posting before inForceFrom", () => {
    const before = WEIGHTS.ontario.inForceFrom - 1;
    for (const locations of [["Toronto"], ["Toronto, ON"], ["Ottawa, Ontario"]]) {
      const p = posting({ locations });
      expect(isOntarioPosting(p, boardOf(p), before)).toBe(false);
      expect(isOntarioMissingStatement(score(p, boardOf(p), {}, before, WEIGHTS))).toBe(false);
    }
  });

  it("skips a posting with no locations", () => {
    const p = posting({ locations: [] });
    expect(isOntarioPosting(p, boardOf(p), NOW)).toBe(false);
  });
});

describe("findSignal", () => {
  it("finds core's evergreen and ontario Signals by result id", () => {
    expect(typeof findSignal("evergreen")).toBe("function");
    expect(typeof findSignal("ontario")).toBe("function");
  });

  it("throws CoreSignalChangedError for an unknown id", () => {
    expect(() => findSignal("no-such-signal")).toThrow(CoreSignalChangedError);
    expect(() => findSignal("no-such-signal")).toThrow(/update probes\.ts/);
  });
});
