// Shared pieces of the apparition-mcp formatters (census-mcp design.md "format/* and
// Source_Spans", Data Models "MCP structured outputs"; Requirements 16.7, 16.8, 20.1–20.5).
//
// - Band names come from one fixed map: Alive, Restless, Haunted, Likely ghost (20.3).
// - Every fact line in tool text ends with `Source: ⟦url⟧, retrieved YYYY-MM-DDTHH:MM:SSZ.`, and
//   every fact object in structuredContent has `sourceUrl` and an ISO 8601 `Z` `retrievedAt`
//   (20.4).
// - Source data (titles, names, tokens, locations, quotes, employer names, URLs, states) is
//   always wrapped with `span` (20.1). Core's evidence `text`, signal labels and
//   `describeVerdict` prose are Authored_Text and are inserted as-is.
//
// Pure: no I/O, no clock. "now" is always an argument.
import { WEIGHTS, type Band, type EvidenceItem, type Provider, type SignalResult } from "@apparition/core";
import { DAY_MS, inLayoffWindow, utcDateString, type MatchedNotice } from "@apparition/census";

import type { ToolResult } from "../errors.js";
import { span } from "./span.js";

// ---------------------------------------------------------------------------------------------
// Output shapes (Data Models, "MCP structured outputs"). Type aliases, not interfaces, so they are
// assignable to `Record<string, unknown>` (ToolResult.structuredContent).
// ---------------------------------------------------------------------------------------------

export type BandLabel = "Alive" | "Restless" | "Haunted" | "Likely ghost";

export type EvidenceOut = { text: string; sourceUrl: string; retrievedAt: string; quote?: string };
export type SignalOut = { id: string; label: string; points: number; evidence: EvidenceOut[] };
export type NoticeOut = {
  employerName: string;
  normalizedName: string;
  state?: string;
  noticeDate: string;
  city?: string;
  affectedCount?: number;
  sourceUrl: string;
  retrievedAt: string;
  inWindow: boolean;
};
export type CitationOut = { url: string; retrievedAt: string };

/** What every formatter returns: the text item and the structured content. */
export type Formatted<T extends Record<string, unknown>> = { text: string; structuredContent: T };

/** A formatter's output as a successful Tool_Result (no `isError`). */
export function toToolResult(formatted: Formatted<Record<string, unknown>>): ToolResult {
  return { content: [{ type: "text", text: formatted.text }], structuredContent: formatted.structuredContent };
}

// ---------------------------------------------------------------------------------------------
// Bands, providers, fixed sentences
// ---------------------------------------------------------------------------------------------

/** Display names of the four bands (20.3). */
export const BAND_LABELS: Readonly<Record<Band, BandLabel>> = Object.freeze({
  alive: "Alive",
  restless: "Restless",
  haunted: "Haunted",
  "likely-ghost": "Likely ghost",
});

/** Bands in display order. */
export const BAND_ORDER: readonly Band[] = ["alive", "restless", "haunted", "likely-ghost"];

/** Bands that get `WEIGHTS.nextStepSentence` (20.5). */
const NEXT_STEP_BANDS: ReadonlySet<Band> = new Set<Band>(["haunted", "likely-ghost"]);

export function bandLabel(band: Band): BandLabel {
  return BAND_LABELS[band];
}

/** The score line: `"{bandLabel} · {score}"` (16.8). */
export function scoreLine(band: Band, score: number): string {
  return `${bandLabel(band)} · ${score}`;
}

/** True for Haunted and Likely ghost. */
export function needsNextStep(band: Band): boolean {
  return NEXT_STEP_BANDS.has(band);
}

/** `WEIGHTS.nextStepSentence` for Haunted and Likely ghost, else `undefined` (20.5). */
export function nextStepFor(band: Band): string | undefined {
  return needsNextStep(band) ? WEIGHTS.nextStepSentence : undefined;
}

/** The Coverage_Statement, shown with every result about job boards. */
export const COVERAGE_STATEMENT: string = WEIGHTS.coverageStatement;

const PROVIDER_NAMES: Readonly<Record<Provider, string>> = Object.freeze({
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
});

/** "Greenhouse", "Lever" or "Ashby". */
export function providerName(provider: Provider): string {
  return PROVIDER_NAMES[provider];
}

// ---------------------------------------------------------------------------------------------
// Times, ages, numbers
// ---------------------------------------------------------------------------------------------

