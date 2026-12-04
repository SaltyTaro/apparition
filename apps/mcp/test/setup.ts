// Vitest setup for apps/mcp (Requirement 24.4): any call to the global `fetch` fails the current
// test. The MCP server does I/O only through the `fetch` in its Context, so tests must pass a fake.
// Follows packages/census/test/setup.ts.
//
// The stub throws, and it also records the call. The recording matters because code under test
// may catch the thrown error (for example a fetch stack turning it into a network failure);
// the afterEach hook still fails the test in that case.
import { afterEach, beforeEach } from "vitest";

/** Global key under which unexpected fetch calls are recorded. */
export const UNEXPECTED_FETCH_CALLS = Symbol.for("apparition.mcp.unexpectedFetchCalls");

type CallLog = string[];
type GlobalWithLog = typeof globalThis & { [UNEXPECTED_FETCH_CALLS]?: CallLog };

function callLog(): CallLog {
  const g = globalThis as GlobalWithLog;
  g[UNEXPECTED_FETCH_CALLS] ??= [];
  return g[UNEXPECTED_FETCH_CALLS];
}

function describeInput(input: unknown): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  if (input instanceof Request) return input.url;
  return String(input);
}

const forbiddenFetch: typeof fetch = (input) => {
  const target = describeInput(input);
  callLog().push(target);
  throw new Error(
    `Global fetch was called in a test (${target}). Inject a fake fetch instead; ` +
      "MCP tests never touch the network.",
  );
};

// Reinstall before every test in case a test replaced or restored the global.
beforeEach(() => {
  callLog().length = 0;
  globalThis.fetch = forbiddenFetch;
});

afterEach(() => {
  const calls = callLog().splice(0);
  if (calls.length > 0) {
    throw new Error(
      `Test called the global fetch ${calls.length} time(s): ${calls.join(", ")}. ` +
        "Inject a fake fetch instead.",
    );
  }
});
