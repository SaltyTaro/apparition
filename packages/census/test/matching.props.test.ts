// Property tests for WARN conversion and layoff matching (census-mcp design.md, Properties 4, 5
// and 20). Tasks 4.3 and 7.12 add their properties to this file.

import fc from "fast-check";
import { WEIGHTS, boardReport, type LayoffNotice } from "@apparition/core";
import { describe, expect, it } from "vitest";
import { createAccumulator, type LayoffBoardEntry } from "../src/pure/aggregate.js";
import { summarizeBoard } from "../src/pure/board-summary.js";
import { isMatchableName, normalizeCompanyName } from "../src/pure/names.js";
import { calibrateEvergreen } from "../src/pure/probes.js";
import { parseIsoTimestamp } from "../src/pure/time.js";
import {
  buildNoticeIndex,
  inLayoffWindow,
  matchCompany,
  toLayoffNotices,
  type MatchedNotice,
} from "../src/pure/warn.js";
import {
  BASE_COMPANIES,
  DAY,
  PROVIDERS,
  arbBoardSet,
  arbCompanyWithNotices,
  arbNameVariant,
  arbNearMissName,
  arbNoticeSet,
  arbNow,
  arbWarnJson,
  arbWindowProbe,
  warnRecordOf,
  ymd,
  type BoardSet,
} from "./arbitraries.js";

/**
 * BASE_COMPANIES entries that are short or generic, so they never match anything. "AT&T"
 * normalizes to "att", under the 4-character minimum.
 */
const UNMATCHABLE_BASES: ReadonlySet<string> = new Set(["AT&T", "Data", "AI", "Labs", "Box", "Q"]);

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The exact-name model of Property 4, written without the notice index. */
function modelMatch(company: string, notices: readonly LayoffNotice[]): MatchedNotice[] {
  const normalizedName = normalizeCompanyName(company);
  if (!isMatchableName(normalizedName)) return [];
  return notices
    .filter((n) => normalizeCompanyName(n.employer) === normalizedName)
    .sort((a, b) => a.noticeDate - b.noticeDate || compareCodeUnits(a.sourceUrl, b.sourceUrl))
    .map((notice) => ({ notice, employerName: notice.employer, normalizedName }));
}

/** A matching scenario, with what the generator knows about the lookup name. */
type Scenario =
  | { kind: "mixed"; company: string; notices: LayoffNotice[] }
  /** Notices whose employers are case/punctuation/suffix variants of the base company. */
  | { kind: "variant"; base: string; company: string; notices: LayoffNotice[] }
  /** Notices whose employers add labs/lab/technology/technologies to the base company. */
  | { kind: "nearMiss"; base: string; company: string; notices: LayoffNotice[] };

const arbBase = fc.constantFrom(...BASE_COMPANIES);

const arbScenario: fc.Arbitrary<Scenario> = fc.oneof(
  {
    weight: 3,
    arbitrary: arbCompanyWithNotices.map(({ company, notices }): Scenario => ({ kind: "mixed", company, notices })),
  },
  {
    weight: 1,
    arbitrary: arbBase.chain((base) =>
      fc
        .tuple(
          fc.oneof(fc.constant(base), arbNameVariant(base)),
          arbNoticeSet({ companies: [base], minLength: 1, maxLength: 6 }),
          fc.array(arbNameVariant(base), { minLength: 1, maxLength: 6 }),
        )
        .map(([company, notices, names]): Scenario => ({
          kind: "variant",
          base,
          company,
          notices: notices.map((n, i) => ({ ...n, employer: names[i % names.length] as string })),
        })),
    ),
  },
  {
    weight: 1,
    arbitrary: arbBase.chain((base) =>
      fc
        .tuple(
          fc.oneof(fc.constant(base), arbNameVariant(base)),
          arbNoticeSet({ companies: [base], minLength: 1, maxLength: 6 }),
          fc.array(arbNearMissName(base), { minLength: 1, maxLength: 6 }),
        )
        .map(([company, notices, names]): Scenario => ({
          kind: "nearMiss",
          base,
          company,
          notices: notices.map((n, i) => ({ ...n, employer: names[i % names.length] as string })),
        })),
    ),
  },
);

describe("layoff matching properties", () => {
  // Feature: census-mcp, Property 4: Layoff matching equals the exact-name model
  // **Validates: Requirements 4.5, 4.6, 4.7, 4.8, 4.9**
  it("Property 4: Layoff matching equals the exact-name model", () => {
    fc.assert(
      fc.property(arbScenario, (scenario) => {
        const { company, notices } = scenario;
        const actual = matchCompany(company, buildNoticeIndex(notices));

        expect(actual).toStrictEqual(modelMatch(company, notices));

        // No returned pair has differing normalized names, and each carries the original name.
        for (const m of actual) {
          expect(normalizeCompanyName(m.notice.employer)).toBe(m.normalizedName);
          expect(normalizeCompanyName(company)).toBe(m.normalizedName);
          expect(m.employerName).toBe(m.notice.employer);
        }

        // Generator-side labels, independent of the model.
        if (scenario.kind === "variant") {
          // Case, punctuation and WEIGHTS.companySuffixes changes never split a match.
          expect(actual).toHaveLength(UNMATCHABLE_BASES.has(scenario.base) ? 0 : notices.length);
        } else if (scenario.kind === "nearMiss") {
          // "Acme" never matches "Acme Labs", "Acme Technologies" or "Acme Labs Group".
          expect(actual).toEqual([]);
        }
      }),
      { numRuns: 300 },
    );
  });
});

