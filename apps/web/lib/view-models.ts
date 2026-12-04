// View-model builders (design.md "Pages", "Masking"; task 4.21). Pages and API routes turn service
// results into these plain objects, and React components only render them.
//
// Every Claim (evidence item, timeline event, header statistic, layoff notice, home statistic,
// census number) carries a `CitedSource` with an `https:` URL, a finite retrieval time and that time
// formatted as UTC (Requirements 25.1, 25.2). A claim without a Citable_Source is dropped and the
// count goes to `opts.log` only (Requirements 5.5, 25.3). Unknown values read "unknown" (25.5).
//
// In Mask_Mode the finished view model goes through `maskDeep` (link-valued keys stay real), and
// the `mailto:` links are rebuilt from the masked text so they match what the visitor sees
// (Requirement 24.2). Each builder returns `newMaskKeys`: the entity keys the caller must append
// to the Mask_Registry so labels stay stable across pages (Requirement 24.5).
//
// Pure: no I/O, no clock, no environment. "Now" comes from `verdict.computedAt`; `contactEmail`
// and the registry order come in through `opts`.

import { formatPostingUrl, WEIGHTS } from "@apparition/core";
import type { Band, LayoffNotice, Posting, PostingRef, Provider, Verdict } from "@apparition/core";

import { bandLabel, checkBand, scoreLabel } from "./bands";
import type { CensusSummary } from "./census-schema";
import { displayHost, displayPath, formatUtc, isCitable, keepCitable, toUtcIso, UNKNOWN, unknownOr } from "./citations";
import { formatCount } from "./format";
import { buildMask, collectMaskEntities, HREF_KEYS, maskDeep, withMask } from "./mask";
import {
  CENSUS_EMPTY,
  cloneGroupsLine,
  layoffLine,
  medianAgeLine,
  NO_ARCHIVE_SIGHTINGS,
  NO_EVIDENCE_FOR_SIGNAL,
  NO_OPEN_POSTINGS,
  over365DaysLine,
  over90DaysLine,
  postingCountLine,
  PROVIDER_LABEL,
  statTile,
  verdictAnnouncement,
} from "./messages";
import { buildRecruiterEmail } from "./recruiter-email";
import type { StatsFile } from "./stats-schema";
import { statRetrievedAt } from "./stats-schema";
import { buildTimeline, TIMELINE_LABEL } from "./timeline";
import type { CardModel, CheckResult, CompanyResult, TimelineKind } from "./types";
import { strongestEvidence } from "./whisper";

const DAY_MS = 86_400_000;

/** Where the employer reply goes when `CONTACT_EMAIL` is unset (Requirement 8.2). */
export const ISSUES_URL = "https://github.com/SaltyTaro/apparition/issues";

/** The committed census dataset, cited for census-wide numbers at `generatedAt`. */
export const CENSUS_DATASET_URL =
  "https://github.com/SaltyTaro/apparition/blob/main/census/data/census-summary.json";

/** Label of the employer reply link (Requirements 8.1, 8.2). */
export const EMPLOYER_REPLY_LABEL = "Employer? Show this role is real";

/** Label of the Check_Page link to the Company_Page (Requirement 4.9). */
export const SEE_WHOLE_BOARD = "See the whole board";

/** Descriptive alt text for `public/art/hero.webp` (Requirement 2.6). */
export const HERO_ALT =
  "A dark office at night, lit by one lantern on a desk, with glowing job postings drifting through the air like ghosts.";

/** The Home_Page main heading (Requirement 1.1). */
export const HOME_HEADING = "Is this job posting a ghost?";

const SITE_NAME = "Apparition";

// ---------------------------------------------------------------------------------------------
// Shared shapes

