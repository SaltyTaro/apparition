// Vitest setup for apps/web.
//
// 1. Any call to the global `fetch` fails the current test, the same pattern as
//    packages/core/test/setup.ts. Server code gets its fetch injected (serverDeps / fixtureFetch),
//    so tests pass a fake. The stub throws and also records the call, so the afterEach hook still
//    fails the test when code under test catches the thrown error.
// 2. Component tests (`*.test.tsx`) must run in jsdom (see vitest.config.ts).
// 3. `@testing-library/react` cleanup runs after each test that has a DOM.
import { afterEach, beforeEach, expect } from "vitest";

/** Global key under which unexpected fetch calls are recorded (shared with setup.test.ts). */
export const UNEXPECTED_FETCH_CALLS = Symbol.for("apparition.web.unexpectedFetchCalls");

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
      "web tests never touch the network.",
  );
};

// Reinstall before every test in case a test replaced or restored the global.
beforeEach(() => {
  callLog().length = 0;
  globalThis.fetch = forbiddenFetch;

  const testPath = expect.getState().testPath ?? "";
  if (testPath.endsWith(".test.tsx") && typeof document === "undefined") {
    throw new Error(
      `${testPath} is a component test but runs without a DOM. ` +
        "Add `// @vitest-environment jsdom` as its first line.",
    );
  }
});

afterEach(async () => {
  // Only DOM tests can have mounted components; node tests skip loading react-dom.
  if (typeof document !== "undefined") {
    const { cleanup } = await import("@testing-library/react");
    cleanup();
  }

  const calls = callLog().splice(0);
  if (calls.length > 0) {
    throw new Error(
      `Test called the global fetch ${calls.length} time(s): ${calls.join(", ")}. ` +
        "Inject a fake fetch instead.",
    );
  }
});
