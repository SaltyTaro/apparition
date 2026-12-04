// CheckError: the Check_Page's kind, calm error states (Requirements 9.1–9.7, 27.1, 27.3).
//
// One plate per failure, each with a next step:
//   - bad-request ("Paste a posting link"), unsupported-url, needs-board: a link to the Home_Page
//   - board-not-found: the provider-named message
//   - posting-not-listed: a Source_Link to the board record and a "See the whole board" link
//   - upstream-busy / upstream-error: a "Try again" link
// The Coverage_Statement is always shown, so a link we can't read is never read as "clean".
//
// `message` must be a fixed UI string (lib/messages.ts), never an upstream body (Requirement 9.7).
// In Mask_Mode the caller passes an already-masked `board.source.displayUrl`; hrefs stay real.
// Server-compatible: no hooks, no "use client".

import Link from "next/link";

import { withMask } from "../lib/mask";
import type { UiErrorKind } from "../lib/types";
import type { CitedSource } from "../lib/view-models";
import { SourceLink } from "./SourceLink";

export interface CheckErrorView {
  kind: UiErrorKind;
  /** A fixed message from lib/messages.ts. */
  message: string;
  /** For posting-not-listed: the board record and its Company_Page. */
  board?: {
    /** The board's `sourceUrl` at its `retrievedAt`; absent when not a Citable_Source. */
    source?: CitedSource | undefined;
    /** `/company/<provider>/<board>` (with `mask=1` in Mask_Mode). */
    href: string;
    /** "See the whole board". */
    label: string;
  };
}

export interface CheckErrorProps {
  error: CheckErrorView;
  /** The Coverage_Statement. */
  coverage: string;
  masked: boolean;
  /** The current `/check?url=…` link, for "Try again" on upstream errors. */
  retryHref?: string | undefined;
}

/** A short next step under each message. Label-sized, on-voice. */
const HINT: Partial<Record<UiErrorKind, string>> = {
  "bad-request": "Copy the link from the job's page on its Greenhouse, Lever or Ashby board.",
  "unsupported-url": "Look for an “Apply” link that opens a Greenhouse, Lever or Ashby page.",
  "needs-board": "Open the job's “Apply” button; the address often starts with boards.greenhouse.io.",
  "board-not-found": "Check the spelling of the board name in the link.",
  "posting-not-listed": "The role may have been filled or closed. The board still shows what is open now.",
  "upstream-busy": "Nothing is wrong with your link.",
  "upstream-error": "Nothing is wrong with your link.",
};

export function CheckError({ error, coverage, masked, retryHref }: CheckErrorProps) {
  const { kind } = error;
  const goesHome = kind === "bad-request" || kind === "unsupported-url" || kind === "needs-board";
  const retryable = (kind === "upstream-busy" || kind === "upstream-error") && retryHref !== undefined;
  const hint = HINT[kind];

  return (
    <section className="check-error" data-kind={kind} aria-labelledby="check-error-title">
      <span className="check-error__candle" aria-hidden="true" />
      <h1 id="check-error-title" className="check-error__title">
        {error.message}
      </h1>
      {hint !== undefined ? <p className="check-error__hint">{hint}</p> : null}

      {kind === "posting-not-listed" && error.board !== undefined ? (
        <>
          {error.board.source !== undefined ? (
            <p className="check-error__source">
              Board checked: <SourceLink source={error.board.source} />
            </p>
          ) : null}
          <p className="check-error__actions">
            <Link className="check-button check-button--primary" href={error.board.href}>
              {error.board.label}
            </Link>
          </p>
        </>
      ) : null}

      {goesHome ? (
        <p className="check-error__actions">
          <Link className="check-button check-button--primary" href={withMask("/", masked)}>
            Check a posting link
          </Link>
        </p>
      ) : null}

      {retryable ? (
        <p className="check-error__actions">
          <a className="check-button check-button--primary" href={retryHref}>
            Try again
          </a>
        </p>
      ) : null}

      <p className="check-coverage">{coverage}</p>
    </section>
  );
}

export default CheckError;
