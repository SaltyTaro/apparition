// Friendly_Errors for board failures (census-mcp design.md "errors.ts: AdapterError mapping";
// Requirements 15.11, 15.15).
import { AdapterError, type AdapterErrorKind } from "@apparition/core";
import { containsBannedTerm } from "@apparition/census";
import { OfflineMissError } from "@apparition/census/io";
import { describe, expect, it } from "vitest";

import { adapterErrorKind, adapterErrorResult, friendlyError, isOfflineMiss, type ToolResult } from "../src/errors.js";
import { MESSAGES, type FriendlyErrorKind } from "../src/messages.js";

/** The design's Friendly_Error for every core AdapterErrorKind. */
const EXPECTED: Record<AdapterErrorKind, FriendlyErrorKind> = {
  "not-found": "board-not-found",
  "rate-limited": "board-busy",
  "server-error": "board-busy",
  network: "board-unreachable",
  malformed: "board-unreadable",
  "http-error": "board-unreadable",
  "invalid-board": "unsupported-board",
  "unsupported-provider": "unsupported-board",
};

/** Internal detail that must never reach the caller. */
const SECRET_URL = "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true";
const INTERNAL = /AdapterError|OfflineMissError|TypeError|ECONNRESET|\n\s+at |\/home\/|\.ts\b|boards-api|internal detail/;

function adapterError(kind: AdapterErrorKind, cause?: unknown): AdapterError {
  return new AdapterError(kind, `internal detail for ${kind}`, {
    provider: "greenhouse",
    board: "acme",
    url: SECRET_URL,
    status: 503,
    ...(cause === undefined ? {} : { cause }),
  });
}

function expectFriendly(r: ToolResult, kind: FriendlyErrorKind): void {
  const message = MESSAGES.errors[kind];
  expect(r.isError).toBe(true);
  expect(r.structuredContent).toEqual({ error: { kind, message } });
  expect(r.content).toEqual([{ type: "text", text: message }]);
  expect(message).not.toMatch(INTERNAL);
  expect(containsBannedTerm(message)).toBe(false);
}

describe("adapterErrorResult", () => {
  it.each(Object.entries(EXPECTED) as [AdapterErrorKind, FriendlyErrorKind][])(
    "maps AdapterError %s to %s",
    (kind, friendly) => {
      const err = adapterError(kind, new TypeError("fetch failed: ECONNRESET"));
      expect(adapterErrorKind(err)).toBe(friendly);
      expectFriendly(adapterErrorResult(err), friendly);
    },
  );

  it("uses the requirement's sentences", () => {
    expect(adapterErrorResult(adapterError("not-found")).content[0].text).toMatch(/not found.*moved or closed/);
    expect(adapterErrorResult(adapterError("rate-limited")).content[0].text).toMatch(/busy.*few minutes/);
    expect(adapterErrorResult(adapterError("network")).content[0].text).toMatch(/could not be reached/);
    expect(adapterErrorResult(adapterError("malformed")).content[0].text).toMatch(/cannot read/);
  });

  it("maps a network error caused by an OfflineMissError to offline-miss", () => {
    const err = adapterError("network", new OfflineMissError(SECRET_URL));
    expect(adapterErrorKind(err)).toBe("offline-miss");
    expectFriendly(adapterErrorResult(err), "offline-miss");
  });

  it("finds an OfflineMissError deeper in the cause chain", () => {
    const err = adapterError("network", new Error("wrapped", { cause: new OfflineMissError() }));
    expectFriendly(adapterErrorResult(err), "offline-miss");
  });

  it("maps a bare OfflineMissError to offline-miss", () => {
    expectFriendly(adapterErrorResult(new OfflineMissError(SECRET_URL)), "offline-miss");
  });

  it.each([
    ["a TypeError", new TypeError("Cannot read properties of undefined (reading 'jobs') at /home/x/src/a.ts:1")],
    ["a string", "boom"],
    ["undefined", undefined],
    ["a plain object", { kind: "not-found" }],
  ])("maps %s to internal", (_, err) => {
    expectFriendly(adapterErrorResult(err), "internal");
  });
});

describe("isOfflineMiss", () => {
  it("is false for other errors and non-errors", () => {
    expect(isOfflineMiss(new Error("x"))).toBe(false);
    expect(isOfflineMiss(adapterError("network", new TypeError("fetch failed")))).toBe(false);
    expect(isOfflineMiss("OfflineMissError")).toBe(false);
    expect(isOfflineMiss(undefined)).toBe(false);
  });

  it("stops on a cause cycle", () => {
    const a = new Error("a");
    const b = new Error("b", { cause: a });
    (a as { cause?: unknown }).cause = b;
    expect(isOfflineMiss(a)).toBe(false);
  });
});

describe("friendlyError", () => {
  it("has no banned term and no internal detail in any error sentence", () => {
    for (const kind of new Set(Object.values(EXPECTED)).add("offline-miss").add("internal")) {
      expectFriendly(friendlyError(kind as "internal"), kind);
    }
  });
});
