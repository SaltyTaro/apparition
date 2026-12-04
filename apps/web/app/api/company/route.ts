// GET /api/company?provider=&board=&mask= (Requirements 19.1–19.5, 29.5). The logic lives in
// server/routes/company.ts, because a Next.js route file may only export the names Next.js knows.

import { serverDeps } from "../../../server/deps";
import { guard } from "../../../server/http";
import { handleCompany } from "../../../server/routes/company";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  // `serverDeps()` is inside `guard`, so a failure building the deps is a 502, not a throw.
  return guard(() => handleCompany(request, serverDeps()));
}
