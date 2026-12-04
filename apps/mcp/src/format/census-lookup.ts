// The `census_lookup` formatter (census-mcp design.md "tools/census-lookup.ts", Data Models
// `CensusLookupOut`; Requirements 18.2, 18.3, 20.1, 20.4).
//
// Pure: `(data, now) → { text, structuredContent }`. The census is a snapshot, so its numbers are
// reported as of the census `generatedAt` and each row's `retrievedAt`, not as of `now`.
import type { Band, Provider } from "@apparition/core";
import type { CompanyFileRow } from "@apparition/census";

import { MESSAGES, fillTemplate } from "../messages.js";
import {
  COVERAGE_STATEMENT,
  bandCountsOut,
  bandCountsText,
  isPrintableTime,
  isoSeconds,
  isoTime,
  openForDays,
  percentText,
  plural,
  providerName,
  sourceLine,
  type Formatted,
} from "./common.js";
import { span } from "./span.js";

export interface CensusLookupData {
  /** The company name or board token the caller gave. */
  company: string;
  /** The matching Companies_File rows (normalized name or board, 18.2). */
  rows: readonly CompanyFileRow[];
  /** The census `generatedAt` (Epoch_Ms), when known. */
  generatedAt?: number;
}

export type CensusRowOut = {
  provider: Provider;
  board: string;
  companyName?: string;
  postings: number;
  medianAgeDays?: number;
  pctOver90Days?: number;
  boardSourceUrl: string;
  retrievedAt: string;
  datedPostings: number;
  pctOver365Days?: number;
  bandCounts: Record<Band, number>;
  clonePostings: number;
  matchedNotices: number;
  inWindowNotices: number;
  ontario: { postingsInOntario: number; withStatement: number; withoutStatement: number };
  skippedPostings: number;
};

export type CensusLookupOut = {
  found: boolean;
  generatedAt?: string;
  rows: CensusRowOut[];
  explanation?: string;
  coverageStatement: string;
};

/** A Companies_File row with only the declared keys and `retrievedAt` as ISO 8601 `Z`. */
export function censusRowOut(r: CompanyFileRow): CensusRowOut {
  return {
    provider: r.provider,
    board: r.board,
    ...(r.companyName !== undefined ? { companyName: r.companyName } : {}),
    postings: r.postings,
    ...(r.medianAgeDays !== undefined ? { medianAgeDays: r.medianAgeDays } : {}),
    ...(r.pctOver90Days !== undefined ? { pctOver90Days: r.pctOver90Days } : {}),
    boardSourceUrl: r.boardSourceUrl,
    retrievedAt: isoTime(r.retrievedAt),
    datedPostings: r.datedPostings,
    ...(r.pctOver365Days !== undefined ? { pctOver365Days: r.pctOver365Days } : {}),
    bandCounts: bandCountsOut(r.bandCounts),
    clonePostings: r.clonePostings,
    matchedNotices: r.matchedNotices,
    inWindowNotices: r.inWindowNotices,
    ontario: {
      postingsInOntario: r.ontario.postingsInOntario,
      withStatement: r.ontario.withStatement,
      withoutStatement: r.ontario.withoutStatement,
    },
    skippedPostings: r.skippedPostings,
  };
}

function rowLines(r: CensusRowOut): string[] {
  const name = r.companyName !== undefined && r.companyName !== "" ? `${span(r.companyName)}: ` : "";
  const facts = [`${plural(r.postings, "posting")} counted, ${r.datedPostings} with a known first-published date.`];
  if (r.medianAgeDays !== undefined) facts.push(`The median posting had been ${openForDays(r.medianAgeDays)}.`);
  if (r.pctOver90Days !== undefined) facts.push(`${percentText(r.pctOver90Days)} had been open for more than 90 days.`);
  if (r.pctOver365Days !== undefined) {
    facts.push(`${percentText(r.pctOver365Days)} had been open for more than 365 days.`);
  }
  facts.push(`Bands: ${bandCountsText(r.bandCounts)}.`);
  facts.push(`${plural(r.clonePostings, "posting")} in clone groups.`);
  if (r.ontario.postingsInOntario > 0) {
    facts.push(
      `${plural(r.ontario.postingsInOntario, "posting")} in Ontario, ${r.ontario.withoutStatement} with no existing-vacancy statement found.`,
    );
  }
  facts.push(
    `${plural(r.matchedNotices, "matching layoff notice")}, ${r.inWindowNotices} within the layoff window at census time.`,
  );
  return [
    `${name}${providerName(r.provider)} board ${span(r.board)}.`,
    `${facts.join(" ")} ${sourceLine(r.boardSourceUrl, r.retrievedAt)}`,
  ];
}

// `now` is unused: census numbers are a snapshot, reported as of `generatedAt`. The parameter keeps
// every formatter's `(data, now)` signature.
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- uniform formatter signature
export function formatCensusLookup(data: CensusLookupData, now: number): Formatted<CensusLookupOut> {
  const rows = data.rows.map(censusRowOut);
  const found = rows.length > 0;
  const generated = isPrintableTime(data.generatedAt) ? data.generatedAt : undefined;
  const explanation = found
    ? undefined
    : fillTemplate(MESSAGES.explanations.censusNotFound, { company: span(data.company) });

  const structuredContent: CensusLookupOut = {
    found,
    ...(generated !== undefined ? { generatedAt: isoTime(generated) } : {}),
    rows,
    ...(explanation !== undefined ? { explanation } : {}),
    coverageStatement: COVERAGE_STATEMENT,
  };

  const lines: string[] = [];
  const edition = generated !== undefined ? `2026 Ghost Census, generated ${isoSeconds(generated)}` : "2026 Ghost Census";
  if (found) {
    lines.push(`${edition}: ${plural(rows.length, "board")} found for ${span(data.company)}.`);
    for (const r of rows) {
      lines.push("");
      lines.push(...rowLines(r));
    }
  } else {
    lines.push(explanation as string);
    if (generated !== undefined) lines.push(`${edition}.`);
  }
  lines.push("");
  lines.push(COVERAGE_STATEMENT);
  return { text: lines.join("\n"), structuredContent };
}
