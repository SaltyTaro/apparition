import { containsBannedTerm } from "@apparition/census";
import { describe, expect, it } from "vitest";

import rawMessages from "../../../content/mcp/messages.json" with { type: "json" };
import { friendlyError, type FriendlyErrorKind, type ToolResult } from "../src/errors.js";
import { stripSpans } from "../src/format/span.js";
import {
  ERROR_PLACEHOLDERS,
  EXPLANATION_KEYS,
  FRIENDLY_ERROR_KINDS,
  MESSAGES,
  fillTemplate,
  parseMessages,
} from "../src/messages.js";

describe("content/mcp/messages.json", () => {
  it("has every error and explanation sentence, none with a Banned_Term", () => {
    for (const kind of FRIENDLY_ERROR_KINDS) expect(containsBannedTerm(MESSAGES.errors[kind])).toBe(false);
    for (const key of EXPLANATION_KEYS) expect(containsBannedTerm(MESSAGES.explanations[key])).toBe(false);
  });

  it("uses the design's sentences for the board errors", () => {
    expect(MESSAGES.errors["unsupported-board"]).toBe(
      "We can't read this board yet. Apparition reads Greenhouse, Lever and Ashby job boards.",
    );
    expect(MESSAGES.errors["board-busy"]).toBe("The job board is busy right now. Try again in a few minutes.");
    expect(MESSAGES.errors["census-unavailable"]).toContain("npm run census");
  });

  it("rejects a template with a Banned_Term or a wrong placeholder", () => {
    const banned = structuredClone(rawMessages) as { errors: Record<string, string> };
    banned.errors["board-busy"] = "This board is a sc\u0061m.";
    expect(() => parseMessages(banned)).toThrow(/voice rule/);
    const wrong = structuredClone(rawMessages) as { errors: Record<string, string> };
    wrong.errors["no-board-found"] = "No board for {name}.";
    expect(() => parseMessages(wrong)).toThrow(/placeholders/);
  });
});

describe("fillTemplate", () => {
  it("fills placeholders once and refuses a missing value", () => {
    expect(fillTemplate("A {x} b", { x: "{y}" })).toBe("A {y} b");
    expect(() => fillTemplate("A {x}", {})).toThrow(/\{x\}/);
  });
});

describe("friendlyError", () => {
  const params: Record<string, unknown> = {
    "invalid-arguments": { expected: '{ "company": "Acme" }' },
    "posting-not-listed": { sourceUrl: "https://boards-api.greenhouse.io/v1/boards/acme/jobs", retrievedAt: Date.UTC(2026, 0, 2, 3, 4, 5, 678) },
    "no-board-found": { company: "Acme ⟦Labs⟧ sc\u0061m" },
  };

  it("builds an isError result whose text equals error.message for every kind", () => {
    for (const kind of FRIENDLY_ERROR_KINDS) {
      const args = ERROR_PLACEHOLDERS[kind].length > 0 ? [params[kind]] : [];
      // Untyped call: the loop covers every kind, so the per-kind parameter types don't apply.
      const anyKind = friendlyError as (k: FriendlyErrorKind, ...a: unknown[]) => ToolResult;
      const r = anyKind(kind, ...args);
      const { error } = r.structuredContent as { error: { kind: string; message: string; expected?: string } };
      expect(r.isError).toBe(true);
      expect(error.kind).toBe(kind);
      expect(r.content).toEqual([{ type: "text", text: error.message }]);
      expect(error.message).not.toMatch(/\{[A-Za-z]+\}|Error:|\n\s+at /);
      expect(containsBannedTerm(stripSpans(error.message))).toBe(false);
    }
  });

  it("puts expected in the message and the structured error", () => {
    const r = friendlyError("invalid-arguments", { expected: '{ "url": "https://…" }' });
    expect(r.structuredContent).toEqual({
      error: {
        kind: "invalid-arguments",
        message: 'These arguments are not in the form this tool expects. Expected: { "url": "https://…" }.',
        expected: '{ "url": "https://…" }',
      },
    });
  });

  it("wraps source values in spans and writes UTC times", () => {
    const listed = friendlyError("posting-not-listed", {
      sourceUrl: "https://api.lever.co/v0/postings/acme?mode=json",
      retrievedAt: Date.UTC(2026, 0, 2, 3, 4, 5, 678),
    });
    expect(listed.content[0].text).toContain(
      "Source: ⟦https://api.lever.co/v0/postings/acme?mode=json⟧, retrieved 2026-01-02T03:04:05Z.",
    );
    const none = friendlyError("no-board-found", { company: "Acme ⟦Labs⟧" });
    expect(none.content[0].text).toContain("under ⟦Acme [Labs]⟧.");
  });
});
