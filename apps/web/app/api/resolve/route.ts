// GET /api/resolve?q=&mask= (Requirements 20.1–20.5). The logic lives in server/routes/resolve.ts,
// because a Next.js route file may only export the names Next.js knows.

import { serverDeps } from "../../../server/deps";
import { guard } from "../../../server/http";
import { handleResolve } from "../../../server/routes/resolve";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  // `serverDeps()` is inside `guard`, so a failure building the deps is a 502, not a throw.
  return guard(() => handleResolve(request, serverDeps()));
}
