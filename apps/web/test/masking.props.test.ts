// @vitest-environment jsdom
// Feature: haunted-ui, Property 2: For all sets of boards (each { provider, board, companyName? })
// and for all view models built from them (card titles, locations, whispers, header stats, display
// URLs, page title, alt and aria text, any of which may embed the real names in any letter case),
// the server render (renderToStaticMarkup) of the masked view model contains, in its text nodes and
// in every attribute other than href, no case-insensitive bounded occurrence of any companyName or
// board token; and within that render every occurrence that came from the same entity key shows
// the same label while distinct keys show distinct labels.
//
// **Validates: Requirements 24.1, 24.2, 24.3, 24.4**
//
// How the test works
// - One run generates 1–4 boards (sometimes two boards with the same entity key), and for each a
//   Check_Page view model (from core's real `score()` and `describeVerdict()`), a Company_Page
//   view model (from core's real `boardReport()`) and a posting-not-listed CheckError view, plus
//   one Census_Page view model over all the boards. Real names (the company name, the board token
//   and the `candidateBoardTokens` variants) are embedded in random letter case into posting
//   titles, locations, evidence text and quotes, the verdict prose and the census source note.
//   Display URLs, headings, page titles and og:* text carry them through the view-model builders.
// - Views are built in sequence against one shared Mask_Registry (as server/caches.ts does), with
//   `{ masked: true, registryOrder }`, then rendered with renderToStaticMarkup inside one document:
//   the page <title>/<meta> from `view.meta`, GhostCard (hero and grid), the check verdict plate,
//   EvidenceList, Timeline, WhatYouCanDo, EmployerReply, CheckError, CompanyHeader and CensusView.
// - Every text node and every attribute except `href` (and `dateTime` when it holds an ISO UTC
//   time) is checked against the real names of the boards that section's view was built from.
//
// Preconditions (design.md Property 2), documented here:
// (P1) Every real name has trimmed length ≥ 2 (shorter names are left out of the mask, Req 24.10).
// (P2) No real name is a bounded occurrence within the label vocabulary: the run's Mask_Labels
//      ("Company A", …), which covers the word "company" and 1–2 letter words (Req 24.11).
//      No real name equals a provider name ("greenhouse", "lever", "ashby", case-insensitively
//      after trimming): `buildMask` leaves those out so coverage copy keeps the provider names.
// (P3) "Outside the label vocabulary" also covers the fixed UI vocabulary that never passes through
//      the Masker: component literals and copy (content/ui/*.md), class names, ids, numbers and
//      styles rendered from numeric fields, and the generated UTC time strings, which the view
//      models keep verbatim (VERBATIM_KEYS, task 4.22) so a board token such as "UTC" or "2026"
//      cannot corrupt a retrieval time. This vocabulary is measured per run by rendering a
//      *skeleton*: the same masked view models with every maskable string replaced by "x" and every
//      link-valued field (href, sourceUrl, url, mailto) replaced by a neutral URL. A real name that
//      occurs in the skeleton is part of the fixed vocabulary and the run is discarded. A leak that
//      comes from view-model text or from a link-valued field is absent from the skeleton, so it is
//      still caught.
// (P4) Distinct entity keys have case-insensitively distinct real names (added to design.md while
//      writing this test). Text masking cannot tell which key a shared string such as "openai"
//      (on both lever:openai and greenhouse:openai) came from: `buildMask` gives it to the key
//      that comes first in label order, so on the Census_Page the second key's row showed its
//      own label as the company and the first key's label inside its source URL. No real name
//      leaked, but one key showed two labels.
// (c)  href attributes keep real URLs by design (Req 24.3) and are skipped; nothing else is.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { boardReport, describeVerdict, score } from "@apparition/core";
import type { Board, Posting, Verdict, VerdictDescription } from "@apparition/core";
import fc from "fast-check";
import { createElement as h, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CheckError, type CheckErrorView } from "../components/CheckError";
import { CompanyHeader } from "../components/CompanyHeader";
import { EmployerReply } from "../components/EmployerReply";
import { EvidenceList } from "../components/EvidenceList";
import { GhostCard } from "../components/GhostCard";
import { MaskProvider } from "../components/MaskProvider";
import { SourceLink } from "../components/SourceLink";
import { Timeline } from "../components/Timeline";
import { WhatYouCanDo } from "../components/WhatYouCanDo";
import { CensusView } from "../components/census/CensusView";
import type { CensusSummary } from "../lib/census-schema";
import { buildMask, collectMaskEntities, labelAt, maskKey, maskText, withMask } from "../lib/mask";
import { uiErrorMessage } from "../lib/messages";
import type { BoardMeta, CheckResult, CompanyResult } from "../lib/types";
import {
  buildCensusViewModel,
  buildCheckViewModel,
  buildCompanyViewModel,
  citeSource,
  SEE_WHOLE_BOARD,
  type CensusViewModel,
  type CheckViewModel,
  type CompanyViewModel,
  type PageMeta,
} from "../lib/view-models";
import {
  apiUrl,
  boardIdentityArb,
  boardReportInputArb,
  randomCaseArb,
  scoringInputArb,
  type BoardIdentity,
} from "./arbitraries";
import { CENSUS_RETRIEVED_AT, validCensusSummary } from "./census-fixture";

