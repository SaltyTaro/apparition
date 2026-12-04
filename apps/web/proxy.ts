// Security headers (requirements 30.2, 30.3, 30.4).
//
// Next.js 16 renamed the `middleware.ts` file convention to `proxy.ts` (middleware.ts is
// deprecated and cannot coexist with proxy.ts), so the spec's "middleware" lives here.
//
// Each request gets a fresh nonce. It goes into the Content-Security-Policy header on both the
// request (Next.js parses it during rendering and stamps the nonce on its inline scripts and
// styles) and the response, and into the `x-nonce` request header for the root layout.
// A nonce needs a request, so pages are rendered dynamically.
import { NextResponse, type NextRequest } from "next/server";
import { NONCE_HEADER, buildCsp, securityHeaders } from "./server/csp";

function createNonce(): string {
  return btoa(crypto.randomUUID());
}

export function proxy(request: NextRequest): NextResponse {
  const nonce = createNonce();
  const csp = buildCsp(nonce, { dev: process.env.NODE_ENV === "development" });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(NONCE_HEADER, nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  for (const [name, value] of Object.entries(securityHeaders(csp))) {
    response.headers.set(name, value);
  }
  return response;
}

export const config = {
  matcher: [
    {
      // Everything, API routes included, except build assets, the image optimizer, favicon and
      // files with a static extension (public/art/*.webp and friends).
      source:
        "/((?!_next/static|_next/image|favicon\\.ico|robots\\.txt|.*\\.(?:webp|png|jpe?g|gif|svg|ico|woff2?|txt|xml|webmanifest)$).*)",
      // next/link prefetches fetch RSC payloads, not HTML documents; they need no nonce.
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
