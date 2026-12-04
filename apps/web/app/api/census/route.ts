// GET /api/census[?format=json|csv] (Requirements 21.1–21.5). The logic lives in
// server/routes/census.ts, because a Next.js route file may only export the names Next.js knows.

import { guard } from "../../../server/http";
import { handleCensus } from "../../../server/routes/census";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return guard(() => handleCensus(request));
}
