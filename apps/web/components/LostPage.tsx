// The shared layout of the error and not-found pages (Requirements 9.8, 9.9): a small friendly
// spectre drifting over fog, and a solid night plate with a Fraunces heading, a calm message and
// the actions. Presentational only (no hooks), so both server and client pages can render it.
//
// Contrast: every word sits on `.lost-plate` (solid --night-ink-raised); the spectre is the
// aria-hidden `.ghost-art` from ghost.css, the only element with opacity, filter or transform.
// Styles: `.lost-*` in styles/components.css.

import type { ReactNode } from "react";

interface LostPageProps {
  /** Heading id, so the section can be labelled by it. */
  headingId: string;
  title: string;
  message: string;
  /** The primary action first (it gets candlelight), then the secondary ones. */
  children: ReactNode;
}

export function LostPage({ headingId, title, message, children }: LostPageProps) {
  return (
    <section className="lost-page" aria-labelledby={headingId}>
      <div className="lost-window">
        {/* Empty on purpose: ghost.css draws the spectre, stars and fog. */}
        <div className="ghost-art lost-art" aria-hidden="true" data-drift="on" />
      </div>
      <div className="lost-plate">
        <h1 id={headingId} className="lost-title">
          {title}
        </h1>
        <p className="lost-message">{message}</p>
        <div className="lost-actions">{children}</div>
      </div>
    </section>
  );
}
