// The Company_Page header plate (design.md "Pages"; Requirements 10.1–10.3, 27.1): provider
// kicker, heading, board record, header statistics with their sources, the layoff line and the
// coverage statement. Renders a finished (already masked in Mask_Mode) CompanyViewModel only.
//
// Server-compatible: no hooks, no "use client". Extracted from app/company/[provider]/[board]/page.tsx
// so the masking property test (Property 2) can render it.

import type { CompanyViewModel } from "../lib/view-models";
import { SourceLink } from "./SourceLink";

export interface CompanyHeaderProps {
  view: CompanyViewModel;
}

export function CompanyHeader({ view }: CompanyHeaderProps) {
  return (
    <header className="board-header" aria-labelledby="board-title">
      <p className="board-header__kicker">
        <span className="board-header__provider">{view.providerLabel}</span> board
      </p>
      <h1 id="board-title" className="board-header__title">
        {view.heading}
      </h1>
      {view.boardSource ? (
        <p className="board-header__source">
          Board record: <SourceLink source={view.boardSource} />
        </p>
      ) : null}

      {view.stats.length > 0 ? (
        <ul className="board-stats" aria-label="Board statistics">
          {view.stats.map((stat) => (
            <li key={stat.id} className="board-stat" data-stat={stat.id} data-known={stat.value !== undefined}>
              <span className="board-stat__figure">{stat.figure}</span>
              <span className="board-stat__label">{stat.label}</span>
              <SourceLink source={stat.source} className="board-stat__source" />
            </li>
          ))}
        </ul>
      ) : null}

      {view.layoffs ? (
        <div className="board-layoffs">
          <p className="board-layoffs__text">{view.layoffs.text}</p>
          <ul className="board-layoffs__list">
            {view.layoffs.notices.map((notice, i) => (
              <li key={`${notice.source.sourceUrl}-${i}`} className="board-layoffs__notice">
                <span className="board-layoffs__date">{notice.text}</span>{" "}
                <SourceLink source={notice.source} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <p className="board-coverage">{view.coverage}</p>
    </header>
  );
}

export default CompanyHeader;
