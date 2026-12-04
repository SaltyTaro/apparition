import { describe, expect, it } from "vitest";

import { SPAN_CLOSE, SPAN_OPEN, span, stripSpans } from "../src/format/span.js";

describe("span", () => {
  it("wraps a value in ⟦ ⟧", () => {
    expect(span("Senior Engineer")).toBe("⟦Senior Engineer⟧");
    expect(SPAN_OPEN + SPAN_CLOSE).toBe("⟦⟧");
  });

  it("replaces delimiters inside the value so spans never nest", () => {
    expect(span("a⟦b⟧c⟧")).toBe("⟦a[b]c]⟧");
  });

  it("keeps newlines inside the span", () => {
    expect(stripSpans(`Title: ${span("line one\nline two")}.`)).toBe("Title: .");
  });
});

describe("stripSpans", () => {
  it("removes every span and keeps the authored text", () => {
    const text = `Posting ${span("Data ⟦Engineer⟧")} at ${span("Acme")}. Source: ${span("https://x.test/a")}`;
    expect(stripSpans(text)).toBe("Posting  at . Source: ");
  });

  it("leaves text without spans unchanged", () => {
    expect(stripSpans("Haunted · 62")).toBe("Haunted · 62");
  });
});
