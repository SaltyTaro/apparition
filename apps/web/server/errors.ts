// Maps Core_Library adapter failures to the UiErrors the Check_API and Company_API return
// (task 5.6; design.md "AdapterError → UiError"; Requirements 9.4, 9.6, 9.7, 18.4–18.6, 19.3–19.5).
//
// Messages come only from `lib/messages.ts`, so a UiError never carries an upstream response body
// or an adapter's own error message.

import { AdapterError } from "@apparition/core";
import type { Provider } from "@apparition/core";
import { uiErrorMessage } from "../lib/messages";
import type { UiError, UiErrorKind } from "../lib/types";

/** Receives a line about a server-side bug. Injected so tests and routes choose the sink. */
export type BugLog = (message: string, detail?: Record<string, unknown>) => void;

/** The message `allowlistedFetch` rejects with when a URL leaves `API_HOSTS` (task 5.1). */
export const HOST_NOT_ALLOWED = "host not allowed";

function uiError(kind: UiErrorKind, status: number, provider?: Provider): UiError {
  return { kind, status, message: uiErrorMessage(kind, provider) };
}

/**
 * True when `err`, or any error in its `cause` chain, is the allowlist's
 * `TypeError("host not allowed")`. Adapters wrap `fetch` rejections as `network` AdapterErrors with
 * the original rejection as `cause`, so the TypeError usually arrives one level down.
 */
export function isHostNotAllowed(err: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = err;
  while (current instanceof Error && !seen.has(current)) {
    if (current instanceof TypeError && current.message === HOST_NOT_ALLOWED) return true;
    seen.add(current);
    current = current.cause;
  }
  return false;
}

/**
 * The UiError for an error thrown while fetching a board.
 *
 * - `unsupported-provider` / `invalid-board` → 400 bad-request
 * - `not-found` → 404 board-not-found, naming the provider
 * - `rate-limited` → 503 upstream-busy
 * - `server-error`, `http-error`, `malformed`, `network`, and anything else → 502 upstream-error
 *
 * A `TypeError("host not allowed")` means our own code built a URL outside the allowlist. It is
 * logged through `log` as a bug and still answered with a 502 upstream-error.
 */
export function mapAdapterError(err: unknown, provider: Provider, log?: BugLog): UiError {
  if (isHostNotAllowed(err)) {
    log?.("bug: adapter requested a host outside API_HOSTS", {
      provider,
      ...(err instanceof AdapterError && err.url !== undefined ? { url: err.url } : {}),
    });
    return uiError("upstream-error", 502);
  }
  if (err instanceof AdapterError) {
    switch (err.kind) {
      case "unsupported-provider":
      case "invalid-board":
        return uiError("bad-request", 400);
      case "not-found":
        return uiError("board-not-found", 404, provider);
      case "rate-limited":
        return uiError("upstream-busy", 503);
      case "server-error":
      case "http-error":
      case "malformed":
      case "network":
        return uiError("upstream-error", 502);
    }
  }
  return uiError("upstream-error", 502);
}
