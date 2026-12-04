// Property tests for the census CSV printer and parser (census-mcp design.md, "Correctness
// Properties"). Inputs come from ./arbitraries.ts; only file-local helpers live here.

import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { WEIGHTS, boardReport, type Posting } from "@apparition/core";
import { postingCsvRow } from "../src/pure/board-summary.js";
import { parseCsv, printCsv } from "../src/pure/csv.js";
import { DAY, arbBoard, arbCsvField, arbCsvRows, arbNow } from "./arbitraries.js";

/** The largest |Epoch_Ms| a Date can hold; a firstPublishedAt beyond it is treated as unknown. */
const MAX_DATE_MS = 8.64e15;

/**
 * Replacement firstPublishedAt values the shared generator never draws: fractional ms (truncated
 * by the ISO form), the Date range edges, values past them, and non-finite numbers.
 */
const arbOddFirstPublished: fc.Arbitrary<number> = fc.oneof(
  fc.double({ min: 0, max: Date.UTC(2030, 0, 1), noNaN: true }),
  fc.constantFrom(MAX_DATE_MS, -MAX_DATE_MS, MAX_DATE_MS + 1, -MAX_DATE_MS - 1, 1e300, NaN, Infinity, -Infinity, 0.5, -0.5),
);

/** The formula guard written independently of csv.ts: a leading ' before = + - @. */
function guard(field: string): string {
  return /^[=+\-@]/.test(field) ? `'${field}` : field;
}

/** The printed text of one field on its own (printCsv of a one-field row, minus the LF). */
function printedField(field: string): string {
  return printCsv([[field]]).slice(0, -1);
}

