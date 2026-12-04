// Bugfix spec verdict-specifics (.kiro/specs/verdict-specifics/): exploration, fix-check and
// preservation properties.
//
// Property 1 (Bug Condition) was written first and run on the UNFIXED code, where all four
// cases failed (2026-12-05, `npx vitest --run packages/core/test/verdict-specifics.props.test.ts`):
//
// 1. Age prose (seed -740268468, shrunk 44 times): a greenhouse posting, location "Toronto, ON",
//    description " talent community", firstPublishedAt 1701290057142 (2023-11-29T20:34:17Z),
//    now 1704067200000 (2024-01-01Z). The age evidence said "open for 32 days" but no prose line
//    contained "open for 32 days"; the prose said "…has been open for a long time, adding N points."
// 2. Brief example (2024-11-12 → 2026-11-24): prose was "The board's records show this posting
//    has been open for a long time, adding 40 points." with no "742 days" and no date.
// 3. Ontario: ontarioSignal gave "Hamilton, NZ" 10 points and the missing-disclosure evidence
//    (quote "Hamilton, NZ") instead of 0 points and no evidence.
// 4. Age evidence (seed -433716775, counterexample [0, 33]): firstPublishedAt 0 (1970-01-01),
//    33 days open; text was "This posting has been open for 33 days since it was first
//    published." with no "first published on 1970-01-01".

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { describeVerdict } from "../src/describe.js";
import { score } from "../src/score.js";
import { ontarioSignal } from "../src/signals/ontario.js";
import { ageSignal } from "../src/signals/age.js";
import { layoffsSignal } from "../src/signals/layoffs.js";
import { phraseMatch } from "../src/text.js";
import type { Posting } from "../src/types.js";
import { WEIGHTS, type WeightsConfig } from "../src/weights.js";
import { arbitraryScoringInput, arbitraryVerdict, DAY } from "./arbitraries.js";
import { describeVerdictOriginal } from "./verdict-specifics/describe-original.js";
import { decodeSnapshot, encodeSnapshot, summarize, type SnapshotEntry } from "./verdict-specifics/snapshot.js";
import { makeBoard, makePosting, NO_EXTERNAL, NOW } from "./signals/helpers.js";

/** Reads the whole number of days from an `age` evidence text. */
const AGE_DAYS_RE = /open for (0|[1-9][0-9]*) days/;

/** A Posting that meets every Ontario condition except, possibly, its location. */
function ontarioPostingAt(location: string): Posting {
  return makePosting({ locations: [location], descriptionText: "Build and run our services." });
}

