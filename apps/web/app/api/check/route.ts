// GET /api/check?url=&mask= (Requirements 18.1–18.6). The logic lives in server/routes/check.ts,
// because a Next.js route file may only export the names Next.js knows.

import { serverDeps } from "../../../server/deps";
import { guard } from "../../../server/http";
import { handleCheck } from "../../../server/routes/check";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  // `serverDeps()` is inside `guard`, so a failure building the deps is a 502, not a throw.
  return guard(() => handleCheck(request, serverDeps()));
}
