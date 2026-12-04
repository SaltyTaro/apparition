"use client";

// Rendered by Next.js when a page throws while rendering (Requirement 9.8): a calm message, a
// "Try again" button that re-renders the segment, and a link home that keeps `mask=1`.
//
// The thrown error's message, digest and stack are NEVER rendered. Only the digest (an opaque id
// that matches the server log entry) goes to the browser console, to help a maintainer.

import { useEffect } from "react";
import { HomeLink } from "../components/HomeLink";
import { LostPage } from "../components/LostPage";
import { RENDER_ERROR_MESSAGE, RENDER_ERROR_TITLE, TRY_AGAIN } from "../lib/messages";

interface ErrorPageProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function ErrorPage({ error, reset }: ErrorPageProps) {
  useEffect(() => {
    if (typeof error.digest === "string") {
      console.error(`Apparition: a page failed to render (digest ${error.digest})`);
    }
  }, [error]);

  return (
    <LostPage headingId="error-title" title={RENDER_ERROR_TITLE} message={RENDER_ERROR_MESSAGE}>
      <button type="button" className="lost-action lost-action--primary" onClick={() => reset()}>
        {TRY_AGAIN}
      </button>
      <HomeLink className="lost-action lost-action--secondary" />
    </LostPage>
  );
}
