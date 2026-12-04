// Unit tests for the Weights_Config (src/weights.ts). Every expected list and number below is
// copied from requirements.md, not from weights.ts, so a drift between the two fails here.
import { describe, expect, it } from "vitest";
import { normalizeText, phraseMatch } from "../src/text.js";
import { WEIGHTS } from "../src/weights.js";

// --- Expected values, copied from requirements.md -------------------------------------------

/** Requirement 16.2, in order. */
const EVERGREEN_PHRASES = [
  "talent community",
  "talent pipeline",
  "candidate pipeline",
  "future opportunities",
  "future opening",
  "general application",
  "always accepting",
  "no current opening",
  "no current openings",
];

/** Glossary, Affirmative_Vacancy_Phrases. */
const AFFIRMATIVE_VACANCY_PHRASES = [
  "existing vacancy",
  "existing position",
  "existing role",
  "is a backfill",
];

/** Glossary, Negative_Vacancy_Phrases. */
const NEGATIVE_VACANCY_PHRASES = [
  "not an existing vacancy",
  "not for an existing vacancy",
  "not an existing position",
  "not an existing role",
  "newly created position",
  "newly created role",
  "net new position",
  "net new role",
];

/** Glossary, Canonical_Vacancy_Sentence. */
const CANONICAL_VACANCY_SENTENCE = "This posting is for an existing vacancy.";

/** Requirement 11.3. */
const COMPANY_SUFFIXES = [
  "inc", "incorporated", "llc", "llp", "lp", "ltd", "limited", "corp", "corporation", "co",
  "company", "plc", "gmbh", "ag", "sa",
];

/** Requirement 17.1. */
const ONTARIO_MARKERS = [
  "Ontario", "ON, Canada", "London, ON", "London ON", "Toronto", "Ottawa", "Mississauga",
  "Waterloo", "Kitchener", "Hamilton", "Markham", "Vaughan", "Brampton",
];

/** Requirement 17.3. */
const NON_ONTARIO_MARKERS = [
  "California", "USA", "U.S.", "US", "United States", "New Zealand", "NZ", "Waikato", "Bermuda",
  "United Kingdom", "UK", "England", "Belgium",
];

/** Requirement 17.6. */
const ONTARIO_SOURCE_URL =
  "https://www.ontario.ca/document/your-guide-employment-standards-act-0/requirements-related-publicly-advertised-job";

/** Requirements 17.4 and 17.9: 2026-01-01T00:00:00Z. */
const ONTARIO_IN_FORCE_FROM = Date.UTC(2026, 0, 1);

/** Glossary, Coverage_Statement and Next_Step_Sentence (Requirements 25.4, 25.5). */
const COVERAGE_STATEMENT =
  "Apparition covers most startups and tech companies that use Greenhouse, Lever or Ashby, and can't read other job boards yet.";
const NEXT_STEP_SENTENCE =
  "Next step: ask the recruiter whether this role is an existing vacancy and when they expect to make a hire.";

// --- Helpers ---------------------------------------------------------------------------------

/** Every object or array reachable from `value`, with its dotted path. */
function objectsIn(value: unknown, path = "WEIGHTS"): [string, object][] {
  if (typeof value !== "object" || value === null) return [];
  const found: [string, object][] = [[path, value]];
  for (const [key, child] of Object.entries(value)) found.push(...objectsIn(child, `${path}.${key}`));
  return found;
}

/** Every number reachable from `value`, with its dotted path. */
function numbersIn(value: unknown, path = "WEIGHTS"): [string, number][] {
  if (typeof value === "number") return [[path, value]];
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, child]) => numbersIn(child, `${path}.${key}`));
}

// --- Tests -----------------------------------------------------------------------------------

describe("Weights_Config: frozen at every level (Requirement 12.1)", () => {
  it("freezes the root and every nested object and array", () => {
    const objects = objectsIn(WEIGHTS);
    // Root, 8 signal sections and 7 lists (evergreen phrases, Ontario markers, non-Ontario
    // markers, US codes, affirmative, negative, company suffixes): the walk must reach them all.
    expect(objects.length).toBeGreaterThanOrEqual(16);
    const unfrozen = objects.filter(([, o]) => !Object.isFrozen(o)).map(([p]) => p);
    expect(unfrozen).toEqual([]);
  });

  it("throws on attempts to mutate it (test modules run in strict mode)", () => {
    expect(() => {
      (WEIGHTS as { canonicalVacancySentence: string }).canonicalVacancySentence = "x";
    }).toThrow(TypeError);
    expect(() => {
      (WEIGHTS.age as { maxPoints: number }).maxPoints = 99;
    }).toThrow(TypeError);
    expect(() => {
      (WEIGHTS.evergreen.phrases as string[]).push("x");
    }).toThrow(TypeError);
    expect(() => {
      (WEIGHTS.negativeVacancyPhrases as string[])[0] = "x";
    }).toThrow(TypeError);
    expect(WEIGHTS.age.maxPoints).toBe(40);
    expect(WEIGHTS.evergreen.phrases).toHaveLength(EVERGREEN_PHRASES.length);
  });
});

