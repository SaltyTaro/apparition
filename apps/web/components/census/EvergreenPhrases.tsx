// EvergreenPhrases: the most common talent-pool phrases and how many postings use each
// (Requirement 16.1). Phrases are quotes from the feeds, so they sit in <q> in JetBrains Mono.
// Server-compatible. Styles: `.census-phrases*` in styles/census.css.

import type { CensusAvailableView, CitedSource } from "../../lib/view-models";
import { SourceLink } from "../SourceLink";

export type EvergreenPhraseView = CensusAvailableView["evergreenPhrases"][number];

export interface EvergreenPhrasesProps {
  phrases: readonly EvergreenPhraseView[];
  source: CitedSource;
}

const count = new Intl.NumberFormat("en-US");

export function EvergreenPhrases({ phrases, source }: EvergreenPhrasesProps) {
  return (
    <section className="census-panel census-phrases" aria-labelledby="census-phrases-title">
      <h2 id="census-phrases-title" className="census-section-title">
        Evergreen phrases
      </h2>
      <p className="census-panel__note">
        Talent-pool wording can mean a posting collects applications for later rather than for one
        open seat. It is a signal to ask about, not proof.
      </p>
      {phrases.length === 0 ? (
        <p className="census-panel__none">No talent-pool wording counted in this edition.</p>
      ) : (
        <ol className="census-phrases__list">
          {phrases.map((p) => (
            <li key={p.phrase} className="census-phrase">
              <q className="census-phrase__text">{p.phrase}</q>
              <span className="census-phrase__count">
                {count.format(p.postings)} {p.postings === 1 ? "posting" : "postings"}
              </span>
            </li>
          ))}
        </ol>
      )}
      <p className="census-panel__source">
        Counts: <SourceLink source={source} displayUrl="census-summary.json" />
      </p>
    </section>
  );
}

export default EvergreenPhrases;