/** Largest |Epoch_Ms| a JavaScript Date can hold. */
const MAX_DATE_MS = 8.64e15;

/** True when `ms` is a finite Epoch_Ms that `Date` can print. */
export function isPrintableTime(ms: unknown): ms is number {
  return typeof ms === "number" && Number.isFinite(ms) && Math.abs(ms) <= MAX_DATE_MS;
}

/** Epoch_Ms as ISO 8601 UTC with milliseconds (`toISOString`), for structuredContent. */
export function isoTime(ms: number): string {
  return new Date(Math.trunc(ms)).toISOString();
}

/** Epoch_Ms as `YYYY-MM-DDTHH:MM:SSZ`, for tool text. */
export function isoSeconds(ms: number): string {
  return isoToSeconds(isoTime(ms));
}

/** An ISO 8601 `Z` time with its milliseconds dropped (`….123Z` → `…Z`). */
export function isoToSeconds(iso: string): string {
  return iso.replace(/\.\d{3}Z$/, "Z");
}

/** Epoch_Ms as its UTC calendar date, `YYYY-MM-DD`. */
export function utcDate(ms: number): string {
  return utcDateString(Math.trunc(ms));
}

/** True when `url` parses as an absolute `https:` URL. */
export function isHttpsUrl(url: unknown): url is string {
  return typeof url === "string" && URL.canParse(url) && new URL(url).protocol === "https:";
}

/** True when a fact with this source can be cited: an `https:` URL and a printable time. */
export function isCitable(sourceUrl: unknown, retrievedAt: unknown): boolean {
  return isHttpsUrl(sourceUrl) && isPrintableTime(retrievedAt);
}

/**
 * The fact-line ending `Source: ⟦url⟧, retrieved YYYY-MM-DDTHH:MM:SSZ.` (20.4). `retrievedAt` is
 * Epoch_Ms or an ISO 8601 `Z` string (as in core's citations).
 */
export function sourceLine(url: string, retrievedAt: number | string): string {
  const when = typeof retrievedAt === "number" ? isoSeconds(retrievedAt) : isoToSeconds(retrievedAt);
  return `Source: ${span(url)}, retrieved ${when}.`;
}

/** Whole days a posting first published at `firstPublishedAt` has been open at `now`. */
export function ageDays(firstPublishedAt: number | undefined, now: number): number | undefined {
  if (!isPrintableTime(firstPublishedAt) || !Number.isFinite(now) || firstPublishedAt > now) return undefined;
  return Math.floor((now - firstPublishedAt) / DAY_MS);
}

/** "open for N days" (20.3), with "1 day" in the singular. */
export function openForDays(days: number): string {
  return `open for ${days} ${days === 1 ? "day" : "days"}`;
}

/** `x` rounded to one decimal place (same rule as census `round1`). */
export function round1(x: number): number {
  return Math.round(x * 10) / 10;
}

/** A Percentage for text: `12.5%`. */
export function percentText(pct: number): string {
  return `${round1(pct)}%`;
}

/** Points for text: `+30 points`, `-5 points`, `+1 point`. */
export function pointsText(points: number): string {
  const sign = points > 0 ? "+" : "";
  return `${sign}${points} ${Math.abs(points) === 1 ? "point" : "points"}`;
}

/** `n` with a singular or plural noun: `1 posting`, `3 postings`. */
export function plural(n: number, singular: string, pluralForm = `${singular}s`): string {
  return `${n} ${n === 1 ? singular : pluralForm}`;
}

/** Band counts as text: `Alive 3, Restless 1, Haunted 0, Likely ghost 2`. */
export function bandCountsText(counts: Readonly<Record<Band, number>>): string {
  return BAND_ORDER.map((b) => `${BAND_LABELS[b]} ${counts[b]}`).join(", ");
}

/** A copy of `counts` with exactly the four band keys. */
export function bandCountsOut(counts: Readonly<Record<Band, number>>): Record<Band, number> {
  return { alive: counts.alive, restless: counts.restless, haunted: counts.haunted, "likely-ghost": counts["likely-ghost"] };
}

// ---------------------------------------------------------------------------------------------
// Evidence and signals
// ---------------------------------------------------------------------------------------------