const NUM_RUNS = 100;

// --- fixed copy (the same files the pages load) -------------------------------------------------

const CONTENT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../content/ui");
function copy(name: string): string | undefined {
  try {
    return readFileSync(path.join(CONTENT_DIR, `${name}.md`), "utf8");
  } catch {
    return undefined;
  }
}
const COPY = {
  apply: copy("apply-with-eyes-open"),
  watch: copy("ghost-watch"),
  reply: copy("employer-reply"),
  methodology: copy("methodology"),
  caveats: copy("caveats"),
};

// --- names and bounded matching ----------------------------------------------------------------

const REGEX_SYNTAX_RE = /[\\^$.*+?()[\]{}|/]/g;

/** Case-insensitive occurrence of `name` bounded by non-letter, non-digit characters (Req 24.1). */
function boundedRe(name: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(REGEX_SYNTAX_RE, "\\$&")}(?![\\p{L}\\p{N}])`, "iu");
}

/** The Real_Names of a set of boards, as the Masker collects them. */
function realNames(boards: readonly BoardIdentity[]): string[] {
  return [...new Set(collectMaskEntities({ boards }).flatMap((e) => e.names))];
}

/** Provider names, which `buildMask` never masks (precondition P2). */
const PROVIDER_NAMES: ReadonlySet<string> = new Set(["greenhouse", "lever", "ashby"]);

/** Mask_Labels found in a string. */
const LABEL_RE = /Company [A-Z]+(?![\p{L}\p{N}])/gu;

// --- generators ---------------------------------------------------------------------------------

type Placement = "before" | "after" | "paren" | "alone" | "none";

/** One embedding of a real name (random case) into a piece of text. */
interface Spice {
  name: string;
  how: Placement;
}

function spiceArb(names: readonly string[]): fc.Arbitrary<Spice> {
  return fc.record({
    name: fc.constantFrom(...names).chain(randomCaseArb),
    how: fc.constantFrom<Placement>("before", "after", "paren", "alone", "none"),
  });
}

function spice(s: string, sp: Spice | undefined): string {
  if (sp === undefined) return s;
  switch (sp.how) {
    case "before":
      return `${sp.name} ${s}`;
    case "after":
      return `${s} at ${sp.name}`;
    case "paren":
      return `${s} (${sp.name}'s board)`;
    case "alone":
      return sp.name;
    case "none":
      return s;
  }
}

function spiceAll(items: readonly string[], spices: readonly Spice[], offset: number): string[] {
  return items.map((s, i) => spice(s, spices.length === 0 ? undefined : spices[(i + offset) % spices.length]));
}

