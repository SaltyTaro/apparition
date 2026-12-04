// OntarioCoverage: Ontario postings and whether they include an existing-vacancy statement
// (Requirement 16.1: `postingsInOntario`, `withStatement`, `withoutStatement`).
//
// The three counts are visible text. The two-part bar is decoration (`aria-hidden`), sized by an
// inline custom property on text-free elements only. The legal rule links to its source, read from
// WEIGHTS like the About_Page. Server-compatible. Styles: `.census-ontario*` in styles/census.css.

import { WEIGHTS } from "@apparition/core";
import type { CSSProperties } from "react";
import type { CensusAvailableView, CitedSource } from "../../lib/view-models";
import { SourceLink } from "../SourceLink";

export interface OntarioCoverageProps {
  ontario: CensusAvailableView["ontario"];
  source: CitedSource;
}

type ShareStyle = CSSProperties & { "--share": string };

const count = new Intl.NumberFormat("en-US");

export function OntarioCoverage({ ontario, source }: OntarioCoverageProps) {
  const { postingsInOntario, withStatement, withoutStatement } = ontario;
  const known = withStatement + withoutStatement;
  const share = known > 0 ? withStatement / known : 0;
  const withStyle: ShareStyle = { "--share": share.toFixed(4) };

  return (
    <section className="census-panel census-ontario" aria-labelledby="census-ontario-title">
      <h2 id="census-ontario-title" className="census-section-title">
        Ontario disclosure
      </h2>
      <p className="census-panel__note">
        Since 1 January 2026, Ontario requires publicly advertised job postings to say whether they
        are for an existing vacancy. The rule applies to Ontario employers with 25+ employees. We
        can&apos;t see headcount, so these counts describe what the postings say and nothing more.{" "}
        <SourceLink
          url={WEIGHTS.ontario.sourceUrl}
          at={WEIGHTS.ontario.sourceRetrievedAt}
          displayUrl="ontario.ca"
        />
      </p>
      <dl className="census-ontario__counts">
        <div className="census-ontario__count">
          <dt>Postings in Ontario</dt>
          <dd>{count.format(postingsInOntario)}</dd>
        </div>
        <div className="census-ontario__count" data-part="with">
          <dt>With an existing-vacancy statement</dt>
          <dd>{count.format(withStatement)}</dd>
        </div>
        <div className="census-ontario__count" data-part="without">
          <dt>No existing-vacancy statement found</dt>
          <dd>{count.format(withoutStatement)}</dd>
        </div>
      </dl>
      {known > 0 ? (
        <div className="census-ontario__bar" aria-hidden="true">
          <span className="census-ontario__with" style={withStyle} />
          <span className="census-ontario__without" />
        </div>
      ) : null}
      <p className="census-panel__source">
        Counts: <SourceLink source={source} displayUrl="census-summary.json" />
      </p>
    </section>
  );
}

export default OntarioCoverage;
