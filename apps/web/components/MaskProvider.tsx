"use client";

// Demo mask mode for client components (Requirement 24.7): tells them whether `mask=1` is on, so
// every internal link, navigation and API request they build keeps it (`withMask`).
//
// The root layout renders `<MaskProvider>` with no `masked` prop: it reads `mask` from the URL
// with `useSearchParams`, inside its own <Suspense> boundary (needed if a route is ever rendered
// statically; the fallback renders the same children with mask mode off). A page that already
// knows the answer from its own `searchParams` may nest `<MaskProvider masked={masked}>`.
//
// Masking of names happens on the server (lib/mask.ts, Requirement 24.2); this context only
// carries the flag.

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  createContext,
  Suspense,
  useCallback,
  useContext,
  type ComponentProps,
  type ReactNode,
} from "react";
import { parseMask } from "../lib/intake";
import { withMask } from "../lib/mask";

const MaskContext = createContext(false);

interface MaskProviderProps {
  /** Mask mode, when the caller already knows it. Omitted: read `mask` from the URL. */
  masked?: boolean;
  children: ReactNode;
}

export function MaskProvider({ masked, children }: MaskProviderProps) {
  if (masked !== undefined) {
    return <MaskContext.Provider value={masked}>{children}</MaskContext.Provider>;
  }
  return (
    <Suspense fallback={<MaskContext.Provider value={false}>{children}</MaskContext.Provider>}>
      <MaskFromSearchParams>{children}</MaskFromSearchParams>
    </Suspense>
  );
}

function MaskFromSearchParams({ children }: { children: ReactNode }) {
  const masked = parseMask(useSearchParams());
  return <MaskContext.Provider value={masked}>{children}</MaskContext.Provider>;
}

/** Whether mask mode is on. `false` outside a `MaskProvider`. */
export function useMasked(): boolean {
  return useContext(MaskContext);
}

/** `(href) => withMask(href, masked)`, for router pushes and API fetches built on the client. */
export function useWithMask(): (href: string) => string {
  const masked = useMasked();
  return useCallback((href: string) => withMask(href, masked), [masked]);
}

type MaskedLinkProps = Omit<ComponentProps<typeof Link>, "href"> & { href: string };

/** A `next/link` whose internal `href` keeps `mask=1` in mask mode. External links pass through. */
export function MaskedLink({ href, ...rest }: MaskedLinkProps) {
  const masked = useMasked();
  return <Link href={withMask(href, masked)} {...rest} />;
}
