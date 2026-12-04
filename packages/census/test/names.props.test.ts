// Property tests for company-name normalization (census-mcp design.md, Properties 1–3).

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { normalizeCompanyName } from "../src/pure/names.js";
import { arbAnyName, arbAsciiName, arbPunctuationInsertion } from "./arbitraries.js";

describe("normalizeCompanyName properties", () => {
  // Feature: census-mcp, Property 1: Name normalization is idempotent
  // **Validates: Requirements 3.1, 3.2, 3.3**
  it("Property 1: Name normalization is idempotent", () => {
    fc.assert(
      fc.property(arbAnyName, (s) => {
        const once = normalizeCompanyName(s);
        expect(normalizeCompanyName(once)).toBe(once);
      }),
      { numRuns: 500 },
    );
  });

  // Feature: census-mcp, Property 2: Name normalization ignores ASCII case
  // **Validates: Requirements 3.4**
  it("Property 2: Name normalization ignores ASCII case", () => {
    fc.assert(
      fc.property(arbAsciiName, (s) => {
        const n = normalizeCompanyName(s);
        expect(normalizeCompanyName(s.toUpperCase())).toBe(n);
        expect(normalizeCompanyName(s.toLowerCase())).toBe(n);
      }),
      { numRuns: 500 },
    );
  });

  // Feature: census-mcp, Property 3: Name normalization ignores punctuation
  // **Validates: Requirements 3.5**
  it("Property 3: Name normalization ignores punctuation", () => {
    fc.assert(
      fc.property(
        arbAnyName.chain((s) => fc.tuple(fc.constant(s), arbPunctuationInsertion(s))),
        ([s, punctuated]) => {
          expect(normalizeCompanyName(punctuated)).toBe(normalizeCompanyName(s));
        },
      ),
      { numRuns: 500 },
    );
  });
});
