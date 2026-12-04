// The handler behind `GET /api/check?url=&mask=` (design.md "API Routes"; Requirements 18.1–18.6).
//
// It lives outside `app/api/check/route.ts` because Next.js route files may only export known
// names (`GET`, `runtime`, `dynamic`, …). Tests import `handleCheck` from here with injected
// deps, caches, notices and Mask_Registry.
//
// - `url` (≤ 2048 characters, else treated as missing) and `mask` come from the query string via
//   `parseCheckQuery`; only `classifyIntake`'s `{ provider, board, id }` reaches a fetch.
// - 200 → `{ verdict, posting, description, board, coverage }` (`external` is not sent).
// - Errors → the CheckError's status and kind (400, 422, 404, 502, 503); posting-not-listed adds
//   `{ board }` so clients can link to the board record.
// - Never throws: `guard` turns anything unexpected into a 502 upstream-error.

import { parseCheckQuery } from "../../lib/intake";
import type { MaskRegistry } from "../caches";
import { checkPosting, type CheckServiceOptions } from "../check-service";
import { guard, respondError, respondOk } from "../http";
import type { ServerDeps } from "../types";

/** Test seams: a fresh check cache, fixture WARN notices and a fresh Mask_Registry. */
export interface HandleCheckOptions extends CheckServiceOptions {
  /** Defaults to the process-wide Mask_Registry. */
  registry?: MaskRegistry;
}

export function handleCheck(
  request: Request,
  deps: ServerDeps,
  options: HandleCheckOptions = {},
): Promise<Response> {
  return guard(async () => {
    const { url, masked } = parseCheckQuery(new URL(request.url).searchParams);
    const { registry, cache, loadNotices } = options;
    const serviceOptions: CheckServiceOptions = {
      ...(cache !== undefined ? { cache } : {}),
      ...(loadNotices !== undefined ? { loadNotices } : {}),
    };
    // A missing or over-long `url` is passed as undefined, which classifies as `empty` → 400.
    const outcome = await checkPosting(url, deps, serviceOptions);
    const common = { masked, log: deps.log, ...(registry !== undefined ? { registry } : {}) };

    if (!outcome.ok) {
      const { board } = outcome.error;
      return respondError(outcome.error, {
        ...common,
        boards: board !== undefined ? [board] : [],
        ...(board !== undefined ? { extra: { board } } : {}),
      });
    }

    const { verdict, posting, description, board } = outcome.value;
    return respondOk({ verdict, posting, description, board }, { ...common, boards: [board] });
  }, deps.log);
}
