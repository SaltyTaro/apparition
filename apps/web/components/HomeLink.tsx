"use client";

// A link back to the Home_Page that keeps demo mask mode (`?mask=1`, Requirement 24.7).
// Used by `app/error.tsx` and `app/not-found.tsx` (Requirements 9.8, 9.9).
//
// `useSearchParams` needs a <Suspense> boundary above it during static rendering, so callers use
// `<HomeLinkWithFallback>`, whose fallback is a plain link to "/" (the same text and styling).

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { parseMask } from "../lib/intake";
import { withMask } from "../lib/mask";
import { BACK_HOME } from "../lib/messages";

interface HomeLinkProps {
  className?: string;
}

function MaskedHomeLink({ className }: HomeLinkProps) {
  const masked = parseMask(useSearchParams());
  return (
    <Link href={withMask("/", masked)} className={className}>
      {BACK_HOME}
    </Link>
  );
}

/** The home link, reading `mask` from the URL; renders a plain "/" link until params are known. */
export function HomeLink({ className }: HomeLinkProps) {
  return (
    <Suspense
      fallback={
        <Link href="/" className={className}>
          {BACK_HOME}
        </Link>
      }
    >
      <MaskedHomeLink className={className} />
    </Suspense>
  );
}
