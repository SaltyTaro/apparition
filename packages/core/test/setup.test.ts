import { describe, expect, it } from "vitest";

// Same key as test/setup.ts; Symbol.for keeps this test independent of module identity.
const UNEXPECTED_FETCH_CALLS = Symbol.for("apparition.core.unexpectedFetchCalls");

describe("test setup: global fetch stub (Requirement 10.8)", () => {
  it("throws when the global fetch is called and records the call", () => {
    expect(() => fetch("https://boards-api.greenhouse.io/v1/boards/x/jobs")).toThrow(
      /Global fetch was called in a test/,
    );
    const log = (globalThis as Record<symbol, unknown>)[UNEXPECTED_FETCH_CALLS] as string[];
    expect(log).toEqual(["https://boards-api.greenhouse.io/v1/boards/x/jobs"]);
    // Clear the record so the setup's afterEach does not fail this deliberate call.
    log.length = 0;
  });

  it("starts each test with an empty call record", () => {
    const log = (globalThis as Record<symbol, unknown>)[UNEXPECTED_FETCH_CALLS] as string[];
    expect(log).toEqual([]);
  });
});