/** A Citable_Source ready to render with `SourceLink`. */
export interface CitedSource {
  /** `https:` link target; stays real in Mask_Mode. */
  sourceUrl: string;
  /** Finite UTC Epoch_Ms. */
  retrievedAt: number;
  /** `toUtcIso(retrievedAt)`, for `<time dateTime>`. */
  retrievedAtIso: string;
  /** `formatUtc(retrievedAt)`, the visible time ("15 Jan 2026, 14:03 UTC"). */
  retrievedAtText: string;
  /** Visible link text (the host, without `www.`); masked in Mask_Mode. */
  displayUrl: string;
  /** Tooltip text (`title`): host and path; masked in Mask_Mode, unlike `sourceUrl`. */
  titleText?: string;
}

/** Page `<title>` and Open Graph fields, masked with the rest of the view model. */
export interface PageMeta {
  title: string;
  ogTitle: string;
  ogDescription: string;
  ogType: "website";
}

/** Options common to every builder. */
export interface ViewModelOptions {
  /** Mask_Mode (`?mask=1`). */
  masked: boolean;
  /** The Mask_Registry contents, in first-seen order. */
  registryOrder: readonly string[];
  /** Server log for omitted claims and band mismatches. Never shown to visitors. */
  log?: (message: string) => void;
  /** Masker warnings (short or label-like names). Defaults to `log`. */
  warn?: (message: string) => void;
}

/** A finished view model plus the entity keys to append to the Mask_Registry. */
export interface Built<T> {
  view: T;
  /** Keys of this view's mask that were not in `registryOrder`, in label order. Empty unmasked. */
  newMaskKeys: string[];
}

type BoardIdentity = { provider: Provider; board: string; companyName?: string };

/** The CitedSource for a source, or `undefined` when it is not a Citable_Source. */
export function citeSource(sourceUrl: unknown, retrievedAt: unknown): CitedSource | undefined {
  const candidate = {
    sourceUrl: typeof sourceUrl === "string" ? sourceUrl : undefined,
    retrievedAt: typeof retrievedAt === "number" ? retrievedAt : undefined,
  };
  if (!isCitable(candidate)) return undefined;
  return {
    sourceUrl: candidate.sourceUrl,
    retrievedAt: candidate.retrievedAt,
    retrievedAtIso: toUtcIso(candidate.retrievedAt),
    retrievedAtText: formatUtc(candidate.retrievedAt),
    displayUrl: displayHost(candidate.sourceUrl),
    titleText: displayPath(candidate.sourceUrl),
  };
}

function safeLog(log: ((m: string) => void) | undefined, message: string): void {
  try {
    log?.(message);
  } catch {
    // A failed log write never changes what is shown (Requirement 25.3).
  }
}

function omissionLogger(opts: Pick<ViewModelOptions, "log">, what: string): (n: number) => void {
  return (n) => safeLog(opts.log, `view-models: omitted ${n} uncited ${what}`);
}

/** Percentage for display: one decimal below 10, whole numbers otherwise. */
function percentText(n: number): string {
  const r = n < 10 ? Math.round(n * 10) / 10 : Math.round(n);
  return `${r}%`;
}

function pointsText(points: number): string {
  if (!Number.isFinite(points)) return UNKNOWN;
  if (points > 0) return `+${points}`;
  if (points < 0) return `\u2212${Math.abs(points)}`;
  return "0";
}

function mailtoLink(to: string, subject: string, body?: string): string {
  const parts = [`subject=${encodeURIComponent(subject)}`];
  if (body !== undefined) parts.push(`body=${encodeURIComponent(body)}`);
  return `mailto:${to}?${parts.join("&")}`;
}

