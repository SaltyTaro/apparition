// Unit tests for Vacancy_Statement detection (src/signals/vacancy.ts; Glossary
// Vacancy_Statement, Requirements 17.4, 20.2, 20.7). Phrase lists are copied from the Glossary.
import { describe, expect, it } from "vitest";
import {
  findVacancyStatements,
  hasAffirmativeVacancyStatement,
  hasVacancyStatement,
} from "../../src/signals/vacancy.js";
import { WEIGHTS } from "./helpers.js";

const AFFIRMATIVE = ["existing vacancy", "existing position", "existing role", "is a backfill"];
const NEGATIVE = [
  "not an existing vacancy",
  "not for an existing vacancy",
  "not an existing position",
  "not an existing role",
  "newly created position",
  "newly created role",
  "net new position",
  "net new role",
];

function text(descriptionText: string, title = "Engineer") {
  return { title, descriptionText };
}

describe("vacancy detection: affirmative phrases", () => {
  it.each(AFFIRMATIVE)("finds %j as affirmative", (phrase) => {
    const t = text(`Note: this ${phrase}, as stated.`);
    expect(hasVacancyStatement(t)).toBe(true);
    expect(hasAffirmativeVacancyStatement(t)).toBe(true);
  });

  it("finds a statement in the title", () => {
    expect(hasAffirmativeVacancyStatement(text("", "Engineer – Existing Role"))).toBe(true);
  });

  it("matches case-insensitively, across whitespace and HTML", () => {
    expect(hasAffirmativeVacancyStatement(text("An <b>EXISTING</b>\n  vacancy &amp; more"))).toBe(true);
  });

  it("finds the Canonical_Vacancy_Sentence as affirmative and not negative (Req 20.7)", () => {
    const spans = findVacancyStatements(text(WEIGHTS.canonicalVacancySentence));
    expect(spans.map((s) => s.kind)).toEqual(["affirmative"]);
  });
});

describe("vacancy detection: negative phrases", () => {
  it.each(NEGATIVE)("finds %j as a statement but not affirmative", (phrase) => {
    const t = text(`Please note: ${phrase}.`);
    expect(hasVacancyStatement(t)).toBe(true);
    expect(hasAffirmativeVacancyStatement(t)).toBe(false);
  });

  it("does not count 'existing vacancy' inside 'not an existing vacancy' as affirmative", () => {
    const spans = findVacancyStatements(text("This is not an existing vacancy."));
    expect(spans).toEqual([
      { kind: "negative", phrase: "not an existing vacancy", field: "descriptionText", index: 8, length: 23 },
    ]);
  });

  it("counts an affirmative statement outside every negative span", () => {
    const t = text("Not an existing role here. Elsewhere: an existing position.");
    expect(hasAffirmativeVacancyStatement(t)).toBe(true);
  });
});

describe("vacancy detection: non-matches", () => {
  it.each([
    ["generic 'new role'", "In this new role you will lead a team."],
    ["generic 'new position'", "This new position reports to the CTO."],
    ["plural", "We fill existing vacancies quickly."],
    ["letter before", "A nonexisting vacancy."],
    ["split across title and description", "vacancy"],
    ["empty", ""],
  ])("%s → no statement", (_label, descriptionText) => {
    const t = text(descriptionText, "Existing");
    expect(hasVacancyStatement(t)).toBe(false);
    expect(hasAffirmativeVacancyStatement(t)).toBe(false);
  });

  it("treats missing or non-string fields as empty", () => {
    const bad = { title: undefined, descriptionText: 42 } as unknown as { title: string; descriptionText: string };
    expect(hasVacancyStatement(bad)).toBe(false);
  });
});