describe("csv properties", () => {
  // Feature: census-mcp, Property 8: CSV round trip with the formula guard
  it("Property 8: CSV round trip with the formula guard", () => {
    /** Validates: Requirements 1.1, 11.5, 11.6, 11.7 */
    fc.assert(
      fc.property(arbCsvRows, (rows) => {
        const text = printCsv(rows);
        const parsed = parseCsv(text);
        expect(parsed).toEqual({ ok: true, rows: rows.map((row) => row.map(guard)) });

        // Every row is printed as its fields' printed forms joined by commas, one LF per row.
        expect(text).toBe(rows.map((row) => row.map(printedField).join(",") + "\n").join(""));
      }),
      { numRuns: 200 },
    );

    fc.assert(
      fc.property(arbCsvField, (field) => {
        const printed = printedField(field);
        if (printed.startsWith('"')) {
          // Quoted: the whole field is wrapped and inner quotes are doubled.
          expect(printed).toBe(`"${guard(field).replaceAll('"', '""')}"`);
        } else {
          // Unquoted: no comma, double quote, CR or LF, and it is exactly the guarded text.
          expect(printed).not.toMatch(/[,"\r\n]/);
          expect(printed).toBe(guard(field));
        }
      }),
      { numRuns: 200 },
    );
  });

  // Feature: census-mcp, Property 9: An unterminated quoted field is reported, never thrown
  it("Property 9: An unterminated quoted field is reported, never thrown", () => {
    /** Validates: Requirements 11.8 */
    fc.assert(
      fc.property(arbCsvRows, fc.nat(), fc.nat(), (rows, fieldPick, cutPick) => {
        const { text, quoted } = layout(rows);
        fc.pre(quoted.length > 0);
        const field = quoted[fieldPick % quoted.length];
        if (field === undefined) throw new Error("unreachable: quoted is non-empty");
        const { start, end } = field;
        const cuts = cutPoints(text, start, end);
        // Never empty: p = end always qualifies, since printed inner quotes come in pairs.
        const cut = cuts[cutPick % cuts.length];
        if (cut === undefined) throw new Error("no cut point inside a quoted field");
        const expectedLine = 1 + (text.slice(0, start).match(/\r\n|\r|\n/g)?.length ?? 0);

        const parsed = parseCsv(text.slice(0, cut));
        expect(parsed.ok).toBe(false);
        if (!parsed.ok) expect(parsed.line).toBe(expectedLine);
      }),
      { numRuns: 300 },
    );

    const csvish = fc.string({ unit: fc.constantFrom("a", ",", '"', "\r", "\n", " "), maxLength: 40 });
    fc.assert(
      fc.property(fc.oneof(csvish, fc.string({ unit: "grapheme" }), fc.string({ unit: "binary" })), (text) => {
        let result: ReturnType<typeof parseCsv> | undefined;
        expect(() => {
          result = parseCsv(text);
        }).not.toThrow();
        expect(result).toBeDefined();
        if (result && !result.ok) {
          expect(Number.isInteger(result.line)).toBe(true);
          expect(result.line).toBeGreaterThanOrEqual(1);
        }
      }),
      { numRuns: 300 },
    );
  });

  // Feature: census-mcp, Property 21: Postings CSV rows have the stated formats
  it("Property 21: Postings CSV rows have the stated formats", () => {
    /** Validates: Requirements 11.2, 11.3, 11.4 */
    const BANDS = ["alive", "restless", "haunted", "likely-ghost"];
    fc.assert(
      fc.property(
        arbNow.chain((now) =>
          fc.tuple(
            fc.constant(now),
            arbBoard({ now, minPostings: 1, maxPostings: 12 }),
            fc.array(fc.option(arbOddFirstPublished, { nil: undefined, freq: 4 }), { maxLength: 12 }),
          ),
        ),
        ([now, board, odd]) => {
          const report = boardReport(board, {}, now, WEIGHTS);
          const counted = board.postings.filter((p) => p.isListed !== false);
          expect(report.verdicts).toHaveLength(counted.length);
          counted.forEach((original, i) => {
            const verdict = report.verdicts[i];
            if (verdict === undefined) throw new Error("missing verdict");
            // Sometimes swap in an odd firstPublishedAt; the score fields still come from the Verdict.
            const replacement = odd[i];
            const posting: Posting = replacement === undefined ? original : { ...original, firstPublishedAt: replacement };
            const row = postingCsvRow(posting, verdict, now);

            expect(row).toHaveLength(10);
            const [provider, boardToken, id, title, location, firstPublished, ageDays, scoreText, band, signalIds] = row;
            expect([provider, boardToken, id, title]).toEqual([posting.provider, posting.board, posting.id, posting.title]);

            // first_published: empty iff unknown, else a Z timestamp of the truncated ms.
            const t = posting.firstPublishedAt;
            const knownTime = typeof t === "number" && Number.isFinite(t) && Math.abs(t) <= MAX_DATE_MS;
            if (!knownTime) {
              expect(firstPublished).toBeUndefined();
            } else {
              expect(firstPublished).toMatch(/Z$/);
              expect(Date.parse(firstPublished ?? "")).toBe(Math.trunc(t) + 0);
            }

            // age_days: empty iff the Posting_Age is unknown, else floor of it.
            const knownAge = typeof t === "number" && Number.isFinite(t) && t <= now;
            if (!knownAge) {
              expect(ageDays).toBeUndefined();
            } else {
              expect(ageDays).toBe(String(Math.floor((now - t) / DAY)));
            }

            expect(location).toBe(posting.locations.join("; "));
            expect(scoreText).toBe(String(verdict.score));
            expect(BANDS).toContain(band);
            expect(band).toBe(verdict.band);

            // signal_ids: the nonzero Signal_Results, in the Verdict's Signal_Order.
            const order = verdict.signals.map((s) => s.id);
            const ids = signalIds === "" || signalIds === undefined ? [] : signalIds.split(";");
            expect(ids).toEqual(verdict.signals.filter((s) => s.points !== 0).map((s) => s.id));
            const positions = ids.map((sid) => order.indexOf(sid));
            expect(positions).toEqual([...positions].sort((a, b) => a - b));
          });
        },
      ),
      { numRuns: 200 },
    );
  });
});

/** Printed text of `rows` plus the [start, end] offsets of each quoted field's quotes. */
function layout(rows: readonly (readonly string[])[]): { text: string; quoted: { start: number; end: number }[] } {
  let text = "";
  const quoted: { start: number; end: number }[] = [];
  for (const row of rows) {
    row.forEach((field, i) => {
      if (i > 0) text += ",";
      const printed = printedField(field);
      if (printed.startsWith('"')) quoted.push({ start: text.length, end: text.length + printed.length - 1 });
      text += printed;
    });
    text += "\n";
  }
  return { text, quoted };
}

/**
 * Cut offsets strictly inside a quoted field (after the opening quote, up to and including the
 * closing quote's offset, so the closing quote is always cut off). A cut between the two quotes
 * of a doubled `""` is skipped: the kept `"` would legitimately close the field.
 */
function cutPoints(text: string, start: number, end: number): number[] {
  const cuts: number[] = [];
  for (let p = start + 1; p <= end; p++) {
    const inner = text.slice(start + 1, p);
    if ((inner.match(/"/g)?.length ?? 0) % 2 === 0) cuts.push(p);
  }
  return cuts;
}
