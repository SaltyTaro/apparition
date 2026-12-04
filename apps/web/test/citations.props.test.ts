// Feature: haunted-ui, Property 10: For all CheckResults and CompanyResults built from generated
// core inputs (via core's public score / boardReport), every evidence row, timeline event, header
// statistic and whisper that the view-model builders emit as a claim carries an https: sourceUrl
// and a finite retrievedAt, and its rendered form shows the retrieval time as a UTC string produced
// by toUtcIso/formatUtc (ending in Z or "UTC"). Evidence items without a Citable_Source are omitted
// rather than rendered uncited. Timeline events are sorted ascending (ties in kind order), and a
// kind with an unknown time appears in unknown, never as an event at time 0. Unknown header
// statistics render as "unknown".
//
// **Validates: Requirements 2.3, 5.2, 5.5, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 10.1, 10.2, 14.12, 25.1, 25.2, 25.3, 25.5**

import { boardReport, describeVerdict, score } from "@apparition/core";
import type { Board, Posting } from "@apparition/core";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { formatUtc, isCitable, toUtcIso, UNKNOWN } from "../lib/citations";
import { TIMELINE_KIND_ORDER } from "../lib/timeline";
import type { BoardMeta, CardModel, CheckResult, CompanyResult } from "../lib/types";
import { buildCheckViewModel, buildCompanyViewModel } from "../lib/view-models";
import type { CitedSource, ViewModelOptions } from "../lib/view-models";
import { NO_SIGNALS_WHISPER } from "../lib/whisper";
import { boardReportInputArb, scoringInputArb } from "./arbitraries";
import { at } from "./defined";

const NUM_RUNS = 150;

function boardMeta(board: Board): BoardMeta {
  const meta: BoardMeta = {
    provider: board.provider,
    board: board.board,
    sourceUrl: board.sourceUrl,
    retrievedAt: board.retrievedAt,
  };
  if (board.companyName !== undefined) meta.companyName = board.companyName;
  return meta;
}

/** Mask_Mode on or off, with an empty or non-empty Mask_Registry. */
const optsArb: fc.Arbitrary<ViewModelOptions> = fc.record({
  masked: fc.boolean(),
  registryOrder: fc.constantFrom<string[]>([], ["greenhouse:someone-else", "lever:another"]),
});

function isHttps(url: unknown): boolean {
  if (typeof url !== "string") return false;
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

/** A rendered Citable_Source: https URL, finite time, UTC strings from toUtcIso/formatUtc. */
function expectCited(source: CitedSource | undefined, where: string): void {
  expect(source, where).toBeDefined();
  const s = source as CitedSource;
  expect(isHttps(s.sourceUrl), `${where}: https sourceUrl`).toBe(true);
  expect(Number.isFinite(s.retrievedAt), `${where}: finite retrievedAt`).toBe(true);
  expect(s.retrievedAtIso, `${where}: retrievedAtIso`).toBe(toUtcIso(s.retrievedAt));
  expect(s.retrievedAtIso.endsWith("Z"), `${where}: ISO ends in Z`).toBe(true);
  expect(s.retrievedAtText, `${where}: retrievedAtText`).toBe(formatUtc(s.retrievedAt));
  expect(s.retrievedAtText.endsWith(" UTC"), `${where}: text ends in UTC`).toBe(true);
}

/** Every `source` object anywhere in the view is a rendered Citable_Source. */
function expectAllSourcesCited(value: unknown, path: string): void {
  if (value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    value.forEach((v, i) => expectAllSourcesCited(v, `${path}[${i}]`));
    return;
  }
  for (const [k, v] of Object.entries(value)) {
    if ((k === "source" || k === "boardSource") && v !== undefined) expectCited(v as CitedSource, `${path}.${k}`);
    else expectAllSourcesCited(v, `${path}.${k}`);
  }
}

/** A whisper is either a cited claim or the fixed fallback with no source. */
function expectWhisper(card: CardModel, masked: boolean): void {
  const w = card.whisper;
  if (w.sourceUrl === undefined && w.retrievedAt === undefined) {
    if (!masked) expect(w.text).toBe(NO_SIGNALS_WHISPER);
    return;
  }
  expect(isHttps(w.sourceUrl), "whisper https").toBe(true);
  expect(Number.isFinite(w.retrievedAt), "whisper finite retrievedAt").toBe(true);
  expect(formatUtc(w.retrievedAt as number).endsWith(" UTC")).toBe(true);
  expect(toUtcIso(w.retrievedAt as number).endsWith("Z")).toBe(true);
}

const rank = (k: string): number => TIMELINE_KIND_ORDER.indexOf(k as (typeof TIMELINE_KIND_ORDER)[number]);

function finite(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n);
}

/**
 * Board tokens that also occur inside rendered times ("15 Jan 2026, 14:03 UTC"), so Mask_Mode is
 * checked to leave retrieval times intact. `undefined` = the shared generator's token.
 */
const timeLikeTokenArb: fc.Arbitrary<string | undefined> = fc.option(
  fc.constantFrom("UTC", "utc", "01", "14", "00", "2025", "2026", "2027", "000Z", "Dec", "jan"),
  { nil: undefined, freq: 3 },
);

function withToken<T>(arb: (o: { invalidSources: boolean; board?: string }) => fc.Arbitrary<T>, invalidSources: boolean) {
  return timeLikeTokenArb.chain((board) => arb(board === undefined ? { invalidSources } : { invalidSources, board }));
}

