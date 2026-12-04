// The apparition-mcp sentences (census-mcp design.md "Tool result envelope" and "errors.ts").
//
// The text lives in content/mcp/messages.json so the voice-guard hook checks it. This module
// imports it statically and checks it once at load: every key is present, every template has
// exactly its expected {placeholders}, and no template contains a Banned_Term (Requirement
// 20.2). A bad file fails at startup instead of on a user's call.
//
// Pure: no I/O, no clock.
import { containsBannedTerm } from "@apparition/census";

import rawMessages from "../../../content/mcp/messages.json" with { type: "json" };

/** Placeholders each Friendly_Error template must contain, by error kind. */
export const ERROR_PLACEHOLDERS = {
  "invalid-arguments": ["expected"],
  "unknown-tool": [],
  "unsupported-board": [],
  "need-board-link": [],
  "posting-not-listed": ["sourceUrl", "retrievedAt"],
  "no-board-found": ["company"],
  "census-unavailable": [],
  "board-not-found": [],
  "board-busy": [],
  "board-unreachable": [],
  "offline-miss": [],
  "board-unreadable": [],
  internal: [],
} as const satisfies Record<string, readonly string[]>;

/** Placeholders each explanation template must contain, by key. */
export const EXPLANATION_PLACEHOLDERS = {
  notListed: [],
  historyUnavailable: [],
  resolutionCensusSeed: [],
  resolutionTokenGuess: ["company"],
  resolutionGiven: [],
  censusNotFound: ["company"],
  layoffsNotMatchable: ["company"],
  layoffsNoneFound: ["company", "states"],
  layoffsUnavailable: [],
} as const satisfies Record<string, readonly string[]>;

/** The `kind` of every Friendly_Error. */
export type FriendlyErrorKind = keyof typeof ERROR_PLACEHOLDERS;
/** The key of every non-error explanation sentence. */
export type ExplanationKey = keyof typeof EXPLANATION_PLACEHOLDERS;

export const FRIENDLY_ERROR_KINDS = Object.freeze(Object.keys(ERROR_PLACEHOLDERS)) as readonly FriendlyErrorKind[];
export const EXPLANATION_KEYS = Object.freeze(Object.keys(EXPLANATION_PLACEHOLDERS)) as readonly ExplanationKey[];

export interface Messages {
  readonly errors: Readonly<Record<FriendlyErrorKind, string>>;
  readonly explanations: Readonly<Record<ExplanationKey, string>>;
}

const PLACEHOLDER = /\{([A-Za-z]+)\}/g;
const SOURCE = "content/mcp/messages.json";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The distinct {placeholder} names in `template`, sorted. */
export function placeholdersOf(template: string): string[] {
  return [...new Set([...template.matchAll(PLACEHOLDER)].map((m) => m[1] as string))].sort();
}

function section<K extends string>(
  json: Record<string, unknown>,
  name: string,
  expected: Readonly<Record<K, readonly string[]>>,
): Readonly<Record<K, string>> {
  const raw = json[name];
  if (!isRecord(raw)) throw new Error(`${SOURCE}: expected an object at ${name}`);
  const out = {} as Record<K, string>;
  for (const key of Object.keys(expected) as K[]) {
    const path = `${name}.${key}`;
    const template = raw[key];
    if (typeof template !== "string" || template.trim().length === 0) {
      throw new Error(`${SOURCE}: ${path} must be a non-empty string`);
    }
    if (containsBannedTerm(template)) throw new Error(`${SOURCE}: ${path} breaks the voice rule`);
    const want = [...expected[key]].sort();
    const got = placeholdersOf(template);
    if (want.join(",") !== got.join(",")) {
      throw new Error(`${SOURCE}: ${path} must use placeholders [${want.join(", ")}], found [${got.join(", ")}]`);
    }
    out[key] = template;
  }
  return Object.freeze(out);
}

/** Checks the shape and voice of the messages file; throws with the failing path. */
export function parseMessages(json: unknown): Messages {
  if (!isRecord(json)) throw new Error(`${SOURCE}: expected an object`);
  return Object.freeze({
    errors: section(json, "errors", ERROR_PLACEHOLDERS),
    explanations: section(json, "explanations", EXPLANATION_PLACEHOLDERS),
  });
}

/** The checked sentences from content/mcp/messages.json. */
export const MESSAGES: Messages = parseMessages(rawMessages);

/**
 * `template` with each `{name}` replaced by `values[name]`, in one pass (a value that itself
 * contains `{…}` is never expanded). Callers pass source values already wrapped in a span.
 * Throws when a placeholder has no value, so a missing argument cannot ship as "{company}".
 */
export function fillTemplate(template: string, values: Readonly<Record<string, string>> = {}): string {
  return template.replace(PLACEHOLDER, (_, name: string) => {
    const v = Object.hasOwn(values, name) ? values[name] : undefined;
    if (v === undefined) throw new Error(`messages: no value for {${name}}`);
    return v;
  });
}
