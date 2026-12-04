// CensusView: the body of the Census_Page, rendered from a finished `CensusViewModel`
// (Requirements 16.1–16.5, 16.7, 27.1). The async page (app/census/page.tsx) loads the summary
// and the copy; this component only renders, so tests can pass an in-memory view model.
//
// Available: header (edition, counts, `generatedAt` as UTC, the source note, the CSV link labelled
// "CC BY 4.0"), the headline figures, the age histogram, the board breakdown, the evergreen
// phrases, the Ontario disclosure counts and the sortable company table.
// Empty: the "still being counted" scene and message, with no CSV link.
// Both: the coverage statement, then the methodology and caveats from content/ui/*.md.
//
// Server-compatible (CompanyTable is the only client component). Styles: styles/census.css.

import type { CensusAvailableView, CensusEmptyView, CensusViewModel } from "../../lib/view-models";
import { Markdown } from "../Markdown";
import { AgeHistogram } from "./AgeHistogram";
import { CompanyTable } from "./CompanyTable";
import { CountingScene } from "./CountingScene";
import { EvergreenPhrases } from "./EvergreenPhrases";
import { HeadlineNumbers } from "./HeadlineNumbers";
import { OntarioCoverage } from "./OntarioCoverage";
import { ProviderBreakdown } from "./ProviderBreakdown";

export interface CensusContent {
  /** content/ui/methodology.md, or undefined when the file is missing. */
  methodology?: string | undefined;
  /** content/ui/caveats.md, or undefined when the file is missing. */
  caveats?: string | undefined;
}

export interface CensusViewProps {
  view: CensusViewModel;
  content?: CensusContent;
}

export const CENSUS_HEADING = "The Ghost Census 2026";
export const LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/";

function Coverage({ text }: { text: string }) {
  return <p className="census-coverage">{text}</p>;
}

function Copy({ content }: { content: CensusContent }) {
  if (!hasCopy(content)) return null;
  const methodology = content.methodology?.trim();
  const caveats = content.caveats?.trim();
  return (
    <div className="census-copy" id="methodology">
      {methodology ? (
        <section className="census-copy__section" aria-label="Methodology" data-content="methodology">
          <Markdown source={methodology} />
        </section>
      ) : null}
      {caveats ? (
        <section
          className="census-copy__section census-copy__section--caveats"
          aria-label="Caveats"
          data-content="caveats"
        >
          <Markdown source={caveats} />
        </section>
      ) : null}
    </div>
  );
}

function Available({ view }: { view: CensusAvailableView }) {
  return (
    <>
      <header className="census-hero" aria-labelledby="census-title">
        <p className="census-eyebrow">A public count of open job postings · 2026 edition</p>
        <h1 id="census-title" className="census-title">
          {CENSUS_HEADING}
        </h1>
        <p className="census-lead">{view.countsText}.</p>
        <dl className="census-meta">
          <div className="census-meta__item">
            <dt>Counted</dt>
            <dd>
              <time dateTime={view.generatedAtIso} className="census-meta__time">
                {view.generatedAtText}
              </time>
            </dd>
          </div>
          <div className="census-meta__item">
            <dt>Read from</dt>
            <dd>{view.sourceNote}</dd>
          </div>
        </dl>
        <p className="census-download">
          <a className="census-download__link" href={view.csv.href} download>
            {view.csv.label}
          </a>{" "}
          <span className="census-download__license">
            Free to reuse with credit under{" "}
            <a href={LICENSE_URL} rel="noopener noreferrer">
              {view.csv.license}
            </a>
            .
          </span>
        </p>
        <Coverage text={view.coverage} />
      </header>

      <HeadlineNumbers numbers={view.headline} countsText={view.countsText} />

      <div className="census-grid">
        <AgeHistogram buckets={view.ageHistogram} source={view.datasetSource} />
        <ProviderBreakdown rows={view.byProvider} source={view.datasetSource} />
        <EvergreenPhrases phrases={view.evergreenPhrases} source={view.datasetSource} />
        <OntarioCoverage ontario={view.ontario} source={view.datasetSource} />
      </div>

      <section className="census-companies" aria-labelledby="census-companies-title">
        <h2 id="census-companies-title" className="census-section-title">
          Company by company
        </h2>
        <p className="census-panel__note">
          Each row links to the board feed we read and when we read it. Choose a column heading to
          sort. A company&apos;s name opens its whole board.
        </p>
        <CompanyTable rows={view.companyRows} />
      </section>
    </>
  );
}

function hasCopy(content: CensusContent): boolean {
  return Boolean(content.methodology?.trim() || content.caveats?.trim());
}

function Empty({ view, showCopyLink }: { view: CensusEmptyView; showCopyLink: boolean }) {
  return (
    <>
      <header className="census-hero census-hero--empty" aria-labelledby="census-title">
        <p className="census-eyebrow">A public count of open job postings · 2026 edition</p>
        <h1 id="census-title" className="census-title">
          {CENSUS_HEADING}
        </h1>
      </header>
      <section className="census-empty" aria-labelledby="census-empty-title">
        <div className="census-empty__art">
          <CountingScene />
        </div>
        <div className="census-empty__plate">
          <h2 id="census-empty-title" className="census-empty__title">
            {view.emptyText}
          </h2>
          <p className="census-empty__text">
            Our spectre is still reading public job boards one by one, politely and by lantern-light.
            The numbers, a company-by-company table and a free dataset will appear here once the
            count is done. Until then, here is how we will count.
          </p>
          {showCopyLink ? (
            <p className="census-empty__actions">
              <a href="#methodology" className="census-empty__link">
                Read the methodology
              </a>
            </p>
          ) : null}
          <Coverage text={view.coverage} />
        </div>
      </section>
    </>
  );
}

export function CensusView({ view, content = {} }: CensusViewProps) {
  return (
    <article className="census-page shell-inner" data-state={view.kind}>
      {view.kind === "available" ? <Available view={view} /> : <Empty view={view} showCopyLink={hasCopy(content)} />}
      <Copy content={content} />
    </article>
  );
}

export default CensusView;
