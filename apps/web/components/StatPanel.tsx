// The Home_Page statistics panel (Requirements 2.3, 2.4, 2.5).
//
// `available`: the "what a ghost job is" copy at full width, then a grid of cited cards. Each Stats_File entry shows its
// headline, text and definition, then the publisher's name and a SourceLink to its `url` at the
// entry's retrieval time (`statRetrievedAt`: the entry's `retrievedAt`, else the file `checkedAt`).
// `copy-only` (stats.json missing, invalid or without a parseable `checkedAt`): the copy alone,
// with no statistic numbers. Non-`https:` entries were already dropped and logged upstream.
//
// The copy is passed in as `copy` (the page renders `<ContentSection name="what-a-ghost-job-is">`),
// so this component stays synchronous and testable.
//
// Server-compatible: no hooks. Styles: `.stat-panel*` in styles/home.css.

import type { ReactNode } from "react";
import type { StatPanelView } from "../lib/view-models";
import { SourceLink } from "./SourceLink";

export interface StatPanelProps {
  view: StatPanelView;
  /** The "what a ghost job is" copy from content/ui/. */
  copy: ReactNode;
  /** Heading of the statistics list. */
  title?: string;
}

export function StatPanel({ view, copy, title = "How common are they?" }: StatPanelProps) {
  return (
    <div className="stat-panel" data-state={view.kind}>
      <div className="stat-panel__copy">{copy}</div>
      {view.kind === "available" ? (
        <section className="stat-panel__stats" aria-labelledby="stat-panel-title">
          <h2 id="stat-panel-title" className="stat-panel__title">
            {title}
          </h2>
          <ul className="stat-panel__list">
            {view.entries.map((entry) => (
              <li key={entry.id} className="stat-panel__entry" data-id={entry.id}>
                <p className="stat-panel__headline">{entry.headline}</p>
                <p className="stat-panel__text">{entry.text}</p>
                <p className="stat-panel__definition">{entry.definition}</p>
                <p className="stat-panel__source">
                  <span className="stat-panel__source-name">{entry.sourceName}</span>
                  <SourceLink source={entry.source} />
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

export default StatPanel;
