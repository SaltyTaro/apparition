// Census Authored_Text: sourceNote, the methodology paragraphs and DATA_LICENSE.md
// (design.md "text.ts and content/census/text.json"; Requirements 6.5, 9.6, 10.3, 12.2–12.4,
// 13.1–13.4).
//
// The sentences live in content/census/text.json so the voice-guard hook checks them. This module
// only fills `{name}` placeholders, and the values it fills in are restricted to numbers, dates,
// state codes, provider display names, fixed URLs and WEIGHTS.coverageStatement. No company name,
// posting title or other source text ever reaches these texts.
//
// Pure: no I/O, no clock ("now" is an argument). The JSON is a static import, checked once at load.

import { WEIGHTS, type Provider } from "@apparition/core";

import rawText from "../../../../content/census/text.json" with { type: "json" };

import { AGE_BUCKETS, LONG_AGE_THRESHOLDS, type Aggregate } from "./aggregate.js";
import { isoUtc, utcDateString } from "./time.js";
import type { WarnRead } from "./warn.js";

/** Where employers can reply or correct the record (Requirement 12.4). */
export const CORRECTIONS_URL = "https://github.com/SaltyTaro/apparition/issues";
export const PROJECT_URL = "https://github.com/SaltyTaro/apparition";
export const LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/";
export const WARN_SCRAPER_URL = "https://github.com/biglocalnews/warn-scraper";

export const PROVIDER_DISPLAY_NAMES: Readonly<Record<Provider, string>> = Object.freeze({
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
});

const PROVIDER_API_URLS: Readonly<Record<Provider, string>> = Object.freeze({
  greenhouse: "https://boards-api.greenhouse.io",
  lever: "https://api.lever.co",
  ashby: "https://api.ashbyhq.com",
});

const METHODOLOGY_KEYS = [
  "scope",
  "postingAge",
  "percentages",
  "buckets",
  "cloneGroups",
  "ontario",
  "ontarioBeforeInForce",
  "layoffs",
  "layoffsDropped",
  "layoffsUnavailable",
  "coverage",
  "absentCompany",
  "evidenceNotIntent",
  "corrections",
] as const;
type MethodologyKey = (typeof METHODOLOGY_KEYS)[number];

