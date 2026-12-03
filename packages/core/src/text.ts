// Text helpers shared by the normalizers, the signals and the clone grouper.
//
// Pure_Module: no I/O, no clock, no randomness. Every function is total: it accepts any input
// (non-strings and non-finite numbers included), never throws, and runs in time roughly linear
// in the input length (no regular expression here can backtrack quadratically).

// ---------------------------------------------------------------------------------------------
// HTML entities
// ---------------------------------------------------------------------------------------------

/**
 * Named HTML entities that {@link decodeEntities} understands: the XML five, every Latin-1
 * entity (U+00A0 to U+00FF) and the common typographic ones seen in job-board HTML. Entity names
 * are case-sensitive, as in HTML. Unknown names are left in the text unchanged.
 */
const NAMED_ENTITIES: Readonly<Record<string, string>> = Object.freeze(
  Object.assign(Object.create(null) as Record<string, string>, {
    amp: "&", AMP: "&", lt: "<", LT: "<", gt: ">", GT: ">", quot: '"', QUOT: '"', apos: "'",
    nbsp: "\u00A0", iexcl: "¡", cent: "¢", pound: "£", curren: "¤", yen: "¥", brvbar: "¦",
    sect: "§", uml: "¨", copy: "©", COPY: "©", ordf: "ª", laquo: "«", not: "¬", shy: "\u00AD",
    reg: "®", REG: "®", macr: "¯", deg: "°", plusmn: "±", sup2: "²", sup3: "³", acute: "´",
    micro: "µ", para: "¶", middot: "·", cedil: "¸", sup1: "¹", ordm: "º", raquo: "»",
    frac14: "¼", frac12: "½", frac34: "¾", iquest: "¿",
    Agrave: "À", Aacute: "Á", Acirc: "Â", Atilde: "Ã", Auml: "Ä", Aring: "Å", AElig: "Æ",
    Ccedil: "Ç", Egrave: "È", Eacute: "É", Ecirc: "Ê", Euml: "Ë", Igrave: "Ì", Iacute: "Í",
    Icirc: "Î", Iuml: "Ï", ETH: "Ð", Ntilde: "Ñ", Ograve: "Ò", Oacute: "Ó", Ocirc: "Ô",
    Otilde: "Õ", Ouml: "Ö", times: "×", Oslash: "Ø", Ugrave: "Ù", Uacute: "Ú", Ucirc: "Û",
    Uuml: "Ü", Yacute: "Ý", THORN: "Þ", szlig: "ß",
    agrave: "à", aacute: "á", acirc: "â", atilde: "ã", auml: "ä", aring: "å", aelig: "æ",
    ccedil: "ç", egrave: "è", eacute: "é", ecirc: "ê", euml: "ë", igrave: "ì", iacute: "í",
    icirc: "î", iuml: "ï", eth: "ð", ntilde: "ñ", ograve: "ò", oacute: "ó", ocirc: "ô",
    otilde: "õ", ouml: "ö", divide: "÷", oslash: "ø", ugrave: "ù", uacute: "ú", ucirc: "û",
    uuml: "ü", yacute: "ý", thorn: "þ", yuml: "ÿ",
    OElig: "Œ", oelig: "œ", Scaron: "Š", scaron: "š", Yuml: "Ÿ", fnof: "ƒ", circ: "ˆ",
    tilde: "˜", ensp: "\u2002", emsp: "\u2003", thinsp: "\u2009", zwnj: "\u200C",
    zwj: "\u200D", lrm: "\u200E", rlm: "\u200F", ndash: "–", mdash: "—", horbar: "―",
    lsquo: "‘", rsquo: "’", sbquo: "‚", ldquo: "“", rdquo: "”", bdquo: "„", dagger: "†",
    Dagger: "‡", bull: "•", hellip: "…", permil: "‰", prime: "′", Prime: "″", lsaquo: "‹",
    rsaquo: "›", oline: "‾", frasl: "⁄", euro: "€", trade: "™", TRADE: "™", larr: "←",
    rarr: "→", uarr: "↑", darr: "↓", harr: "↔", minus: "−", le: "≤", ge: "≥", ne: "≠",
    asymp: "≈", infin: "∞", check: "✓", star: "☆", starf: "★", Tab: "\t", NewLine: "\n",
  }),
);

/**
 * HTML maps numeric references in 0x80–0x9F to their Windows-1252 characters (WHATWG HTML,
 * "numeric character reference end state"). Code points not listed keep their value.
 */
const WINDOWS_1252: Readonly<Record<number, number>> = Object.freeze({
  0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x0192, 0x84: 0x201e, 0x85: 0x2026, 0x86: 0x2020,
  0x87: 0x2021, 0x88: 0x02c6, 0x89: 0x2030, 0x8a: 0x0160, 0x8b: 0x2039, 0x8c: 0x0152,
  0x8e: 0x017d, 0x91: 0x2018, 0x92: 0x2019, 0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022,
  0x96: 0x2013, 0x97: 0x2014, 0x98: 0x02dc, 0x99: 0x2122, 0x9a: 0x0161, 0x9b: 0x203a,
  0x9c: 0x0153, 0x9e: 0x017e, 0x9f: 0x0178,
});

