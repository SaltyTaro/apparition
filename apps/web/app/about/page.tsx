// The About_Page (Requirements 17.1–17.4, 27.1): how the score works, read straight from the
// Core_Library (`signalCatalogue(WEIGHTS)` and the band ranges), then the data sources, the voice
// rule, the limitations and how employers can reply, from content/ui/*.md.
//
// Server component. No company names appear here, so mask mode needs nothing beyond the default
// metadata. Styles: `.about-*`, `.signal-table`, `.band-legend` in styles/pages.css.

import { WEIGHTS, type Band } from "@apparition/core";
import type { Metadata } from "next";
import type { CSSProperties } from "react";
import { ContentSection } from "../../components/Markdown";
import { SourceLink } from "../../components/SourceLink";
import { BAND_LABEL } from "../../lib/bands";
import { artStyleVars, ghostStyle } from "../../lib/ghost-style";
import { signalCatalogue, type SignalCatalogueRow } from "../../lib/signal-catalogue";
import { EMPLOYER_REPLY_LABEL, ISSUES_URL } from "../../lib/view-models";
import { serverDeps } from "../../server/deps";

export const metadata: Metadata = {
  title: "About",
  description:
    "How Apparition scores a job posting: every signal and its points, the score bands, where the evidence comes from, and how employers can correct the record.",
};

// ---------------------------------------------------------------------------------------------
// Signals

/** Signed points with a true minus sign: "+35", "−10", "0". */
function signed(points: number): string {
  if (points > 0) return `+${points}`;
  if (points < 0) return `\u2212${Math.abs(points)}`;
  return "0";
}

/** "midPoints" → "mid", "points" → "when present": the fallback for a key we don't describe. */
function humanKey(key: string): string {
  if (key === "points") return "when the signal fires";
  const stem = key.replace(/Points$/, "");
  return stem.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
}

/**
 * When a point value applies, in plain words. Thresholds are read from WEIGHTS, so the text
 * always matches the scoring code. Unknown keys fall back to `humanKey`.
 */
function pointCondition(id: string, key: string): string {
  const w = WEIGHTS;
  switch (`${id}.${key}`) {
    case "age.midPoints":
      return `at ${w.age.midDays} days, rising from 0 at ${w.age.noneUnderDays} days`;
    case "age.maxPoints":
      return `at ${w.age.maxDays} days or more`;
    case "refreshed.points":
      return `open over ${w.refreshed.olderThanDays} days and updated in the last ${w.refreshed.withinDays}`;
    case "clones.smallPoints":
      return `${w.clones.smallMin} to ${w.clones.largeMin - 1} copies on one board`;
    case "clones.largePoints":
      return `${w.clones.largeMin} or more copies on one board`;
    case "evergreen.points":
      return "talent-pool wording, such as “talent community”";
    case "ontario.points":
      return "an Ontario posting with no existing-vacancy statement";
    case "reposted.points":
      return `archive records show a repost or ${w.reposted.continuousDays}+ days listed`;
    case "layoffs.points":
      return `a matched state layoff notice in the last ${w.layoffs.windowDays} days`;
    case "alive.freshPoints":
      return `open under ${w.alive.freshUnderDays} days`;
    case "alive.vacancyPoints":
      return "an existing-vacancy statement";
    case "alive.payPoints":
      return "a published pay range";
    default:
      return humanKey(key);
  }
}

