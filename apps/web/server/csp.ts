// Security headers for every page and API response (requirements 30.2, 30.3, 30.4).
// Pure: no I/O, no clock, no randomness. The per-request nonce is generated in `proxy.ts` and
// passed in.
//
// Policy choices:
// - Scripts, styles, fonts and images come from 'self' only. Scripts also carry the per-request
//   nonce, which Next.js reads from the request's Content-Security-Policy header and stamps on
//   its inline bootstrap scripts. No 'strict-dynamic': chunks are same-origin, so 'self' covers
//   them and the policy stays "self only".
// - <style> elements: 'self' plus the nonce, never 'unsafe-inline' in production. Next.js puts
//   the nonce on the inline styles it emits (next/font declarations included).
// - style="" attributes: `style-src-attr 'unsafe-inline'`. The Art_Layer's only style is a set
//   of CSS custom properties from `artStyleVars` rendered as a style attribute; without this the
//   server-rendered attribute is dropped and the ghost loses its intensity. Style attributes
//   cannot run script or load anything, and this applies to attributes only, not <style>.
// - Development only: React needs 'unsafe-eval' for its debugging stacks, and the dev server
//   injects <style> tags without a nonce, so dev uses 'unsafe-inline' for style elements (and
//   drops the nonce there, because a nonce makes browsers ignore 'unsafe-inline').

/** Request header that carries the nonce from the proxy to the root layout. */
export const NONCE_HEADER = "x-nonce";

export const REFERRER_POLICY = "strict-origin-when-cross-origin";

export interface CspOptions {
  /** true only when NODE_ENV === "development". */
  dev: boolean;
}

// Base64 / base64url characters only, so a nonce can never break out of the header value.
const NONCE_PATTERN = /^[A-Za-z0-9+/_-]{16,}={0,2}$/;

export function isValidNonce(nonce: string): boolean {
  return NONCE_PATTERN.test(nonce);
}

/** Builds the Content-Security-Policy header value for one request. */
export function buildCsp(nonce: string, { dev }: CspOptions): string {
  if (!isValidNonce(nonce)) {
    throw new Error("buildCsp: nonce must be at least 16 base64 characters");
  }
  const n = `'nonce-${nonce}'`;
  const styleElem = dev ? "'self' 'unsafe-inline'" : `'self' ${n}`;
  const directives: Array<[string, string]> = [
    ["default-src", "'self'"],
    ["script-src", dev ? `'self' ${n} 'unsafe-eval'` : `'self' ${n}`],
    ["style-src", styleElem],
    ["style-src-elem", styleElem],
    ["style-src-attr", "'unsafe-inline'"],
    ["img-src", "'self'"],
    ["font-src", "'self'"],
    ["connect-src", "'self'"],
    ["object-src", "'none'"],
    ["base-uri", "'self'"],
    ["form-action", "'self'"],
    ["frame-ancestors", "'none'"],
  ];
  return directives.map(([name, value]) => `${name} ${value}`).join("; ");
}

/** The response headers the proxy sets on every matched response. */
export function securityHeaders(csp: string): Record<string, string> {
  return {
    "Content-Security-Policy": csp,
    "Referrer-Policy": REFERRER_POLICY,
    "X-Content-Type-Options": "nosniff",
  };
}