const ENTITY_RE = /&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([A-Za-z][A-Za-z0-9]*));/g;

function decodeCodePoint(cp: number): string {
  // NUL, surrogates and values past U+10FFFF become U+FFFD, as browsers do.
  if (!Number.isFinite(cp) || cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
    return "\uFFFD";
  }
  return String.fromCodePoint(WINDOWS_1252[cp] ?? cp);
}

/**
 * Decodes HTML character references in one pass: named entities from a fixed table (see
 * `NAMED_ENTITIES`), decimal `&#NNN;` and hexadecimal `&#xHH;`. A reference must end with `;`.
 * Unknown named entities are left unchanged. One pass only, so `&amp;lt;` becomes `&lt;`.
 * Returns `""` for a non-string.
 */
export function decodeEntities(s: string): string {
  if (typeof s !== "string") return "";
  if (!s.includes("&")) return s;
  return s.replace(ENTITY_RE, (whole, dec?: string, hex?: string, name?: string) => {
    if (dec !== undefined) return decodeCodePoint(Number.parseInt(dec, 10));
    if (hex !== undefined) return decodeCodePoint(Number.parseInt(hex, 16));
    if (name !== undefined && Object.hasOwn(NAMED_ENTITIES, name)) return NAMED_ENTITIES[name] ?? whole;
    return whole;
  });
}

// ---------------------------------------------------------------------------------------------
// HTML tags
// ---------------------------------------------------------------------------------------------

/**
 * Tags that separate words when rendered. {@link stripHtml} replaces these with one space so
 * `<p>talent</p><p>pipeline</p>` cannot become `talentpipeline`; every other tag is removed
 * without a space so `<b>T</b>alent` stays `Talent`.
 */
const BLOCK_TAGS: ReadonlySet<string> = new Set([
  "address", "article", "aside", "blockquote", "br", "dd", "details", "dialog", "div", "dl",
  "dt", "fieldset", "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5",
  "h6", "header", "hr", "li", "main", "nav", "ol", "p", "pre", "section", "summary", "table",
  "tbody", "td", "tfoot", "th", "thead", "tr", "ul", "option", "img", "caption",
]);

/** Elements whose content is not text and is dropped together with the tags. */
const RAW_TEXT_TAGS: ReadonlySet<string> = new Set(["script", "style", "template", "noscript"]);

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isTagNameChar(code: number): boolean {
  return isAsciiLetter(code) || (code >= 48 && code <= 57) || code === 45 || code === 58;
}

/** ASCII-only lower-casing; keeps the string length (and so every index) unchanged. */
function asciiLower(s: string): string {
  return s.replace(/[A-Z]+/g, (m) => m.toLowerCase());
}

/**
 * Removes HTML markup: element tags (`<p>`, `</div>`, `<br/>`), comments (`<!-- -->`),
 * declarations (`<!DOCTYPE>`, `<![CDATA[`) and processing instructions (`<?x?>`). The content
 * of `script`, `style`, `template` and `noscript` elements is removed too. Block-level tags are
 * replaced by one space, other tags by nothing. A `<` that does not start a tag (as in `a < b`)
 * is kept, as is a tag with no closing `>` before the next `<`. Entities are not decoded.
 * Returns `""` for a non-string.
 */
export function stripHtml(s: string): string {
  if (typeof s !== "string") return "";
  if (!s.includes("<")) return s;

  const n = s.length;
  const lower = asciiLower(s);
  const out: string[] = [];
  let i = 0; // start of the text not yet copied to `out`
  let from = 0; // where to look for the next `<`
  let noMoreGt = false; // set once a search for `>` has failed; later searches would fail too

  const findGt = (start: number): number => {
    if (noMoreGt) return -1;
    const at = s.indexOf(">", start);
    if (at < 0) noMoreGt = true;
    return at;
  };

  while (from < n) {
    const lt = s.indexOf("<", from);
    if (lt < 0) break;
    const c1 = s.charCodeAt(lt + 1);

    // Comment: everything up to `-->`, or the rest of the input if it never closes.
    if (s.startsWith("<!--", lt)) {
      out.push(s.slice(i, lt));
      const end = s.indexOf("-->", lt + 4);
      i = from = end < 0 ? n : end + 3;
      continue;
    }

    // Declaration or processing instruction: up to the next `>`.
    if (c1 === 33 /* ! */ || c1 === 63 /* ? */) {
      const end = findGt(lt + 2);
      if (end < 0) {
        from = lt + 1;
        continue;
      }
      out.push(s.slice(i, lt));
      i = from = end + 1;
      continue;
    }

    // Element tag: `<name ...>` or `</name ...>`, attributes may not contain `<` or `>`.
    const closing = c1 === 47; /* / */
    let k = closing ? lt + 2 : lt + 1;
    if (!isAsciiLetter(s.charCodeAt(k))) {
      from = lt + 1;
      continue;
    }
    const nameStart = k;
    while (k < n && isTagNameChar(s.charCodeAt(k))) k++;
    const name = lower.slice(nameStart, k);
    let end = k;
    while (end < n) {
      const c = s.charCodeAt(end);
      if (c === 62 /* > */ || c === 60 /* < */) break;
      end++;
    }
    if (end >= n || s.charCodeAt(end) !== 62) {
      from = lt + 1;
      continue;
    }

    out.push(s.slice(i, lt));
    out.push(BLOCK_TAGS.has(name) ? " " : "");
    i = from = end + 1;

    if (!closing && RAW_TEXT_TAGS.has(name)) {
      const close = lower.indexOf(`</${name}`, i);
      if (close < 0) {
        i = from = n;
      } else {
        const closeEnd = findGt(close + 2 + name.length);
        i = from = closeEnd < 0 ? n : closeEnd + 1;
      }
    }
  }

  out.push(s.slice(i));
  return out.join("");
}

