// @vitest-environment jsdom
// Feature: haunted-ui, Property 3: For all integer scores in [0, 100] and the band core assigns to
// them, and for all boards of CardModels, every rendered GhostCard (grid and hero sizes, any lantern
// intensity, either motion setting) contains a .band-label text node equal to
// bandLabel(band) + " · " + score, where bandLabel(band) equals the label of bandForScore(score)
// (Alive 0–24, Restless 25–49, Haunted 50–74, Likely ghost 75–100).
//
// **Validates: Requirements 13.1, 13.2, 26.4**
//
// GhostCard renders the same markup on the server and on first client render, so each board is
// rendered with renderToStaticMarkup and parsed with jsdom's DOMParser.

import type { Band, Board, ExternalData, HistoryCapture, LayoffNotice, Posting } from "@apparition/core";
import { score, WEIGHTS } from "@apparition/core";
import fc from "fast-check";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GhostCard, type GhostCardSize } from "../components/GhostCard";
import { bandForScore, bandLabel } from "../lib/bands";
import type { CardModel } from "../lib/types";
import { buildCardModel } from "../lib/view-models";
import {
  apiUrl,
  BANDS,
  boardTokenArb,
  cardModelArb,
  DAY,
  intensityArb,
  nowArb,
  postingArb,
  providerArb,
  scoringInputArb,
  type ScoringInput,
} from "./arbitraries";

const NUM_RUNS = 150;

/** How one card is drawn: size, lantern intensity and motion setting. */
interface Draw {
  size: GhostCardSize;
  lit: number;
  reducedMotion: boolean;
}

const drawArb: fc.Arbitrary<Draw> = fc.record({
  size: fc.constantFrom<GhostCardSize>("grid", "hero"),
  lit: intensityArb,
  reducedMotion: fc.boolean(),
});

/** A board of cards, each with its own way of being drawn. */
function boardOf(card: fc.Arbitrary<CardModel>): fc.Arbitrary<{ card: CardModel; draw: Draw }[]> {
  return fc.array(fc.record({ card, draw: drawArb }), { minLength: 1, maxLength: 8 });
}

/** Renders every card and returns the `.band-label` texts of each rendered `article.ghost-card`. */
function renderLabels(board: readonly { card: CardModel; draw: Draw }[]): string[][] {
  const markup = renderToStaticMarkup(
    createElement(
      "main",
      null,
      ...board.map(({ card, draw }, i) =>
        createElement(GhostCard, { key: `${card.key}#${i}`, card, size: draw.size, lit: draw.lit, reducedMotion: draw.reducedMotion }),
      ),
    ),
  );
  const doc = new DOMParser().parseFromString(`<!doctype html><body>${markup}</body>`, "text/html");
  return [...doc.querySelectorAll("article.ghost-card")].map((article) =>
    [...article.querySelectorAll(".band-label")].map((el) => el.textContent ?? ""),
  );
}

/** The label the spec names for a score, independent of lib/bands. */
function expectedName(s: number): string {
  if (s >= 75) return "Likely ghost";
  if (s >= 50) return "Haunted";
  if (s >= 25) return "Restless";
  return "Alive";
}

function checkBoard(board: readonly { card: CardModel; draw: Draw }[]): void {
  const labels = renderLabels(board);
  expect(labels).toHaveLength(board.length);
  board.forEach(({ card }, i) => {
    expect(Number.isInteger(card.score) && card.score >= 0 && card.score <= 100).toBe(true);
    const expected = `${bandLabel(card.band)} · ${card.score}`;
    expect(labels[i]).toEqual([expected]);
    expect(bandLabel(card.band)).toBe(bandLabel(bandForScore(card.score)));
    expect(bandLabel(card.band)).toBe(expectedName(card.score));
  });
}

// ---------------------------------------------------------------------------------------------
// Core inputs biased toward high scores, so the core run reaches every band (4.20 found plain
// scoringInputArb rarely reaches likely-ghost). Each signal ingredient is toggled independently.