function SignalRow({ row }: { row: SignalCatalogueRow }) {
  return (
    <tr>
      <th scope="row" className="signal-table__label">
        {row.label}
      </th>
      <td className="signal-table__id">
        <code>{row.id}</code>
      </td>
      <td className="signal-table__points">
        {row.points === "unknown" ? (
          <span className="signal-table__unknown">unknown</span>
        ) : (
          <ul className="points-list">
            {row.points.map((p) => (
              <li key={p.key} className="points-list__item">
                <span className="points-chip" data-sign={p.points < 0 ? "minus" : "plus"}>
                  {signed(p.points)}
                </span>{" "}
                <span className="points-list__when">{pointCondition(row.id, p.key)}</span>
              </li>
            ))}
          </ul>
        )}
        {row.id === "ontario" ? (
          <p className="signal-table__source">
            Rule in force from 1 January 2026.{" "}
            <SourceLink
              url={WEIGHTS.ontario.sourceUrl}
              at={WEIGHTS.ontario.sourceRetrievedAt}
              displayUrl="ontario.ca"
            />
          </p>
        ) : null}
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------------------------------------
// Bands

interface BandRow {
  band: Band;
  range: string;
  /** The score the sample ghost is drawn at. */
  sample: number;
  reads: string;
}

const BANDS: readonly BandRow[] = [
  { band: "alive", range: "0–24", sample: 12, reads: "Few or no signals in the record." },
  { band: "restless", range: "25–49", sample: 37, reads: "Some signals, such as a posting open for months." },
  { band: "haunted", range: "50–74", sample: 62, reads: "Several signals add up." },
  {
    band: "likely-ghost",
    range: "75–100",
    sample: 88,
    reads: "Many signals. Worth asking the employer before you spend an evening on it.",
  },
];

/** React's CSSProperties has no custom properties; this adds `--name` keys to it. */
type CssVarStyle = CSSProperties & { [name: `--${string}`]: string };

function BandGhost({ score, band }: { score: number; band: Band }) {
  // Still by design: the legend shows opacity and blur only, never drift or flicker.
  const vars: CssVarStyle = { ...artStyleVars(ghostStyle(score, { reducedMotion: true })) };
  return (
    <div className="band-ghost" data-band={band} aria-hidden="true">
      <div className="ghost-art" style={vars} />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Employer reply

/** A usable `CONTACT_EMAIL`: one address, no header-injection characters. */
function contactEmail(): string | undefined {
  const raw = process.env.CONTACT_EMAIL;
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return /^[^\s@?&#/:<>"]+@[^\s@?&#/:<>"]+\.[^\s@?&#/:<>"]+$/.test(trimmed) ? trimmed : undefined;
}

function ReplyLink() {
  const email = contactEmail();
  const href =
    email === undefined
      ? ISSUES_URL
      : `mailto:${email}?subject=${encodeURIComponent("Correcting the record on Apparition")}`;
  return (
    <p className="about-reply">
      <a className="about-reply__link" href={href} rel="noopener noreferrer">
        {email === undefined ? "Open an issue on GitHub" : `Email ${email}`}
      </a>
      <span className="about-reply__note">
        Include the posting link and what the record is missing.
      </span>
    </p>
  );
}

// ---------------------------------------------------------------------------------------------
// Page

const CONTENTS = [
  { href: "#how-the-score-works", label: "How the score works" },
  { href: "#data-sources", label: "Where the evidence comes from" },
  { href: "#voice-rule", label: "Evidence, not accusations" },
  { href: "#limitations", label: "What we can’t tell you" },
  { href: "#employer-reply", label: "For employers" },
] as const;

export default function AboutPage() {
  const log = serverDeps().log;
  const rows = signalCatalogue(WEIGHTS, (id) =>
    log.warn("about: signal has no WEIGHTS section; showing unknown points", { signalId: id }),
  );

  return (
    <article className="about-page shell-inner" aria-labelledby="about-title">
      <header className="about-hero">
        <p className="about-eyebrow">About Apparition</p>
        <h1 id="about-title" className="about-title">
          How we read a posting
        </h1>
        <p className="about-lead">
          Apparition adds up signals from public records into a score from 0 to 100. Every number
          on this page is read from the scoring code itself, so what you see here is exactly what
          scored your posting.
        </p>
        <p className="about-coverage">{WEIGHTS.coverageStatement}</p>
      </header>

      <div className="about-layout">
        <nav className="about-toc" aria-label="On this page">
          <p className="about-toc__title">On this page</p>
          <ol>
            {CONTENTS.map((c) => (
              <li key={c.href}>
                <a href={c.href}>{c.label}</a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="about-body">
          <section id="how-the-score-works" className="about-section" aria-labelledby="score-title">
            <h2 id="score-title">How the score works</h2>
            <div className="prose">
              <p>
                Each signal adds or removes a fixed number of points. Signs of life take points
                away. The total is kept between 0 and 100, and the same posting always gets the same
                score.
              </p>
            </div>

            <div className="about-plate signal-table-wrap">
              <table className="signal-table">
                <caption>Signals and their points</caption>
                <thead>
                  <tr>
                    <th scope="col">Signal</th>
                    <th scope="col">Id</th>
                    <th scope="col">Points</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <SignalRow key={row.id} row={row} />
                  ))}
                </tbody>
              </table>
            </div>

            <h3 className="about-subhead">Score bands</h3>
            <p className="about-note">
              The bands name the evidence, never the people behind a posting. Across the site, a
              posting&apos;s ghost fades as its score rises.
            </p>
            <ol className="band-legend">
              {BANDS.map((b) => (
                <li key={b.band} className="band-legend__item" data-band={b.band}>
                  <BandGhost score={b.sample} band={b.band} />
                  <div className="band-legend__plate">
                    <p className="band-legend__name">{BAND_LABEL[b.band]}</p>
                    <p className="band-legend__range">{b.range}</p>
                    <p className="band-legend__reads">{b.reads}</p>
                    <p className="band-legend__sample">Ghost drawn at a score of {b.sample}</p>
                  </div>
                </li>
              ))}
            </ol>
          </section>

          <ContentSection name="data-sources" id="data-sources" className="about-section" />
          <ContentSection name="voice-rule" id="voice-rule" className="about-section about-section--rule" />
          <ContentSection name="limitations" id="limitations" className="about-section" />
          <ContentSection
            name="employer-reply"
            id="employer-reply"
            className="about-section about-section--employer"
            fallbackTitle={EMPLOYER_REPLY_LABEL}
          >
            <ReplyLink />
          </ContentSection>
        </div>
      </div>
    </article>
  );
}