describe("Weights_Config: point values and thresholds (Requirements 12.2, 13 to 20)", () => {
  it("holds only integer numbers", () => {
    const numbers = numbersIn(WEIGHTS);
    expect(numbers.length).toBeGreaterThan(0);
    const nonInteger = numbers.filter(([, n]) => !Number.isSafeInteger(n)).map(([p]) => p);
    expect(nonInteger).toEqual([]);
  });

  it("holds the point values and thresholds stated in Requirements 13 to 20", () => {
    expect(WEIGHTS.age).toEqual({
      noneUnderDays: 30, midDays: 180, maxDays: 365, midPoints: 35, maxPoints: 40,
    });
    expect(WEIGHTS.refreshed).toEqual({ points: 10, withinDays: 7, olderThanDays: 60 });
    expect(WEIGHTS.clones).toEqual({ smallPoints: 10, largePoints: 15, smallMin: 3, largeMin: 10 });
    expect(WEIGHTS.evergreen.points).toBe(15);
    expect(WEIGHTS.evergreen.quoteRadius).toBe(60);
    expect(WEIGHTS.ontario.points).toBe(10);
    expect(WEIGHTS.reposted).toEqual({ points: 15, distinctIdsMin: 2, continuousDays: 183 });
    expect(WEIGHTS.layoffs).toEqual({ points: 10, windowDays: 180 });
    // Signs of life lower the score, so the alive points are stored negative (Requirement 20).
    expect(WEIGHTS.alive).toEqual({
      freshPoints: -10, vacancyPoints: -10, payPoints: -5, freshUnderDays: 14,
    });
  });
});

describe("Weights_Config: phrase lists match the requirements exactly", () => {
  it("evergreen phrases, in Requirement 16.2 order", () => {
    expect(WEIGHTS.evergreen.phrases).toEqual(EVERGREEN_PHRASES);
  });

  it("Affirmative_Vacancy_Phrases and Negative_Vacancy_Phrases", () => {
    expect(WEIGHTS.affirmativeVacancyPhrases).toEqual(AFFIRMATIVE_VACANCY_PHRASES);
    expect(WEIGHTS.negativeVacancyPhrases).toEqual(NEGATIVE_VACANCY_PHRASES);
  });

  it("Canonical_Vacancy_Sentence", () => {
    expect(WEIGHTS.canonicalVacancySentence).toBe(CANONICAL_VACANCY_SENTENCE);
  });

  it("company suffixes (Requirement 11.3)", () => {
    expect(WEIGHTS.companySuffixes).toEqual(COMPANY_SUFFIXES);
  });

  it("Ontario and non-Ontario location markers (Requirements 17.1, 17.3)", () => {
    expect(WEIGHTS.ontario.markersOntario).toEqual(ONTARIO_MARKERS);
    expect(WEIGHTS.ontario.markersNonOntario).toEqual(NON_ONTARIO_MARKERS);
    // Requirement 17.2: a bare "London" must not be an Ontario marker.
    expect(WEIGHTS.ontario.markersOntario).not.toContain("London");
  });

  it("US state and territory codes are distinct upper-case pairs that exclude ON (Requirement 17.3)", () => {
    const codes = WEIGHTS.ontario.usStateCodes;
    expect(codes.length).toBeGreaterThanOrEqual(50);
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) expect(code).toMatch(/^[A-Z]{2}$/);
    expect(codes).not.toContain("ON");
    for (const code of ["CA", "NY", "WA", "TX", "DC"]) expect(codes).toContain(code);
  });

  it("Ontario start date, source URL and retrieval time (Requirements 17.4, 17.6, 17.9)", () => {
    expect(WEIGHTS.ontario.inForceFrom).toBe(ONTARIO_IN_FORCE_FROM);
    expect(new Date(WEIGHTS.ontario.inForceFrom).toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(WEIGHTS.ontario.sourceUrl).toBe(ONTARIO_SOURCE_URL);
    expect(Number.isSafeInteger(WEIGHTS.ontario.sourceRetrievedAt)).toBe(true);
    expect(WEIGHTS.ontario.sourceRetrievedAt).toBeGreaterThan(0);
  });

  it("Coverage_Statement and Next_Step_Sentence (Requirements 25.4, 25.5)", () => {
    expect(WEIGHTS.coverageStatement).toBe(COVERAGE_STATEMENT);
    expect(WEIGHTS.nextStepSentence).toBe(NEXT_STEP_SENTENCE);
  });
});

describe("Weights_Config: Canonical_Vacancy_Sentence (Requirement 20.7)", () => {
  const sentence = WEIGHTS.canonicalVacancySentence;
  const normalized = normalizeText(sentence);
  const evergreen = WEIGHTS.evergreen.phrases;
  const negative = WEIGHTS.negativeVacancyPhrases;

  it("contains a Phrase_Match of an Affirmative_Vacancy_Phrase", () => {
    const matched = WEIGHTS.affirmativeVacancyPhrases.filter((p) => phraseMatch(normalized, p) !== null);
    expect(matched).toEqual(["existing vacancy"]);
  });

  it("contains no Phrase_Match of an evergreen phrase or a Negative_Vacancy_Phrase", () => {
    const matched = [...evergreen, ...negative].filter((p) => phraseMatch(normalized, p) !== null);
    expect(matched).toEqual([]);
  });

  it("begins with a word that appears in no evergreen phrase and no Negative_Vacancy_Phrase", () => {
    const firstWord = normalized.split(" ")[0] ?? "";
    expect(firstWord).toBe("this");
    const containing = [...evergreen, ...negative].filter((p) => phraseMatch(p, firstWord) !== null);
    expect(containing).toEqual([]);
  });

  it("appended after any leading part of an evergreen or negative phrase, completes no match", () => {
    for (const phrase of [...evergreen, ...negative]) {
      const words = phrase.split(" ");
      for (let k = 1; k < words.length; k++) {
        const text = normalizeText(`Intro ${words.slice(0, k).join(" ")} ${sentence}`);
        expect(phraseMatch(text, phrase), `${phrase} after "${words.slice(0, k).join(" ")}"`).toBeNull();
      }
    }
  });
});
