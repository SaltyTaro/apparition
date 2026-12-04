// JSON Schemas for the four apparition-mcp tools (design.md "Tool result envelope", "guards.ts and
// input schemas", Data Models "MCP structured outputs"; Requirement 15.2).
//
// Every schema compiles under Ajv strict mode (Property 29, task 11.10):
// - every schema object that uses `properties`, `required`, `minLength`, `minimum`, `items` or
//   `additionalProperties` also states its `type`;
// - no `format` keyword (strict mode rejects unknown formats without ajv-formats), so ISO 8601 `Z`
//   times and `YYYY-MM-DD` dates are checked with `pattern`;
// - no `$schema`, `$ref` or union types. Shared shapes are plain constants inlined in place, so
//   clients that do not resolve `$ref` still read the full schema.
//
// Input schemas are flat objects with `additionalProperties: false`. `company_report` accepts two
// forms; its input schema lists all three keys and does not use a top-level `oneOf`, because some
// MCP clients (and model APIs behind them) reject `oneOf`/`anyOf`/`allOf` at the top level of a
// tool input schema. The "exactly one form" rule is enforced by `guardCompanyReport`.
//
// Output schemas are `{ type: "object", oneOf: [<success shape>, <error shape>] }`. Both shapes
// set `additionalProperties: false`, and the error shape requires `error`, which the success
// shapes do not allow, so exactly one branch matches any valid structuredContent.

/** A JSON Schema object. Plain data, so it can be sent as-is in `ListTools`. */
export interface JsonSchemaObject {
  readonly type: "object";
  readonly [keyword: string]: unknown;
}

export type ToolName = "check_posting" | "company_report" | "census_lookup" | "layoff_notices";

export const TOOL_NAMES: readonly ToolName[] = [
  "check_posting",
  "company_report",
  "census_lookup",
  "layoff_notices",
];

/** Longest `url` `check_posting` accepts (Requirement 16.1); same limit as core's URL_Parser. */
export const MAX_URL_LENGTH = 2048;
/** Longest company name, after trimming, any tool accepts (Requirements 17.1, 18.1, 19.1). */
export const MAX_COMPANY_LENGTH = 200;

// ---------------------------------------------------------------------------------------------
// Shared building blocks
// ---------------------------------------------------------------------------------------------

/** ISO 8601 UTC time ending in `Z`, with or without milliseconds (`toISOString` adds them). */
const ISO_UTC_PATTERN = "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]{1,3})?Z$";
const DATE_PATTERN = "^[0-9]{4}-[0-9]{2}-[0-9]{2}$";

const nonEmptyString = { type: "string", minLength: 1 } as const;
const isoUtc = { type: "string", pattern: ISO_UTC_PATTERN } as const;
const isoDate = { type: "string", pattern: DATE_PATTERN } as const;
const count = { type: "integer", minimum: 0 } as const;
const nonNegative = { type: "number", minimum: 0 } as const;
const percentage = { type: "number", minimum: 0, maximum: 100 } as const;
const stringList = { type: "array", items: { type: "string" } } as const;

const provider = { type: "string", enum: ["greenhouse", "lever", "ashby"] } as const;
const band = { type: "string", enum: ["alive", "restless", "haunted", "likely-ghost"] } as const;
const bandLabel = {
  type: "string",
  enum: ["Alive", "Restless", "Haunted", "Likely ghost"],
} as const;

const bandCounts = {
  type: "object",
  properties: { alive: count, restless: count, haunted: count, "likely-ghost": count },
  required: ["alive", "restless", "haunted", "likely-ghost"],
  additionalProperties: false,
} as const;

/** `EvidenceOut`: one evidence item with its source and UTC retrieval time (20.4). */
const evidenceOut = {
  type: "object",
  properties: {
    text: nonEmptyString,
    sourceUrl: nonEmptyString,
    retrievedAt: isoUtc,
    quote: { type: "string" },
  },
  required: ["text", "sourceUrl", "retrievedAt"],
  additionalProperties: false,
} as const;

/** `SignalOut`: a nonzero Signal_Result and its evidence (16.7). */
const signalOut = {
  type: "object",
  properties: {
    id: nonEmptyString,
    label: nonEmptyString,
    points: { type: "number" },
    evidence: { type: "array", items: evidenceOut },
  },
  required: ["id", "label", "points", "evidence"],
  additionalProperties: false,
} as const;

/** `NoticeOut`: a WARN Layoff_Notice with its source (19.3). */
const noticeOut = {
  type: "object",
  properties: {
    employerName: nonEmptyString,
    normalizedName: nonEmptyString,
    state: { type: "string" },
    noticeDate: isoDate,
    city: { type: "string" },
    affectedCount: nonNegative,
    sourceUrl: nonEmptyString,
    retrievedAt: isoUtc,
    inWindow: { type: "boolean" },
  },
  required: ["employerName", "normalizedName", "noticeDate", "sourceUrl", "retrievedAt", "inWindow"],
  additionalProperties: false,
} as const;

