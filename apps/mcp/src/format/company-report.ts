// The `company_report` formatter (census-mcp design.md "tools/company-report.ts" step 3, Data
// Models `CompanyReportOut`; Requirements 17.7, 17.8, 17.9, 20.1–20.5).
//
// Pure: `(data, now) → { text, structuredContent }`.
import { WEIGHTS, type Band, type Board, type BoardReport, type Posting, type Provider, type Verdict } from "@apparition/core";
import type { MatchedNotice } from "@apparition/census";

import { MESSAGES, fillTemplate } from "../messages.js";
import { postingUrl } from "./check-posting.js";
import {
  COVERAGE_STATEMENT,
  bandCountsOut,
  bandCountsText,
  bandLabel,
  inWindowNotices,
  isPrintableTime,
  isoTime,
  needsNextStep,
  noticeLine,
  openForDays,
  percentText,
  plural,
  providerName,
  round1,
  scoreLine,
  signalLines,
  signalsOut,
  sourceLine,
  type BandLabel,
  type Formatted,
  type NoticeOut,
  type SignalOut,
} from "./common.js";
import { span } from "./span.js";

/** How many postings `company_report` lists per board (17.8). */
export const TOP_POSTINGS = 10;

export type Resolution = "census-seed" | "token-guess" | "given";

/** One Verdict with the posting it scores. */
export interface ScoredPosting {
  verdict: Verdict;
  posting: Posting;
}

export interface CompanyBoardData {
  /** The board, with the corrected retrieval time. */
  board: Board;
  /** The company name for this board (seed `company` or `board.companyName`), when known. */
  companyName?: string;
  /** Core's `boardReport` for the board. */
  report: BoardReport;
  /** Every Layoff_Notice matched to the company; only in-window ones are reported. */
  notices: readonly MatchedNotice[];
}

export interface CompanyReportData {
  /** How the boards were found (17.9). */
  resolution: Resolution;
  /** The company name the caller gave, for the token-guess explanation. */
  company?: string;
  /** At most 3 boards, already in Provider_Order then board order (17.5). */
  boards: readonly CompanyBoardData[];
}

export type TopPostingOut = {
  id: string;
  title: string;
  url: string;
  score: number;
  band: Band;
  bandLabel: BandLabel;
  firstPublishedAt?: string;
  signals: SignalOut[];
};

export type CompanyBoardOut = {
  provider: Provider;
  board: string;
  companyName?: string;
  sourceUrl: string;
  retrievedAt: string;
  postingCount: number;
  datedCount: number;
  medianAgeDays?: number;
  pctOver90Days?: number;
  pctOver365Days?: number;
  bandCounts: Record<Band, number>;
  cloneGroupCount: number;
  layoffNotices: NoticeOut[];
  topPostings: TopPostingOut[];
};

export type CompanyReportOut = {
  resolution: Resolution;
  boards: CompanyBoardOut[];
  coverageStatement: string;
};

/** Code-unit order (`<`), never `localeCompare`. */
function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** `firstPublishedAt` when known (finite), else `undefined`. */
function knownTime(t: number | undefined): number | undefined {
  return typeof t === "number" && Number.isFinite(t) ? t : undefined;
}

/**
 * Sort key of Requirement 17.8: score descending, then `firstPublishedAt` ascending with unknown
 * last, then id in code-unit order.
 */
export function compareScored(a: ScoredPosting, b: ScoredPosting): number {
  if (a.verdict.score !== b.verdict.score) return b.verdict.score - a.verdict.score;
  const ta = knownTime(a.posting.firstPublishedAt);
  const tb = knownTime(b.posting.firstPublishedAt);
  if (ta !== tb) {
    if (ta === undefined) return 1;
    if (tb === undefined) return -1;
    return ta - tb;
  }
  return compareCodeUnits(a.posting.id, b.posting.id);
}

/** The `limit` most ghost-like postings, in the 17.8 order (Property 31). Never mutates input. */
export function topPostings(entries: readonly ScoredPosting[], limit: number = TOP_POSTINGS): ScoredPosting[] {
  return [...entries].sort(compareScored).slice(0, Math.max(0, limit));
}

/**
 * Pairs each of `report.verdicts` with its posting. `boardReport` gives one Verdict per Counted
 * posting (`isListed !== false`) in board order, so they pair by position; if the counts differ,
 * Verdicts pair by id and a Verdict without a posting is dropped.
 */
export function pairVerdicts(board: Board, report: BoardReport): ScoredPosting[] {
  const counted = board.postings.filter((p) => p.isListed !== false);
  if (counted.length === report.verdicts.length) {
    return report.verdicts.map((verdict, i) => ({ verdict, posting: counted[i] as Posting }));
  }
  const byId = new Map<string, Posting>();
  for (const p of board.postings) if (!byId.has(p.id)) byId.set(p.id, p);
  const out: ScoredPosting[] = [];
  for (const verdict of report.verdicts) {
    const posting = byId.get(verdict.ref.id);
    if (posting !== undefined) out.push({ verdict, posting });
  }
  return out;
}

