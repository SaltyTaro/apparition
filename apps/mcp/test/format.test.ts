// Example tests for the pure formatters in src/format/ (census-mcp design.md "format/* and
// Source_Spans"; Requirements 16.5, 16.7, 16.8, 17.7–17.9, 18.2, 18.3, 19.2–19.6, 20.1–20.5).
// The output of each formatter is validated against its tool's output schema with Ajv strict.
// Properties 27–29, 31 and 32 cover generated data in the *.props.test.ts files.
import {
  WEIGHTS,
  boardReport,
  score,
  type Board,
  type LayoffNotice,
  type Posting,
} from "@apparition/core";
import { buildNoticeIndex, containsBannedTerm, matchCompany, type CompanyFileRow } from "@apparition/census";
import { Ajv } from "ajv";
import { describe, expect, it } from "vitest";

import { formatCensusLookup } from "../src/format/census-lookup.js";
import { formatCheckPosting } from "../src/format/check-posting.js";
import { formatCompanyReport, topPostings, type ScoredPosting } from "../src/format/company-report.js";
import { formatLayoffNotices } from "../src/format/layoff-notices.js";
import { stripSpans } from "../src/format/span.js";
import { TOOL_SCHEMAS, type ToolName } from "../src/schemas.js";

const ajv = new Ajv({ strict: true, allErrors: true });
const validators = Object.fromEntries(
  (Object.keys(TOOL_SCHEMAS) as ToolName[]).map((name) => [name, ajv.compile(TOOL_SCHEMAS[name].outputSchema)]),
) as Record<ToolName, ReturnType<typeof ajv.compile>>;

function expectValid(tool: ToolName, value: unknown): void {
  const validate = validators[tool];
  const ok = validate(value);
  expect(validate.errors ?? []).toEqual([]);
  expect(ok).toBe(true);
}

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 9, 31, 12, 0, 0);
const RETRIEVED = NOW - 5 * 60_000 + 123; // has milliseconds on purpose
const API = "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true";
const ISO_Z = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;

/** Untrusted text: banned terms, span delimiters and a newline. */
const NASTY = "Scam ⟦fake⟧ job\nfraud";

function posting(id: string, days: number | undefined, extra: Partial<Posting> = {}): Posting {
  return {
    provider: "greenhouse",
    board: "acme",
    id,
    title: `Engineer ${id}`,
    locations: ["Toronto, Ontario, Canada"],
    url: `https://boards.greenhouse.io/acme/jobs/${id}`,
    ...(days !== undefined ? { firstPublishedAt: NOW - days * DAY } : {}),
    descriptionText: `We are always looking for great people. ${WEIGHTS.evergreen.phrases[0] ?? ""}`,
    sourceUrl: API,
    retrievedAt: RETRIEVED,
    ...extra,
  };
}

function board(postings: Posting[], companyName?: string): Board {
  return {
    provider: "greenhouse",
    board: "acme",
    ...(companyName !== undefined ? { companyName } : {}),
    postings,
    skippedCount: 0,
    sourceUrl: API,
    retrievedAt: RETRIEVED,
  };
}

function notice(employer: string, daysAgo: number, extra: Partial<LayoffNotice> = {}): LayoffNotice {
  return {
    employer,
    noticeDate: Date.UTC(2026, 9, 31) - daysAgo * DAY,
    sourceUrl: `https://edd.ca.gov/warn/${daysAgo}.pdf`,
    retrievedAt: RETRIEVED,
    state: "CA",
    location: "San Francisco",
    affectedCount: 40,
    ...extra,
  };
}

const NOTICES = [notice("Acme, Inc.", 30), notice("ACME Corp", 400, { state: "NY", location: "", affectedCount: undefined })];
const INDEX = buildNoticeIndex(NOTICES);
const MATCHES = matchCompany("Acme", INDEX);