function withName(b: BoardIdentity): { provider: BoardIdentity["provider"]; board: string; companyName?: string } {
  return b.companyName === undefined ? { provider: b.provider, board: b.board } : { ...b };
}

/** Board identities: Board_Segment_Rule tokens of ≥ 2 characters, sometimes two with one key. */
const identitiesArb: fc.Arbitrary<BoardIdentity[]> = fc
  .array(
    boardIdentityArb.filter((b) => b.board.trim().length >= 2),
    { minLength: 1, maxLength: 4 },
  )
  .chain((ids) =>
    fc.oneof(
      { weight: 3, arbitrary: fc.constant(ids) },
      {
        weight: 1,
        // A second board with the same entity key (board token in another case, another name).
        arbitrary: fc
          .tuple(fc.nat({ max: ids.length - 1 }), boardIdentityArb)
          .chain(([i, other]) => {
            const base = ids[i] as BoardIdentity;
            return randomCaseArb(base.board).map((board) => [
              ...ids,
              withName({ provider: base.provider, board, ...(other.companyName !== undefined ? { companyName: other.companyName } : {}) }),
            ]);
          }),
      },
    ),
  );

interface CheckSeed {
  input: ReturnType<typeof scoringInputArb> extends fc.Arbitrary<infer T> ? T : never;
  spices: Spice[];
}
interface CompanySeed {
  input: ReturnType<typeof boardReportInputArb> extends fc.Arbitrary<infer T> ? T : never;
  spices: Spice[];
}
interface Scenario {
  boards: BoardIdentity[];
  checks: CheckSeed[];
  companies: CompanySeed[];
  censusSpice: Spice;
}

const scenarioArb: fc.Arbitrary<Scenario> = identitiesArb.chain((boards) => {
  const per = boards.map((b) => {
    const names = realNames([b]);
    const spices = fc.array(spiceArb(names), { minLength: 1, maxLength: 6 });
    const opts = { provider: b.provider, board: b.board, maxPostings: 5 };
    return fc.record({
      check: fc.record({ input: scoringInputArb(opts), spices }),
      company: fc.record({ input: boardReportInputArb(opts), spices }),
    });
  });
  return fc.record({
    boards: fc.constant(boards),
    per: fc.tuple(...per),
    censusSpice: spiceArb(realNames(boards)),
  }).map(({ boards: bs, per: ps, censusSpice }) => ({
    boards: bs,
    checks: ps.map((p) => p.check),
    companies: ps.map((p) => p.company),
    censusSpice,
  }));
});

// --- building results with embedded names --------------------------------------------------------

function boardMeta(ident: BoardIdentity, board: Board): BoardMeta {
  const meta: BoardMeta = { provider: ident.provider, board: ident.board, sourceUrl: board.sourceUrl, retrievedAt: board.retrievedAt };
  if (ident.companyName !== undefined) meta.companyName = ident.companyName;
  return meta;
}

function namedBoard(board: Board, ident: BoardIdentity, postings: Posting[]): Board {
  const { companyName: _drop, ...rest } = board;
  void _drop;
  return ident.companyName === undefined ? { ...rest, postings } : { ...rest, companyName: ident.companyName, postings };
}

function spicePosting(p: Posting, spices: readonly Spice[], i: number): Posting {
  return {
    ...p,
    title: spice(p.title, spices[i % spices.length]),
    locations: [...spiceAll(p.locations, spices, i + 1), spice("HQ", spices[(i + 2) % spices.length])],
  };
}

function spiceVerdict(v: Verdict, spices: readonly Spice[]): Verdict {
  let k = 0;
  return {
    ...v,
    signals: v.signals.map((s) => ({
      ...s,
      evidence: s.evidence.map((e) => {
        k += 1;
        const out = { ...e, text: spice(e.text, spices[k % spices.length]) };
        return e.quote === undefined ? out : { ...out, quote: spice(e.quote, spices[(k + 1) % spices.length]) };
      }),
    })),
  };
}