const coverageStatement = nonEmptyString;

// ---------------------------------------------------------------------------------------------
// Error shape (Friendly_Error structuredContent)
// ---------------------------------------------------------------------------------------------

/** `{ error: { kind, message, expected? } }`, shared by every tool's output schema. */
export const ERROR_SHAPE = {
  type: "object",
  properties: {
    error: {
      type: "object",
      properties: {
        kind: nonEmptyString,
        message: nonEmptyString,
        expected: nonEmptyString,
      },
      required: ["kind", "message"],
      additionalProperties: false,
    },
  },
  required: ["error"],
  additionalProperties: false,
} as const;

// ---------------------------------------------------------------------------------------------
// Success shapes (Data Models, "MCP structured outputs")
// ---------------------------------------------------------------------------------------------

/** `CheckPostingOut` (16.5, 16.7, 16.8, 16.9). */
export const CHECK_POSTING_SUCCESS = {
  type: "object",
  properties: {
    posting: {
      type: "object",
      properties: {
        provider,
        board: nonEmptyString,
        id: nonEmptyString,
        title: { type: "string" },
        url: nonEmptyString,
        locations: stringList,
        firstPublishedAt: isoUtc,
        notListed: { type: "boolean", const: true },
      },
      required: ["provider", "board", "id", "title", "url", "locations"],
      additionalProperties: false,
    },
    verdict: {
      type: "object",
      properties: {
        score: { type: "integer", minimum: 0, maximum: 100 },
        band,
        bandLabel,
        signals: { type: "array", items: signalOut },
      },
      required: ["score", "band", "bandLabel", "signals"],
      additionalProperties: false,
    },
    description: {
      type: "object",
      properties: {
        prose: stringList,
        citations: {
          type: "array",
          items: {
            type: "object",
            properties: { url: nonEmptyString, retrievedAt: isoUtc },
            required: ["url", "retrievedAt"],
            additionalProperties: false,
          },
        },
      },
      required: ["prose", "citations"],
      additionalProperties: false,
    },
    board: {
      type: "object",
      properties: {
        sourceUrl: nonEmptyString,
        retrievedAt: isoUtc,
        companyName: { type: "string" },
        companyNameFrom: { type: "string", enum: ["census-seed", "board"] },
      },
      required: ["sourceUrl", "retrievedAt"],
      additionalProperties: false,
    },
    layoffNotices: { type: "array", items: noticeOut },
    history: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["not-requested", "included", "unavailable"] },
        captures: count,
      },
      required: ["status"],
      additionalProperties: false,
    },
    coverageStatement,
    nextStep: nonEmptyString,
  },
  required: [
    "posting",
    "verdict",
    "description",
    "board",
    "layoffNotices",
    "history",
    "coverageStatement",
  ],
  additionalProperties: false,
} as const;

/** One entry of `CompanyReportOut.boards[].topPostings` (17.8). */
const topPostingOut = {
  type: "object",
  properties: {
    id: nonEmptyString,
    title: { type: "string" },
    url: nonEmptyString,
    score: { type: "integer", minimum: 0, maximum: 100 },
    band,
    bandLabel,
    firstPublishedAt: isoUtc,
    signals: { type: "array", items: signalOut },
  },
  required: ["id", "title", "url", "score", "band", "bandLabel", "signals"],
  additionalProperties: false,
} as const;

/** `CompanyReportOut` (17.5, 17.7, 17.8, 17.9). */
export const COMPANY_REPORT_SUCCESS = {
  type: "object",
  properties: {
    resolution: { type: "string", enum: ["census-seed", "token-guess", "given"] },
    boards: {
      type: "array",
      maxItems: 3,
      items: {
        type: "object",
        properties: {
          provider,
          board: nonEmptyString,
          companyName: { type: "string" },
          sourceUrl: nonEmptyString,
          retrievedAt: isoUtc,
          postingCount: count,
          datedCount: count,
          medianAgeDays: nonNegative,
          pctOver90Days: percentage,
          pctOver365Days: percentage,
          bandCounts,
          cloneGroupCount: count,
          layoffNotices: { type: "array", items: noticeOut },
          topPostings: { type: "array", maxItems: 10, items: topPostingOut },
        },
        required: [
          "provider",
          "board",
          "sourceUrl",
          "retrievedAt",
          "postingCount",
          "datedCount",
          "bandCounts",
          "cloneGroupCount",
          "layoffNotices",
          "topPostings",
        ],
        additionalProperties: false,
      },
    },
    coverageStatement,
  },
  required: ["resolution", "boards", "coverageStatement"],
  additionalProperties: false,
} as const;

/**
 * One `census_lookup` row: a Companies_File row (`CompanyFileRow`) with `retrievedAt` as an
 * ISO 8601 `Z` string instead of Epoch_Ms (18.2). Only the identifying and citation fields are
 * required; the statistics are optional so a row from an older census file still validates.
 */
