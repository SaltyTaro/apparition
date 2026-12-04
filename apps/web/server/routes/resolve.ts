// The handler behind `GET /api/resolve?q=&mask=` (design.md "API Routes"; Requirements 20.1–20.5).
//
// It lives outside `app/api/resolve/route.ts` because Next.js route files may only export known
// names (`GET`, `runtime`, `dynamic`, …). Tests import `handleResolve` from here with injected
// deps, limiter, resolve cache and Mask_Registry.
//
// - The per-IP limiter runs first, before `q` is read, so a limited client never reaches an
//   upstream fetch: 429 `rate-limited` with `Cache-Control: no-store` (Requirement 20.5).
// - Then `resolveCompany(q)`: 200 → `{ boards, coverage }`; 400 bad-request; 503 upstream-busy.
// - Never throws: `guard` turns anything unexpected into a 502 upstream-error.

import { parseMask } from "../../lib/intake";
import type { Lru } from "../../lib/lru";
import { uiErrorMessage } from "../../lib/messages";
import { clientIp, resolveLimiter, type MaskRegistry, type RateLimiter } from "../caches";
import { guard, respondError, respondOk } from "../http";
import { resolveCompany, type ResolvedBoard } from "../resolve-service";
import type { ServerDeps } from "../types";

/** Test seams: a fresh limiter, resolve cache and Mask_Registry. */
export interface HandleResolveOptions {
  /** Defaults to the process-wide resolve limiter. */
  limiter?: RateLimiter;
  /** Defaults to the process-wide `resolveLru`. */
  resolveLru?: Lru<ResolvedBoard[]>;
  /** Defaults to the process-wide Mask_Registry. */
  registry?: MaskRegistry;
}

export function handleResolve(
  request: Request,
  deps: ServerDeps,
  options: HandleResolveOptions = {},
): Promise<Response> {
  return guard(async () => {
    const params = new URL(request.url).searchParams;
    const masked = parseMask(params);
    const { registry, resolveLru } = options;
    const common = { masked, log: deps.log, ...(registry !== undefined ? { registry } : {}) };

    const limiter = options.limiter ?? resolveLimiter();
    if (limiter.hit(clientIp(request.headers)).limited) {
      // respondError sets `Cache-Control: no-store` for every non-200 status.
      return respondError(
        { kind: "rate-limited", status: 429, message: uiErrorMessage("rate-limited") },
        common,
      );
    }

    // A missing `q` is passed as undefined, which the service answers with 400 bad-request.
    const q = params.get("q") ?? undefined;
    const result = await resolveCompany(q, deps, resolveLru !== undefined ? { resolveLru } : {});
    if (!result.ok) return respondError(result.error, common);

    const boards = result.value;
    return respondOk({ boards }, { ...common, boards });
  }, deps.log);
}