function checkCase(invalidSources: boolean) {
  return fc.property(withToken(scoringInputArb, invalidSources), optsArb, ({ posting, board, external, now }, opts) => {
    const verdict = score(posting, board, external, now);
    const result: CheckResult = {
      posting,
      verdict,
      description: describeVerdict(verdict),
      board: boardMeta(board),
      external,
    };
    const { view } = buildCheckViewModel(result, { ...opts, log: () => {} });

    expectAllSourcesCited(view, "check");

    // Evidence: one row per signal; exactly the citable items, in order.
    expect(view.evidence.length).toBe(verdict.signals.length);
    view.evidence.forEach((row, i) => {
      const signal = at(verdict.signals, i);
      const citable = signal.evidence.filter((e) => isCitable(e));
      expect(row.items.length, `row ${signal.id}`).toBe(citable.length);
      row.items.forEach((item, j) => {
        expectCited(item.source, `evidence ${signal.id}[${j}]`);
        expect(item.source.sourceUrl).toBe(at(citable, j).sourceUrl);
        expect(item.source.retrievedAt).toBe(at(citable, j).retrievedAt);
        if (!opts.masked) expect(item.text).toBe(at(citable, j).text);
      });
      if (row.items.length === 0) expect(row.emptyText).toBeDefined();
    });

    // Timeline: cited, sorted (ties in kind order), unknown kinds never plotted, never at 0.
    const { events, unknown } = view.timeline;
    for (const e of events) {
      expectCited(e.source, `timeline ${e.kind}`);
      expect(Number.isFinite(e.at)).toBe(true);
      expect(e.at).not.toBe(0);
      expect(e.atIso).toBe(toUtcIso(e.at));
      expect(e.atText).toBe(formatUtc(e.at));
    }
    for (let i = 1; i < events.length; i += 1) {
      const a = at(events, i - 1);
      const b = at(events, i);
      expect(a.at <= b.at).toBe(true);
      if (a.at === b.at) expect(rank(a.kind) <= rank(b.kind)).toBe(true);
    }
    for (const u of unknown) {
      expect(events.some((e) => e.kind === u.kind), `${u.kind} both unknown and plotted`).toBe(false);
      if (!opts.masked) expect(u.text).toBe(UNKNOWN);
    }
    if (!finite(posting.firstPublishedAt)) {
      expect(unknown.some((u) => u.kind === "first-published")).toBe(true);
    }
    if (!finite(posting.updatedAt)) {
      expect(unknown.some((u) => u.kind === "refreshed")).toBe(true);
    }

    expectWhisper(view.card, opts.masked);
  });
}

function companyCase(invalidSources: boolean) {
  return fc.property(withToken(boardReportInputArb, invalidSources), optsArb, ({ board, external, now }, opts) => {
    const report = boardReport(board, external, now);
    const postingsById: Record<string, Posting> = {};
    for (const p of board.postings) postingsById[p.id] = p;
    const layoffs = external.layoffs ?? [];
    const result: CompanyResult = { board: boardMeta(board), report, postingsById, layoffs };
    const { view } = buildCompanyViewModel(result, { ...opts, log: () => {} });

    expectAllSourcesCited(view, "company");

    // Header statistics: all five when the board source is citable, none otherwise.
    if (isCitable(board)) {
      expectCited(view.boardSource, "boardSource");
      expect(view.stats.map((s) => s.id)).toEqual(["postings", "median-age", "over-90", "over-365", "clone-groups"]);
      for (const s of view.stats) {
        expectCited(s.source, `stat ${s.id}`);
        if (s.value === undefined && !opts.masked) expect(s.text.includes(UNKNOWN), `stat ${s.id}: ${s.text}`).toBe(true);
        if (s.value !== undefined) expect(Number.isFinite(s.value)).toBe(true);
      }
      const raw: Record<string, unknown> = {
        postings: report.postingCount,
        "median-age": report.medianAgeDays,
        "over-90": report.percentOver90Days,
        "over-365": report.percentOver365Days,
      };
      for (const s of view.stats) {
        if (s.id in raw && !finite(raw[s.id])) expect(s.value, `stat ${s.id} never 0 when unknown`).toBeUndefined();
      }
    } else {
      expect(view.boardSource).toBeUndefined();
      expect(view.stats).toEqual([]);
    }

    // Layoff notices: exactly the citable ones, each cited.
    const citedLayoffs = layoffs.filter((n) => isCitable(n));
    if (citedLayoffs.length === 0) {
      expect(view.layoffs).toBeUndefined();
    } else {
      expect(view.layoffs?.notices.length).toBe(citedLayoffs.length);
      view.layoffs?.notices.forEach((n, i) => {
        expectCited(n.source, `layoff ${i}`);
        expect(n.source.sourceUrl).toBe(at(citedLayoffs, i).sourceUrl);
      });
    }

    // Whispers on every card.
    expect(view.cards.length).toBe(report.verdicts.length);
    for (const card of view.cards) expectWhisper(card, opts.masked);
  });
}

describe("citations", () => {
  it("Property 10: Every rendered claim is cited (Check_Page, valid sources)", () => {
    fc.assert(checkCase(false), { numRuns: NUM_RUNS });
  });

  it("Property 10: Every rendered claim is cited (Check_Page, uncited items omitted)", () => {
    fc.assert(checkCase(true), { numRuns: NUM_RUNS });
  });

  it("Property 10: Every rendered claim is cited (Company_Page, valid sources)", () => {
    fc.assert(companyCase(false), { numRuns: NUM_RUNS });
  });

  it("Property 10: Every rendered claim is cited (Company_Page, uncited items omitted)", () => {
    fc.assert(companyCase(true), { numRuns: NUM_RUNS });
  });
});