const censusRowOut = {
  type: "object",
  properties: {
    provider,
    board: nonEmptyString,
    companyName: { type: "string" },
    postings: count,
    medianAgeDays: nonNegative,
    pctOver90Days: percentage,
    boardSourceUrl: nonEmptyString,
    retrievedAt: isoUtc,
    datedPostings: count,
    pctOver365Days: percentage,
    bandCounts,
    clonePostings: count,
    matchedNotices: count,
    inWindowNotices: count,
    ontario: {
      type: "object",
      properties: { postingsInOntario: count, withStatement: count, withoutStatement: count },
      required: ["postingsInOntario", "withStatement", "withoutStatement"],
      additionalProperties: false,
    },
    skippedPostings: count,
  },
  required: ["provider", "board", "postings", "boardSourceUrl", "retrievedAt"],
  additionalProperties: false,
} as const;

/** `CensusLookupOut` (18.2, 18.3). */
export const CENSUS_LOOKUP_SUCCESS = {
  type: "object",
  properties: {
    found: { type: "boolean" },
    generatedAt: isoUtc,
    rows: { type: "array", items: censusRowOut },
    explanation: nonEmptyString,
    coverageStatement,
  },
  required: ["found", "rows", "coverageStatement"],
  additionalProperties: false,
} as const;

/** `LayoffNoticesOut` (19.2–19.6). `reason` is set when the name is not a Matchable_Name. */
export const LAYOFF_NOTICES_SUCCESS = {
  type: "object",
  properties: {
    company: { type: "string" },
    normalizedName: { type: "string" },
    matchable: { type: "boolean" },
    reason: { type: "string", enum: ["name-not-matchable"] },
    total: count,
    notices: { type: "array", maxItems: 50, items: noticeOut },
    states: stringList,
    windowDays: nonNegative,
    explanation: nonEmptyString,
  },
  required: ["company", "normalizedName", "matchable", "total", "notices", "states", "windowDays"],
  additionalProperties: false,
} as const;

function outputSchema(success: JsonSchemaObject): JsonSchemaObject {
  return { type: "object", oneOf: [success, ERROR_SHAPE] };
}

// ---------------------------------------------------------------------------------------------
// Input schemas (design.md "guards.ts and input schemas")
// ---------------------------------------------------------------------------------------------

const companyInput = {
  type: "string",
  minLength: 1,
  pattern: "\\S",
  description: `Company name, 1 to ${MAX_COMPANY_LENGTH} characters after trimming spaces.`,
} as const;

export const CHECK_POSTING_INPUT = {
  type: "object",
  properties: {
    url: {
      type: "string",
      minLength: 1,
      maxLength: MAX_URL_LENGTH,
      description:
        "Link to one job posting on a Greenhouse, Lever or Ashby board, " +
        "for example https://boards.greenhouse.io/acme/jobs/123.",
    },
    includeHistory: {
      type: "boolean",
      description: "Also read the posting's Internet Archive history when available.",
    },
  },
  required: ["url"],
  additionalProperties: false,
} as const;

export const COMPANY_REPORT_INPUT = {
  type: "object",
  description:
    'Give exactly one form: { "company": "Acme" } or { "provider": "lever", "board": "acme" }.',
  properties: {
    company: companyInput,
    provider: {
      type: "string",
      enum: ["greenhouse", "lever", "ashby"],
      description: "Job-board provider. Use together with board.",
    },
    board: {
      type: "string",
      minLength: 1,
      maxLength: 100,
      pattern: "^[A-Za-z0-9._-]{1,100}$",
      description: "Board token as it appears in the job-board link. Use together with provider.",
    },
  },
  additionalProperties: false,
} as const;

export const CENSUS_LOOKUP_INPUT = {
  type: "object",
  properties: { company: companyInput },
  required: ["company"],
  additionalProperties: false,
} as const;

export const LAYOFF_NOTICES_INPUT = {
  type: "object",
  properties: { company: companyInput },
  required: ["company"],
  additionalProperties: false,
} as const;

// ---------------------------------------------------------------------------------------------
// Per-tool table
// ---------------------------------------------------------------------------------------------

export interface ToolSchemas {
  readonly inputSchema: JsonSchemaObject;
  readonly outputSchema: JsonSchemaObject;
}

/** Input and output schema of each tool, as declared in `ListTools` (15.2). */
export const TOOL_SCHEMAS: Readonly<Record<ToolName, ToolSchemas>> = {
  check_posting: {
    inputSchema: CHECK_POSTING_INPUT,
    outputSchema: outputSchema(CHECK_POSTING_SUCCESS),
  },
  company_report: {
    inputSchema: COMPANY_REPORT_INPUT,
    outputSchema: outputSchema(COMPANY_REPORT_SUCCESS),
  },
  census_lookup: {
    inputSchema: CENSUS_LOOKUP_INPUT,
    outputSchema: outputSchema(CENSUS_LOOKUP_SUCCESS),
  },
  layoff_notices: {
    inputSchema: LAYOFF_NOTICES_INPUT,
    outputSchema: outputSchema(LAYOFF_NOTICES_SUCCESS),
  },
};
