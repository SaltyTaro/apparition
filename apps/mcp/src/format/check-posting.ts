// The `check_posting` formatter (census-mcp design.md "tools/check-posting.ts" step 8, "format/*
// and Source_Spans", Data Models `CheckPostingOut`; Requirements 16.5, 16.7, 16.8, 20.1–20.5).
//
// Pure: `(data, now) → { text, structuredContent }`. It runs core's `describeVerdict` (pure) on
// the Verdict so the prose and citations always match the evidence shown.
import { WEIGHTS, describeVerdict, formatPostingUrl, type Board, type Posting, type Verdict } from "@apparition/core";
import type { MatchedNotice } from "@apparition/census";

import { MESSAGES } from "../messages.js";
import {
  COVERAGE_STATEMENT,
  ageDays,
  bandLabel,
  inWindowNotices,
  isPrintableTime,
  isoTime,
  isoToSeconds,
  nextStepFor,
  noticeLine,
  openForDays,
  providerName,
  scoreLine,
  signalLines,
  signalsOut,
  sourceLine,
  utcDate,
  type BandLabel,
  type CitationOut,
  type Formatted,
  type NoticeOut,
  type SignalOut,
} from "./common.js";
import { span } from "./span.js";

export type HistoryStatus = "not-requested" | "included" | "unavailable";

export interface CheckPostingData {
  /** The scored posting. */
  posting: Posting;
  /** The board it was read from, with the corrected retrieval time. */
  board: Board;
  /** Core's `score` result for `posting`. */
  verdict: Verdict;
  /** The company name used for layoff matching and where it came from (16.4). */
  company?: { name: string; from: "census-seed" | "board" };
  /** Every Layoff_Notice matched to the company; only in-window ones are reported. */
  notices: readonly MatchedNotice[];
  /** Whether Internet Archive history was used (16.9). */
  history: { status: HistoryStatus; captures?: number };
}

export type CheckPostingOut = {
  posting: {
    provider: Posting["provider"];
    board: string;
    id: string;
    title: string;
    url: string;
    locations: string[];
    firstPublishedAt?: string;
    notListed?: true;
  };
  verdict: { score: number; band: Verdict["band"]; bandLabel: BandLabel; signals: SignalOut[] };
  description: { prose: string[]; citations: CitationOut[] };
  board: { sourceUrl: string; retrievedAt: string; companyName?: string; companyNameFrom?: "census-seed" | "board" };
  layoffNotices: NoticeOut[];
  history: { status: HistoryStatus; captures?: number };
  coverageStatement: string;
  nextStep?: string;
};

/** The posting's public link: the canonical URL, else the provider's link, else the API URL. */
export function postingUrl(posting: Posting, ref: Verdict["ref"]): string {
  const canonical = formatPostingUrl(ref);
  if (canonical !== null) return canonical;
  return posting.url !== "" ? posting.url : posting.sourceUrl;
}

export function formatCheckPosting(data: CheckPostingData, now: number): Formatted<CheckPostingOut> {
  const { posting, board, verdict } = data;
  const description = describeVerdict(verdict);
  const signals = signalsOut(verdict.signals);
  const label = bandLabel(verdict.band);
  const nextStep = nextStepFor(verdict.band);
  const notices = inWindowNotices(data.notices, now);
  const url = postingUrl(posting, verdict.ref);
  const companyName = data.company !== undefined && data.company.name.trim() !== "" ? data.company : undefined;
  const firstPublished = isPrintableTime(posting.firstPublishedAt) ? posting.firstPublishedAt : undefined;

  const structuredContent: CheckPostingOut = {
    posting: {
      provider: posting.provider,
      board: posting.board,
      id: posting.id,
      title: posting.title,
      url,
      locations: [...posting.locations],
      ...(firstPublished !== undefined ? { firstPublishedAt: isoTime(firstPublished) } : {}),
      ...(posting.isListed === false ? { notListed: true as const } : {}),
    },
    verdict: { score: verdict.score, band: verdict.band, bandLabel: label, signals },
    description: {
      prose: [...description.prose],
      citations: description.citations.map((c) => ({ url: c.url, retrievedAt: c.retrievedAtIso })),
    },
    board: {
      sourceUrl: board.sourceUrl,
      retrievedAt: isoTime(board.retrievedAt),
      ...(companyName !== undefined ? { companyName: companyName.name, companyNameFrom: companyName.from } : {}),
    },
    layoffNotices: notices,
    history: { status: data.history.status, ...(data.history.captures !== undefined ? { captures: data.history.captures } : {}) },
    coverageStatement: COVERAGE_STATEMENT,
    ...(nextStep !== undefined ? { nextStep } : {}),
  };

  const lines: string[] = [];
  const where = companyName !== undefined ? ` at ${span(companyName.name)}` : "";
  lines.push(`${span(posting.title)}${where}`);
  lines.push(`Posting: ${span(url)}`);
  lines.push(scoreLine(verdict.band, verdict.score));
  if (posting.isListed === false) lines.push(MESSAGES.explanations.notListed);

  lines.push(
    `Job board: ${providerName(board.provider)} board ${span(board.board)}. ${sourceLine(board.sourceUrl, board.retrievedAt)}`,
  );
  if (posting.locations.length > 0) {
    lines.push(
      `Locations: ${posting.locations.map((l) => span(l)).join(", ")}. ${sourceLine(posting.sourceUrl, posting.retrievedAt)}`,
    );
  }
  const days = ageDays(firstPublished, now);
  if (days !== undefined && firstPublished !== undefined) {
    lines.push(
      `First published ${utcDate(firstPublished)}, ${openForDays(days)}. ${sourceLine(posting.sourceUrl, posting.retrievedAt)}`,
    );
  }

  lines.push("");
  if (signals.length > 0) {
    lines.push("Signals and their evidence:");
    lines.push(...signalLines(signals));
  } else {
    lines.push("No signals with points were found in the available records.");
  }

  if (notices.length > 0) {
    lines.push("");
    lines.push(`Layoff notices filed in the last ${WEIGHTS.layoffs.windowDays} days that match the company name:`);
    lines.push(...notices.map((n) => noticeLine(n)));
  }

  if (data.history.status === "unavailable") {
    lines.push("");
    lines.push(MESSAGES.explanations.historyUnavailable);
  }

  // describeVerdict's prose, without its next-step and coverage sentences: those close the text
  // once each, below.
  const prose = description.prose.filter((s) => s !== nextStep && s !== COVERAGE_STATEMENT);
  if (prose.length > 0) {
    lines.push("");
    lines.push("What the evidence shows:");
    lines.push(...prose);
  }

  if (description.citations.length > 0) {
    lines.push("");
    lines.push("Sources:");
    lines.push(...description.citations.map((c) => `- ${sourceLine(c.url, isoToSeconds(c.retrievedAtIso))}`));
  }

  lines.push("");
  if (nextStep !== undefined) lines.push(nextStep);
  lines.push(COVERAGE_STATEMENT);

  return { text: lines.join("\n"), structuredContent };
}