function spiceDescription(d: VerdictDescription, spices: readonly Spice[]): VerdictDescription {
  return { ...d, prose: [...spiceAll(d.prose, spices, 3), spice("The board was read.", spices[0])] };
}

function checkResult(ident: BoardIdentity, seed: CheckSeed): CheckResult {
  const { input, spices } = seed;
  const postings = input.board.postings.map((p, i) => spicePosting(p, spices, i));
  const index = input.board.postings.findIndex((p) => p.id === input.posting.id);
  const posting = postings[index] as Posting;
  const board = namedBoard(input.board, ident, postings);
  const verdict = score(posting, board, input.external, input.now);
  const description = spiceDescription(describeVerdict(verdict), spices);
  return { posting, verdict: spiceVerdict(verdict, spices), description, board: boardMeta(ident, board), external: input.external };
}

function companyResult(ident: BoardIdentity, seed: CompanySeed): CompanyResult {
  const { input, spices } = seed;
  const postings = input.board.postings.map((p, i) => spicePosting(p, spices, i));
  const board = namedBoard(input.board, ident, postings);
  const report = boardReport(board, input.external, input.now);
  const postingsById: Record<string, Posting> = {};
  for (const p of postings) postingsById[p.id] = p;
  return {
    board: boardMeta(ident, board),
    report: { ...report, verdicts: report.verdicts.map((v) => spiceVerdict(v, spices)) },
    postingsById,
    layoffs: input.external.layoffs ?? [],
  };
}

function censusSummary(boards: readonly BoardIdentity[], sp: Spice): CensusSummary {
  const summary = validCensusSummary();
  summary.sourceNote = spice(summary.sourceNote, sp);
  summary.companies = boards.length;
  summary.companyRows = boards.map((b, i) => {
    const row: CensusSummary["companyRows"][number] = {
      provider: b.provider,
      board: b.board,
      postings: 10 + i,
      medianAgeDays: 30 + i,
      pctOver90Days: 10 + i,
      boardSourceUrl: apiUrl(b.provider, b.board),
      retrievedAt: CENSUS_RETRIEVED_AT,
    };
    if (b.companyName !== undefined) row.companyName = b.companyName;
    return row;
  });
  return summary;
}

/**
 * The posting-not-listed CheckError view, built the way app/check/page.tsx `boardBlock` builds it
 * (that helper is not exported): a cited board record whose visible URL is masked, and the
 * Company_Page link.
 */
function notListedView(meta: BoardMeta, registry: string[]): CheckErrorView {
  const mask = buildMask(collectMaskEntities({ boards: [meta] }), registry, { warn: () => {} });
  appendKeys(registry, mask.keys);
  let source = citeSource(meta.sourceUrl, meta.retrievedAt);
  if (source !== undefined) {
    source = {
      ...source,
      displayUrl: maskText(mask, source.displayUrl),
      ...(source.titleText !== undefined ? { titleText: maskText(mask, source.titleText) } : {}),
    };
  }
  return {
    kind: "posting-not-listed",
    message: uiErrorMessage("posting-not-listed"),
    board: { source, href: withMask(`/company/${meta.provider}/${encodeURIComponent(meta.board)}`, true), label: SEE_WHOLE_BOARD },
  };
}

function appendKeys(registry: string[], keys: readonly string[]): void {
  for (const k of keys) if (!registry.includes(k)) registry.push(k);
}

// --- views and rendering -------------------------------------------------------------------------

interface Views {
  /** Per board i: the entity key and its three single-board views. */
  perBoard: { key: string; boards: BoardIdentity[]; check: CheckViewModel; company: CompanyViewModel; error: CheckErrorView }[];
  census: CensusViewModel;
  registry: string[];
}

