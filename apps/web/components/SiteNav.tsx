"use client";

// The main navigation in the site header (Requirement 28.2). Every link goes through
// `MaskedLink`, so `mask=1` survives navigation (Requirement 24.7). The current page gets
// `aria-current="page"` (and the candle mark in styles/shell.css).

import { usePathname } from "next/navigation";
import { MaskedLink } from "./MaskProvider";

const NAV_ITEMS: ReadonlyArray<{ href: string; label: string }> = [
  { href: "/", label: "Home" },
  { href: "/census", label: "Census" },
  { href: "/about", label: "About" },
];

function isCurrent(pathname: string | null, href: string): boolean {
  if (pathname === null) return false;
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function SiteNav() {
  const pathname = usePathname();
  return (
    <nav className="site-nav" aria-label="Main">
      <ul className="site-nav__list">
        {NAV_ITEMS.map((item) => (
          <li key={item.href}>
            <MaskedLink
              href={item.href}
              className="site-nav__link"
              aria-current={isCurrent(pathname, item.href) ? "page" : undefined}
            >
              {item.label}
            </MaskedLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
