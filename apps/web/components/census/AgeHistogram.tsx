// AgeHistogram: how long postings had been open, drawn as a row of candles (Requirement 16.1).
//
// Built from HTML and CSS, no chart library. The data is an ordered list: every bucket shows its
// label, its count and its share of all counted postings as visible text. The candle beside the
// numbers is decoration (`aria-hidden`); its height comes from one inline custom property,
// `--candle`, set only on that text-free element. Server-compatible.
// Styles: `.census-histogram*` in styles/census.css.

import type { CSSProperties } from "react";
import type { CensusAvailableView, CitedSource } from "../../lib/view-models";
import { SourceLink } from "../SourceLink";

export type AgeBucketView = CensusAvailableView["ageHistogram"][number];

export interface AgeHistogramProps {
  buckets: readonly AgeBucketView[];
  /** The dataset citation for the counts. */
  source: CitedSource;
}

type CandleStyle = CSSProperties & { "--candle": string };

const count = new Intl.NumberFormat("en-US");

function shareText(part: number, total: number): string {
  if (total <= 0) return "0%";
  const pct = (part / total) * 100;
  return `${pct < 10 ? Math.round(pct * 10) / 10 : Math.round(pct)}%`;
}

export function AgeHistogram({ buckets, source }: AgeHistogramProps) {
  const total = buckets.reduce((sum, b) => sum + (Number.isFinite(b.count) ? b.count : 0), 0);
  const max = buckets.reduce((m, b) => (Number.isFinite(b.count) ? Math.max(m, b.count) : m), 0);

  return (
    <section className="census-panel census-histogram" aria-labelledby="census-histogram-title">
      <h2 id="census-histogram-title" className="census-section-title">
        How long postings had been open
      </h2>
      <p className="census-panel__note">
        Age from the first-published date in each feed to the time we read it. Postings with no date
        are left out.
      </p>
      {buckets.length === 0 ? (
        <p className="census-panel__none">No posting ages counted in this edition.</p>
      ) : (
        <ol className="census-histogram__list">
          {buckets.map((b) => {
            const ratio = max > 0 && Number.isFinite(b.count) ? b.count / max : 0;
            const style: CandleStyle = { "--candle": ratio.toFixed(4) };
            return (
              <li
                key={`${b.fromDays}-${b.toDays ?? "up"}`}
                className="census-histogram__bucket"
                data-old={b.fromDays > 90}
              >
                <span className="census-histogram__values">
                  <span className="census-histogram__count">{count.format(b.count)}</span>
                  <span className="census-histogram__share">{shareText(b.count, total)}</span>
                </span>
                <span className="census-histogram__stand" aria-hidden="true">
                  <span className="census-candle" style={style} />
                </span>
                <span className="census-histogram__label">{b.label}</span>
              </li>
            );
          })}
        </ol>
      )}
      <p className="census-panel__source">
        Counts: <SourceLink source={source} displayUrl="census-summary.json" />
      </p>
    </section>
  );
}

export default AgeHistogram;
