// Demo mask mode: replace company names and board tokens with "Company A", "Company B", …
// (design.md "Masking", Property 2; requirements 24.1, 24.3, 24.4, 24.6, 24.7, 24.10, 24.11).
//
// Pure: no I/O, no clock. Warnings go through an injected `warn` callback, never the console.
// The process-wide Mask_Registry lives in `server/caches.ts`; it is passed in here as
// `registryOrder`, and the caller appends `mask.keys` it hasn't seen yet.

import { candidateBoardTokens } from "@apparition/core";
import type { Provider } from "@apparition/core";

/** One company board: key = `${provider}:${board lower-cased}`, names = its Real_Names. */
export interface MaskEntity {
  key: string;
  names: string[];
}

/** A built mask: one label per entity key and the replacements, longest real name first. */
export interface Mask {
  /** The Mask_Label for an entity key ("Company A"); "Unknown company" for a key not in `keys`. */
  labelFor(key: string): string;
  /** Every entity key in label order (registry keys first). Index i has label `labelAt(i)`. */
  readonly keys: readonly string[];
  /** De-duplicated (case-insensitively) real names, longest first, then by name. */
  readonly replacements: ReadonlyArray<{ real: string; label: string }>;
}

/** Options for `buildMask`. */
export interface BuildMaskOptions {
  /** Receives one message per skipped or colliding name; each names the entity key. */
  warn?: (message: string) => void;
}

/** Keys whose values are link targets and stay unmasked so links keep working (Req 24.3). */
export const HREF_KEYS: ReadonlySet<string> = new Set(["href", "sourceUrl", "url"]);

/** The label returned by `labelFor` for a key the mask doesn't know. */
const UNKNOWN_LABEL = "Unknown company";

/** Regex syntax characters, escaped so names match literally (valid under the "u" flag). */
const REGEX_SYNTAX_RE = /[\\^$.*+?()[\]{}|/]/g;

/** A name that would match inside label text: "company", a 1–2 letter word, or both. */
const LABEL_VOCABULARY_RE = /^(?:company|\p{L}{1,2}|company\s+\p{L}{1,2})$/iu;

/** Job-board provider names, lower-cased. They appear in fixed copy and are never masked. */
const PROVIDER_NAMES: ReadonlySet<string> = new Set(["greenhouse", "lever", "ashby"]);

/** The entity key for a board: `${provider}:${board lower-cased}`. */
export function maskKey(provider: string, board: string): string {
  return `${provider.toLowerCase()}:${board.toLowerCase()}`;
}

/**
 * One entity per `${provider}:${board lower-cased}` (first-seen order), with names from
 * `companyName`, the board token and the `candidateBoardTokens(companyName)` variants,
 * de-duplicated case-insensitively. Boards sharing a key merge their names.
 */
export function collectMaskEntities(src: {
  boards: readonly { provider: Provider; board: string; companyName?: string }[];
}): MaskEntity[] {
  const byKey = new Map<string, { names: string[]; seen: Set<string> }>();
  for (const b of src.boards) {
    const key = maskKey(b.provider, b.board);
    let entry = byKey.get(key);
    if (entry === undefined) {
      entry = { names: [], seen: new Set() };
      byKey.set(key, entry);
    }
    const candidates: string[] = [];
    if (typeof b.companyName === "string") candidates.push(b.companyName.trim());
    candidates.push(b.board.trim());
    candidates.push(...candidateBoardTokens(b.companyName));
    for (const name of candidates) {
      const folded = name.toLowerCase();
      if (entry.seen.has(folded)) continue;
      entry.seen.add(folded);
      entry.names.push(name);
    }
  }
  return [...byKey].map(([key, { names }]) => ({ key, names }));
}