// ---------------------------------------------------------------------------------------------
// Whitespace and Normalized_Text
// ---------------------------------------------------------------------------------------------

/**
 * Collapses every run of whitespace (the JavaScript `\s` set, which includes U+00A0 and other
 * Unicode spaces and line terminators) to one ASCII space and trims both ends. Letter case is
 * preserved. Returns `""` for a non-string.
 */
export function collapseWhitespace(s: string): string {
  if (typeof s !== "string") return "";
  return s.replace(/\s+/g, " ").trim();
}

/**
 * Produces Normalized_Text: decode HTML entities, remove HTML tags, convert to lower case,
 * collapse every whitespace run to one space and trim. Returns `""` for a non-string.
 * (The Greenhouse normalizer's double decode, Requirement 6.5, is done there, not here.)
 */
export function normalizeText(s: string): string {
  if (typeof s !== "string") return "";
  return collapseWhitespace(stripHtml(decodeEntities(s)).toLowerCase());
}

// ---------------------------------------------------------------------------------------------
// Phrase_Match
// ---------------------------------------------------------------------------------------------

/** One Phrase_Match: where it starts in the haystack and how many UTF-16 code units it spans. */
export interface PhraseMatch {
  /** Index (UTF-16 code units) in the haystack of the first character of the match. */
  readonly index: number;
  /** Length (UTF-16 code units) of the matched text in the haystack. */
  readonly length: number;
}

// Escapes the RegExp syntax characters. In `u` mode only these may be backslash-escaped.
const REGEXP_SYNTAX_RE = /[\\^$.*+?()[\]{}|/]/g;

/**
 * Builds the matcher for a phrase, or `null` for a phrase with no non-whitespace character.
 * Whitespace runs in the phrase become `\s+`; letters and digits (`\p{L}`, `\p{M}`, `\p{Nd}`)
 * may not touch either end of the match.
 */
function phraseRegExp(phrase: string): RegExp | null {
  if (typeof phrase !== "string") return null;
  const words = collapseWhitespace(phrase);
  if (words === "") return null;
  const body = words
    .split(" ")
    .map((w) => w.replace(REGEXP_SYNTAX_RE, "\\$&"))
    .join("\\s+");
  try {
    return new RegExp(`(?<![\\p{L}\\p{M}\\p{Nd}])${body}(?![\\p{L}\\p{M}\\p{Nd}])`, "giu");
  } catch {
    return null;
  }
}

/**
 * Returns the first Phrase_Match of `phrase` in `haystack`, or `null` when there is none:
 * a case-insensitive occurrence in which any whitespace run (in the phrase or the haystack)
 * counts as one space, and the characters immediately before and after are each neither a
 * letter nor a digit, or are the text boundary. Intended for Normalized_Text haystacks but
 * correct on any string. `null` for an empty or non-string phrase or a non-string haystack.
 */
export function phraseMatch(haystack: string, phrase: string): PhraseMatch | null {
  return phraseMatches(haystack, phrase)[0] ?? null;
}

/**
 * Returns every non-overlapping Phrase_Match of `phrase` in `haystack`, left to right
 * (see {@link phraseMatch}). `[]` when there is none.
 */
export function phraseMatches(haystack: string, phrase: string): PhraseMatch[] {
  if (typeof haystack !== "string" || haystack === "") return [];
  const re = phraseRegExp(phrase);
  if (re === null) return [];
  const found: PhraseMatch[] = [];
  for (const m of haystack.matchAll(re)) {
    found.push({ index: m.index, length: m[0].length });
  }
  return found;
}

// ---------------------------------------------------------------------------------------------
// UTC_Date
// ---------------------------------------------------------------------------------------------

/**
 * Formats Epoch_Ms as a UTC_Date, `YYYY-MM-DD` in UTC (fractional milliseconds are truncated).
 * Years outside 0000–9999 use the ISO 8601 expanded form (`+275760-09-13`). Returns `""` for a
 * non-number, a non-finite number or a value outside the JavaScript Date range (±8.64e15 ms).
 */
export function toUtcDate(epochMs: number): string {
  if (typeof epochMs !== "number" || !Number.isFinite(epochMs)) return "";
  const d = new Date(epochMs);
  if (Number.isNaN(d.getTime())) return "";
  const iso = d.toISOString();
  return iso.slice(0, iso.indexOf("T"));
}
