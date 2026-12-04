// Rendered by Next.js when a path matches no route, or a page calls `notFound()`
// (Requirement 9.9): a calm message and a link home that keeps `mask=1`.
//
// A server component: it can't read searchParams, so the link is the client `HomeLink`, which
// reads them inside its own <Suspense> boundary.

import type { Metadata } from "next";
import { HomeLink } from "../components/HomeLink";
import { LostPage } from "../components/LostPage";
import { NOT_FOUND_MESSAGE, NOT_FOUND_TITLE } from "../lib/messages";

export const metadata: Metadata = {
  title: NOT_FOUND_TITLE,
  robots: { index: false },
};

export default function NotFound() {
  return (
    <LostPage headingId="not-found-title" title={NOT_FOUND_TITLE} message={NOT_FOUND_MESSAGE}>
      <HomeLink className="lost-action lost-action--primary" />
    </LostPage>
  );
}
