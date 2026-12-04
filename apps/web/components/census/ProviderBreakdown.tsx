// ProviderBreakdown: companies, postings and the share open over 90 days per job board
// (Requirement 16.1). A small table on a solid plate. Server-compatible.
// Styles: `.census-providers*` in styles/census.css.

import type { CensusAvailableView, CitedSource } from "../../lib/view-models";
import { SourceLink } from "../SourceLink";

export type ProviderRowView = CensusAvailableView["byProvider"][number];

export interface ProviderBreakdownProps {
  rows: readonly ProviderRowView[];
  source: CitedSource;
}

const count = new Intl.NumberFormat("en-US");

export function ProviderBreakdown({ rows, source }: ProviderBreakdownProps) {
  return (
    <section className="census-panel census-providers" aria-labelledby="census-providers-title">
      <h2 id="census-providers-title" className="census-section-title">
        By job board
      </h2>
      {rows.length === 0 ? (
        <p className="census-panel__none">No boards counted in this edition.</p>
      ) : (
        <div
          className="census-providers__scroll"
          role="region"
          aria-label="Counts by job board"
          tabIndex={0}
        >
          <table className="census-providers__table">
            <caption className="visually-hidden">Companies, postings and share open over 90 days, by job board</caption>
            <thead>
              <tr>
                <th scope="col">Board</th>
                <th scope="col" className="census-num">
                  Companies
                </th>
                <th scope="col" className="census-num">
                  Postings
                </th>
                <th scope="col" className="census-num">
                  Open over 90 days
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.provider} data-provider={p.provider}>
                  <th scope="row" className="census-providers__name">
                    {p.providerLabel}
                  </th>
                  <td className="census-num">{count.format(p.companies)}</td>
                  <td className="census-num">{count.format(p.postings)}</td>
                  <td className="census-num">{p.pctOver90Text}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="census-panel__source">
        Counts: <SourceLink source={source} displayUrl="census-summary.json" />
      </p>
    </section>
  );
}

export default ProviderBreakdown;
