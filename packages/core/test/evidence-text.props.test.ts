// Property test for the evidence-text builders and readers (verdict-specifics design.md,
// Property 3: Evidence round trip).

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  aliveFreshText,
  ageText,
  type CalendarDate,
  clonesText,
  evergreenText,
  layoffText,
  readAge,
  readAlive,
  readClones,
  readEvergreenPhrase,
  readLayoff,
  readOntarioMarker,
  readRefreshed,
  readRepostCapture,
  readRepostSpan,
  refreshedText,
  repostCaptureText,
  repostSpanText,
} from "../src/evidence-text.js";
import { WEIGHTS } from "../src/weights.js";

const DAY = 86_400_000;
const YEAR_0 = -62_167_219_200_000; // 0000-01-01T00:00:00Z
const YEAR_9999_END = Date.UTC(9999, 11, 31);

/** A whole number of any size, as the Signals print it. */
const whole = fc.oneof(fc.nat().map(String), fc.bigInt({ min: 0n, max: 10n ** 30n }).map((n) => n.toString()));
/** A calendar date in 0000–9999 and its UTC_Date string. */
const date = fc.integer({ min: YEAR_0 / DAY, max: YEAR_9999_END / DAY }).map((days) => {
  const d = new Date(days * DAY);
  const value: CalendarDate = { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
  return { value, text: d.toISOString().slice(0, 10) };
});

/** Strings that look like templates, with adversarial fillers, plus arbitrary strings and non-strings. */
const filler = fc.oneof(fc.string({ maxLength: 12 }), fc.constantFrom("scam", "fake", "+275760-09-13", "2025-02-30", "01", "-3", "1e21", "CA", "ca"));
const anyText: fc.Arbitrary<unknown> = fc.oneof(
  fc.string(),
  fc.tuple(filler, filler).map(([a, b]) => ageText(a, b)),
  fc.tuple(filler, filler).map(([a, b]) => refreshedText(a, b)),
  filler.map((a) => clonesText(a, "content")),
  filler.map(evergreenText),
  fc.tuple(filler, filler).map(([a, b]) => repostCaptureText(a, b)),
  fc.tuple(filler, filler, filler).map(([a, b, c]) => repostSpanText(a, b, c)),
  fc.tuple(filler, filler, filler).map(([a, b, c]) => layoffText(a, b, c)),
  fc.tuple(filler, filler).map(([a, b]) => aliveFreshText(a, b)),
  fc.anything(),
);

const WHOLE_RE = /^(0|[1-9][0-9]*)$/;
function isCalendarDate(v: unknown): boolean {
  if (typeof v !== "object" || v === null) return false;
  const { y, m, d } = v as CalendarDate;
  if (![y, m, d].every(Number.isInteger) || y < 0 || y > 9999 || m < 1 || m > 12 || d < 1) return false;
  const probe = new Date(0);
  probe.setUTCFullYear(y, m - 1, d);
  return probe.getUTCDate() === d && probe.getUTCMonth() === m - 1;
}

/** Every leaf a reader returned is a closed-kind value. */
function closedKinds(value: unknown, allowed: readonly string[]): boolean {
  if (value === undefined) return true;
  if (typeof value === "string") return WHOLE_RE.test(value) || allowed.includes(value);
  if (isCalendarDate(value)) return true;
  if (typeof value === "object" && value !== null) {
    return Object.values(value).every((v) => closedKinds(v, allowed));
  }
  return false;
}

describe("evidence-text", () => {
  // Feature: verdict-specifics, Property 3: Evidence round trip - every reader inverts its builder, and on any input readers return only closed-kind values without throwing.
  it("Property 3: Evidence round trip - readers invert builders", () => {
    fc.assert(
      fc.property(whole, whole, date, date, fc.constantFrom<"requisition" | "content">("requisition", "content"), (n, k, d1, d2, kind) => {
        expect(readAge(ageText(n))).toEqual({ days: n });
        expect(readAge(ageText(n, d1.text))).toEqual({ days: n, date: d1.value });
        expect(readRefreshed(refreshedText(d1.text, d2.text))).toEqual({ updated: d1.value, published: d2.value });
        expect(readClones(clonesText(n, kind))).toEqual({ count: n, kind });
        expect(readRepostCapture(repostCaptureText(d1.text, n))).toEqual({ count: n, date: d1.value });
        expect(readRepostSpan(repostSpanText(d1.text, d2.text, n))).toEqual({ days: n, start: d1.value, end: d2.value });
        expect(readLayoff(layoffText(d1.text), WEIGHTS.ontario.usStateCodes)).toEqual({ date: d1.value });
        expect(readLayoff(layoffText(d1.text, k), WEIGHTS.ontario.usStateCodes)).toEqual({ date: d1.value, count: k });
        expect(readAlive(aliveFreshText(n, k))).toEqual({ kind: "fresh", days: n });
      }),
      { numRuns: 300 },
    );
    fc.assert(
      fc.property(fc.constantFrom(...WEIGHTS.evergreen.phrases), fc.constantFrom(...WEIGHTS.ontario.usStateCodes), date, (phrase, state, d) => {
        expect(readEvergreenPhrase(evergreenText(phrase), WEIGHTS.evergreen.phrases)).toBe(phrase);
        const read = readLayoff(layoffText(d.text, undefined, state), WEIGHTS.ontario.usStateCodes);
        expect(read).toEqual({ state, date: d.value });
        expect(WEIGHTS.ontario.usStateCodes.includes(read?.state ?? "")).toBe(true);
      }),
      { numRuns: 200 },
    );
  });

  it("Property 3: Evidence round trip - readers return only closed-kind values and never throw", () => {
    const allowed = [...WEIGHTS.evergreen.phrases, ...WEIGHTS.ontario.usStateCodes, ...WEIGHTS.ontario.markersOntario, "requisition", "content", "fresh", "vacancy", "pay"];
    fc.assert(
      fc.property(anyText, (text) => {
        const results: unknown[] = [];
        expect(() => {
          results.push(
            readAge(text), readRefreshed(text), readClones(text), readRepostCapture(text), readRepostSpan(text),
            readAlive(text), readLayoff(text, WEIGHTS.ontario.usStateCodes),
            readEvergreenPhrase(text, WEIGHTS.evergreen.phrases), readOntarioMarker(text, WEIGHTS.ontario.markersOntario),
          );
        }).not.toThrow();
        for (const r of results) expect(closedKinds(r, allowed)).toBe(true);
        const phrase = readEvergreenPhrase(text, WEIGHTS.evergreen.phrases);
        if (phrase !== undefined) expect(WEIGHTS.evergreen.phrases.includes(phrase)).toBe(true);
        const marker = readOntarioMarker(text, WEIGHTS.ontario.markersOntario);
        if (marker !== undefined) expect(WEIGHTS.ontario.markersOntario.includes(marker)).toBe(true);
      }),
      { numRuns: 1000 },
    );
  });
});