export interface CensusText {
  readonly sourceNote: string;
  readonly methodology: Readonly<Record<MethodologyKey, string>>;
  readonly statesUnknown: string;
  readonly dataLicense: {
    readonly header: readonly string[];
    readonly warnSource: string;
    readonly warnSourceUnavailable: string;
    readonly afterSources: readonly string[];
    readonly closing: readonly string[];
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function str(v: unknown, path: string): string {
  if (typeof v !== "string" || v.length === 0) throw new Error(`content/census/text.json: ${path} must be a non-empty string`);
  return v;
}

function lines(v: unknown, path: string): readonly string[] {
  if (!Array.isArray(v) || v.some((l) => typeof l !== "string")) {
    throw new Error(`content/census/text.json: ${path} must be an array of strings`);
  }
  return Object.freeze([...(v as string[])]);
}

/** Checks the shape of the templates file; throws with the failing path. */
export function parseCensusText(json: unknown): CensusText {
  if (!isRecord(json) || !isRecord(json.methodology) || !isRecord(json.dataLicense)) {
    throw new Error("content/census/text.json: expected an object with methodology and dataLicense objects");
  }
  const m = json.methodology;
  const methodology = {} as Record<MethodologyKey, string>;
  for (const key of METHODOLOGY_KEYS) methodology[key] = str(m[key], `methodology.${key}`);
  const d = json.dataLicense;
  return Object.freeze({
    sourceNote: str(json.sourceNote, "sourceNote"),
    methodology: Object.freeze(methodology),
    statesUnknown: str(json.statesUnknown, "statesUnknown"),
    dataLicense: Object.freeze({
      header: lines(d.header, "dataLicense.header"),
      warnSource: str(d.warnSource, "dataLicense.warnSource"),
      warnSourceUnavailable: str(d.warnSourceUnavailable, "dataLicense.warnSourceUnavailable"),
      afterSources: lines(d.afterSources, "dataLicense.afterSources"),
      closing: lines(d.closing, "dataLicense.closing"),
    }),
  });
}

/** The templates from content/census/text.json. */
export const CENSUS_TEXT: CensusText = parseCensusText(rawText);

const PLACEHOLDER_RE = /\{([A-Za-z][A-Za-z0-9]*)\}/g;

/**
 * Replaces every `{name}` in `template` with `values[name]`. A placeholder with no value, or a
 * non-finite number, is a programming error and throws. Unused values are ignored.
 */
export function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(PLACEHOLDER_RE, (_match, name: string) => {
    if (!Object.hasOwn(values, name)) throw new Error(`fill: no value for {${name}}`);
    const value = values[name];
    if (typeof value === "number") {
      if (!Number.isFinite(value)) throw new Error(`fill: {${name}} is not a finite number`);
      return String(value);
    }
    if (typeof value !== "string") throw new Error(`fill: {${name}} must be a string or number`);
    return value;
  });
}

/** An integer with thousands separators ("1,095"); other numbers as `String(n)`. */
function formatCount(n: number): string {
  if (!Number.isSafeInteger(n)) return String(n);
  const sign = n < 0 ? "-" : "";
  return sign + String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** "A", "A and B", "A, B and C". */
function listAnd(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1] ?? ""}`;
}

const STATE_RE = /^[A-Z]{2}$/;

/** The WARN_States as text; only two-letter codes are ever filled in. */
function statesText(warn: WarnRead): string {
  const states = [...new Set(warn.states.filter((s) => STATE_RE.test(s)))];
  return states.length > 0 ? listAnd(states) : CENSUS_TEXT.statesUnknown;
}

function warnUnavailable(warn: WarnRead): boolean {
  return !warn.available;
}

/** The `sourceNote` sentence (Requirement 6.5). */
export function renderSourceNote(now: number): string {
  return fill(CENSUS_TEXT.sourceNote, {
    snapshotUtc: isoUtc(now),
    coverageStatement: WEIGHTS.coverageStatement,
  });
}

function providersText(agg: Aggregate): string {
  const read = agg.providers.map((p) => p.provider);
  const providers: readonly Provider[] = read.length > 0 ? read : ["greenhouse", "lever", "ashby"];
  return listAnd(providers.map((p) => PROVIDER_DISPLAY_NAMES[p]));
}

function bucketsText(): string {
  return listAnd(
    AGE_BUCKETS.map((b) =>
      b.toDays === undefined ? `over ${formatCount(b.fromDays - 1)}` : `${formatCount(b.fromDays)}–${formatCount(b.toDays)}`,
    ),
  );
}

/**
 * The methodology paragraphs (Requirements 12.2, 9.6, 10.3, 13.2–13.4): scope, Posting_Age,
 * Percentages, Age_Buckets, clone groups, Ontario counts, layoff matching, the Coverage_Statement,
 * the absent-company caveat, evidence-not-intent with the band names, and the corrections URL.
 */
export function renderMethodology(agg: Aggregate, warn: WarnRead, now: number): string[] {
  const t = CENSUS_TEXT.methodology;
  const ontarioValues = {
    inForceFrom: utcDateString(WEIGHTS.ontario.inForceFrom),
    ontarioSourceUrl: WEIGHTS.ontario.sourceUrl,
  };
  const out: string[] = [
    fill(t.scope, {
      postings: formatCount(agg.totals.postings),
      boards: formatCount(agg.totals.boards),
      providers: providersText(agg),
      snapshotUtc: isoUtc(now),
      datedPostings: formatCount(agg.totals.datedPostings),
    }),
    t.postingAge,
    t.percentages,
    fill(t.buckets, {
      buckets: bucketsText(),
      longAges: listAnd(LONG_AGE_THRESHOLDS.map(formatCount)),
    }),
    t.cloneGroups,
    fill(now >= WEIGHTS.ontario.inForceFrom ? t.ontario : t.ontarioBeforeInForce, ontarioValues),
  ];
  if (warnUnavailable(warn)) {
    out.push(t.layoffsUnavailable);
  } else {
    let layoffs = fill(t.layoffs, { states: statesText(warn), windowDays: formatCount(WEIGHTS.layoffs.windowDays) });
    if (warn.dropped > 0) layoffs += ` ${fill(t.layoffsDropped, { dropped: formatCount(warn.dropped) })}`;
    out.push(layoffs);
  }
  out.push(
    fill(t.coverage, { coverageStatement: WEIGHTS.coverageStatement }),
    t.absentCompany,
    t.evidenceNotIntent,
    fill(t.corrections, { correctionsUrl: CORRECTIONS_URL }),
  );
  return out;
}

/**
 * DATA_LICENSE.md (Requirements 12.3, 12.4, 13.2): CC BY 4.0, the attribution line, the sources,
 * the snapshot time, the Coverage_Statement, the methodology caveats and the corrections URL.
 * Markdown with LF line ends and a trailing LF.
 */
export function renderDataLicense(agg: Aggregate, warn: WarnRead, now: number): string {
  const d = CENSUS_TEXT.dataLicense;
  const values = {
    licenseUrl: LICENSE_URL,
    projectUrl: PROJECT_URL,
    greenhouseUrl: PROVIDER_API_URLS.greenhouse,
    leverUrl: PROVIDER_API_URLS.lever,
    ashbyUrl: PROVIDER_API_URLS.ashby,
    warnScraperUrl: WARN_SCRAPER_URL,
    states: statesText(warn),
    snapshotUtc: isoUtc(now),
    coverageStatement: WEIGHTS.coverageStatement,
    correctionsUrl: CORRECTIONS_URL,
  };
  const out: string[] = [
    ...d.header.map((l) => fill(l, values)),
    fill(warnUnavailable(warn) ? d.warnSourceUnavailable : d.warnSource, values),
    ...d.afterSources.map((l) => fill(l, values)),
    ...renderMethodology(agg, warn, now).map((p) => `- ${p}`),
    ...d.closing.map((l) => fill(l, values)),
  ];
  return `${out.join("\n")}\n`;
}
