// SourceLink: the only way a citation is rendered (Requirements 25.1, 25.2, 25.4).
//
// Renders `<a href rel="noopener noreferrer">` holding the visible source text and a
// `<time dateTime={toUtcIso(at)}>` that shows `formatUtc(at)`. Renders nothing when the input is
// not a Citable_Source (an `https:` URL plus a finite Epoch_Ms), so an uncited claim never gets a
// link that looks like evidence.
//
// Two ways to call it:
//   <SourceLink url={item.sourceUrl} at={item.retrievedAt} displayUrl={...} />
//   <SourceLink source={viewModel.source} />            (a CitedSource from lib/view-models.ts)
// A CitedSource's precomputed `retrievedAtIso`/`retrievedAtText`/`displayUrl` are used as given,
// because the view model has already been masked on the server in Mask_Mode. The link target
// (`href`) is always the real URL; only visible text is masked.
//
// The visible text is never derived from the URL here: in Mask_Mode the URL holds the real board
// token, so without a (masked) `displayUrl` the link reads "source" instead.
//
// Visible: "<host> · 4 Dec 2026, 17:31 UTC"; the dot and the time never wrap apart. The full URL
// stays in `href`; `title` shows host and path. Accessible name: "Source: <host> retrieved <time>".
// Styles: `.source-link*` in styles/components.css (imported by the root layout, task 8.6).
// Server-compatible: no hooks, no "use client".

import { displayPath, formatUtc, isCitable, toUtcIso } from "../lib/citations";
import type { CitedSource } from "../lib/view-models";

export interface SourceLinkProps {
  /** Link target; must be an `https:` URL. Ignored when `source` is given. */
  url?: string | undefined;
  /** Retrieval time in UTC Epoch_Ms. Ignored when `source` is given. */
  at?: number | undefined;
  /** A view-model citation; takes precedence over `url`/`at`. */
  source?: CitedSource | undefined;
  /** Visible link text (already masked in Mask_Mode). Overrides `source.displayUrl`. */
  displayUrl?: string | undefined;
  /**
   * Tooltip text (already masked in Mask_Mode). Overrides `source.titleText`. Without either, a
   * `source` citation gets no tooltip and a `url` citation shows its URL.
   */
  title?: string | undefined;
  /** Extra class names for layout by the caller. */
  className?: string | undefined;
}

interface ResolvedCitation {
  href: string;
  iso: string;
  text: string;
  label: string | undefined;
  title: string | undefined;
}

function nonEmpty(value: string | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

/** The citation to render, or `undefined` when the input is not a Citable_Source. */
export function resolveCitation(props: SourceLinkProps): ResolvedCitation | undefined {
  const candidate = props.source
    ? { sourceUrl: props.source.sourceUrl, retrievedAt: props.source.retrievedAt }
    : { sourceUrl: props.url, retrievedAt: props.at };
  if (!isCitable(candidate)) return undefined;

  const { sourceUrl, retrievedAt } = candidate;
  const computedIso = toUtcIso(retrievedAt);
  const computedText = formatUtc(retrievedAt);
  const givenIso = nonEmpty(props.source?.retrievedAtIso);
  const givenText = nonEmpty(props.source?.retrievedAtText);

  return {
    href: sourceUrl,
    // Prefer the view model's strings; fall back to formatting here if they are not UTC.
    iso: givenIso !== undefined && givenIso.endsWith("Z") ? givenIso : computedIso,
    text: givenText !== undefined && givenText.endsWith("UTC") ? givenText : computedText,
    label: nonEmpty(props.displayUrl) ?? nonEmpty(props.source?.displayUrl),
    title: nonEmpty(props.title) ?? (props.source ? nonEmpty(props.source.titleText) : displayPath(sourceUrl)),
  };
}

export function SourceLink(props: SourceLinkProps) {
  const citation = resolveCitation(props);
  if (citation === undefined) return null;

  const className = props.className ? `source-link ${props.className}` : "source-link";

  return (
    <a className={className} href={citation.href} title={citation.title} rel="noopener noreferrer">
      <span className="visually-hidden">Source: </span>
      <span className="source-link__url">{citation.label ?? "source"}</span>{" "}
      <span className="source-link__when">
        <span className="source-link__sep" aria-hidden="true">
          ·{" "}
        </span>
        <span className="visually-hidden">retrieved </span>
        <time className="source-link__time" dateTime={citation.iso}>
          {citation.text}
        </time>
      </span>
    </a>
  );
}

export default SourceLink;
