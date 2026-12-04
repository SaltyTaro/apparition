import { describe, expect, it } from "vitest";

// Same key as test/setup.ts; Symbol.for keeps this test independent of module identity.
const UNEXPECTED_FETCH_CALLS = Symbol.for("apparition.web.unexpectedFetchCalls");

describe("test setup: global fetch stub", () => {
  it("throws when the global fetch is called and records the call", () => {
    expect(() => fetch("https://api.lever.co/v0/postings/x")).toThrow(
      /Global fetch was called in a test/,
    );
    const log = (globalThis as Record<symbol, unknown>)[UNEXPECTED_FETCH_CALLS] as string[];
    expect(log).toEqual(["https://api.lever.co/v0/postings/x"]);
    // Clear the record so the setup's afterEach does not fail this deliberate call.
    log.length = 0;
  });

  it("starts each test with an empty call record", () => {
    const log = (globalThis as Record<symbol, unknown>)[UNEXPECTED_FETCH_CALLS] as string[];
    expect(log).toEqual([]);
  });
});
