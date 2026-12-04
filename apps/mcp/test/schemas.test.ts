// Example tests for src/schemas.ts (Requirement 15.2): every schema compiles under Ajv strict
// mode, and hand-written success and error objects validate against the output schemas.
// Property 29 (test/schemas.props.test.ts) covers generated formatter output.
import { Ajv } from "ajv";
import { describe, expect, it } from "vitest";
import { TOOL_NAMES, TOOL_SCHEMAS } from "../src/schemas.js";

const ajv = new Ajv({ strict: true, allErrors: true });

const T = "2026-03-01T12:00:00.000Z";
const SRC = "https://boards-api.greenhouse.io/v1/boards/acme/jobs";
const ERROR = { error: { kind: "invalid-arguments", message: "Try again.", expected: "{}" } };

const SUCCESS = {
  check_posting: {
    posting: {
      provider: "greenhouse",
      board: "acme",
      id: "123",
      title: "Engineer",
      url: "https://boards.greenhouse.io/acme/jobs/123",
      locations: ["Toronto"],
      firstPublishedAt: "2025-01-01T00:00:00Z",
    },
    verdict: {
      score: 80,
      band: "likely-ghost",
      bandLabel: "Likely ghost",
      signals: [
        {
          id: "age",
          label: "Open a long time",
          points: 30,
          evidence: [{ text: "Open for 425 days.", sourceUrl: SRC, retrievedAt: T }],
        },
      ],
    },
    description: { prose: ["Open for 425 days."], citations: [{ url: SRC, retrievedAt: T }] },
    board: { sourceUrl: SRC, retrievedAt: T, companyName: "Acme", companyNameFrom: "board" },
    layoffNotices: [
      {
        employerName: "Acme Inc.",
        normalizedName: "acme",
        state: "CA",
        noticeDate: "2026-01-15",
        sourceUrl: "https://edd.ca.gov/warn.xlsx",
        retrievedAt: T,
        inWindow: true,
      },
    ],
    history: { status: "not-requested" },
    coverageStatement: "Covers Greenhouse, Lever and Ashby boards.",
    nextStep: "Ask the recruiter whether the role is still open.",
  },
  company_report: {
    resolution: "given",
    boards: [
      {
        provider: "lever",
        board: "acme",
        sourceUrl: SRC,
        retrievedAt: T,
        postingCount: 2,
        datedCount: 1,
        medianAgeDays: 12.5,
        bandCounts: { alive: 2, restless: 0, haunted: 0, "likely-ghost": 0 },
        cloneGroupCount: 0,
        layoffNotices: [],
        topPostings: [
          {
            id: "a",
            title: "Engineer",
            url: "https://jobs.lever.co/acme/a",
            score: 5,
            band: "alive",
            bandLabel: "Alive",
            signals: [],
          },
        ],
      },
    ],
    coverageStatement: "Covers Greenhouse, Lever and Ashby boards.",
  },
  census_lookup: {
    found: true,
    generatedAt: T,
    rows: [
      { provider: "ashby", board: "acme", postings: 3, boardSourceUrl: SRC, retrievedAt: T },
    ],
    coverageStatement: "Covers Greenhouse, Lever and Ashby boards.",
  },
  layoff_notices: {
    company: "Ab",
    normalizedName: "ab",
    matchable: false,
    reason: "name-not-matchable",
    total: 0,
    notices: [],
    states: ["CA", "NY"],
    windowDays: 180,
    explanation: "Please give the company's full legal name.",
  },
} as const;

describe.each(TOOL_NAMES)("%s schemas", (tool) => {
  const { inputSchema, outputSchema } = TOOL_SCHEMAS[tool];

  it("compile under Ajv strict mode", () => {
    expect(() => ajv.compile(inputSchema)).not.toThrow();
    expect(() => ajv.compile(outputSchema)).not.toThrow();
    expect(inputSchema.type).toBe("object");
    expect(outputSchema.type).toBe("object");
  });

  it("accept the success shape and the error shape", () => {
    const validate = ajv.compile(outputSchema);
    expect(validate(SUCCESS[tool]), JSON.stringify(validate.errors)).toBe(true);
    expect(validate(ERROR), JSON.stringify(validate.errors)).toBe(true);
  });

  it("reject an error shape with extra keys and a success shape without required keys", () => {
    const validate = ajv.compile(outputSchema);
    expect(validate({ ...ERROR, extra: 1 })).toBe(false);
    expect(validate({ error: { kind: "x" } })).toBe(false);
    expect(validate({ coverageStatement: "x" })).toBe(false);
  });
});

describe("input schemas", () => {
  it("reject extra keys", () => {
    for (const tool of TOOL_NAMES) {
      const validate = ajv.compile(TOOL_SCHEMAS[tool].inputSchema);
      expect(validate({ company: "Acme", url: "https://x", extra: true })).toBe(false);
    }
  });
});