function buildViews(s: Scenario): Views {
  const registry: string[] = [];
  const perBoard: Views["perBoard"] = s.boards.map((ident, i) => {
    const opts = { masked: true, registryOrder: [...registry], log: () => {} };
    const check = buildCheckViewModel(checkResult(ident, s.checks[i] as CheckSeed), opts);
    appendKeys(registry, check.newMaskKeys);
    const company = buildCompanyViewModel(companyResult(ident, s.companies[i] as CompanySeed), {
      ...opts,
      registryOrder: [...registry],
    });
    appendKeys(registry, company.newMaskKeys);
    const meta = boardMeta(ident, { sourceUrl: apiUrl(ident.provider, ident.board), retrievedAt: CENSUS_RETRIEVED_AT } as Board);
    const error = notListedView(meta, registry);
    return { key: maskKey(ident.provider, ident.board), boards: [ident], check: check.view, company: company.view, error };
  });
  const census = buildCensusViewModel(censusSummary(s.boards, s.censusSpice), {
    masked: true,
    registryOrder: [...registry],
    log: () => {},
  });
  appendKeys(registry, census.newMaskKeys);
  return { perBoard, census: census.view, registry };
}

/** Keys whose strings never pass through the Masker's text replacement as visible copy. */
const ENUM_KEYS = new Set(["kind", "band", "signalId", "id", "provider", "ogType", "license"]);
const TIME_KEYS = new Set(["retrievedAtIso", "retrievedAtText", "atIso", "atText", "noticeDateIso", "generatedAtIso", "generatedAtText"]);
const LINK_KEYS: Record<string, string> = {
  href: "/x",
  sourceUrl: "https://example.invalid/source",
  url: "https://example.invalid/url",
  mailto: "mailto:?subject=x",
};

/** The skeleton of a view (precondition P3): maskable strings → "x", links → neutral URLs. */
function skeleton<T>(value: T): T {
  const walk = (v: unknown, key: string | undefined): unknown => {
    if (typeof v === "string") {
      if (key !== undefined && key in LINK_KEYS) return LINK_KEYS[key];
      if (key !== undefined && (ENUM_KEYS.has(key) || TIME_KEYS.has(key))) return v;
      return "x";
    }
    if (Array.isArray(v)) return v.map((item) => walk(item, undefined));
    if (v !== null && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, child] of Object.entries(v)) out[k] = walk(child, k);
      return out;
    }
    return v;
  };
  return walk(value, undefined) as T;
}

function metaTags(meta: PageMeta): ReactNode[] {
  return [
    h("title", { key: "t" }, meta.title),
    h("meta", { key: "d", name: "description", content: meta.ogDescription }),
    h("meta", { key: "ot", property: "og:title", content: meta.ogTitle }),
    h("meta", { key: "od", property: "og:description", content: meta.ogDescription }),
  ];
}

/** The Check_Page body, as app/check/page.tsx renders it from the view model. */
function checkSection(view: CheckViewModel): ReactElement {
  const [lead, ...rest] = view.prose;
  return h(
    "section",
    { "data-entity": "", "data-view": "check" },
    ...metaTags(view.meta),
    h("p", { className: "announcer" }, view.announcer),
    h("p", { className: "check-hero__kicker" }, h("span", null, view.board.providerLabel), " posting"),
    h(GhostCard, { card: view.card, size: "hero", headingLevel: 2 }),
    h("p", { className: "check-score", "data-band": view.band }, view.bandLabel, " · ", view.score),
    h("p", { className: "check-verdict__url" }, view.canonicalUrlText),
    lead !== undefined ? h("p", { className: "check-prose__lead" }, lead) : null,
    rest.length > 0 ? h("p", { className: "check-prose__rest" }, rest.join(" ")) : null,
    h("a", { href: view.board.href }, view.board.label),
    h(EvidenceList, { rows: view.evidence }),
    h(Timeline, { timeline: view.timeline }),
    h(WhatYouCanDo, { email: view.recruiterEmail, applyCopy: COPY.apply, watchCopy: COPY.watch }),
    h(EmployerReply, { reply: view.employerReply, copy: COPY.reply }),
  );
}