function topPostingOut({ verdict, posting }: ScoredPosting): TopPostingOut {
  const first = isPrintableTime(posting.firstPublishedAt) ? posting.firstPublishedAt : undefined;
  return {
    id: posting.id,
    title: posting.title,
    url: postingUrl(posting, verdict.ref),
    score: verdict.score,
    band: verdict.band,
    bandLabel: bandLabel(verdict.band),
    ...(first !== undefined ? { firstPublishedAt: isoTime(first) } : {}),
    signals: signalsOut(verdict.signals),
  };
}

function finitePct(x: number | undefined): number | undefined {
  return typeof x === "number" && Number.isFinite(x) ? Math.min(100, Math.max(0, round1(x))) : undefined;
}

function boardOut(data: CompanyBoardData, now: number): CompanyBoardOut {
  const { board, report } = data;
  const name = data.companyName !== undefined && data.companyName.trim() !== "" ? data.companyName : undefined;
  const median =
    typeof report.medianAgeDays === "number" && Number.isFinite(report.medianAgeDays)
      ? Math.max(0, round1(report.medianAgeDays))
      : undefined;
  const pct90 = finitePct(report.percentOver90Days);
  const pct365 = finitePct(report.percentOver365Days);
  return {
    provider: board.provider,
    board: board.board,
    ...(name !== undefined ? { companyName: name } : {}),
    sourceUrl: board.sourceUrl,
    retrievedAt: isoTime(board.retrievedAt),
    postingCount: report.postingCount,
    datedCount: report.ageKnownCount,
    ...(median !== undefined ? { medianAgeDays: median } : {}),
    ...(pct90 !== undefined ? { pctOver90Days: pct90 } : {}),
    ...(pct365 !== undefined ? { pctOver365Days: pct365 } : {}),
    bandCounts: bandCountsOut(report.bandCounts),
    cloneGroupCount: report.cloneGroups.length,
    layoffNotices: inWindowNotices(data.notices, now),
    topPostings: topPostings(pairVerdicts(board, report)).map(topPostingOut),
  };
}

function resolutionSentence(data: CompanyReportData): string {
  switch (data.resolution) {
    case "census-seed":
      return MESSAGES.explanations.resolutionCensusSeed;
    case "given":
      return MESSAGES.explanations.resolutionGiven;
    case "token-guess": {
      const company = data.company ?? data.boards[0]?.board.board ?? "";
      return fillTemplate(MESSAGES.explanations.resolutionTokenGuess, { company: span(company) });
    }
  }
}

function boardLines(b: CompanyBoardOut): string[] {
  const src = sourceLine(b.sourceUrl, b.retrievedAt);
  const name = b.companyName !== undefined ? `${span(b.companyName)}: ` : "";
  const lines = [`${name}${providerName(b.provider)} board ${span(b.board)}. ${src}`];

  const stats = [
    `${plural(b.postingCount, "posting")} counted, ${b.datedCount} with a known first-published date.`,
  ];
  if (b.medianAgeDays !== undefined) stats.push(`The median posting has been ${openForDays(b.medianAgeDays)}.`);
  if (b.pctOver90Days !== undefined) stats.push(`${percentText(b.pctOver90Days)} have been open for more than 90 days.`);
  if (b.pctOver365Days !== undefined) {
    stats.push(`${percentText(b.pctOver365Days)} have been open for more than 365 days.`);
  }
  stats.push(`Bands: ${bandCountsText(b.bandCounts)}.`);
  stats.push(`Clone groups: ${b.cloneGroupCount}.`);
  lines.push(`${stats.join(" ")} ${src}`);

  if (b.layoffNotices.length > 0) {
    lines.push(`Layoff notices filed in the last ${WEIGHTS.layoffs.windowDays} days that match the company name:`);
    lines.push(...b.layoffNotices.map((n) => noticeLine(n)));
  }

  if (b.topPostings.length > 0) {
    lines.push(`Most ghost-like postings (up to ${TOP_POSTINGS}):`);
    b.topPostings.forEach((p, i) => {
      lines.push(`${i + 1}. ${span(p.title)}: ${scoreLine(p.band, p.score)}. Posting: ${span(p.url)}`);
      lines.push(...signalLines(p.signals, "   "));
    });
  }
  return lines;
}

export function formatCompanyReport(data: CompanyReportData, now: number): Formatted<CompanyReportOut> {
  const boards = data.boards.map((b) => boardOut(b, now));
  const structuredContent: CompanyReportOut = {
    resolution: data.resolution,
    boards,
    coverageStatement: COVERAGE_STATEMENT,
  };

  const lines: string[] = [resolutionSentence(data)];
  for (const b of boards) {
    lines.push("");
    lines.push(...boardLines(b));
  }
  lines.push("");
  if (boards.some((b) => b.topPostings.some((p) => needsNextStep(p.band)))) lines.push(WEIGHTS.nextStepSentence);
  lines.push(COVERAGE_STATEMENT);
  return { text: lines.join("\n"), structuredContent };
}
