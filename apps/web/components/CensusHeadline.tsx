// The Ghost Census headline (Requirements 2.1, 2.2; also usable on the Census_Page).
//
// With a valid Census_Summary: the headline numbers (`pctOver90Days`, `pctOver365Days`,
// `pctInCloneGroups`, plus the Ontario number when present), each with a SourceLink to the dataset
// at `generatedAt`, and, when `href` is given, a link to the Census_Page. Without one: the empty
// state "The Ghost Census is still being counted", with no numbers and no link.
//
// The numbers' text comes from lib/view-models.ts ("41% of postings open over 90 days"); the
// leading percentage is split off only for display, so screen readers hear the same sentence.
//
// Server-compatible: no hooks. The `href` already keeps `mask=1` (built by the view model).
// Styles: `.census-headline*` in styles/home.css.

import Link from "next/link";
import type { CensusNumberView } from "../lib/view-models";
import { SourceLink } from "./SourceLink";

/** `HomeCensusView` fits this; the Census_Page can pass its headline without a link. */
export type CensusHeadlineData =
  | { kind: "available"; countsText: string; numbers: readonly CensusNumberView[]; href?: string; linkText?: string }
  | { kind: "empty"; text: string };

export interface CensusHeadlineProps {
  view: CensusHeadlineData;
  /** Section heading (an <h2>). */
  title?: string;
  /** Id of the heading, for `aria-labelledby`. */
  titleId?: string;
  className?: string;
}

/** "41% of postings open over 90 days" → ["41%", "of postings open over 90 days"]. */
export function splitFigure(text: string): { figure?: string; rest: string } {
  const m = /^(\S+%)\s+(.+)$/u.exec(text.trim());
  if (m === null || m[1] === undefined || m[2] === undefined) return { rest: text };
  return { figure: m[1], rest: m[2] };
}

export function CensusHeadline({
  view,
  title = "The Ghost Census 2026",
  titleId = "census-headline-title",
  className,
}: CensusHeadlineProps) {
  const cls = className === undefined ? "census-headline" : `census-headline ${className}`;

  if (view.kind === "empty") {
    return (
      <section className={cls} data-state="empty" aria-labelledby={titleId}>
        <h2 id={titleId} className="census-headline__title">
          {title}
        </h2>
        <p className="census-headline__empty">{view.text}</p>
      </section>
    );
  }

  return (
    <section className={cls} data-state="available" aria-labelledby={titleId}>
      <h2 id={titleId} className="census-headline__title">
        {title}
      </h2>
      <p className="census-headline__counts">{view.countsText}</p>
      <ul className="census-headline__numbers">
        {view.numbers.map((n) => {
          const { figure, rest } = splitFigure(n.text);
          return (
            <li key={n.id} className="census-headline__number" data-id={n.id}>
              <p className="census-headline__text">
                {figure !== undefined ? (
                  <>
                    <span className="census-headline__figure">{figure}</span>{" "}
                    <span className="census-headline__caption">{rest}</span>
                  </>
                ) : (
                  <span className="census-headline__caption">{rest}</span>
                )}
              </p>
              <SourceLink source={n.source} className="census-headline__source" />
            </li>
          );
        })}
      </ul>
      {view.href !== undefined ? (
        <p className="census-headline__more">
          <Link className="census-headline__link" href={view.href} prefetch={false}>
            {view.linkText ?? "See the Ghost Census"}
          </Link>
        </p>
      ) : null}
    </section>
  );
}

export default CensusHeadline;
