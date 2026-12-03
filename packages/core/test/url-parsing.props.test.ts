// Property tests for posting URL parsing and formatting (design.md, Property 9; tasks 4.3, 4.4).

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { formatPostingUrl, parsePostingUrl } from "../src/parse-url.js";
import type { PostingRef } from "../src/types.js";
import { boardSegment, postingId, PROVIDERS } from "./arbitraries.js";

/** A PostingRef with a Board_Segment_Rule board and a provider-valid id (lower-case UUIDs). */
const roundTripRef: fc.Arbitrary<PostingRef> = fc
  .constantFrom(...PROVIDERS)
  .chain((provider) =>
    fc.record(
      { provider: fc.constant(provider), board: boardSegment, id: postingId(provider) },
      { noNullPrototype: true },
    ),
  );

/** Any UTF-16 code unit, including control characters and lone surrogates (invalid Unicode). */
const codeUnit: fc.Arbitrary<string> = fc
  .integer({ min: 0, max: 0xffff })
  .map((c) => String.fromCharCode(c));

/** Canonical posting URLs, plus `gh_jid` links on a host that is not a Supported_Host. */
const canonicalUrl: fc.Arbitrary<string> = fc.oneof(
  roundTripRef.map((ref) => formatPostingUrl(ref) ?? ""),
  postingId("greenhouse").map((id) => `https://careers.example.com/jobs?gh_jid=${id}`),
);

/** Valid URLs with variations the parser accepts or must reject (Requirements 3.5, 3.9). */
const validUrl: fc.Arbitrary<string> = fc
  .tuple(
    canonicalUrl,
    fc.constantFrom("", " ", "\t", "\n "),
    fc.boolean(),
    fc.constantFrom("", "/", "/apply", "/application", "//", "#frag", "?x=1", "%2F"),
    fc.constantFrom("https://", "http://", "HTTPS://", "ftp://", "https://u:p@", "https://", ""),
    fc.constantFrom("", "", ":443", ":8080"),
  )
  .map(([url, pad, upperHost, suffix, scheme, port]) => {
    const rest = url.replace(/^https:\/\//, "");
    const slash = rest.indexOf("/");
    const host = slash === -1 ? rest : rest.slice(0, slash);
    const path = slash === -1 ? "" : rest.slice(slash);
    const shownHost = upperHost ? host.toUpperCase() : host;
    return `${pad}${scheme}${shownHost}${port}${path}${suffix}${pad}`;
  });

/** Strings around and beyond the 2048-character limit, including valid-URL prefixes. */
const longString: fc.Arbitrary<string> = fc.oneof(
  fc
    .tuple(canonicalUrl, fc.integer({ min: 2040, max: 2060 }))
    .map(([url, len]) => `${url}#${"a".repeat(len)}`.slice(0, len)),
  fc.string({ unit: codeUnit, minLength: 2040, maxLength: 5000 }),
);

/** Every input class Property 9b names: unicode/control strings, long strings, URLs, anything. */
const anyParserInput: fc.Arbitrary<unknown> = fc.oneof(
  fc.string({ unit: codeUnit, maxLength: 200 }),
  fc.string({ unit: "binary", maxLength: 200 }),
  validUrl,
  fc.tuple(validUrl, fc.string({ unit: codeUnit, maxLength: 8 })).map(([u, s]) => u + s),
  longString,
  fc.anything(),
  fc.constantFrom<unknown>(undefined, null, 0, NaN, Infinity, 1n, {}, [], () => "x", Symbol("u")),
);

describe("URL parsing properties", () => {
  // Feature: core-engine, Property 9a: For all PostingRef values with a `board` satisfying the
  // Board_Segment_Rule and an `id` valid for their Provider (1–20 decimal digits for Greenhouse, a
  // lower-case canonical UUID for Lever and Ashby), `parsePostingUrl(formatPostingUrl(ref))`
  // returns a PostingRef equal to the input.
  // **Validates: Requirements 3.13, 3.11, 3.12**
  it("Property 9a: URL parsing (format/parse round-trip)", () => {
    fc.assert(
      fc.property(roundTripRef, (ref) => {
        const url = formatPostingUrl(ref);
        expect(typeof url).toBe("string");
        expect(parsePostingUrl(url)).toStrictEqual(ref);
      }),
      { numRuns: 200 },
    );
  });

  // Feature: core-engine, Property 9b: For all string inputs (and non-string values),
  // `parsePostingUrl` returns either `null` or a PostingRef whose `provider` is a valid Provider,
  // and never throws.
  // **Validates: Requirements 3.14, 3.9, 3.10**
  it("Property 9b: URL parsing (parser totality)", () => {
    fc.assert(
      fc.property(anyParserInput, (input) => {
        // A throw propagates out of the predicate, and fast-check reports it as a counterexample.
        const result = parsePostingUrl(input);
        if (result === null) return;
        expect(typeof result).toBe("object");
        expect(PROVIDERS).toContain(result.provider);
        expect(typeof result.id).toBe("string");
      }),
      { numRuns: 500 },
    );
  });
});
