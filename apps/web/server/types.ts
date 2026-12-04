// Shared types for the Web_App's server I/O layer (design.md "Server services").

import type { RetrievalLog } from "./fetch-stack";

/** Server-side log sink. Messages never include secrets or upstream response bodies. */
export interface ServerLog {
  warn(message: string, detail?: Record<string, unknown>): void;
  error(message: string, detail?: Record<string, unknown>): void;
}

/** Everything the services need from the outside world, injected so tests can replace it. */
export interface ServerDeps {
  /** The full Fetch_Stack (`createFetchStack`), passed to every core `fetchBoard` call. */
  fetch: typeof fetch;
  /** Current time, Epoch_Ms: `Date.now` in production, fixed in tests and fixture mode. */
  now(): number;
  /** Real network retrieval time per upstream URL, used by `withTrueRetrievalTime`. */
  retrievals: RetrievalLog;
  log: ServerLog;
}