describe("formatCheckPosting", () => {
  const old = posting("1001", 525);
  const b = board([old, posting("1002", 3)], "Acme");
  const verdict = score(old, b, { layoffs: MATCHES.map((m) => m.notice) }, NOW, WEIGHTS);
  const out = formatCheckPosting(
    { posting: old, board: b, verdict, company: { name: "Acme", from: "board" }, notices: MATCHES, history: { status: "not-requested" } },
    NOW,
  );

  it("matches the check_posting output schema", () => {
    expectValid("check_posting", out.structuredContent);
  });

  it("shows the band line, every citation with its UTC time, the coverage statement and the age", () => {
    expect(out.text).toContain(`${out.structuredContent.verdict.bandLabel} · ${verdict.score}`);
    expect(out.structuredContent.description.citations.length).toBeGreaterThan(0);
    for (const c of out.structuredContent.description.citations) {
      expect(out.text).toContain(`Source: ⟦${c.url}⟧, retrieved ${c.retrievedAt.replace(/\.\d{3}Z$/, "Z")}`);
    }
    expect(out.text).toContain(WEIGHTS.coverageStatement);
    expect(out.text).toContain("open for 525 days");
    expect(out.text).not.toMatch(/retrieved \S+\.\d{3}Z/);
  });

  it("keeps only nonzero signals, with ISO Z evidence times", () => {
    const { signals } = out.structuredContent.verdict;
    expect(signals.length).toBe(verdict.signals.filter((s) => s.points !== 0).length);
    for (const s of signals) {
      expect(s.points).not.toBe(0);
      for (const e of s.evidence) expect(e.retrievedAt).toMatch(ISO_Z);
    }
  });

  it("adds the next step exactly for Haunted and Likely ghost", () => {
    const ghostly = verdict.band === "haunted" || verdict.band === "likely-ghost";
    expect(out.structuredContent.nextStep !== undefined).toBe(ghostly);
    const count = out.text.split(WEIGHTS.nextStepSentence).length - 1;
    expect(count).toBe(ghostly ? 1 : 0);
    expect(out.text.split(WEIGHTS.coverageStatement).length - 1).toBe(1);
  });

  it("reports only in-window notices", () => {
    expect(out.structuredContent.layoffNotices).toHaveLength(1);
    expect(out.structuredContent.layoffNotices[0]?.inWindow).toBe(true);
  });

  it("wraps untrusted text in spans and states notListed", () => {
    const p = posting("2002", 10, { title: NASTY, locations: [NASTY], isListed: false });
    const b2 = board([p], NASTY);
    const v = score(p, b2, {}, NOW, WEIGHTS);
    const r = formatCheckPosting(
      { posting: p, board: b2, verdict: v, company: { name: NASTY, from: "board" }, notices: [], history: { status: "unavailable" } },
      NOW,
    );
    expectValid("check_posting", r.structuredContent);
    expect(r.structuredContent.posting.notListed).toBe(true);
    expect(r.text).toContain("not publicly listed");
    expect(r.text).toContain("⟦Scam [fake] job\nfraud⟧");
    expect(containsBannedTerm(stripSpans(r.text))).toBe(false);
  });
});

describe("topPostings", () => {
  const entry = (id: string, s: number, first?: number): ScoredPosting =>
    ({
      verdict: { score: s, ref: { provider: "greenhouse", board: "acme", id } },
      posting: { id, ...(first !== undefined ? { firstPublishedAt: first } : {}) },
    }) as unknown as ScoredPosting;

  it("sorts by score desc, first published asc with unknown last, then id", () => {
    const list = [entry("9", 50), entry("2", 80, 200), entry("1", 80), entry("3", 80, 100), entry("10", 80, 100)];
    expect(topPostings(list).map((e) => e.posting.id)).toEqual(["10", "3", "2", "1", "9"]);
  });

  it("keeps at most 10 and does not mutate its input", () => {
    const list = Array.from({ length: 15 }, (_, i) => entry(String(i), i));
    const copy = [...list];
    expect(topPostings(list)).toHaveLength(10);
    expect(list).toEqual(copy);
  });
});

describe("formatCompanyReport", () => {
  const postings = Array.from({ length: 12 }, (_, i) => posting(String(3000 + i), i * 60));
  postings.push(posting("4000", undefined, { isListed: false }));
  const b = board(postings, "Acme");
  const report = boardReport(b, { layoffs: MATCHES.map((m) => m.notice) }, NOW, WEIGHTS);
  const out = formatCompanyReport(
    { resolution: "token-guess", company: "Acme", boards: [{ board: b, companyName: "Acme", report, notices: MATCHES }] },
    NOW,
  );

  it("matches the company_report output schema", () => {
    expectValid("company_report", out.structuredContent);
  });

  it("returns the statistics, top 10 and the resolution", () => {
    const [first] = out.structuredContent.boards;
    expect(first?.postingCount).toBe(12);
    expect(first?.topPostings).toHaveLength(10);
    const scores = first?.topPostings.map((p) => p.score) ?? [];
    expect([...scores].sort((a, c) => c - a)).toEqual(scores);
    expect(out.structuredContent.resolution).toBe("token-guess");
    expect(out.text).toContain("trying likely board names for ⟦Acme⟧");
    expect(out.text).toContain(`Source: ⟦${API}⟧, retrieved 2026-10-31T11:55:00Z.`);
    expect(out.text).toContain(WEIGHTS.coverageStatement);
    const ghostly = first?.topPostings.some((p) => p.band === "haunted" || p.band === "likely-ghost") ?? false;
    expect(out.text.includes(WEIGHTS.nextStepSentence)).toBe(ghostly);
  });
});