/** The Company_Page body: header plate, empty-board message, and every card as a grid GhostCard. */
function companySection(view: CompanyViewModel): ReactElement {
  return h(
    "section",
    { "data-entity": "", "data-view": "company" },
    ...metaTags(view.meta),
    h(CompanyHeader, { view }),
    view.emptyBoard
      ? h(
          "p",
          { className: "board-message__title" },
          view.emptyBoard.text,
          view.emptyBoard.source ? h(SourceLink, { source: view.emptyBoard.source }) : null,
        )
      : null,
    ...view.cards.map((card) => h(GhostCard, { key: card.key, card, size: "grid" })),
  );
}

function errorSection(view: CheckErrorView): ReactElement {
  return h(
    "section",
    { "data-entity": "", "data-view": "error" },
    h(CheckError, { error: view, coverage: "x", masked: true }),
  );
}

function render(v: Views): Document {
  const body = h(
    "div",
    null,
    ...v.perBoard.flatMap((b, i) => [
      h("div", { key: `c${i}` }, checkSection(b.check)),
      h("div", { key: `p${i}` }, companySection(b.company)),
      h("div", { key: `e${i}` }, errorSection(b.error)),
    ]),
    h(
      "section",
      { key: "census", "data-view": "census" },
      ...metaTags(v.census.meta),
      h(CensusView, { view: v.census, content: { methodology: COPY.methodology, caveats: COPY.caveats } }),
    ),
  );
  const tree = h(MaskProvider, { masked: true, children: body });
  return new DOMParser().parseFromString(`<!doctype html><html><body>${renderToStaticMarkup(tree)}</body></html>`, "text/html");
}

function skeletonViews(v: Views): Views {
  return {
    registry: v.registry,
    census: skeleton(v.census),
    perBoard: v.perBoard.map((b) => ({ ...b, check: skeleton(b.check), company: skeleton(b.company), error: skeleton(b.error) })),
  };
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

/** Every text node and every attribute value except `href` (and an ISO `dateTime`) in a subtree. */
function strings(root: Node): string[] {
  const out: string[] = [];
  const doc = root.ownerDocument ?? (root as Document);
  const walker = doc.createTreeWalker(root, 0x1 | 0x4); // SHOW_ELEMENT | SHOW_TEXT
  for (let n: Node | null = walker.currentNode; n !== null; n = walker.nextNode()) {
    if (n.nodeType === 3) {
      out.push(n.nodeValue ?? "");
    } else if (n.nodeType === 1) {
      for (const attr of Array.from((n as Element).attributes)) {
        if (attr.name === "href") continue;
        if (attr.name === "datetime" && ISO_RE.test(attr.value)) continue;
        out.push(attr.value);
      }
    }
  }
  return out;
}

function leaks(texts: readonly string[], names: readonly string[]): { name: string; text: string }[] {
  const found: { name: string; text: string }[] = [];
  for (const name of names) {
    const re = boundedRe(name);
    for (const text of texts) if (re.test(text)) found.push({ name, text });
  }
  return found;
}

function labelsIn(texts: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const t of texts) for (const m of t.matchAll(LABEL_RE)) out.add(m[0]);
  return out;
}

/** A section of the document with the boards its view was built from. */
interface Region {
  where: string;
  key?: string;
  names: string[];
  node: Element;
}