// ---------------------------------------------------------------------------------------------
// Property 5: the WARN guards, written independently of warn.ts.
// ---------------------------------------------------------------------------------------------

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function guardCompany(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function guardHttps(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  return URL.canParse(value) && new URL(value).protocol === "https:" ? value : undefined;
}

/** UTC midnight of a real `YYYY-MM-DD` calendar date. */
function guardNoticeDate(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (m === null) return undefined;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(0);
  date.setUTCFullYear(y, mo - 1, d);
  const ok = date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
  return ok ? date.getTime() : undefined;
}

/**
 * The retrieval-time guard. Strict ISO parsing is Property 7's subject, so `parseIsoTimestamp` is
 * the oracle here; the zoneless and date-only forms the generator emits must still fail it.
 */
function guardRetrievedAt(value: unknown): number | undefined {
  return parseIsoTimestamp(value);
}

/** Expected output for one record, or `undefined` when it must be dropped. */
function modelNotice(raw: unknown, fallbackRetrievedAt: number | undefined): LayoffNotice | undefined {
  if (!isPlainObject(raw)) return undefined;
  const employer = guardCompany(raw.company);
  const noticeDate = guardNoticeDate(raw.noticeDate);
  const sourceUrl = guardHttps(raw.sourceUrl);
  const retrievedAt = guardRetrievedAt(raw.retrievedAt) ?? fallbackRetrievedAt;
  if (employer === undefined || noticeDate === undefined || sourceUrl === undefined || retrievedAt === undefined) {
    return undefined;
  }
  const notice: LayoffNotice = { employer, noticeDate, sourceUrl, retrievedAt };
  if (typeof raw.city === "string" && raw.city.trim() !== "") notice.location = raw.city;
  if (typeof raw.employees === "number" && Number.isSafeInteger(raw.employees) && raw.employees >= 0) {
    notice.affectedCount = raw.employees;
  }
  if (typeof raw.state === "string" && /^[A-Z]{2}$/.test(raw.state)) notice.state = raw.state;
  return notice;
}

/** WARN inputs: arbitrary file contents, round-trippable notice sets, and wrong shapes. */
const arbWarnInput: fc.Arbitrary<unknown> = fc.oneof(
  { weight: 6, arbitrary: arbWarnJson },
  {
    weight: 2,
    arbitrary: arbNoticeSet({ maxLength: 10 }).map((notices) => ({
      meta: { retrievedAt: "2026-12-03T18:18:08Z" },
      notices: notices.map(warnRecordOf),
    })),
  },
  {
    weight: 1,
    arbitrary: fc.oneof(
      fc.constantFrom(null, undefined, "notices", 3, [], [{ company: "Acme" }], { meta: {} }),
      fc.record({ notices: fc.constantFrom(null, "x", 4, { 0: "a" }) }),
    ),
  },
);

describe("WARN conversion properties", () => {
  // Feature: census-mcp, Property 5: WARN conversion keeps only citable notices
  // **Validates: Requirements 4.1, 4.2, 4.3, 4.4**
  it("Property 5: WARN conversion keeps only citable notices", () => {
    fc.assert(
      fc.property(arbWarnInput, (input) => {
        let read!: ReturnType<typeof toLayoffNotices>;
        expect(() => {
          read = toLayoffNotices(input);
        }).not.toThrow();

        if (!isPlainObject(input) || !Array.isArray(input.notices)) {
          // 4.4: wrong shape → unavailable, empty.
          expect(read).toStrictEqual({ notices: [], dropped: 0, states: [], available: false });
          return;
        }
        const records: readonly unknown[] = input.notices;
        expect(read.available).toBe(true);
        // 4.2: every record is either kept or counted.
        expect(read.notices.length + read.dropped).toBe(records.length);

        const meta = isPlainObject(input.meta) ? input.meta : undefined;
        const fallback = guardRetrievedAt(meta?.retrievedAt);
        const expected = records
          .map((r) => modelNotice(r, fallback))
          .filter((n): n is LayoffNotice => n !== undefined);
        // 4.1, 4.3: field mapping, and failing optionals absent (toStrictEqual rejects
        // `undefined`-valued keys).
        expect(read.notices).toStrictEqual(expected);

        for (const n of read.notices) {
          expect(n.employer.trim()).not.toBe("");
          expect(new URL(n.sourceUrl).protocol).toBe("https:");
          expect(Number.isInteger(n.noticeDate)).toBe(true);
          expect(n.noticeDate % DAY).toBe(0);
          expect(Number.isFinite(n.retrievedAt)).toBe(true);
          for (const key of ["location", "affectedCount", "state"] as const) {
            if (key in n) expect(n[key]).not.toBeNull();
            if (key in n) expect(n[key]).not.toBeUndefined();
          }
        }
      }),
      { numRuns: 300 },
    );
  });

});

// ---------------------------------------------------------------------------------------------
// Property 20: layoffsStillPosting, modelled from the board set without the notice index.
// ---------------------------------------------------------------------------------------------

const CALIBRATION = calibrateEvergreen(WEIGHTS);

/** The Layoff_Window predicate of Requirement 19.3, written out: 180 Days, both ends inclusive. */
function modelInWindow(noticeDate: number, now: number): boolean {
  if (!Number.isFinite(noticeDate) || !Number.isFinite(now)) return false;
  return now - 180 * DAY <= noticeDate && noticeDate <= now;
}

/** The expected `layoffsStillPosting` of a board set (Requirements 10.1, 10.2). */
function modelLayoffs({ now, entries, notices }: BoardSet): LayoffBoardEntry[] {
  const sorted = [...entries].sort(
    (a, b) =>
      PROVIDERS.indexOf(a.census.provider) - PROVIDERS.indexOf(b.census.provider) ||
      compareCodeUnits(a.census.token, b.census.token),
  );
  const out: LayoffBoardEntry[] = [];
  for (const { census, board } of sorted) {
    const postings = board.postings.filter((p) => p.isListed !== false).length;
    const inWindow = modelMatch(census.company, notices).filter((m) => modelInWindow(m.notice.noticeDate, now));
    if (postings === 0 || inWindow.length === 0) continue;
    out.push({
      provider: census.provider,
      board: census.token,
      companyName: census.company.trim(),
      postings,
      notices: inWindow.map(({ notice: n, employerName, normalizedName }) => ({
        employerName,
        normalizedName,
        ...(n.state === undefined ? {} : { state: n.state }),
        noticeDate: ymd(n.noticeDate),
        ...(n.affectedCount === undefined ? {} : { affectedCount: n.affectedCount }),
        sourceUrl: n.sourceUrl,
        retrievedAt: n.retrievedAt,
      })),
    });
  }
  return out;
}

/** `layoffsStillPosting` through the real pipeline: index → match → boardReport → summary → accumulator. */
function actualLayoffs({ now, entries, notices }: BoardSet): LayoffBoardEntry[] {
  const index = buildNoticeIndex(notices);
  const acc = createAccumulator(now);
  for (const { census, board } of entries) {
    const report = boardReport(board, {}, now, WEIGHTS);
    const matched = matchCompany(census.company, index);
    acc.add(summarizeBoard({ census, board, report, matched, now, calibration: CALIBRATION }).summary);
  }
  return acc.result().layoffsStillPosting;
}

/** A Census_Now and a probe date: edges, non-finite values, and a non-finite `now`. */
const arbProbe: fc.Arbitrary<[number, number]> = fc.oneof(
  { weight: 9, arbitrary: arbNow.chain((now) => arbWindowProbe(now).map((d): [number, number] => [d, now])) },
  {
    weight: 1,
    arbitrary: fc.tuple(arbNow, fc.constantFrom(NaN, Infinity, -Infinity)).map(([d, now]): [number, number] => [d, now]),
  },
);

describe("layoffsStillPosting properties", () => {
  // Feature: census-mcp, Property 20: layoffsStillPosting lists exactly the in-window matches
  // **Validates: Requirements 10.1, 10.2, 19.3**
  it("Property 20: layoffsStillPosting lists exactly the in-window matches", () => {
    let nonEmpty = 0;
    fc.assert(
      fc.property(arbBoardSet(), (set) => {
        const actual = actualLayoffs(set);
        if (actual.length > 0) nonEmpty += 1;
        // toStrictEqual: same boards, same order, same notices, no own `undefined` optionals.
        expect(actual).toStrictEqual(modelLayoffs(set));
        for (const entry of actual) {
          expect(entry.postings).toBeGreaterThan(0);
          expect(entry.notices.length).toBeGreaterThan(0);
        }
      }),
      { numRuns: 200 },
    );
    // The generator must reach the interesting case, or the comparison above proves little.
    expect(nonEmpty).toBeGreaterThan(0);

    fc.assert(
      fc.property(arbProbe, ([noticeDate, now]) => {
        expect(inLayoffWindow(noticeDate, now)).toBe(modelInWindow(noticeDate, now));
      }),
      { numRuns: 500 },
    );
  });
});