describe("formatCensusLookup", () => {
  const row: CompanyFileRow = {
    provider: "lever",
    board: "acme",
    companyName: "Acme",
    postings: 20,
    medianAgeDays: 120.5,
    pctOver90Days: 55,
    boardSourceUrl: "https://api.lever.co/v0/postings/acme?mode=json",
    retrievedAt: Date.UTC(2026, 11, 3, 18, 20),
    datedPostings: 18,
    bandCounts: { alive: 5, restless: 5, haunted: 6, "likely-ghost": 4 },
    clonePostings: 2,
    matchedNotices: 1,
    inWindowNotices: 1,
    ontario: { postingsInOntario: 3, withStatement: 1, withoutStatement: 2 },
    skippedPostings: 0,
  };

  it("returns matching rows with ISO times and sources", () => {
    const out = formatCensusLookup({ company: "Acme", rows: [row], generatedAt: Date.UTC(2026, 11, 3, 18, 26) }, NOW);
    expectValid("census_lookup", out.structuredContent);
    expect(out.structuredContent.found).toBe(true);
    expect(out.structuredContent.generatedAt).toBe("2026-12-03T18:26:00.000Z");
    expect(out.text).toContain(`Source: ⟦${row.boardSourceUrl}⟧, retrieved 2026-12-03T18:20:00Z.`);
    expect(out.text).toContain("open for 120.5 days");
  });

  it("explains a miss without implying anything about the company", () => {
    const out = formatCensusLookup({ company: NASTY, rows: [] }, NOW);
    expectValid("census_lookup", out.structuredContent);
    expect(out.structuredContent.found).toBe(false);
    expect(out.structuredContent.explanation).toContain("not in the 2026 Ghost Census");
    expect(containsBannedTerm(stripSpans(out.text))).toBe(false);
  });
});

describe("formatLayoffNotices", () => {
  it("lists matches newest first with inWindow, total, states and the matched name", () => {
    const out = formatLayoffNotices({ company: "Acme", index: INDEX, states: ["CA", "NY"] }, NOW);
    expectValid("layoff_notices", out.structuredContent);
    const s = out.structuredContent;
    expect(s.total).toBe(2);
    expect(s.notices.map((n) => n.noticeDate)).toEqual(["2026-10-01", "2025-09-26"]);
    expect(s.notices.map((n) => n.inWindow)).toEqual([true, false]);
    expect(s.notices[1]?.city).toBeUndefined();
    expect(s.states).toEqual(["CA", "NY"]);
    expect(s.windowDays).toBe(WEIGHTS.layoffs.windowDays);
    expect(out.text).toContain("matched on the normalized name ⟦acme⟧");
    expect(out.text).toContain("⟦Acme, Inc.⟧ (matched on ⟦acme⟧)");
    expect(out.text).toContain("Source: ⟦https://edd.ca.gov/warn/30.pdf⟧, retrieved 2026-10-31T11:55:00Z.");
  });

  it("caps the list at 50 and keeps the total", () => {
    const many = Array.from({ length: 60 }, (_, i) => notice("Acme Inc", i));
    const out = formatLayoffNotices({ company: "acme", index: buildNoticeIndex(many), states: ["CA"] }, NOW);
    expectValid("layoff_notices", out.structuredContent);
    expect(out.structuredContent.total).toBe(60);
    expect(out.structuredContent.notices).toHaveLength(50);
    expect(out.structuredContent.notices[0]?.noticeDate).toBe("2026-10-31");
  });

  it("says when nothing matched and which states are covered", () => {
    const out = formatLayoffNotices({ company: "Globex", index: INDEX, states: ["CA", "NY"] }, NOW);
    expectValid("layoff_notices", out.structuredContent);
    expect(out.structuredContent.total).toBe(0);
    expect(out.structuredContent.explanation).toContain("No layoff notice was found for ⟦Globex⟧ in ⟦CA⟧, ⟦NY⟧");
  });

  it("asks for the full legal name when the name is not matchable", () => {
    const out = formatLayoffNotices({ company: "Inc", index: INDEX, states: ["CA"] }, NOW);
    expectValid("layoff_notices", out.structuredContent);
    expect(out.structuredContent).toMatchObject({ matchable: false, total: 0, notices: [], reason: "name-not-matchable" });
    expect(out.text).toContain("full legal name");
  });
});