/** A usable `CONTACT_EMAIL`: one address, no header-injection characters. */
function validContactEmail(email: string | undefined): string | undefined {
  if (typeof email !== "string") return undefined;
  const trimmed = email.trim();
  return /^[^\s@?&#/:<>"]+@[^\s@?&#/:<>"]+\.[^\s@?&#/:<>"]+$/.test(trimmed) ? trimmed : undefined;
}

function canonicalUrlFor(ref: PostingRef, posting: Posting): string {
  return (
    formatPostingUrl(ref) ??
    formatPostingUrl({ provider: posting.provider, board: posting.board, id: posting.id }) ??
    posting.url
  );
}

function companyHref(provider: Provider, board: string, masked: boolean): string {
  return withMask(`/company/${provider}/${encodeURIComponent(board)}`, masked);
}

function checkHref(url: string, masked: boolean): string {
  return withMask(`/check?url=${encodeURIComponent(url)}`, masked);
}

function pageMeta(title: string, description: string): PageMeta {
  return { title, ogTitle: title, ogDescription: description, ogType: "website" };
}

/**
 * Keys copied verbatim by `maskDeep`: link targets (HREF_KEYS) plus the generated UTC time strings.
 * A time string holds no company name, but a board token such as "UTC" or "2026" would otherwise
 * match inside it and corrupt the shown retrieval time (Requirement 25.2).
 */
const VERBATIM_KEYS: ReadonlySet<string> = new Set([
  ...HREF_KEYS,
  "retrievedAtIso",
  "retrievedAtText",
  "atIso",
  "atText",
  "noticeDateIso",
  "generatedAtIso",
  "generatedAtText",
]);

/**
 * VERBATIM_KEYS plus the census evergreen phrases. The phrases are fixed product vocabulary
 * (census/ counts a known list), never company names, so a board token such as "general" must not
 * rewrite "general application" in Mask_Mode.
 */
const CENSUS_VERBATIM_KEYS: ReadonlySet<string> = new Set([...VERBATIM_KEYS, "phrase"]);

/** Masks a finished view (when `masked`) and reports the new registry keys. */
function finish<T>(
  view: T,
  boards: readonly BoardIdentity[],
  opts: ViewModelOptions,
  verbatimKeys: ReadonlySet<string> = VERBATIM_KEYS,
): Built<T> {
  if (!opts.masked) return { view, newMaskKeys: [] };
  const mask = buildMask(collectMaskEntities({ boards }), opts.registryOrder, {
    warn: (m) => safeLog(opts.warn ?? opts.log, m),
  });
  const known = new Set(opts.registryOrder.map((k) => k.toLowerCase()));
  return {
    view: maskDeep(mask, view, verbatimKeys),
    newMaskKeys: mask.keys.filter((k) => !known.has(k)),
  };
}

// ---------------------------------------------------------------------------------------------
// Cards

/**
 * One posting as a CardModel (no description, Requirement 29.5). `now` is the time the age is
 * measured at (normally `verdict.computedAt`). The href has no `mask=1`; callers add it.
 */
export function buildCardModel(posting: Posting, verdict: Verdict, now: number): CardModel {
  const { firstPublishedAt } = posting;
  const ageKnown =
    typeof firstPublishedAt === "number" &&
    Number.isFinite(firstPublishedAt) &&
    Number.isFinite(now) &&
    firstPublishedAt <= now;
  const card: CardModel = {
    key: `${posting.provider}:${posting.board}:${posting.id}`,
    href: checkHref(canonicalUrlFor(verdict.ref, posting), false),
    title: posting.title,
    locations: [...posting.locations],
    score: verdict.score,
    band: verdict.band,
    whisper: strongestEvidence(verdict),
  };
  if (ageKnown) card.ageDays = Math.floor((now - firstPublishedAt) / DAY_MS);
  return card;
}

function withCardMask(card: CardModel, masked: boolean): CardModel {
  return masked ? { ...card, href: withMask(card.href, true) } : card;
}

// ---------------------------------------------------------------------------------------------
// Check_Page

export interface EvidenceItemView {
  /** Apparition-authored `EvidenceItem.text`. */
  text: string;
  /** Source_Quote, rendered in `<q>` (Requirement 5.3). */
  quote?: string;
  source: CitedSource;
}

export interface EvidenceRowView {
  signalId: string;
  label: string;
  points: number;
  /** Signed points: "+12", "−5", "0". */
  pointsText: string;
  /** Citable evidence items only, in order. */
  items: EvidenceItemView[];
  /** "No evidence found for this signal" when `items` is empty (Requirement 5.4). */
  emptyText?: string;
}

export interface TimelineEventView {
  kind: TimelineKind;
  label: string;
  at: number;
  atIso: string;
  atText: string;
  source: CitedSource;
}

export interface TimelineView {
  events: TimelineEventView[];
  /** One "unknown" row per kind with no known date (Requirement 6.6). */
  unknown: { kind: TimelineKind; label: string; text: string }[];
  historyChecked: boolean;
  /** "No archive sightings checked yet" when no history was supplied (Requirement 6.7). */
  noHistoryText?: string;
}

export interface CheckViewModel {
  meta: PageMeta;
  /** The hero Ghost_Card (title and locations are on the card). */
  card: CardModel;
  score: number;
  band: Band;
  bandLabel: string;
  /** "Haunted · 62". */
  scoreLabel: string;
  /** `describeVerdict(verdict).prose`. */
  prose: string[];
  evidence: EvidenceRowView[];
  timeline: TimelineView;
  recruiterEmail: { subject: string; body: string; mailto: string };
  employerReply: { label: string; href: string; kind: "email" | "issues"; subject: string };
  /** `Verdict: <Score_Label>. <first prose sentence>` (Requirement 4.6). */
  announcer: string;
  coverage: string;
  /** The posting's canonical URL as visible text (masked in Mask_Mode). */
  canonicalUrlText: string;
  board: { label: string; href: string; providerLabel: string };
}

export interface CheckViewModelOptions extends ViewModelOptions {
  /** `CONTACT_EMAIL`, read by the server. Unset or invalid ⇒ the issues page. */
  contactEmail?: string;
}

export function buildCheckViewModel(
  result: CheckResult,
  opts: CheckViewModelOptions,
): Built<CheckViewModel> {
  const { posting, verdict, description, board, external } = result;
  const masked = opts.masked;
  const band = checkBand(verdict, (m) => safeLog(opts.log, m));
  const label = scoreLabel(band, verdict.score);
  const canonicalUrl = canonicalUrlFor(verdict.ref, posting);
  const prose = [...description.prose];

  const logEvidence = omissionLogger(opts, "evidence items");
  const evidence: EvidenceRowView[] = verdict.signals.map((signal) => {
    const items = keepCitable(signal.evidence, logEvidence).map((item) => {
      const view: EvidenceItemView = {
        text: item.text,
        source: citeSource(item.sourceUrl, item.retrievedAt) as CitedSource,
      };
      if (typeof item.quote === "string" && item.quote !== "") view.quote = item.quote;
      return view;
    });
    const row: EvidenceRowView = {
      signalId: signal.id,
      label: signal.label,
      points: signal.points,
      pointsText: pointsText(signal.points),
      items,
    };
    if (items.length === 0) row.emptyText = NO_EVIDENCE_FOR_SIGNAL;
    return row;
  });

  const built = buildTimeline(posting, verdict, external);
  const timeline: TimelineView = {
    events: built.events.map((e) => ({
      kind: e.kind,
      label: e.label,
      at: e.at,
      atIso: toUtcIso(e.at),
      atText: formatUtc(e.at),
      source: citeSource(e.sourceUrl, e.retrievedAt) as CitedSource,
    })),
    unknown: built.unknown.map((kind) => ({ kind, label: TIMELINE_LABEL[kind], text: UNKNOWN })),
    historyChecked: built.historyChecked,
  };
  if (!built.historyChecked) timeline.noHistoryText = NO_ARCHIVE_SIGHTINGS;

  const email = buildRecruiterEmail(verdict, posting, { canonicalUrl });
  const contact = validContactEmail(opts.contactEmail);
  const replySubject = `This role is real: ${canonicalUrl}`;
  const employerReply: CheckViewModel["employerReply"] = contact
    ? { label: EMPLOYER_REPLY_LABEL, href: mailtoLink(contact, replySubject), kind: "email", subject: replySubject }
    : { label: EMPLOYER_REPLY_LABEL, href: ISSUES_URL, kind: "issues", subject: replySubject };

  const card = withCardMask(buildCardModel(posting, verdict, verdict.computedAt), masked);
  const providerLabel = PROVIDER_LABEL[board.provider];
  const titleText = `${posting.title}: ${label} | ${SITE_NAME}`;

  const view: CheckViewModel = {
    meta: pageMeta(titleText, prose[0] ?? WEIGHTS.coverageStatement),
    card,
    score: verdict.score,
    band,
    bandLabel: bandLabel(band),
    scoreLabel: label,
    prose,
    evidence,
    timeline,
    recruiterEmail: { subject: email.subject, body: email.body, mailto: email.mailto },
    employerReply,
    announcer: verdictAnnouncement(label, prose[0]),
    coverage: WEIGHTS.coverageStatement,
    canonicalUrlText: canonicalUrl,
    board: { label: SEE_WHOLE_BOARD, href: companyHref(board.provider, board.board, masked), providerLabel },
  };

  const out = finish(view, [board], opts);
  if (masked) {
    // Rebuild the mailto links from the masked text so they match what is shown.
    const v = out.view;
    v.recruiterEmail.mailto = mailtoLink("", v.recruiterEmail.subject, v.recruiterEmail.body);
    if (contact) v.employerReply.href = mailtoLink(contact, v.employerReply.subject);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Company_Page

export interface HeaderStatView {
  id: "postings" | "median-age" | "over-90" | "over-365" | "clone-groups";
  /** The stat line, e.g. "Median age: 41 days" or "Median age: unknown". */
  text: string;
  /** The tile's big figure, e.g. "41", "12%" or "unknown". */
  figure: string;
  /** The tile's short label, e.g. "days median age". */
  label: string;
  /** The value, absent when unknown. */
  value?: number;
  source: CitedSource;
}

export interface LayoffNoticeView {
  /** "Notice dated 2026-03-01". */
  text: string;
  noticeDateIso: string;
  source: CitedSource;
}

export interface CompanyViewModel {
  meta: PageMeta;
  heading: string;
  providerLabel: string;
  /** The board's API source; absent when it is not a Citable_Source (then no stats are shown). */
  boardSource?: CitedSource;
  stats: HeaderStatView[];
  /** "N state layoff notices in the last <windowDays> days", with one source per notice. */
  layoffs?: { text: string; notices: LayoffNoticeView[] };
  /** All counted postings as cards (href preserves `mask=1`). */
  cards: CardModel[];
  /** "This board has no open postings right now" when the board has zero counted postings. */
  emptyBoard?: { text: string; source?: CitedSource };
  coverage: string;
}

export function buildCompanyViewModel(
  result: CompanyResult,
  opts: ViewModelOptions,
): Built<CompanyViewModel> {
  const { board, report, postingsById, layoffs } = result;
  const masked = opts.masked;
  const providerLabel = PROVIDER_LABEL[board.provider];
  const heading = board.companyName?.trim() || board.board;
  const boardSource = citeSource(board.sourceUrl, board.retrievedAt);

  const stats: HeaderStatView[] = [];
  if (boardSource) {
    const stat = (id: HeaderStatView["id"], text: string, value: number | undefined): HeaderStatView => {
      const s: HeaderStatView = { id, text, ...statTile(id, value), source: boardSource };
      if (typeof value === "number" && Number.isFinite(value)) s.value = value;
      return s;
    };
    stats.push(
      stat("postings", postingCountLine(report.postingCount), report.postingCount),
      stat("median-age", medianAgeLine(report.medianAgeDays), report.medianAgeDays),
      stat("over-90", over90DaysLine(report.percentOver90Days), report.percentOver90Days),
      stat("over-365", over365DaysLine(report.percentOver365Days), report.percentOver365Days),
      stat("clone-groups", cloneGroupsLine(report.cloneGroups.length), report.cloneGroups.length),
    );
  } else {
    safeLog(opts.log, "view-models: omitted 5 uncited header statistics (board source not citable)");
  }

  const cited: LayoffNotice[] = keepCitable(layoffs, omissionLogger(opts, "layoff notices"));
  const view: CompanyViewModel = {
    meta: pageMeta(
      `${heading} on ${providerLabel}: the whole board | ${SITE_NAME}`,
      `${postingCountLine(report.postingCount)} on ${heading}'s ${providerLabel} board, each scored from public records.`,
    ),
    heading,
    providerLabel,
    stats,
    cards: [],
    coverage: WEIGHTS.coverageStatement,
  };
  if (boardSource) view.boardSource = boardSource;

  if (cited.length > 0) {
    view.layoffs = {
      text: layoffLine(cited.length, WEIGHTS.layoffs.windowDays),
      notices: cited.map((n) => {
        const iso = toUtcIso(n.noticeDate);
        return {
          text: `Notice dated ${iso === UNKNOWN ? UNKNOWN : iso.slice(0, 10)}`,
          noticeDateIso: iso,
          source: citeSource(n.sourceUrl, n.retrievedAt) as CitedSource,
        };
      }),
    };
  }

  let missing = 0;
  for (const verdict of report.verdicts) {
    const posting = postingsById[verdict.ref.id];
    if (posting === undefined) {
      missing += 1;
      continue;
    }
    view.cards.push(withCardMask(buildCardModel(posting, verdict, verdict.computedAt), masked));
  }
  if (missing > 0) safeLog(opts.log, `view-models: ${missing} verdicts had no posting; no card shown`);

  if (report.postingCount === 0) {
    view.emptyBoard = boardSource ? { text: NO_OPEN_POSTINGS, source: boardSource } : { text: NO_OPEN_POSTINGS };
  }

  return finish(view, [board], opts);
}

// ---------------------------------------------------------------------------------------------
// Census numbers (shared by the Home_Page headline and the Census_Page)

export interface CensusNumberView {
  id: string;
  /** e.g. "41% of postings open over 90 days". */
  text: string;
  source: CitedSource;
}

function censusHeadline(summary: CensusSummary, source: CitedSource): CensusNumberView[] {
  const h = summary.headline;
  const rows: CensusNumberView[] = [
    { id: "over-90", text: `${percentText(h.pctOver90Days)} of postings open over 90 days`, source },
    { id: "over-365", text: `${percentText(h.pctOver365Days)} of postings open over 365 days`, source },
    { id: "clone-groups", text: `${percentText(h.pctInCloneGroups)} of postings in clone groups`, source },
  ];
  if (typeof h.ontarioNoStatementPct === "number" && Number.isFinite(h.ontarioNoStatementPct)) {
    rows.push({
      id: "ontario",
      text: `${percentText(h.ontarioNoStatementPct)} of Ontario postings with no existing-vacancy statement found`,
      source,
    });
  }
  return rows;
}

function censusCountsText(summary: CensusSummary): string {
  return `${formatCount(summary.postings)} ${summary.postings === 1 ? "posting" : "postings"} counted at ${formatCount(summary.companies)} ${summary.companies === 1 ? "company" : "companies"}`;
}

// ---------------------------------------------------------------------------------------------
// Home_Page

/** A fixture board used for an example chip. */
export interface ExampleBoard {
  provider: Provider;
  board: string;
  companyName?: string;
  /** A posting id on that board. */
  postingId: string;
}

export interface ExampleChipView {
  provider: Provider;
  providerLabel: string;
  /** "<company> posting"; "Company A posting" in Mask_Mode (Requirement 24.9). */
  label: string;
  /** The posting URL (built with `formatPostingUrl`). */
  url: string;
  /** `/check?url=…` (plus `mask=1`). */
  href: string;
}

export type HomeCensusView =
  | { kind: "available"; countsText: string; numbers: CensusNumberView[]; href: string; linkText: string }
  | { kind: "empty"; text: string };

export interface StatEntryView {
  id: string;
  headline: string;
  text: string;
  definition: string;
  /** The publisher's name, e.g. "Clarify Capital". */
  sourceName: string;
  source: CitedSource;
}

/** `copy-only`: no valid stats; the panel shows only the "what a ghost job is" copy (Req 2.4). */
export type StatPanelView = { kind: "available"; entries: StatEntryView[] } | { kind: "copy-only" };

export interface HomeViewModel {
  meta: PageMeta;
  heading: string;
  hero: { src: string; alt: string };
  examples: ExampleChipView[];
  census: HomeCensusView;
  stats: StatPanelView;
  coverage: string;
}

export interface HomeInput {
  examples: readonly ExampleBoard[];
  stats?: StatsFile;
  census?: CensusSummary;
}

export function buildHomeViewModel(input: HomeInput, opts: ViewModelOptions): Built<HomeViewModel> {
  const masked = opts.masked;
  const examples: ExampleChipView[] = [];
  for (const ex of input.examples) {
    const url = formatPostingUrl({ provider: ex.provider, board: ex.board, id: ex.postingId });
    if (url === null) {
      safeLog(opts.log, `view-models: example ${ex.provider}:${ex.board} does not form a posting URL`);
      continue;
    }
    examples.push({
      provider: ex.provider,
      providerLabel: PROVIDER_LABEL[ex.provider],
      label: `${ex.companyName?.trim() || ex.board} posting`,
      url,
      href: checkHref(url, masked),
    });
  }

  let census: HomeCensusView = { kind: "empty", text: CENSUS_EMPTY };
  const censusSource = input.census ? citeSource(CENSUS_DATASET_URL, input.census.generatedAt) : undefined;
  if (input.census && censusSource) {
    census = {
      kind: "available",
      countsText: censusCountsText(input.census),
      numbers: censusHeadline(input.census, censusSource),
      href: withMask("/census", masked),
      linkText: "See the Ghost Census 2026",
    };
  }

  let stats: StatPanelView = { kind: "copy-only" };
  if (input.stats) {
    const file = input.stats;
    const entries: StatEntryView[] = [];
    let omitted = 0;
    for (const entry of file.stats) {
      const source = citeSource(entry.url, statRetrievedAt(entry, file));
      if (!source) {
        omitted += 1;
        continue;
      }
      entries.push({
        id: entry.id,
        headline: entry.headline,
        text: entry.text,
        definition: entry.definition,
        sourceName: entry.source,
        source,
      });
    }
    if (omitted > 0) safeLog(opts.log, `view-models: omitted ${omitted} uncited home statistics`);
    if (entries.length > 0) stats = { kind: "available", entries };
  }

  const view: HomeViewModel = {
    meta: pageMeta(
      `${SITE_NAME}: ${HOME_HEADING}`,
      "Check a job posting against its public record, with a source for every fact.",
    ),
    heading: HOME_HEADING,
    hero: { src: "/art/hero.webp", alt: HERO_ALT },
    examples,
    census,
    stats,
    coverage: WEIGHTS.coverageStatement,
  };
  return finish(view, input.examples, opts);
}

// ---------------------------------------------------------------------------------------------
// Census_Page

export interface CensusCompanyRowView {
  key: string;
  company: string;
  provider: Provider;
  providerLabel: string;
  postings: number;
  medianAgeDays?: number;
  medianAgeText: string;
  pctOver90Days?: number;
  pctOver90Text: string;
  /** The Company_Page for the board. */
  href: string;
  source: CitedSource;
}

export interface CensusAvailableView {
  kind: "available";
  meta: PageMeta;
  coverage: string;
  generatedAtIso: string;
  generatedAtText: string;
  sourceNote: string;
  /** The dataset citation used for census-wide numbers. */
  datasetSource: CitedSource;
  countsText: string;
  headline: CensusNumberView[];
  ageHistogram: { label: string; fromDays: number; toDays?: number; count: number }[];
  byProvider: { provider: Provider; providerLabel: string; companies: number; postings: number; pctOver90Text: string }[];
  evergreenPhrases: { phrase: string; postings: number }[];
  ontario: { postingsInOntario: number; withStatement: number; withoutStatement: number };
  companyRows: CensusCompanyRowView[];
  csv: { href: string; label: string; license: "CC BY 4.0" };
}

export interface CensusEmptyView {
  kind: "empty";
  meta: PageMeta;
  coverage: string;
  /** "The Ghost Census is still being counted". No CSV link (Requirement 16.5). */
  emptyText: string;
}

export type CensusViewModel = CensusAvailableView | CensusEmptyView;

const CENSUS_TITLE = `The Ghost Census 2026 | ${SITE_NAME}`;

export function buildCensusViewModel(
  summary: CensusSummary | undefined,
  opts: ViewModelOptions,
): Built<CensusViewModel> {
  const datasetSource = summary ? citeSource(CENSUS_DATASET_URL, summary.generatedAt) : undefined;
  if (!summary || !datasetSource) {
    const empty: CensusEmptyView = {
      kind: "empty",
      meta: pageMeta(CENSUS_TITLE, CENSUS_EMPTY),
      coverage: WEIGHTS.coverageStatement,
      emptyText: CENSUS_EMPTY,
    };
    return finish(empty, [], opts);
  }

  const masked = opts.masked;
  const rows: CensusCompanyRowView[] = [];
  let omitted = 0;
  for (const row of summary.companyRows) {
    const source = citeSource(row.boardSourceUrl, row.retrievedAt);
    if (!source) {
      omitted += 1;
      continue;
    }
    const view: CensusCompanyRowView = {
      key: `${row.provider}:${row.board}`,
      company: row.companyName?.trim() || row.board,
      provider: row.provider,
      providerLabel: PROVIDER_LABEL[row.provider],
      postings: row.postings,
      medianAgeText: unknownOr(row.medianAgeDays, (d) => `${Math.floor(d)} days`),
      pctOver90Text: unknownOr(row.pctOver90Days, percentText),
      href: companyHref(row.provider, row.board, masked),
      source,
    };
    if (typeof row.medianAgeDays === "number" && Number.isFinite(row.medianAgeDays)) view.medianAgeDays = row.medianAgeDays;
    if (typeof row.pctOver90Days === "number" && Number.isFinite(row.pctOver90Days)) view.pctOver90Days = row.pctOver90Days;
    rows.push(view);
  }
  if (omitted > 0) safeLog(opts.log, `view-models: omitted ${omitted} uncited census company rows`);

  const headline = censusHeadline(summary, datasetSource);
  const view: CensusAvailableView = {
    kind: "available",
    meta: pageMeta(CENSUS_TITLE, headline[0]?.text ?? censusCountsText(summary)),
    coverage: WEIGHTS.coverageStatement,
    generatedAtIso: toUtcIso(summary.generatedAt),
    generatedAtText: formatUtc(summary.generatedAt),
    sourceNote: summary.sourceNote,
    datasetSource,
    countsText: censusCountsText(summary),
    headline,
    ageHistogram: summary.ageHistogram.map((b) => {
      const bucket: CensusAvailableView["ageHistogram"][number] = {
        label: b.toDays === undefined ? `${b.fromDays}+ days` : `${b.fromDays}\u2013${b.toDays} days`,
        fromDays: b.fromDays,
        count: b.count,
      };
      if (b.toDays !== undefined) bucket.toDays = b.toDays;
      return bucket;
    }),
    byProvider: summary.byProvider.map((p) => ({
      provider: p.provider,
      providerLabel: PROVIDER_LABEL[p.provider],
      companies: p.companies,
      postings: p.postings,
      pctOver90Text: unknownOr(p.pctOver90Days, percentText),
    })),
    evergreenPhrases: summary.evergreenPhrases.map((e) => ({ phrase: e.phrase, postings: e.postings })),
    ontario: { ...summary.ontario },
    companyRows: rows,
    csv: {
      href: withMask("/api/census?format=csv", masked),
      label: `Download the dataset (CSV, ${summary.license})`,
      license: summary.license,
    },
  };
  return finish(view, summary.companyRows, opts, CENSUS_VERBATIM_KEYS);
}
