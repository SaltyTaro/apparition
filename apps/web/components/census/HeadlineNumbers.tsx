// HeadlineNumbers: the Census_Page headline figures (Requirement 16.1), set as an editorial
// spread: the share in large Fraunces, the rest of the sentence beside it, and a SourceLink to the
// census dataset at `generatedAt` under each figure.
//
// The figure and its sentence are one text run ("25% of postings open over 90 days"), split only
// for styling. Server-compatible. Styles: `.census-figures*` in styles/census.css.

import type { CensusNumberView } from "../../lib/view-models";
import { SourceLink } from "../SourceLink";

export interface HeadlineNumbersProps {
  numbers: readonly CensusNumberView[];
  /** e.g. "120 postings counted at 3 companies". */
  countsText: string;
}

const LEADING_FIGURE = /^(\d+(?:\.\d+)?%)\s+(.*)$/;

/** Splits "25% of postings…" into the figure and the rest; no figure → the whole text as rest. */
export function splitFigure(text: string): { figure?: string; rest: string } {
  const m = LEADING_FIGURE.exec(text);
  return m && m[1] !== undefined && m[2] !== undefined ? { figure: m[1], rest: m[2] } : { rest: text };
}

export function HeadlineNumbers({ numbers, countsText }: HeadlineNumbersProps) {
  return (
    <section className="census-figures" aria-labelledby="census-figures-title">
      <h2 id="census-figures-title" className="census-section-title">
        What the record shows
      </h2>
      <p className="census-figures__counts">{countsText}</p>
      <ul className="census-figures__list">
        {numbers.map((n) => {
          const { figure, rest } = splitFigure(n.text);
          return (
            <li key={n.id} className="census-figure" data-figure={n.id}>
              <p className="census-figure__text">
                {figure !== undefined ? (
                  <>
                    <span className="census-figure__number">{figure}</span>{" "}
                    <span className="census-figure__rest">{rest}</span>
                  </>
                ) : (
                  <span className="census-figure__rest">{rest}</span>
                )}
              </p>
              <SourceLink source={n.source} displayUrl="census-summary.json" className="census-figure__source" />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default HeadlineNumbers;