const ghostlyInputArb: fc.Arbitrary<ScoringInput> = fc
  .record({ provider: providerArb, board: boardTokenArb, now: nowArb })
  .chain(({ provider, board, now }) =>
    fc
      .record({
        posting: postingArb({ provider, board, now }),
        others: fc.array(postingArb({ provider, board, now }), { maxLength: 12 }),
        ageDays: fc.oneof(fc.integer({ min: 0, max: 60 }), fc.integer({ min: 170, max: 1200 })),
        refreshed: fc.boolean(),
        clone: fc.boolean(),
        evergreen: fc.boolean(),
        phrase: fc.constantFrom(...WEIGHTS.evergreen.phrases),
        reposted: fc.boolean(),
        layoff: fc.boolean(),
        layoffAgeDays: fc.integer({ min: 0, max: 170 }),
      })
      .map((g): ScoringInput => {
        const posting: Posting = {
          ...g.posting,
          title: "Software Engineer",
          firstPublishedAt: now - g.ageDays * DAY,
          updatedAt: g.refreshed ? now - DAY : now - g.ageDays * DAY,
          descriptionText: g.evergreen ? `Join our ${g.phrase} for later.` : "We build reliable systems.",
          sourceUrl: apiUrl(provider, board),
          retrievedAt: now,
        };
        if (g.clone) posting.requisitionId = "R-100";
        else delete posting.requisitionId;
        // Unique ids on the board (first occurrence wins); clones share the posting's requisition id.
        const byId = new Map<string, Posting>();
        for (const p of g.others) if (p.id !== posting.id && !byId.has(p.id)) byId.set(p.id, p);
        const others = [...byId.values()].map((p): Posting => (g.clone ? { ...p, requisitionId: "R-100" } : p));
        const b: Board = {
          provider,
          board,
          companyName: "Acme Corp",
          postings: [posting, ...others],
          skippedCount: 0,
          sourceUrl: apiUrl(provider, board),
          retrievedAt: now,
        };
        const captures: HistoryCapture[] = g.reposted
          ? ["1001", "1002", "1003"].map((postingId, i) => ({
              postingId,
              title: posting.title,
              capturedAt: now - (400 - i * 100) * DAY,
              archiveUrl: `https://web.archive.org/web/2024010${i}000000/https://jobs.example/${postingId}`,
              retrievedAt: now,
            }))
          : [];
        const layoffs: LayoffNotice[] = g.layoff
          ? [
              {
                employer: "Acme Corp",
                noticeDate: now - g.layoffAgeDays * DAY,
                sourceUrl: "https://edd.ca.gov/siteassets/files/jobs_and_training/warn/warn_report.xlsx",
                retrievedAt: now,
              },
            ]
          : [];
        const external: ExternalData = { history: { captures }, layoffs };
        return { posting, board: b, external, now };
      }),
  );

/** A CardModel built from a core verdict via the real view-model builder. */
const coreCardArb: fc.Arbitrary<CardModel> = fc
  .oneof({ weight: 1, arbitrary: scoringInputArb() }, { weight: 2, arbitrary: ghostlyInputArb })
  .map(({ posting, board, external, now }) => buildCardModel(posting, score(posting, board, external, now), now));

describe("labels", () => {
  it("Property 3: Labels (cards with band = bandForScore(score))", () => {
    const card = fc.integer({ min: 0, max: 100 }).chain((s) =>
      cardModelArb({ bandFromScore: true }).map((c): CardModel => ({ ...c, score: s, band: bandForScore(s) })),
    );
    fc.assert(fc.property(boardOf(card), checkBoard), { numRuns: NUM_RUNS });
  });

  it("Property 3: Labels (band from core's public score())", () => {
    const seen = new Map<Band, number>(BANDS.map((b) => [b, 0]));
    fc.assert(
      fc.property(boardOf(coreCardArb), (board) => {
        for (const { card } of board) seen.set(card.band, (seen.get(card.band) ?? 0) + 1);
        checkBoard(board);
      }),
      { numRuns: NUM_RUNS },
    );
    // Every band must be reached by core's real scoring, or the run says nothing about it.
    for (const band of BANDS) expect(seen.get(band), `cards in band ${band}`).toBeGreaterThan(0);
  });
});