describe("verdict-specifics", () => {
  // Feature: verdict-specifics, Property 1: Bug Condition - for any scored Verdict whose `age` signal has nonzero points, the prose states the integer number of days open, taken from the evidence.
  it("Property 1: Bug Condition - age prose states the days open", () => {
    fc.assert(
      fc.property(arbitraryScoringInput({ biased: true }), (input) => {
        const verdict = score(input.posting, input.board, input.external, input.now);
        const age = verdict.signals.find((s) => s.id === "age");
        fc.pre(age !== undefined && age.points !== 0);
        const text = age?.evidence[0]?.text ?? "";
        const m = AGE_DAYS_RE.exec(text);
        expect(m).not.toBeNull();
        const n = m?.[1] ?? "";
        const first = input.posting.firstPublishedAt as number;
        const expected = Math.floor(Math.max(0, (input.now - first) / DAY));
        if (Number.isSafeInteger(expected)) expect(n).toBe(String(expected));
        const prose = describeVerdict(verdict).prose;
        expect(prose.some((line) => line.includes(`open for ${n} days`))).toBe(true);
      }),
      { numRuns: 200 },
    );
  });

  // Feature: verdict-specifics, Property 1: Bug Condition - brief example (742 days, first published 12 Nov 2024).
  it("Property 1: Bug Condition - brief example states 742 days and 12 Nov 2024", () => {
    const now = Date.UTC(2026, 10, 24);
    const posting = makePosting({ firstPublishedAt: Date.UTC(2024, 10, 12) });
    const verdict = score(posting, makeBoard([posting]), NO_EXTERNAL, now);
    const prose = describeVerdict(verdict).prose;
    expect(prose.join(" ")).toContain("open for 742 days (first published 12 Nov 2024)");
  });

  // Feature: verdict-specifics, Property 1: Bug Condition - NZ and Waikato locations are not Ontario_Locations.
  it("Property 1: Bug Condition - NZ and Waikato locations get no Ontario points", () => {
    for (const location of ["Hamilton, NZ", "Hamilton, Waikato", "hamilton, nz"]) {
      const result = ontarioSignal(ontarioPostingAt(location), makeBoard(), NO_EXTERNAL, NOW, WEIGHTS);
      expect({ location, points: result.points, evidence: result.evidence }).toEqual({ location, points: 0, evidence: [] });
    }
    fc.assert(
      fc.property(
        fc.constantFrom(...WEIGHTS.ontario.markersOntario),
        fc.constantFrom("NZ", "nz", "Waikato", "WAIKATO"),
        fc.integer({ min: Date.UTC(2026, 0, 1), max: Date.UTC(2030, 0, 1) }),
        (marker, variant, now) => {
          const result = ontarioSignal(ontarioPostingAt(`${marker}, ${variant}`), makeBoard(), NO_EXTERNAL, now, WEIGHTS);
          expect(result.points).toBe(0);
          expect(result.evidence).toEqual([]);
        },
      ),
      { numRuns: 200 },
    );
  });

  // Feature: verdict-specifics, Property 1: Bug Condition - the `age` evidence states the first-published UTC date.
  it("Property 1: Bug Condition - age evidence states the first-published date", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -62_167_219_200_000, max: Date.UTC(9999, 11, 31) }), // 0000-01-01 to 9999-12-31
        fc.integer({ min: 30, max: 5000 }),
        (firstPublishedAt, ageDays) => {
          const now = firstPublishedAt + ageDays * DAY;
          const result = ageSignal(makePosting({ firstPublishedAt }), makeBoard(), NO_EXTERNAL, now, WEIGHTS);
          fc.pre(result.points !== 0);
          const date = new Date(firstPublishedAt).toISOString().slice(0, 10);
          expect(result.evidence[0]?.text).toContain(`first published on ${date}`);
        },
      ),
      { numRuns: 200 },
    );
  });
});

/** Digit runs as numbers, so "01" in a UTC_Date and "1" in a Display_Date compare equal. */
function numbersIn(text: string): string[] {
  return (text.match(/[0-9]+/g) ?? []).map((d) => String(Number(d)));
}

/** Ids whose scorer-produced evidence is always readable, so their sentence must be measured. */
const ALWAYS_MEASURED = new Set(["age", "clones", "evergreen", "ontario", "alive"]);

describe("verdict-specifics fix check", () => {
  // Feature: verdict-specifics, Property 1: Bug Condition - fix check: every number in a signal sentence comes from that signal's evidence (or is its point value), and scored verdicts get measured sentences.
  it("Property 1: Bug Condition - signal sentences state only numbers from their evidence", () => {
    const verdicts = fc.oneof(
      arbitraryScoringInput({ biased: true }).map((i) => ({ scored: true, verdict: score(i.posting, i.board, i.external, i.now) })),
      arbitraryVerdict().map((verdict) => ({ scored: false, verdict })),
    );
    fc.assert(
      fc.property(verdicts, ({ scored, verdict }) => {
        const prose = describeVerdict(verdict).prose;
        const original = describeVerdictOriginal(verdict).prose;
        const nonzero = verdict.signals.filter((sig) => typeof sig.points === "number" && !Number.isNaN(sig.points) && sig.points !== 0);
        nonzero.forEach((signal, i) => {
          const sentence = prose[1 + i] ?? "";
          const allowed = new Set([
            ...numbersIn(String(Math.abs(signal.points))),
            ...signal.evidence.flatMap((e) => (typeof e.text === "string" ? numbersIn(e.text) : [])),
          ]);
          for (const n of numbersIn(sentence)) expect(allowed.has(n), `${n} in "${sentence}"`).toBe(true);
          if (scored && ALWAYS_MEASURED.has(signal.id)) expect(sentence).not.toBe(original[1 + i]);
        });
      }),
      { numRuns: 400 },
    );
  });

  // Feature: verdict-specifics, Property 1: Bug Condition - the `layoffs` evidence states a valid state code, and only a valid one.
  it("Property 1: Bug Condition - layoffs evidence states a valid state code", () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.constantFrom(...WEIGHTS.ontario.usStateCodes), fc.constantFrom("ZZ", "ca", "fraud", "")),
        fc.integer({ min: 0, max: 180 }),
        (state, daysAgo) => {
          const notice = { employer: "Acme", noticeDate: NOW - daysAgo * DAY, sourceUrl: "https://edd.ca.gov/warn.xlsx", retrievedAt: NOW, state };
          const result = layoffsSignal(makePosting(), makeBoard(), { layoffs: [notice] }, NOW, WEIGHTS);
          const text = result.evidence[0]?.text ?? "";
          const valid = WEIGHTS.ontario.usStateCodes.includes(state);
          expect(text.startsWith(valid ? `A WARN layoff notice from ${state} dated ` : "A WARN layoff notice dated ")).toBe(true);
        },
      ),
      { numRuns: 200 },
    );
  });
});