function regions(doc: Document, v: Views, boards: readonly BoardIdentity[]): Region[] {
  const out: Region[] = [];
  const byKey = new Map<string, BoardIdentity[]>();
  for (const b of boards) {
    const k = maskKey(b.provider, b.board);
    byKey.set(k, [...(byKey.get(k) ?? []), b]);
  }
  const sections = Array.from(doc.querySelectorAll("section[data-entity]"));
  sections.forEach((node, i) => {
    const pb = v.perBoard[Math.floor(i / 3)];
    if (pb === undefined) return;
    out.push({ where: `${node.getAttribute("data-view")}#${Math.floor(i / 3)}`, key: pb.key, names: realNames(pb.boards), node });
  });
  const census = doc.querySelector('section[data-view="census"]');
  if (census !== null) {
    out.push({ where: "census", names: realNames(boards), node: census });
    for (const tr of Array.from(census.querySelectorAll("tr.census-table__row"))) {
      const href = tr.querySelector("a")?.getAttribute("href") ?? "";
      const m = /^\/company\/([^/]+)\/([^?#]+)/.exec(href);
      // The skeleton's rows have neutral hrefs; they are matched to the real rows by position.
      if (m === null) {
        out.push({ where: "census row (skeleton)", names: [], node: tr });
        continue;
      }
      const key = maskKey(m[1] as string, decodeURIComponent(m[2] as string));
      out.push({ where: `census row ${key}`, key, names: realNames(byKey.get(key) ?? []), node: tr });
    }
  }
  return out;
}

/** (P4): no real name belongs to two entity keys (case-insensitively). */
function namesAreDisjoint(boards: readonly BoardIdentity[]): boolean {
  const owner = new Map<string, string>();
  for (const e of collectMaskEntities({ boards })) {
    for (const n of e.names) {
      const folded = n.toLowerCase();
      const o = owner.get(folded);
      if (o !== undefined && o !== e.key) return false;
      owner.set(folded, e.key);
    }
  }
  return true;
}

// --- the property --------------------------------------------------------------------------------

describe("masking (Property 2)", () => {
  it("Property 2: Masking — no bounded real name outside href; one label per key, distinct keys distinct labels", () => {
    fc.assert(
      fc.property(scenarioArb, (s) => {
        const names = realNames(s.boards);
        // (P1) every real name has trimmed length ≥ 2.
        fc.pre(names.every((n) => n.trim().length >= 2));

        // (P4) distinct entity keys have case-insensitively distinct real names.
        fc.pre(namesAreDisjoint(s.boards));
        const views = buildViews(s);
        const labels = views.registry.map((_, i) => labelAt(i));
        // (P2) no real name occurs inside the label vocabulary or is a provider name.
        fc.pre(!names.some((n) => labels.some((l) => boundedRe(n).test(l))));
        fc.pre(!names.some((n) => PROVIDER_NAMES.has(n.trim().toLowerCase())));

        const doc = render(views);
        const skel = render(skeletonViews(views));
        const real = regions(doc, views, s.boards);
        const fixed = regions(skel, views, s.boards);
        expect(fixed.length).toBe(real.length);

        // (P3) no real name is part of the fixed UI vocabulary of the region it is checked in.
        fc.pre(real.every((r, i) => leaks(strings((fixed[i] as Region).node), r.names).length === 0));

        // No leak: no bounded real name in any text node or non-href attribute.
        for (const r of real) {
          const found = leaks(strings(r.node), r.names);
          expect(found, `leak in ${r.where}`).toEqual([]);
        }

        // One label per entity key, the registry's label, and distinct keys show distinct labels.
        const shown = new Map<string, Set<string>>();
        for (const r of real) {
          if (r.key === undefined) continue;
          const seen = labelsIn(strings(r.node));
          const expected = labelAt(views.registry.indexOf(r.key));
          expect([...seen], `labels in ${r.where}`).toEqual([expected]);
          const set = shown.get(r.key) ?? new Set<string>();
          for (const l of seen) set.add(l);
          shown.set(r.key, set);
        }
        const byLabel = new Map<string, string>();
        for (const [key, set] of shown) {
          expect(set.size, `labels for ${key}`).toBe(1);
          const label = [...set][0] as string;
          const owner = byLabel.get(label);
          expect(owner === undefined || owner === key, `${label} shown for ${owner} and ${key}`).toBe(true);
          byLabel.set(label, key);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  }, 300_000);
});
