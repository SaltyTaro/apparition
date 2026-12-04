// Property 27 (census-mcp design.md "Correctness Properties"; Requirements 20.1, 20.2, 20.3,
// 21.4): every pure formatter's text follows the voice rule and shows source data only inside
// Source_Spans.
// **Validates: Requirements 20.1, 20.2, 20.3, 21.4**
//
// The samples in arbitraries.ts describe the formatter inputs structurally; the `*Input` helpers
// below map them onto the formatters' exported input types.
import { containsBannedTerm } from "@apparition/census";
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { adapterErrorResult } from "../src/errors.js";
import { formatCensusLookup } from "../src/format/census-lookup.js";
import { formatCheckPosting, type CheckPostingData } from "../src/format/check-posting.js";
import { formatCompanyReport, type CompanyReportData } from "../src/format/company-report.js";
import { formatLayoffNotices } from "../src/format/layoff-notices.js";
import { stripSpans } from "../src/format/span.js";
import {
  arbBoardFailure,
  arbCensusLookupSample,
  arbCheckPostingSample,
  arbCompanyReportSample,
  arbFriendlyErrorSample,
  arbLayoffNoticesSample,
  friendlyErrorOf,
  isTainted,
  type CheckPostingSample,
  type CompanyReportSample,
} from "./arbitraries.js";

const NUM_RUNS = 100;

function checkPostingInput(sample: CheckPostingSample): CheckPostingData {
  const d = sample.data;
  const input: CheckPostingData = { posting: d.posting, board: d.board, verdict: d.verdict, notices: sample.matched, history: d.history };
  if (d.companyName !== undefined) input.company = { name: d.companyName, from: d.companyNameFrom ?? "board" };
  return input;
}

function companyReportInput(sample: CompanyReportSample): CompanyReportData {
  const d = sample.data;
  const input: CompanyReportData = {
    resolution: d.resolution,
    boards: d.boards.map((b) => {
      const board: CompanyReportData["boards"][number] = { board: b.board, report: b.report, notices: b.layoffNotices };
      return b.companyName === undefined ? board : { ...board, companyName: b.companyName };
    }),
  };
  if (d.company !== undefined) input.company = d.company;
  return input;
}

/** `s` as `span` would show it: span delimiters replaced by brackets. */
const spanned = (s: string): string => s.replace(/⟦/g, "[").replace(/⟧/g, "]");

/** Any spelling of a band name other than the four display names (20.3). */
const BAND_LOOKALIKE = /likely[\s_-]*ghost|\b(?:alive|restless|haunted)\b/gi;
const BAND_NAMES = new Set(["Alive", "Restless", "Haunted", "Likely ghost"]);

/** The three Property 27 checks on one formatted text. */
function expectVoiceAndSpans(text: string, sources: readonly string[]): void {
  const authored = stripSpans(text);
  expect(containsBannedTerm(authored), `banned term outside spans in:\n${authored}`).toBe(false);
  for (const s of sources) {
    if (!isTainted(s)) continue;
    // A very short string tainted only by a line break ("\n", ".\n") can match authored text by
    // coincidence, since authored text has line breaks too. Such a string carries no leak signal.
    if (s.trim().length < 4 && !containsBannedTerm(s) && !/[\u27E6\u27E7\u2028\u202E\u200F\u2067\u2069\u061C]/.test(s)) continue;
    expect(authored.includes(spanned(s)), `source string outside a span: ${JSON.stringify(s)}`).toBe(false);
  }
  for (const m of authored.matchAll(BAND_LOOKALIKE)) {
    const word = m[0];
    // Lower-case "alive"/"haunted" etc. in prose is not a band name; only band-like casing is.
    if (/^likely/i.test(word) || /^[A-Z]/.test(word)) expect(BAND_NAMES.has(word), `band name ${JSON.stringify(word)}`).toBe(true);
  }
}

describe("tool text voice and spans", () => {
  // Feature: census-mcp, Property 27: Tool text follows the voice rule and delimits source data
  it("Property 27: Tool text follows the voice rule and delimits source data (check_posting)", () => {
    let reached = 0;
    fc.assert(
      fc.property(arbCheckPostingSample(), (sample) => {
        const { text } = formatCheckPosting(checkPostingInput(sample), sample.now);
        expectVoiceAndSpans(text, sample.taintedSources);
        if (containsBannedTerm(text)) reached += 1;
      }),
      { numRuns: NUM_RUNS },
    );
    expect(reached, "no adversarial source text reached the output").toBeGreaterThan(0);
  });

  // Feature: census-mcp, Property 27: Tool text follows the voice rule and delimits source data
  it("Property 27: Tool text follows the voice rule and delimits source data (company_report)", () => {
    let reached = 0;
    fc.assert(
      fc.property(arbCompanyReportSample(), (sample) => {
        const { text } = formatCompanyReport(companyReportInput(sample), sample.now);
        expectVoiceAndSpans(text, sample.taintedSources);
        if (containsBannedTerm(text)) reached += 1;
      }),
      { numRuns: NUM_RUNS },
    );
    expect(reached, "no adversarial source text reached the output").toBeGreaterThan(0);
  });

  // Feature: census-mcp, Property 27: Tool text follows the voice rule and delimits source data
  it("Property 27: Tool text follows the voice rule and delimits source data (census_lookup)", () => {
    fc.assert(
      fc.property(arbCensusLookupSample, (sample) => {
        const { text } = formatCensusLookup(sample.data, sample.now);
        expectVoiceAndSpans(text, sample.taintedSources);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: census-mcp, Property 27: Tool text follows the voice rule and delimits source data
  it("Property 27: Tool text follows the voice rule and delimits source data (layoff_notices)", () => {
    let reached = 0;
    fc.assert(
      fc.property(arbLayoffNoticesSample, (sample) => {
        const { company, states, available } = sample.data;
        const { text } = formatLayoffNotices({ company, index: sample.index, states, available }, sample.now);
        expectVoiceAndSpans(text, sample.taintedSources);
        if (containsBannedTerm(text)) reached += 1;
      }),
      { numRuns: NUM_RUNS },
    );
    expect(reached, "no adversarial source text reached the output").toBeGreaterThan(0);
  });

  // Feature: census-mcp, Property 27: Tool text follows the voice rule and delimits source data
  it("Property 27: Tool text follows the voice rule and delimits source data (Friendly_Errors)", () => {
    fc.assert(
      fc.property(arbFriendlyErrorSample, (sample) => {
        const sources = "params" in sample ? Object.values(sample.params).filter((v): v is string => typeof v === "string") : [];
        expectVoiceAndSpans(friendlyErrorOf(sample).content[0].text, sources);
      }),
      { numRuns: NUM_RUNS },
    );
    fc.assert(
      fc.property(arbBoardFailure, (err) => {
        const sources: string[] = [];
        if (typeof err === "string") sources.push(err);
        if (err instanceof Error) {
          sources.push(err.message);
          const url = (err as { url?: unknown }).url;
          if (typeof url === "string") sources.push(url);
        }
        expectVoiceAndSpans(adapterErrorResult(err).content[0].text, sources);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
