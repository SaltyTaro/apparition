// A valid CensusSummary in exactly the design.md shape ("Data Models", lib/census-schema.ts).
// census/data/census-summary.json is produced by the census-mcp spec and does not exist yet, so
// tests build it in memory. Reused by the schema tests (4.12) and the census page tests (7.6, 9.7).
// Boards are fictional ("acme", "globex", "initech"); numbers are made up but internally consistent.
import type { CensusSummary } from "../lib/census-schema";

/** 2026-12-01T12:00:00Z. */
export const CENSUS_GENERATED_AT = Date.UTC(2026, 11, 1, 12, 0, 0);
/** 2026-11-30T09:15:00Z, the retrieval time of every company row. */
export const CENSUS_RETRIEVED_AT = Date.UTC(2026, 10, 30, 9, 15, 0);

/** A fresh, valid summary each call, so a test can mutate its copy freely. */
export function validCensusSummary(): CensusSummary {
  return {
    edition: "2026",
    generatedAt: CENSUS_GENERATED_AT,
    sourceNote: "Public Greenhouse, Lever and Ashby job-board feeds, crawled 30 Nov 2026.",
    companies: 3,
    postings: 120,
    headline: {
      pctOver90Days: 25,
      pctOver365Days: 5,
      pctInCloneGroups: 10,
      ontarioNoStatementPct: 40,
    },
    ageHistogram: [
      { fromDays: 0, toDays: 30, count: 60 },
      { fromDays: 31, toDays: 90, count: 30 },
      { fromDays: 91, toDays: 365, count: 24 },
      { fromDays: 366, count: 6 },
    ],
    byProvider: [
      { provider: "greenhouse", companies: 1, postings: 60, pctOver90Days: 30 },
      { provider: "lever", companies: 1, postings: 40, pctOver90Days: 20 },
      { provider: "ashby", companies: 1, postings: 20, pctOver90Days: 20 },
    ],
    evergreenPhrases: [
      { phrase: "always accepting applications", postings: 4 },
      { phrase: "talent pool", postings: 3 },
    ],
    ontario: { postingsInOntario: 10, withStatement: 6, withoutStatement: 4 },
    companyRows: [
      {
        provider: "greenhouse",
        board: "acme",
        companyName: "Acme",
        postings: 60,
        medianAgeDays: 45,
        pctOver90Days: 30,
        boardSourceUrl: "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true",
        retrievedAt: CENSUS_RETRIEVED_AT,
      },
      {
        provider: "lever",
        board: "globex",
        postings: 40,
        medianAgeDays: 30,
        pctOver90Days: 20,
        boardSourceUrl: "https://api.lever.co/v0/postings/globex?mode=json",
        retrievedAt: CENSUS_RETRIEVED_AT,
      },
      {
        provider: "ashby",
        board: "initech",
        postings: 20,
        boardSourceUrl: "https://api.ashbyhq.com/posting-api/job-board/initech",
        retrievedAt: CENSUS_RETRIEVED_AT,
      },
    ],
    csvFile: "census-2026.csv",
    license: "CC BY 4.0",
  };
}
