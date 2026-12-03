// Vacancy_Statement detection, shared by the `ontario` and `alive` Signals.
//
// Pure_Module: no I/O, no clock, no randomness. Every function is total: it accepts any input
// (missing or non-string fields, odd phrase lists), never throws and never mutates its inputs.
//
// A Vacancy_Statement is a Phrase_Match, in the Normalized_Text of the title or of the
// description, of an Affirmative_Vacancy_Phrase or a Negative_Vacancy_Phrase (requirements.md
// glossary). An affirmative span that lies inside a negative span is not affirmative, so
// "not an existing vacancy" is a Negative_Vacancy_Statement only. The title and the description
// are searched separately, so no match spans the two.

import { normalizeText, phraseMatches } from "../text.js";
import type { Posting } from "../types.js";
import { WEIGHTS, type WeightsConfig } from "../weights.js";

/** The Posting fields searched for Vacancy_Statements. */
export type VacancyText = Pick<Posting, "title" | "descriptionText">;

/** The phrase lists used for detection: a subset of {@link WeightsConfig}. */
export type VacancyPhrases = Pick<WeightsConfig, "affirmativeVacancyPhrases" | "negativeVacancyPhrases">;

/** Which field of the Posting a {@link VacancySpan} was found in. */
export type VacancyField = "title" | "descriptionText";

/** One Vacancy_Statement found in a Posting. */
export interface VacancySpan {
  /** `affirmative` for an Affirmative_Vacancy_Statement, `negative` for a Negative_Vacancy_Statement. */
  readonly kind: "affirmative" | "negative";
  /** The Weights_Config phrase that matched. */
  readonly phrase: string;
  /** The field searched (its Normalized_Text, not the raw field). */
  readonly field: VacancyField;
  /** Index (UTF-16 code units) of the match in the field's Normalized_Text. */
  readonly index: number;
  /** Length (UTF-16 code units) of the match in the field's Normalized_Text. */
  readonly length: number;
}

const FIELDS: readonly VacancyField[] = ["title", "descriptionText"];

/** The string entries of a phrase list; `[]` when the list is not an array. */
function phraseList(list: unknown): string[] {
  return Array.isArray(list) ? list.filter((p): p is string => typeof p === "string") : [];
}

/** Every match of every phrase in `phrases` within `text`, in phrase order then left to right. */
function spansOf(
  text: string,
  field: VacancyField,
  kind: VacancySpan["kind"],
  phrases: readonly string[],
): VacancySpan[] {
  const out: VacancySpan[] = [];
  for (const phrase of phrases) {
    for (const m of phraseMatches(text, phrase)) {
      out.push({ kind, phrase, field, index: m.index, length: m.length });
    }
  }
  return out;
}

/** Whether span `inner` lies inside span `outer` (same field, end points included). */
function liesInside(inner: VacancySpan, outer: VacancySpan): boolean {
  return (
    inner.field === outer.field &&
    inner.index >= outer.index &&
    inner.index + inner.length <= outer.index + outer.length
  );
}

/**
 * Finds every Vacancy_Statement in the Posting's title and description, title first; within a
 * field, negative spans (in Negative_Vacancy_Phrase order) come before affirmative spans (in
 * Affirmative_Vacancy_Phrase order), each phrase's matches left to right. Affirmative matches
 * that lie inside a negative match are left out. Spans index into the field's Normalized_Text.
 */
export function findVacancyStatements(
  posting: VacancyText,
  config: VacancyPhrases = WEIGHTS,
): VacancySpan[] {
  const affirmative = phraseList(config?.affirmativeVacancyPhrases);
  const negative = phraseList(config?.negativeVacancyPhrases);
  const out: VacancySpan[] = [];
  for (const field of FIELDS) {
    const text = normalizeText(posting?.[field]);
    if (text === "") continue;
    const neg = spansOf(text, field, "negative", negative);
    const aff = spansOf(text, field, "affirmative", affirmative).filter(
      (a) => !neg.some((n) => liesInside(a, n)),
    );
    out.push(...neg, ...aff);
  }
  return out;
}

/**
 * Whether the Posting's title or description contains a Vacancy_Statement, affirmative or
 * negative (Requirement 17.4: any Vacancy_Statement blocks the `ontario` Signal).
 */
export function hasVacancyStatement(posting: VacancyText, config: VacancyPhrases = WEIGHTS): boolean {
  return findVacancyStatements(posting, config).length > 0;
}

/**
 * Whether the Posting's title or description contains an Affirmative_Vacancy_Statement, not
 * counting affirmative matches inside a Negative_Vacancy_Statement (Requirement 20.2: the
 * `alive` Signal subtracts its vacancy points once).
 */
export function hasAffirmativeVacancyStatement(
  posting: VacancyText,
  config: VacancyPhrases = WEIGHTS,
): boolean {
  return findVacancyStatements(posting, config).some((s) => s.kind === "affirmative");
}