/** Bijective base-26 letters: 0 → "A", 25 → "Z", 26 → "AA", 27 → "AB", … */
function letters(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** The i-th Mask_Label (0-based): "Company A" … "Company Z", "Company AA", … */
export function labelAt(index: number): string {
  return `Company ${letters(index)}`;
}

/** Compiled alternation per mask; `null` when there is nothing to replace. */
const COMPILED = new WeakMap<Mask, { re: RegExp; labels: string[] } | null>();

/**
 * Builds the mask. Label order: keys in `registryOrder` (in that order), then the remaining
 * entity keys sorted by key, so a key keeps its label across pages while the registry grows.
 * Names shorter than 2 characters after trimming are left out (warned, Req 24.10). Names equal
 * to a provider name ("Greenhouse", "Lever", "Ashby", case-insensitively) are left out (warned),
 * so coverage copy such as "Greenhouse, Lever or Ashby" is never masked. Names in the label
 * vocabulary are kept but warned (Req 24.11). A name claimed by two keys goes to the key
 * that comes first in label order.
 */
export function buildMask(
  entities: readonly MaskEntity[],
  registryOrder: readonly string[],
  options: BuildMaskOptions = {},
): Mask {
  const warn = options.warn;
  const namesByKey = new Map<string, string[]>();
  for (const e of entities) {
    const key = e.key.toLowerCase();
    const list = namesByKey.get(key) ?? [];
    list.push(...e.names);
    namesByKey.set(key, list);
  }

  const keys: string[] = [];
  const seenKeys = new Set<string>();
  for (const raw of registryOrder) {
    const key = raw.toLowerCase();
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    keys.push(key);
  }
  const rest = [...namesByKey.keys()].filter((k) => !seenKeys.has(k)).sort(compareStrings);
  keys.push(...rest);

  const labelByKey = new Map<string, string>();
  keys.forEach((key, i) => labelByKey.set(key, labelAt(i)));

  const replacements: { real: string; label: string }[] = [];
  const claimed = new Set<string>();
  for (const key of keys) {
    const names = namesByKey.get(key);
    if (names === undefined) continue;
    const label = labelByKey.get(key) as string;
    for (const name of names) {
      const real = name.trim();
      if (real.length < 2) {
        warn?.(`mask: left out a name shorter than 2 characters for ${key}`);
        continue;
      }
      const folded = real.toLowerCase();
      if (PROVIDER_NAMES.has(folded)) {
        warn?.(`mask: left out the provider name ${JSON.stringify(real)} for ${key}`);
        continue;
      }
      if (claimed.has(folded)) continue;
      claimed.add(folded);
      if (LABEL_VOCABULARY_RE.test(real)) {
        warn?.(
          `mask: name ${JSON.stringify(real)} for ${key} looks like label text ("company" or a 1–2 letter word); it is masked but can't be told apart from labels`,
        );
      }
      replacements.push({ real, label });
    }
  }
  replacements.sort((a, b) => b.real.length - a.real.length || compareStrings(a.real, b.real));

  const mask: Mask = {
    labelFor: (key: string) => labelByKey.get(key.toLowerCase()) ?? UNKNOWN_LABEL,
    keys,
    replacements,
  };

  if (replacements.length === 0) {
    COMPILED.set(mask, null);
  } else {
    // One capture group per name, in longest-first order, so the replacer knows which name
    // matched even when Unicode case folding makes `toLowerCase` disagree with the regex.
    const alternation = replacements.map((r) => `(${escapeRegex(r.real)})`).join("|");
    const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternation})(?![\\p{L}\\p{N}])`, "giu");
    COMPILED.set(mask, { re, labels: replacements.map((r) => r.label) });
  }
  return mask;
}

/**
 * Replaces every case-insensitive, letter/digit-bounded occurrence of a real name with its label,
 * in one pass (longest name first at each position; inserted labels are never re-scanned).
 * Strings with no real name come back unchanged.
 */
export function maskText(mask: Mask, s: string): string {
  const compiled = compiledFor(mask);
  if (compiled === null || s.length === 0) return s;
  const { re, labels } = compiled;
  return s.replace(re, (match: string, ...rest: unknown[]) => {
    for (let i = 0; i < labels.length; i += 1) {
      if (rest[i] !== undefined) return labels[i] as string;
    }
    return match;
  });
}

/**
 * Structural copy of `value` with every string masked, except values under a key in `hrefKeys`
 * (link targets), which are copied unchanged. Arrays and plain objects are copied; object keys
 * are not masked; other values (numbers, booleans, null, Dates, class instances) are kept as-is.
 * Visible URL text belongs in a separate field such as `displayUrl`, which is masked.
 */
export function maskDeep<T>(mask: Mask, value: T, hrefKeys: ReadonlySet<string>): T {
  const seen = new WeakMap<object, unknown>();
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return maskText(mask, v);
    if (v === null || typeof v !== "object") return v;
    const done = seen.get(v);
    if (done !== undefined) return done;
    if (Array.isArray(v)) {
      const out: unknown[] = [];
      seen.set(v, out);
      for (const item of v) out.push(walk(item));
      return out;
    }
    const proto: unknown = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) return v;
    const out: Record<string, unknown> = {};
    seen.set(v, out);
    for (const [k, child] of Object.entries(v)) {
      out[k] = hrefKeys.has(k) ? child : walk(child);
    }
    return out;
  };
  // The copy has the same shape as `value`; only string contents change.
  return walk(value) as T;
}

/**
 * Adds `mask=1` to an internal link when `masked` (Req 24.7), keeping the rest of the query and
 * any `#fragment` verbatim; an existing `mask=` parameter is replaced. External links (with a
 * scheme or starting with `//`), fragment-only links and empty strings come back unchanged.
 */
export function withMask(href: string, masked: boolean): string {
  if (!masked || href === "" || href.startsWith("#")) return href;
  if (href.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(href)) return href;

  const hashAt = href.indexOf("#");
  const beforeHash = hashAt === -1 ? href : href.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : href.slice(hashAt);
  const queryAt = beforeHash.indexOf("?");
  const path = queryAt === -1 ? beforeHash : beforeHash.slice(0, queryAt);
  const query = queryAt === -1 ? "" : beforeHash.slice(queryAt + 1);

  const params = query
    .split("&")
    .filter((p) => p !== "" && p !== "mask" && !p.startsWith("mask="));
  params.push("mask=1");
  return `${path}?${params.join("&")}${hash}`;
}

function compiledFor(mask: Mask): { re: RegExp; labels: string[] } | null {
  const hit = COMPILED.get(mask);
  if (hit !== undefined) return hit;
  // A Mask not made by buildMask (e.g. a hand-written object): compile from its replacements.
  const rebuilt = buildMaskRegex(mask.replacements);
  COMPILED.set(mask, rebuilt);
  return rebuilt;
}

function buildMaskRegex(
  replacements: ReadonlyArray<{ real: string; label: string }>,
): { re: RegExp; labels: string[] } | null {
  const usable = replacements
    .filter((r) => r.real.trim().length >= 2)
    .map((r) => ({ real: r.real.trim(), label: r.label }))
    .sort((a, b) => b.real.length - a.real.length || compareStrings(a.real, b.real));
  if (usable.length === 0) return null;
  const alternation = usable.map((r) => `(${escapeRegex(r.real)})`).join("|");
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternation})(?![\\p{L}\\p{N}])`, "giu");
  return { re, labels: usable.map((r) => r.label) };
}

function escapeRegex(s: string): string {
  return s.replace(REGEX_SYNTAX_RE, "\\$&");
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