// ---------------------------------------------------------------------------------------------
// Property 2: Preservation (written and passing on the UNFIXED code before the fix)
// ---------------------------------------------------------------------------------------------

/** WEIGHTS with the non-Ontario marker list as it was before the fix (bugfix.md 3.8). */
const ORIGINAL_ONTARIO_CONFIG: WeightsConfig = {
  ...WEIGHTS,
  ontario: {
    ...WEIGHTS.ontario,
    markersNonOntario: [
      "California", "USA", "U.S.", "US", "United States", "New Zealand",
      "Bermuda", "United Kingdom", "UK", "England", "Belgium",
    ],
  },
};

/** Whether a location string holds an NZ or Waikato Phrase_Match (bug condition C₃). */
function hasNzMarker(location: string): boolean {
  return phraseMatch(location, "NZ") !== null || phraseMatch(location, "Waikato") !== null;
}

const SNAPSHOT_PATH = fileURLToPath(new URL("./fixtures/verdict-specifics/preservation-snapshot.json", import.meta.url));
/** Fixed seeds and run counts; only used when recording (VS_RECORD_SNAPSHOT=1). */
const SNAPSHOT_RUNS: readonly { seed: number; numRuns: number; biased: boolean }[] = [
  { seed: 20261204, numRuns: 160, biased: true },
  { seed: 4122026, numRuns: 80, biased: false },
];

/** Evidence-text starts of every Apparition template, before and after the fix. */
const TEMPLATE_STARTS: readonly string[] = [
  "This posting has been open for ",
  "The board lists an update on ",
  "This posting is one of ",
  "The posting uses the phrase ",
  "Missing disclosure required since",
  "The Internet Archive captured this title on ",
  "Internet Archive records show this posting listed from ",
  "A WARN layoff notice ",
  "The posting states that it is for an existing vacancy.",
  "The posting lists a pay range.",
];

/**
 * Conservative test for "some reader might return a value" on one signal: any evidence text
 * that starts like a template, or, for `ontario`, any quote holding an Ontario marker.
 */
function mayHaveMeasuredValue(signal: unknown): boolean {
  if (typeof signal !== "object" || signal === null) return false;
  const s = signal as { id?: unknown; evidence?: unknown };
  if (!Array.isArray(s.evidence)) return false;
  return s.evidence.some((item: unknown) => {
    if (typeof item !== "object" || item === null) return false;
    const { text, quote } = item as { text?: unknown; quote?: unknown };
    if (typeof text === "string" && TEMPLATE_STARTS.some((t) => text.startsWith(t))) return true;
    return s.id === "ontario" && typeof quote === "string" &&
      WEIGHTS.ontario.markersOntario.some((m) => phraseMatch(quote, m) !== null);
  });
}

/** The point phrase at the end of a signal sentence, or the whole sentence for generic ones. */
function pointPhrase(sentence: string): string {
  const m = /(, adding [^,]*|, lowering the score by [^,]*|, with a point value that could not be read)\.$/.exec(sentence);
  return m?.[1] ?? sentence;
}