/** An EvidenceItem as `EvidenceOut`, or `undefined` when it has no citable source. */
export function evidenceOut(item: EvidenceItem): EvidenceOut | undefined {
  if (typeof item.text !== "string" || item.text.trim() === "") return undefined;
  if (!isCitable(item.sourceUrl, item.retrievedAt)) return undefined;
  const out: EvidenceOut = { text: item.text, sourceUrl: item.sourceUrl, retrievedAt: isoTime(item.retrievedAt) };
  if (typeof item.quote === "string") out.quote = item.quote;
  return out;
}

/** True when a Signal_Result has nonzero points. */
export function isNonzero(signal: SignalResult): boolean {
  return typeof signal.points === "number" && !Number.isNaN(signal.points) && signal.points !== 0;
}

/** The nonzero Signal_Results, in Signal_Order, with their citable evidence (16.7). */
export function signalsOut(signals: readonly SignalResult[]): SignalOut[] {
  return signals.filter(isNonzero).map((s) => ({
    id: s.id,
    label: s.label,
    points: s.points,
    evidence: s.evidence.map(evidenceOut).filter((e): e is EvidenceOut => e !== undefined),
  }));
}

/**
 * Text lines for signals: one heading per signal, then one fact line per evidence item:
 * `- {label} ({points}): {text} Quote: ⟦quote⟧. Source: ⟦url⟧, retrieved T.`
 */
export function signalLines(signals: readonly SignalOut[], indent = ""): string[] {
  const lines: string[] = [];
  for (const s of signals) {
    lines.push(`${indent}- ${s.label} (${pointsText(s.points)})`);
    for (const e of s.evidence) {
      const quote = e.quote !== undefined && e.quote !== "" ? ` Quote: ${span(e.quote)}.` : "";
      lines.push(`${indent}  - ${e.text}${quote} ${sourceLine(e.sourceUrl, e.retrievedAt)}`);
    }
  }
  return lines;
}

// ---------------------------------------------------------------------------------------------
// Layoff notices
// ---------------------------------------------------------------------------------------------

/** A matched Layoff_Notice as `NoticeOut`, with `inWindow` at `now` (19.3). */
export function noticeOut(match: MatchedNotice, now: number): NoticeOut {
  const n = match.notice;
  const hasState = typeof n.state === "string" && n.state !== "";
  const hasCity = typeof n.location === "string" && n.location.trim() !== "";
  const hasCount = typeof n.affectedCount === "number" && Number.isFinite(n.affectedCount) && n.affectedCount >= 0;
  // Keys in the Data Models order; optional keys are absent when unknown, never undefined.
  return {
    employerName: match.employerName,
    normalizedName: match.normalizedName,
    ...(hasState ? { state: n.state } : {}),
    noticeDate: utcDateString(n.noticeDate),
    ...(hasCity ? { city: n.location } : {}),
    ...(hasCount ? { affectedCount: n.affectedCount } : {}),
    sourceUrl: n.sourceUrl,
    retrievedAt: isoTime(n.retrievedAt),
    inWindow: inLayoffWindow(n.noticeDate, now),
  };
}

/** The matches whose notice date is in the Layoff_Window ending at `now`, as `NoticeOut`. */
export function inWindowNotices(matches: readonly MatchedNotice[], now: number): NoticeOut[] {
  return matches.filter((m) => inLayoffWindow(m.notice.noticeDate, now)).map((m) => noticeOut(m, now));
}

/**
 * One fact line per notice:
 * `- ⟦employer⟧ (matched on ⟦name⟧), ⟦CA⟧, ⟦city⟧, notice date 2026-01-02, 120 workers affected,
 * within the last 180 days. Source: ⟦url⟧, retrieved T.`
 */
export function noticeLine(n: NoticeOut, indent = ""): string {
  const parts = [`${span(n.employerName)} (matched on ${span(n.normalizedName)})`];
  if (n.state !== undefined) parts.push(span(n.state));
  if (n.city !== undefined) parts.push(span(n.city));
  parts.push(`notice date ${n.noticeDate}`);
  if (n.affectedCount !== undefined) parts.push(`${plural(n.affectedCount, "worker")} affected`);
  parts.push(
    n.inWindow
      ? `within the last ${WEIGHTS.layoffs.windowDays} days`
      : `outside the last ${WEIGHTS.layoffs.windowDays} days`,
  );
  return `${indent}- ${parts.join(", ")}. ${sourceLine(n.sourceUrl, n.retrievedAt)}`;
}

/** States as text, each in a span: `⟦CA⟧, ⟦NY⟧`. */
export function statesText(states: readonly string[]): string {
  return states.map((s) => span(s)).join(", ");
}