describe("verdict-specifics preservation", () => {
  it("Property 2: Preservation - signal numbers and evidence metadata match the unfixed-code snapshot", () => {
    if (process.env.VS_RECORD_SNAPSHOT === "1") {
      const entries: SnapshotEntry[] = [];
      for (const run of SNAPSHOT_RUNS) {
        for (const input of fc.sample(arbitraryScoringInput({ biased: run.biased }), { seed: run.seed, numRuns: run.numRuns })) {
          if (input.posting.locations.some(hasNzMarker)) continue;
          entries.push({ input, expected: summarize(score(input.posting, input.board, input.external, input.now)) });
        }
      }
      writeFileSync(SNAPSHOT_PATH, encodeSnapshot(entries));
    }
    const entries = decodeSnapshot(readFileSync(SNAPSHOT_PATH, "utf8"));
    expect(entries.length).toBeGreaterThan(200);
    // Not vacuous: the snapshot holds nonzero points for every signal id.
    const fired = new Set(entries.flatMap((e) => e.expected.signals.filter((s) => s.points !== 0).map((s) => s.id)));
    expect([...fired].sort()).toEqual(["age", "alive", "clones", "evergreen", "layoffs", "ontario", "refreshed", "reposted"]);
    for (const { input, expected } of entries) {
      expect(summarize(score(input.posting, input.board, input.external, input.now))).toEqual(expected);
    }
  });

  it("Property 2: Preservation - Ontario classification is unchanged for locations without NZ or Waikato", () => {
    const fixed: readonly [string, number][] = [
      ["Hamilton, ON", 10], ["Hamilton", 10], ["Toronto, ON", 10], ["Ottawa", 10],
      ["Hamilton, New Zealand", 0], ["Hamilton, Bermuda", 0], ["London", 0], ["London, UK", 0],
      ["Ontario, CA", 0], ["Waterloo, IA", 0],
    ];
    for (const [location, points] of fixed) {
      expect({ location, points: ontarioSignal(ontarioPostingAt(location), makeBoard(), NO_EXTERNAL, NOW, WEIGHTS).points })
        .toEqual({ location, points });
    }
    const token = fc.oneof(
      fc.constantFrom(...WEIGHTS.ontario.markersOntario),
      fc.constantFrom(...ORIGINAL_ONTARIO_CONFIG.ontario.markersNonOntario),
      fc.constantFrom(...WEIGHTS.ontario.usStateCodes, "ON", "on", "Canada", "Remote", "Nz", "NZL", "Waikato Hospital"),
      fc.string({ maxLength: 8 }),
    );
    const location = fc
      .tuple(fc.array(token, { minLength: 1, maxLength: 4 }), fc.constantFrom(", ", " ", " - ", ","))
      .map(([parts, sep]) => parts.join(sep))
      .filter((loc) => !hasNzMarker(loc));
    fc.assert(
      fc.property(location, (loc) => {
        const posting = ontarioPostingAt(loc);
        const before = ontarioSignal(posting, makeBoard(), NO_EXTERNAL, NOW, ORIGINAL_ONTARIO_CONFIG);
        const after = ontarioSignal(posting, makeBoard(), NO_EXTERNAL, NOW, WEIGHTS);
        expect(after).toEqual(before);
      }),
      { numRuns: 1000 },
    );
  });

  it("Property 2: Preservation - Describer structure, point phrases and citations match the original", () => {
    fc.assert(
      fc.property(arbitraryVerdict(), (verdict) => {
        const copy = structuredClone(verdict);
        const original = describeVerdictOriginal(verdict);
        const fixed = describeVerdict(verdict);
        expect(verdict).toEqual(copy);
        expect(fixed.citations).toEqual(original.citations);
        expect(fixed.prose.length).toBe(original.prose.length);
        const signalCount = fixed.prose.length - 1 - (original.prose.at(-2) === WEIGHTS.nextStepSentence ? 2 : 1);
        expect(fixed.prose[0]).toBe(original.prose[0]);
        expect(fixed.prose.slice(1 + signalCount)).toEqual(original.prose.slice(1 + signalCount));
        for (let i = 1; i <= signalCount; i++) {
          expect(pointPhrase(fixed.prose[i] ?? "")).toBe(pointPhrase(original.prose[i] ?? ""));
        }
      }),
      { numRuns: 500 },
    );
  });

  it("Property 2: Preservation - prose is byte-identical when no signal yields a measured value", () => {
    const valueFree = arbitraryVerdict().filter((v) => !v.signals.some(mayHaveMeasuredValue));
    fc.assert(
      fc.property(valueFree, (verdict) => {
        expect(describeVerdict(verdict)).toEqual(describeVerdictOriginal(verdict));
      }),
      { numRuns: 500 },
    );
  });
});
