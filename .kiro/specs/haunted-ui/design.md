# Design Document: haunted-ui

## Overview

`apps/web` (the Web_App) is the Next.js App Router site for Apparition. It takes a job-posting URL
or a company name, uses `packages/core` (the Core_Library) to fetch the public board and score the
posting, and renders the result as a haunted interface in which **ghostliness is data**: each
posting card's opacity, blur, drift and flicker come from its evidence score, so a reader can scan
a board and see which postings carry the most ghost signals before reading a word. The pointer and
the keyboard focus act as a **lantern** that lights nearby cards and shows a one-line whisper of
each lit card's strongest evidence. A **"Show only the living"** switch hides the haunted and
likely-ghost bands.

The site has five pages (`/`, `/check`, `/company/[provider]/[board]`, `/census`, `/about`) and four
API routes (`/api/check`, `/api/company`, `/api/resolve`, `/api/census`). Every claim the UI shows
about a posting or employer comes from a Core_Library `EvidenceItem` (or a sourced stat / dataset
row) and is rendered with its `https` source link and its UTC retrieval time. The ghost effects
live only in a card's art layer, never on text, so text keeps at least 4.5:1 contrast at every
score, every state has a text label plus the numeric score, and `prefers-reduced-motion` stops all
drift and flicker. `?mask=1` replaces company names and board tokens with "Company A/B/…" across
every page in the demo path.

The central design decision mirrors core-engine: **all the logic that decides what the UI looks
like is pure TypeScript in `apps/web/lib/`** (ghost style, lantern falloff, masking, board-view
filtering/sorting/pagination, citation formatting, the recruiter email, the LRU cache, URL intake).
React components are thin renderers of those view models, and route handlers are thin adapters
that inject `fetch`, `now` and caches. That keeps the interface invariants (monotone ghostliness,
masking, labels, contrast, motion safety) testable with fast-check without a browser, and keeps the
scoring itself in `packages/core`, which the Web_App never re-implements.

### Constraints and sources this design follows

- `tech.md`: TypeScript `strict: true`, Node 24, ES modules, npm workspaces; Next.js App Router with
  `output: "standalone"`; vitest + fast-check; property tests in `*.props.test.ts` mapping 1:1 to the
  numbered properties below; polite crawling (1 req/s/host, Apparition User-Agent, `.cache/`,
  backoff); allowlisted hosts at the API boundary; no secrets in code.
- `structure.md`: pages/components under `apps/web/app/**` and `apps/web/components/**`, tokens in
  `apps/web/styles/`, long copy in `content/`; network/disk only in adapters or the crawler, never in
  scoring code.
- `product.md`: voice rule "evidence, not accusations"; every claim cites URL + UTC retrieval time;
  band names Alive (0–24), Restless (25–49), Haunted (50–74), Likely ghost (75+); the coverage
  statement wherever results appear; "we can't read this board yet" for unsupported links.
- `haunted-design.md`: the intensity table, the lantern, palette, type, `?mask=1`, accessibility.
- `demo-script.md`: paste → fading card in under ~3 s (cache warm); fade, lantern and the living
  switch must read at 1080p; `?mask=1` on every demo page including `/census`.
- `legal-signals.md`: Ontario existing-vacancy wording for the recruiter email (describe a missing
  disclosure; never "illegal", "unlawful", "violates", "non-compliant").
- Core-engine public API, exactly as named in `.kiro/specs/core-engine/design.md`: `Provider`,
  `PostingRef`, `Posting`, `PayRange`, `Board`, `EvidenceItem`, `SignalResult`, `ExternalData`,
  `HistorySummary`, `HistoryCapture`, `LayoffNotice`, `Band`, `Verdict`, `BoardReport`,
  `CloneGroup`, `AdapterError`/`AdapterErrorKind`, `WEIGHTS`/`WeightsConfig`, `parsePostingUrl`,
  `formatPostingUrl`, `candidateBoardTokens`, `createPoliteFetch`/`PoliteFetchDeps`/`ResponseCache`/
  `ResponseCacheEntry`, `fetchBoard`/`AdapterDeps`, `score`, `boardReport`, `describeVerdict`.
  Anything else the UI needs is listed under **Dependencies and open questions**.

## Architecture

### System context

```mermaid
flowchart LR
  user["Job seeker / journalist\n(browser)"] -->|"pages, ?mask=1"| web
  subgraph web["apps/web (Next.js App Router, standalone)"]
    pages["Server Components\n/ /check /company /census /about"]
    client["Client Components\nGhostCard, Lantern, BoardGrid, LivingSwitch"]
    api["Route handlers\n/api/check /api/company /api/resolve /api/census"]
    lib["lib/ (pure)\nghost-style, lantern, mask, board-view,\ncitations, email, intake, lru"]
    server["server/ (I/O)\nfetch stack, data loaders, caches"]
  end
  core["packages/core\nfetchBoard, score, boardReport,\ndescribeVerdict, parsePostingUrl, WEIGHTS"]
  ats["Public ATS APIs\nboards-api.greenhouse.io\napi.lever.co / api.eu.lever.co\napi.ashbyhq.com"]
  files["Repo data (read-only)\ncontent/stats.json\ncensus/data/*.json, *.csv"]
  cache[".cache/ (gitignored)\nHTTP response cache"]

  pages --> lib
  pages --> server
  client --> lib
  api --> server
  api --> lib
  server --> core
  server -->|"allowlisted fetch via createPoliteFetch"| ats
  server --> cache
  server --> files
```

Pages are Server Components that call the same `server/` services the API routes use (no HTTP hop
to our own API during server render). The API routes exist for client-side calls (the home input's
resolve step, the board grid's "load page" if needed) and for external consumers.

### Layering inside `apps/web`

```mermaid
flowchart TD
  subgraph ui["UI layer (React)"]
    P["app/**/page.tsx\n(Server Components)"]
    C["components/**\n(Client + Server Components)"]
  end
  subgraph routes["Route handlers"]
    R["app/api/*/route.ts"]
  end
  subgraph svc["server/ (I/O, injected deps)"]
    FS["fetch-stack.ts\nallowlistedFetch ∘ createPoliteFetch ∘ recordRetrieval"]
    CS["check-service.ts"]
    BS["company-service.ts"]
    RS["resolve-service.ts"]
    DS["data/*.ts\nstats, census, warn loaders"]
    LC["caches.ts\nroute LRUs, mask registry"]
  end
  subgraph pure["lib/ (pure, no I/O, no clock)"]
    GS["ghost-style.ts"]
    LT["lantern.ts"]
    MK["mask.ts"]
    BV["board-view.ts"]
    CT["citations.ts"]
    EM["recruiter-email.ts"]
    IN["intake.ts"]
    LR["lru.ts"]
    BD["bands.ts"]
    TL["timeline.ts"]
    WH["whisper.ts"]
    VC["voice.ts"]
  end
  core["packages/core (public API only)"]

  P --> C
  P --> svc
  R --> svc
  C --> pure
  P --> pure
  R --> pure
  svc --> pure
  svc --> core
  pure --> core
```

`lib/` may import Core_Library **types and pure functions** (`parsePostingUrl`, `formatPostingUrl`,
`candidateBoardTokens`, `describeVerdict`, `WEIGHTS`), never `fetchBoard` or `createPoliteFetch`.
The same eslint rule core uses (no `node:fs`, no global `fetch`, no `Date.now`/`Math.random`,
no `process.env`) is applied to `apps/web/lib/**`.

### Module layout

```
apps/web/
  package.json            depends on "@apparition/core" (workspace), next, react, react-dom
  next.config.ts          output: "standalone"; outputFileTracingIncludes for content/ and census/data/
  tsconfig.json           extends root, strict: true
  .env.example            names only (see Security Considerations)
  app/
    layout.tsx            fonts (next/font: Fraunces, Inter, JetBrains Mono), landmarks, skip link,
                          MaskProvider, live region, coverage footer
    page.tsx              /            home
    check/page.tsx        /check       the séance
    company/[provider]/[board]/page.tsx   the haunting
    census/page.tsx       /census
    about/page.tsx        /about
    not-found.tsx, error.tsx
    api/check/route.ts    GET /api/check?url=
    api/company/route.ts  GET /api/company?provider=&board=
    api/resolve/route.ts  GET /api/resolve?q=
    api/census/route.ts   GET /api/census[?format=csv]
  components/
    GhostCard.tsx         art layer + text plate + label; reads GhostStyle
    BoardGrid.tsx         client: lantern, sort, search, living switch, pagination
    Lantern.tsx           client: pointer/focus tracking, one radial overlay
    LivingSwitch.tsx      role="switch"
    EvidenceList.tsx      one row per signal
    Timeline.tsx
    WhatYouCanDo.tsx      apply with eyes open, recruiter email (copy button), watch this posting
    EmployerReply.tsx     mailto
    StatPanel.tsx         content/stats.json
    CensusHeadline.tsx, AgeHistogram.tsx, ProviderBreakdown.tsx, EvergreenPhrases.tsx,
    OntarioCoverage.tsx, CompanyTable.tsx, EmptyState.tsx
    SourceLink.tsx        <a href> + UTC time, the only way a citation is rendered
    VerdictAnnouncer.tsx  aria-live="polite"
  lib/                    pure (see Components and Interfaces)
  server/                 I/O services (see Components and Interfaces)
  styles/
    tokens.css            palette, type scale, motion tokens
    ghost.css             art-layer keyframes (transform/opacity/filter on art only)
  public/art/hero.webp    placeholder night scene
  test/
    *.test.ts(x)          vitest unit and component tests (jsdom + @testing-library/react)
    *.props.test.ts       fast-check properties, 1:1 with Correctness Properties
    arbitraries.ts        shared generators (scores, verdicts, boards, names, rects, rgb)
  e2e/
    smoke.spec.ts         Playwright: home → check → company (fixture mode)
content/
  ui/*.md                 long copy: what-a-ghost-job-is, methodology, caveats, voice rule,
                          apply-with-eyes-open, ghost-watch, employer-reply (voice-guard checked)
```

## Sequence Diagrams

### Paste a posting URL → verdict (demo beat 0:35)

```mermaid
sequenceDiagram
  actor U as User
  participant H as / (home, client input)
  participant CP as /check (Server Component)
  participant CS as server/check-service
  participant L as checkLru
  participant FS as fetch stack
  participant C as packages/core
  participant ATS as ATS API

  U->>H: paste URL, submit
  H->>H: classifyIntake(input)
  alt posting URL (parsePostingUrl ≠ null, board known)
    H->>CP: navigate /check?url=…(&mask=1)
  else unsupported URL
    H-->>U: "We can't read this board yet" + coverage statement
  else company name
    H->>H: GET /api/resolve?q= → 1 board: navigate /company/… · 2+: list boards · 0: "No supported board found"
  end
  CP->>CS: checkPosting(url, now)
  CS->>C: parsePostingUrl(url)
  CS->>L: get(ref key)
  alt cache hit
    L-->>CS: CheckResult
  else miss
    CS->>C: fetchBoard(provider, board, {fetch: stack, now})
    C->>FS: GET provider API URL
    FS->>FS: host allowlist, cache-first (.cache/), 1 req/s/host, UA
    FS->>ATS: GET (only on cache miss)
    ATS-->>FS: JSON
    FS-->>C: Response
    C-->>CS: Board
    CS->>CS: withTrueRetrievalTime(board), find posting by id
    CS->>CS: external = { layoffs: matchLayoffs(board) }
    CS->>C: score(posting, board, external, now)
    CS->>C: describeVerdict(verdict)
    CS->>L: set(ref key, CheckResult)
  end
  CS-->>CP: CheckResult
  CP->>CP: buildMask (if mask=1), build view models
  CP-->>U: HTML: GhostCard at ghostStyle(score), label, evidence, timeline
  Note over U: card fades from solid to its ghost intensity (CSS, ≤ 1.2 s)<br/>aria-live announces "Verdict: Haunted · 62"
```

### Company board with the lantern (demo beat 0:35–1:35)

```mermaid
sequenceDiagram
  actor U as User
  participant CO as /company/[provider]/[board]
  participant BS as server/company-service
  participant C as packages/core
  participant G as BoardGrid (client)
  participant LT as lib/lantern

  U->>CO: open (from /check or resolve)
  CO->>BS: companyReport(provider, board, now)
  BS->>C: fetchBoard(...) then boardReport(board, external, now)
  BS-->>CO: CompanyResult (report + header stats + cards)
  CO-->>G: serialised CardModel[] (masked if mask=1)
  U->>G: toggle "Show only the living", sort, search, page
  G->>G: boardView(cards, query) → page of ≤ 60
  U->>G: move pointer / Tab to a card
  G->>LT: lanternIntensity(rect, point, radius) for visible cards (rAF)
  LT-->>G: intensity ∈ [0,1]
  G-->>U: lit cards (intensity ≥ 0.5) show their whisper; focused card is fully lit
```

### Company name → boards (`/api/resolve`)

```mermaid
sequenceDiagram
  participant H as home input
  participant R as /api/resolve
  participant RS as resolve-service
  participant C as packages/core
  H->>R: GET ?q=Acme Labs
  R->>R: validate q (string, 1–100 chars)
  R->>RS: resolve(q)
  RS->>C: candidateBoardTokens(q) → ≤ 4 tokens
  loop each provider × token (≤ 12 calls, polite limiter per host)
    RS->>C: fetchBoard(provider, token, deps)
    C-->>RS: Board | AdapterError(not-found…)
  end
  RS-->>R: ResolvedBoard[] (found only, with postingCount)
  R-->>H: 200 { boards } (empty list ⇒ friendly "no supported board found")
```

## Components and Interfaces

All interfaces are TypeScript. `import type { … } from "@apparition/core"` refers to the
core-engine public types listed in the Overview.

### Pages

| Route | Kind | Data | Main components |
|---|---|---|---|
| `/` | Server + client input | `loadStats()`, `loadCensusSummary()` | Hero (`public/art/hero.webp`), `IntakeForm`, example chips, `CensusHeadline` (link to `/census`), `StatPanel` |
| `/check?url=` | Server | `checkPosting(url, now)` | `GhostCard` (large), band label + score, `EvidenceList`, `Timeline`, `WhatYouCanDo`, `EmployerReply`, `VerdictAnnouncer`, coverage statement |
| `/company/[provider]/[board]` | Server shell + client grid | `companyReport(provider, board, now)` | header stats, layoff line, `BoardGrid` (sort, search, `LivingSwitch`, pagination 60/page, `Lantern`) |
| `/census` | Server | `loadCensusSummary()` | `CensusHeadline`, `AgeHistogram`, `ProviderBreakdown`, `EvergreenPhrases`, `OntarioCoverage`, `CompanyTable`, methodology/caveats from `content/ui/`, CSV download, or `EmptyState` |
| `/about` | Server | `WEIGHTS`, `signalCatalogue()` | signals and weights table, data sources, voice rule, limitations, employer reply |

Every page reads `searchParams.mask === "1"` and passes `masked: boolean` to `MaskProvider`; all
internal links preserve `mask=1` (`withMask(href, masked)`), so the demo path stays masked end to end.

**Home intake examples.** Chips are three links built with `formatPostingUrl` from the recorded
fixture boards (Greenhouse, Lever, Ashby), so they always parse. In mask mode the chip labels read
"Company A posting", etc.

**What a ghost job is.** `StatPanel` renders each entry of `content/stats.json` as headline + text +
definition, with `SourceLink(url, retrievedAt)`. `stats.json` has no per-entry retrieval time, only
the file-level `note` ("Checked 3 Dec 2026"); see open question Q6. Until resolved, the loader
requires a parseable `checkedAt` and renders it as the retrieval date for each stat.

**The séance (`/check`) sections:**
1. Ghost card at `ghostStyle(verdict.score)`; the text plate shows title, location(s), band label
   and score ("Haunted · 62"), and the coverage statement below the card.
2. **The evidence**: one row per `SignalResult` in the verdict's order (Signal_Order). Each row
   shows `label`, signed `points`, each evidence item's `text`, its `quote` (if any, in JetBrains
   Mono, in a `<q>`), and `SourceLink(sourceUrl, retrievedAt)`. A zero-point signal with no evidence
   shows "No evidence found for this signal" (a statement about our search, not a claim).
   `describeVerdict(verdict).prose` is rendered above the rows as the plain-English summary.
3. **Timeline**: `buildTimeline(posting, verdict, external)` (see Key Functions).
4. **What you can do**: "Apply with eyes open" (copy from `content/ui/apply-with-eyes-open.md`);
   the recruiter email (`buildRecruiterEmail`) in a read-only textarea with a copy button and a
   `mailto:` link (no recipient; the user fills it in); "Watch this posting" explaining Ghost Watch
   (copy from `content/ui/ghost-watch.md`, link per Q5).
5. **Employer? Show this role is real**: `mailto:${CONTACT_EMAIL}` with a prefilled subject
   containing the posting's canonical URL (`formatPostingUrl(verdict.ref)`). When `CONTACT_EMAIL`
   is unset, the link points to `https://github.com/SaltyTaro/apparition/issues` instead.

**The haunting (`/company`) header stats** come from `BoardReport`: `postingCount`,
`medianAgeDays`, `percentOver90Days`, `percentOver365Days`, `cloneGroups.length`, plus a layoff
line when `matchLayoffs` finds notices ("N state layoff notices in the last
`WEIGHTS.layoffs.windowDays` days", each linked
to its `sourceUrl` with retrieval time). Unknown statistics render as "unknown", never 0. Every stat
cites `board.sourceUrl` and `board.retrievedAt`.

### Component: GhostCard

**Purpose**: render one posting as a ghost at its score without ever dimming text.

```typescript
export interface CardModel {
  key: string;                 // `${provider}:${board}:${id}`, masked board in mask mode
  href: string;                // /check?url=…(&mask=1)
  title: string;               // already masked
  locations: string[];         // already masked
  score: number;               // Verdict.score, integer 0..100
  band: Band;                  // Verdict.band
  ageDays?: number;            // floor(Posting_Age), undefined if unknown
  whisper: Whisper;            // strongest evidence line + its source
}

export interface GhostCardProps {
  card: CardModel;
  size: "grid" | "hero";
  lit: number;                 // lantern intensity 0..1 (grid); 1 on /check
  reducedMotion: boolean;
}
```

DOM structure (the contract the contrast and label properties rely on):

```
<article class="ghost-card" aria-labelledby=title-id aria-describedby=whisper-id data-band>
  <div class="ghost-art" aria-hidden="true" style={artStyleVars(ghostStyle(score, opts))}>
    <!-- spectre svg, fog, candle glow; ONLY this element gets opacity/filter/transform -->
  </div>
  <div class="ghost-plate">     <!-- solid rgba plate; no opacity, no filter, no transform -->
    <h3 id=title-id><a href>{title}</a></h3>
    <p class="band-label">{bandLabel(band)} · {score}</p>
    <p id=whisper-id class="whisper" data-lit={lit >= LIT_THRESHOLD}>{whisper.text}
      {whisper.sourceUrl && <SourceLink url={whisper.sourceUrl} at={whisper.retrievedAt} />}</p>
  </div>
</article>
```

**Responsibilities**:
- Apply `ghostStyle` output as CSS custom properties on `.ghost-art` only.
- Always render the band label and numeric score as text.
- Keep the whisper in the DOM and in `aria-describedby` at all times; the lantern only changes its
  visual reveal (opacity of a **decorative glow behind it**, and a `clip-path` reveal on the plate's
  whisper row whose text colour is unchanged), so keyboard and screen-reader users get it regardless
  of pointer position.

### Component: Lantern and BoardGrid

**Purpose**: the pointer/keyboard lantern, and the board's sort/search/filter/paginate controls.

```typescript
export interface LanternState { point?: { x: number; y: number }; focusedKey?: string }

export interface BoardGridProps {
  cards: CardModel[];          // all Counted_Postings for the board, already masked
  initial: BoardQuery;         // from searchParams (sort, q, living, page)
  reducedMotion: boolean;
}
```

**Responsibilities**:
- One fixed radial-gradient overlay, stacked below every `.ghost-plate` (it lights the art layers,
  never covers text), positioned with `transform: translate3d(var(--lx), var(--ly), 0)`;
  pointer events update `--lx/--ly` at most once per animation frame.
- On each frame, compute `lanternIntensity` only for cards on the current page that are
  intersecting the viewport (IntersectionObserver), at most 60.
- Focus (`focusin`) sets `focusedKey`; the focused card gets intensity 1 and a `--candle-amber`
  focus ring. Pointer leaving the grid clears `point`; focus persists.
- Controls: sort `<select>` (score desc / age desc), search `<input type="search">` (title and
  location, case-insensitive), `LivingSwitch` (`role="switch"`, `aria-checked`), pagination nav
  (`aria-label="Pages"`, `aria-current="page"`). Query state syncs to the URL (`?sort=&q=&living=1&page=`),
  preserving `mask=1`.
- Off-page and off-screen cards have `animation-play-state: paused` (`data-visible="false"`).

### Component: VerdictAnnouncer

`<div role="status" aria-live="polite" class="sr-only">` that, after mount, sets its text to
`Verdict: ${bandLabel(band)} · ${score}. ${prose[0]}`. On `/company` it announces filter results
("Showing 41 of 212 postings, page 1 of 1").

### Server services (`apps/web/server/`)

```typescript
export interface ServerDeps {
  fetch: typeof fetch;          // the full fetch stack (below)
  now(): number;                // Date.now in production; fixed in tests
}

export interface CheckResult {
  posting: Posting;
  verdict: Verdict;
  description: { prose: string[]; citations: { url: string; retrievedAtIso: string }[] };
  board: { provider: Provider; board: string; companyName?: string; sourceUrl: string; retrievedAt: number };
  external: ExternalData;
}

export interface CompanyResult {
  board: CheckResult["board"];
  report: BoardReport;
  postingsById: Record<string, Posting>;   // for cards and whispers
  layoffs: LayoffNotice[];
}

export interface ResolvedBoard { provider: Provider; board: string; companyName?: string; postingCount: number }

export function checkPosting(url: unknown, deps: ServerDeps): Promise<Result<CheckResult, UiError>>;
export function companyReport(provider: unknown, board: unknown, deps: ServerDeps): Promise<Result<CompanyResult, UiError>>;
export function resolveCompany(q: unknown, deps: ServerDeps): Promise<Result<ResolvedBoard[], UiError>>;
export function loadStats(): Promise<Result<StatsFile, UiError>>;
export function loadCensusSummary(): Promise<CensusSummary | undefined>;  // undefined ⇒ empty state
export function loadWarnNotices(): Promise<LayoffNotice[]>;              // [] if absent
```

**Fetch stack** (`server/fetch-stack.ts`), outermost first:

```typescript
export const API_HOSTS = ["boards-api.greenhouse.io", "api.lever.co", "api.eu.lever.co", "api.ashbyhq.com"] as const;

export function createFetchStack(opts: {
  baseFetch: typeof fetch;            // globalThis.fetch, or fixtureFetch in test/e2e mode
  now(): number;
  sleep(ms: number): Promise<void>;
  cache: ResponseCache;               // fileResponseCache(".cache/") with TTL, memory fallback
  retrievals: RetrievalLog;           // records first real retrieval time per URL
}): typeof fetch;
// = allowlistedFetch(API_HOSTS, createPoliteFetch({ fetch: recordRetrieval(baseFetch, retrievals), now, sleep, cache }))
```

- `allowlistedFetch` rejects (before any I/O) any request whose URL is not `https:` on an
  `API_HOSTS` host with the default port. `fetchBoard` already builds only these URLs; this is
  defence in depth so the server can never be steered to an arbitrary host.
- `createPoliteFetch` (core) provides the 1 req/s/host limiter, User-Agent, cache-first, 2xx cache
  write and bounded backoff. The Web_App does not re-implement any of it.
- `fileResponseCache` implements core's `ResponseCache` over `.cache/<sha256(url)>.json`, storing
  `{ entry: ResponseCacheEntry, storedAt, retrievedAt }`. `get` returns `undefined` when
  `now − storedAt > HTTP_CACHE_TTL_MS` (1 h), or when the stored `retrievedAt` is missing or
  non-finite (Requirement 23.9), so stale or undatable boards are refetched. If `.cache/` is not
  writable (read-only standalone deploy), it falls back to an in-memory map.
- `recordRetrieval` wraps the real network fetch and records `retrievedAt = now()` per URL in
  `RetrievalLog` (persisted alongside the cache entry). See `withTrueRetrievalTime` below and Q2.

### Pure library (`apps/web/lib/`)

| Module | Exports |
|---|---|
| `bands.ts` | `BAND_LABEL`, `bandLabel(band)`, `bandForScore(score)` (UI oracle, see Q3), `LIVING_BANDS` |
| `ghost-style.ts` | `GHOST_ANCHORS`, `ghostStyle(score, opts)`, `artStyleVars(style)` |
| `lantern.ts` | `LANTERN_RADIUS_PX`, `LIT_THRESHOLD`, `lanternIntensity(rect, point, radius)` |
| `contrast.ts` | `relativeLuminance(rgb)`, `contrastRatio(a, b)`, `composite(top, alpha, bottom)` |
| `mask.ts` | `collectMaskEntities(...)`, `buildMask(entities, registryOrder)`, `maskText(mask, s)`, `maskDeep(mask, value, hrefKeys)` |
| `board-view.ts` | `boardView(cards, query)`, `paginate(items, page, size)`, `PAGE_SIZE = 60` |
| `whisper.ts` | `strongestEvidence(verdict)` |
| `timeline.ts` | `buildTimeline(posting, verdict, external)` |
| `citations.ts` | `toUtcIso(ms)`, `formatUtc(ms)`, `isCitable(item)` |
| `recruiter-email.ts` | `buildRecruiterEmail(verdict, posting, opts)` |
| `intake.ts` | `classifyIntake(input)`, `parseCheckQuery(params)`, `parseCompanyParams(params)` |
| `lru.ts` | `createLru<V>(opts)` |
| `voice.ts` | `BANNED_TERMS`, `containsBannedTerm(s)` (same list as core Property 7) |
| `signal-catalogue.ts` | `signalCatalogue(config)` for `/about` |
| `census-schema.ts` | `parseCensusSummary(json): CensusSummary | undefined` |
| `stats-schema.ts` | `parseStats(json): StatsFile | undefined` |
| `warn.ts` | `toLayoffNotices(warnJson)`, `matchLayoffs(board, notices, config)` |

## Data Models

```typescript
// lib/bands.ts
export const BAND_LABEL: Readonly<Record<Band, string>> = {
  alive: "Alive", restless: "Restless", haunted: "Haunted", "likely-ghost": "Likely ghost",
};
export const LIVING_BANDS: ReadonlySet<Band> = new Set(["alive", "restless"]); // see Q4

// lib/ghost-style.ts
export interface GhostStyle {
  artOpacity: number;        // 0.25..1, non-increasing in score
  blurPx: number;            // 0..8, non-decreasing in score
  driftPx: number;           // 0..24 translate amplitude; 0 when reducedMotion
  driftPeriodS: number;      // 8..20 s; slower is calmer (only meaningful when driftPx > 0)
  flickerPerMin: number;     // 0..20 flicker events/min; 0 when reducedMotion
  flickerMaxHz: number;      // peak flash frequency during an event, < 3
}
export interface GhostStyleOptions { reducedMotion: boolean }

// lib/board-view.ts
export type SortKey = "score" | "age";
export interface BoardQuery { sort: SortKey; q: string; livingOnly: boolean; page: number }
export interface BoardPage<T> { items: T[]; page: number; pageCount: number; total: number; size: number }

// lib/whisper.ts
export interface Whisper { text: string; sourceUrl?: string; retrievedAt?: number; signalId?: string }

// lib/timeline.ts
export type TimelineKind = "first-published" | "refreshed" | "archive-sighting" | "now";
export interface TimelineEvent {
  kind: TimelineKind;
  at: number;                // finite Epoch_Ms
  label: string;             // Apparition-authored, e.g. "First published"
  sourceUrl: string;         // https
  retrievedAt: number;       // finite Epoch_Ms
}
export interface Timeline { events: TimelineEvent[]; unknown: TimelineKind[] } // unknown ⇒ "unknown" row

// lib/mask.ts
export interface MaskEntity { key: string; names: string[] }   // key = `${provider}:${board}`
export interface Mask {
  labelFor(key: string): string;      // "Company A"
  replacements: ReadonlyArray<{ real: string; label: string }>; // longest real first
}

// lib/intake.ts
export type Intake =
  | { kind: "posting"; ref: PostingRef & { board: string } }
  | { kind: "posting-needs-board"; ref: PostingRef }     // gh_jid link on a non-Greenhouse host
  | { kind: "unsupported-url"; host: string }
  | { kind: "company-name"; q: string }
  | { kind: "empty" };

// errors returned by services and routes
export type UiErrorKind =
  | "bad-request" | "unsupported-url" | "needs-board" | "board-not-found"
  | "posting-not-listed" | "upstream-busy" | "upstream-error" | "data-unavailable" | "rate-limited";
export interface UiError { kind: UiErrorKind; status: number; message: string; detail?: string }
export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

// lib/stats-schema.ts  (content/stats.json)
export interface StatEntry { id: string; headline: string; text: string; definition: string; source: string; url: string }
export interface StatsFile { checkedAt: number; stats: StatEntry[] }

// lib/census-schema.ts  (census/data/census-summary.json; producer: census-mcp spec, see Q1)
export interface CensusSummary {
  edition: "2026";
  generatedAt: number;                 // Epoch_Ms
  sourceNote: string;
  companies: number; postings: number;
  headline: { pctOver90Days: number; pctOver365Days: number; pctInCloneGroups: number; ontarioNoStatementPct?: number };
  ageHistogram: { fromDays: number; toDays?: number; count: number }[];
  byProvider: { provider: Provider; companies: number; postings: number; pctOver90Days: number }[];
  evergreenPhrases: { phrase: string; postings: number }[];
  ontario: { postingsInOntario: number; withStatement: number; withoutStatement: number };
  companyRows: { provider: Provider; board: string; companyName?: string; postings: number;
                 medianAgeDays?: number; pctOver90Days?: number; boardSourceUrl: string; retrievedAt: number }[];
  csvFile: string;                     // basename in census/data/, e.g. "census-2026.csv"
  license: "CC BY 4.0";
}
```

**Validation rules**:
- `bandLabel` is total over `Band`; an unknown band string never reaches it (types come from core).
- `ghostStyle` treats a non-finite score as 0 after clamping to `[0, 100]` (defensive; core guarantees
  an integer score).
- `CardModel.title`, `locations`, `whisper.text` are masked before serialisation to the client when
  mask mode is on; the unmasked strings never leave the server in mask mode.
- `StatsFile` and `CensusSummary` are validated by hand-written guards (no new schema dependency).
  Every `url`/`sourceUrl` must be `https:`; an entry that fails is dropped and logged (count only).
  A census file that fails validation as a whole yields `undefined` ⇒ empty state.
- `BoardQuery.page` is an integer ≥ 1; out-of-range pages clamp to `pageCount`. `q` is trimmed and
  capped at 100 characters.

## Algorithmic Pseudocode

### Ghost intensity mapping

The steering table gives anchors per band; the mapping interpolates linearly between anchor points
and keeps Alive fully solid. Anchor values (exported as `GHOST_ANCHORS` so tests and CSS share them):

| score | artOpacity | blurPx | driftPx | driftPeriodS | flickerPerMin |
|---|---|---|---|---|---|
| 0  | 1.00 | 0   | 0  | 20 | 0 |
| 24 | 1.00 | 0   | 0  | 20 | 0 |
| 25 | 0.80 | 1   | 4  | 18 | 0 |
| 49 | 0.70 | 2   | 8  | 15 | 0 |
| 50 | 0.55 | 3   | 10 | 14 | 2 |
| 74 | 0.45 | 5   | 16 | 11 | 4 |
| 75 | 0.35 | 6   | 18 | 10 | 8 |
| 100| 0.25 | 8   | 24 | 8  | 20 |

Every column is monotone in score (opacity and period non-increasing; blur, drift and flicker
non-decreasing), so linear interpolation preserves monotonicity. `flickerMaxHz` is a constant 2
(each flicker event is at most two dips within one second), below the 3 flashes/s limit.

```typescript
export function ghostStyle(score: number, opts: GhostStyleOptions): GhostStyle {
  const s = Number.isFinite(score) ? Math.min(100, Math.max(0, score)) : 0;
  // find i with ANCHORS[i].score <= s <= ANCHORS[i+1].score
  const [a, b] = bracket(GHOST_ANCHORS, s);
  const t = b.score === a.score ? 0 : (s - a.score) / (b.score - a.score);
  const lerp = (x: number, y: number) => x + (y - x) * t;
  return {
    artOpacity: lerp(a.artOpacity, b.artOpacity),
    blurPx: lerp(a.blurPx, b.blurPx),
    driftPx: opts.reducedMotion ? 0 : lerp(a.driftPx, b.driftPx),
    driftPeriodS: lerp(a.driftPeriodS, b.driftPeriodS),
    flickerPerMin: opts.reducedMotion ? 0 : lerp(a.flickerPerMin, b.flickerPerMin),
    flickerMaxHz: FLICKER_MAX_HZ, // 2
  };
}
```

**Preconditions:** none (total). **Postconditions:** all fields finite; `0.25 ≤ artOpacity ≤ 1`,
`0 ≤ blurPx ≤ 8`; reduced motion zeroes `driftPx` and `flickerPerMin` and changes nothing else;
`flickerMaxHz < 3`. **Loop invariants:** `bracket` scans anchors in ascending score; every anchor
before the current index has `score ≤ s`.

`artStyleVars(style)` emits `--art-opacity`, `--art-blur`, `--drift`, `--drift-period`,
`--flicker-delay` (derived from `flickerPerMin`; `none` when 0). `ghost.css` uses them only on
`.ghost-art`, animating `transform` (drift) and `opacity` (flicker) only; `filter: blur()` is static.
A global `@media (prefers-reduced-motion: reduce)` rule also sets `animation: none` on `.ghost-art`
and the entrance fade, as a second guard independent of the JS option.

**Entrance fade (the demo "card fades into a ghost")**: the card mounts with art at
`artOpacity = 1, blurPx = 0` and transitions to `ghostStyle(score)` over 1.2 s (`opacity`, `filter`
transitions on the art layer). With reduced motion the final style is applied immediately.

### Lantern falloff

```typescript
export const LANTERN_RADIUS_PX = 220;
export const LIT_THRESHOLD = 0.5;

export function lanternIntensity(rect: Rect, point: Point | undefined, radius = LANTERN_RADIUS_PX): number {
  if (!point || !(radius > 0)) return 0;
  const dx = Math.max(rect.left - point.x, 0, point.x - rect.right);
  const dy = Math.max(rect.top - point.y, 0, point.y - rect.bottom);
  const d = Math.hypot(dx, dy);               // distance to nearest point of the rect (0 inside)
  if (!Number.isFinite(d) || d >= radius) return 0;
  const u = 1 - d / radius;                   // 1 at the edge of the card, 0 at the radius
  return u * u * (3 - 2 * u);                 // smoothstep, monotone in u
}
```

**Postconditions:** result ∈ [0, 1]; 1 when the point is inside the rect; 0 at or beyond `radius`;
non-increasing in `d`. The focused card always uses intensity 1 regardless of the pointer.

### Masking

```typescript
export function collectMaskEntities(src: {
  boards: { provider: Provider; board: string; companyName?: string }[];
}): MaskEntity[] {
  // one entity per `${provider}:${board.toLowerCase()}`; names = [companyName?, board token]
  // plus the space/hyphen variants of companyName produced by candidateBoardTokens(companyName)
}

export function buildMask(entities: MaskEntity[], registryOrder: readonly string[]): Mask {
  // order = keys already in the process-wide registry (in registry order), then remaining keys
  //         sorted by key; label i = "Company " + letters(i)  (A..Z, AA..AZ, …)
  // replacements = every (name, label) with name.trim().length >= 2, de-duplicated
  //                case-insensitively, sorted by name length desc then name asc
}

export function maskText(mask: Mask, s: string): string {
  // ONE pass with a single case-insensitive regex alternation of escaped real names, longest first,
  // each wrapped in a boundary: (?<![\p{L}\p{N}])(name)(?![\p{L}\p{N}]) with the "u" flag.
  // The replacer returns the label; inserted labels are never re-scanned.
}

export function maskDeep<T>(mask: Mask, value: T, hrefKeys: ReadonlySet<string>): T {
  // structural copy: every string is maskText'd, except values under keys in hrefKeys
  // ("href", "sourceUrl", "url" when used as a link target) which stay real so links work.
  // Visible URL text is a separate field (e.g. displayUrl) and IS masked.
}
```

Masking happens **on the server, on view models, before render**: pages build view models, call
`maskDeep` when `mask=1`, and only then render or serialise to client components. Text in `<title>`,
`og:*` metadata, `alt` and `aria-label` is part of those view models. The process-wide
`MaskRegistry` (an append-only `string[]` of entity keys in first-seen order, held in
`server/caches.ts`) keeps "Company A" the same company across pages during a recording session.

**Collision rule:** a real name that is, case-insensitively, a whole-word occurrence inside the label
vocabulary (the word "company" or a 1–2 letter word) is masked like any other name but cannot be
distinguished from label text afterwards; Property 2 excludes such names by precondition, and the
masker logs a warning so the demo board list can avoid them. A real name shorter than 2 characters
after trimming is not added to the replacements at all and is also logged (Requirements 24.10, 24.11).

### Board view: filter, search, sort, paginate

```typescript
export const PAGE_SIZE = 60;

export function boardView(cards: readonly CardModel[], query: BoardQuery): BoardPage<CardModel> {
  const living = query.livingOnly ? cards.filter((c) => LIVING_BANDS.has(c.band)) : cards;
  const needle = query.q.trim().toLowerCase();
  const found = needle === "" ? living : living.filter((c) =>
    c.title.toLowerCase().includes(needle) || c.locations.some((l) => l.toLowerCase().includes(needle)));
  const sorted = [...found].sort(comparatorFor(query.sort));   // stable; tie-break by key asc
  return paginate(sorted, query.page, PAGE_SIZE);
}

// score: score desc, then key asc. age: ageDays desc with unknown age last, then key asc.

export function paginate<T>(items: readonly T[], page: number, size: number): BoardPage<T> {
  const pageCount = Math.max(1, Math.ceil(items.length / size));
  const p = Math.min(pageCount, Math.max(1, Math.floor(Number.isFinite(page) ? page : 1)));
  return { items: items.slice((p - 1) * size, p * size), page: p, pageCount, total: items.length, size };
}
```

**Loop invariant (conceptual, over pages 1..pageCount):** the concatenation of pages 1..k equals the
first `min(k·size, n)` items of the sorted list.

### Strongest evidence (the whisper)

```
strongestEvidence(verdict):
  candidates ← signals with points > 0 and ≥ 1 evidence item whose source is citable
  IF candidates non-empty:
     pick max points; ties broken by Signal_Order (the verdict's signal order)
     RETURN { text: evidence[0].text, sourceUrl, retrievedAt, signalId }
  ELSE IF some signal has points < 0 and citable evidence:
     pick the most negative; RETURN its evidence[0].text   // e.g. a sign of life
  ELSE RETURN { text: "No ghost signals found in this posting's record." }
```

Only Apparition-authored `EvidenceItem.text` is used, never `quote`, title or company name, so the
whisper inherits core's voice guarantee (core Property 7 covers `describeVerdict`; whisper text is
checked by Property 11 here).

### Timeline

```
buildTimeline(posting, verdict, external):
  events ← []
  IF finite(posting.firstPublishedAt): add first-published at it, source posting.sourceUrl/retrievedAt
  ELSE unknown += first-published
  IF finite(posting.updatedAt) AND updatedAt ≠ firstPublishedAt: add refreshed, same source
  ELSE IF not finite: unknown += refreshed
  FOR each capture in external.history?.captures with finite capturedAt, https archiveUrl, finite retrievedAt:
     add archive-sighting at capturedAt, source archiveUrl/retrievedAt
  add now at verdict.computedAt, source posting.sourceUrl/posting.retrievedAt
  sort events by (at asc, kind order first-published < refreshed < archive-sighting < now)
  RETURN { events, unknown }
```

Archive sightings appear only when `ExternalData.history` is supplied; until a history source
exists (Q7) the Timeline shows "No archive sightings checked yet" rather than implying none exist.

### Recruiter email

```
buildRecruiterEmail(verdict, posting, { canonicalUrl, masked }):
  subject ← "Question about the posting at " + canonicalUrl
  body ← [
    "Hello,",
    "I'm interested in the role at " + canonicalUrl + ".",
    "Before I apply, could you tell me whether this posting is for an existing vacancy, and roughly
     when you expect to make a hiring decision?",
  ]
  IF signal "ontario" has points > 0:
    body += "Ontario's Employment Standards Act has required publicly advertised postings to say
             whether they are for an existing vacancy since 1 January 2026 (for employers with 25 or
             more employees). I couldn't find that statement in this posting:
             https://www.ontario.ca/document/your-guide-employment-standards-act-0/requirements-related-publicly-advertised-job"
  body += ["Thank you for your time.", ""]
  RETURN { subject, body, mailto: "mailto:?subject=" + enc(subject) + "&body=" + enc(body) }
```

The email asks; it does not assert intent. It never contains the posting title (which can contain
arbitrary words, see core Property 7) and never "illegal", "unlawful", "violates", "non-compliant".

### Check service

```
checkPosting(url, deps):
  intake ← classifyIntake(url)
  CASE intake.kind OF
    "empty", "company-name"   → error bad-request 400 ("Paste a posting link")
    "unsupported-url"         → error unsupported-url 422 (coverage statement + "we can't read this board yet")
    "posting-needs-board"     → error needs-board 422 ("Paste the boards.greenhouse.io link for this job")
    "posting"                 → continue
  key ← "check:" + provider + ":" + board.toLowerCase() + ":" + id
  IF checkLru.get(key) → RETURN it
  board ← fetchBoard(provider, board, { fetch: deps.fetch, now: deps.now })  catching AdapterError → mapAdapterError
  board ← withTrueRetrievalTime(board, retrievals)
  posting ← board.postings.find(p => p.id === ref.id)
  IF absent OR posting.isListed === false → error posting-not-listed 404
       ("This posting is no longer listed on the board" + board source + retrieval time)
  external ← { layoffs: matchLayoffs(board, loadWarnNotices(), WEIGHTS) }
  verdict ← score(posting, board, external, deps.now())
  result ← { posting, verdict, description: describeVerdict(verdict), board: meta(board), external }
  checkLru.set(key, result); RETURN ok(result)
```

`withTrueRetrievalTime(board, log)` returns a copy of the Board whose `retrievedAt` and each
posting's `retrievedAt` equal the logged real retrieval time for `board.sourceUrl` when the response
came from cache (core's Adapter stamps `deps.now()` after the response, which on a cache hit is the
read time, not the retrieval time). It must run before `score` so evidence cites the true time.

`matchLayoffs` matches a WARN notice to the board only on an exact normalized-name match:
both `notice.employer` and `board.companyName` are lower-cased, stripped of punctuation and of
trailing `WEIGHTS.companySuffixes` words, and compared for equality. No `companyName` ⇒ no match.
Conservative by design: a wrong attribution would be an unsupported claim about an employer.

### Resolve service

```
resolveCompany(q, deps):
  IF typeof q ≠ string OR trim(q).length ∉ [1, 100] → error bad-request
  key ← "resolve:" + normalize(q); IF resolveLru.get(key) → RETURN
  tokens ← candidateBoardTokens(q)            // ≤ 4
  IF tokens empty → ok([])
  found ← []
  FOR provider IN ["greenhouse", "lever", "ashby"]:     // hosts differ, so the per-host limiter
     FOR token IN tokens:                               // runs providers in parallel, tokens serially
        TRY board ← fetchBoard(provider, token, deps); found += summary(board)
        CATCH AdapterError(not-found | invalid-board) → continue
        CATCH AdapterError(other) → remember; continue
  IF found empty AND some non-not-found error → error upstream-busy 503
  resolveLru.set(key, found); RETURN ok(found)
```

At most 12 adapter calls; with the 1 req/s/host limiter, a cold resolve takes about 4 s (4 tokens
per host, hosts in parallel), and the HTTP cache makes repeats instant.

### LRU cache

```typescript
export function createLru<V>(opts: { max: number; ttlMs: number; now(): number }): {
  get(key: string): V | undefined;      // undefined if absent or expired; a hit refreshes recency
  set(key: string, value: V): void;     // inserts as most recent; evicts least recent while size > max
  size(): number;
};
```

Backed by a `Map` (insertion order = recency; `get` deletes and re-inserts). Entries store
`{ value, expiresAt: now() + ttlMs }`; expired entries are deleted on access. `now` is injected so
the module stays pure-testable.

Route caches (`server/caches.ts`): `checkLru` (max 500, 1 h), `companyLru` (max 100, 1 h),
`resolveLru` (max 200, 1 h), `censusLru` (max 2, 1 h). Only successful results and 404/422 results are
cached.

## Key Functions with Formal Specifications

### `ghostStyle(score: number, opts: GhostStyleOptions): GhostStyle`
- **Preconditions:** none.
- **Postconditions:** `∀ s1 ≤ s2: ghostStyle(s1).artOpacity ≥ ghostStyle(s2).artOpacity ∧
  ghostStyle(s1).blurPx ≤ ghostStyle(s2).blurPx`; equal-band anchors from the steering table hold at
  25, 50, 75; scores 0–24 return opacity 1, blur 0, no drift, no flicker; reduced motion ⇒
  `driftPx = 0 ∧ flickerPerMin = 0`; `flickerMaxHz < 3`. Pure.

### `bandLabel(band: Band): string` and `bandForScore(score: number): Band`
- **Postconditions:** `bandLabel` returns exactly "Alive" | "Restless" | "Haunted" | "Likely ghost".
  `bandForScore` implements 0–24/25–49/50–74/75–100 and is used only as a test oracle and a
  consistency assertion against `Verdict.band` (a mismatch is logged and the label follows
  `Verdict.band`).

### `lanternIntensity(rect: Rect, point: Point | undefined, radius?: number): number`
- **Preconditions:** `rect.left ≤ rect.right`, `rect.top ≤ rect.bottom`.
- **Postconditions:** range [0,1]; 1 iff distance 0 (point in rect); 0 iff distance ≥ radius or no
  point; non-increasing in distance. Pure.

### `buildMask(entities, registryOrder): Mask` and `maskText(mask, s): string`
- **Preconditions:** none for totality; Property 2's preconditions for the leak guarantee.
- **Postconditions:** `labelFor` is injective over entity keys; the same key always yields the same
  label within one `Mask`; `maskText` output contains no bounded case-insensitive occurrence of any
  replacement's real name (under the collision precondition); strings with no real name are returned
  unchanged. Pure.

### `boardView(cards, query): BoardPage<CardModel>` and `paginate(items, page, size)`
- **Preconditions:** `size ≥ 1`.
- **Postconditions:** every page has `≤ size` items; pages 1..pageCount concatenate to the filtered,
  searched, sorted list exactly once each; `pageCount = max(1, ceil(n/size))`; with `livingOnly`,
  every item's band ∈ `LIVING_BANDS` and every card with a living band that matches the search is
  present. Pure.

### `strongestEvidence(verdict): Whisper`
- **Postconditions:** returned `text` is one of the verdict's `EvidenceItem.text` values or the fixed
  fallback; `sourceUrl`, when present, is `https:` with a finite `retrievedAt`. Pure.

### `buildTimeline(posting, verdict, external): Timeline`
- **Postconditions:** events sorted ascending by `at`; every event has finite `at`, `https:`
  `sourceUrl`, finite `retrievedAt`; a kind with an unknown time appears in `unknown`, never as an
  event at 0. Pure.

### `buildRecruiterEmail(verdict, posting, opts)`
- **Postconditions:** contains the existing-vacancy question; contains the Ontario paragraph iff the
  `ontario` signal has points greater than 0; contains no banned term and no posting title. Pure.

### `classifyIntake(input: unknown): Intake`
- **Postconditions:** never throws; `kind = "posting"` iff `parsePostingUrl(input)` is non-null with
  a `board`; a string that parses as an `http(s)` URL but not a posting ⇒ `unsupported-url`; other
  non-empty strings ≤ 100 chars ⇒ `company-name`. Pure.

### `createLru(opts)`
- **Postconditions:** `size() ≤ max` after every operation; `get(k)` after `set(k, v)` at time t
  returns `v` while `now() < t + ttlMs` and no eviction of k has occurred; evicts least recently used
  first. Pure given injected `now`.

### `createFetchStack(opts): typeof fetch` (I/O)
- **Postconditions:** every network request goes to an `API_HOSTS` host over `https:`; otherwise it
  rejects with a `TypeError("host not allowed")` before calling `baseFetch`. Rate limiting, UA,
  cache and backoff are those of core's `createPoliteFetch`.

## Example Usage

```typescript
// Server Component: /check
export default async function CheckPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const params = await searchParams;
  const masked = params.mask === "1";
  const res = await checkPosting(params.url, serverDeps());
  if (!res.ok) return <CheckError error={res.error} masked={masked} />;
  const vm = buildCheckViewModel(res.value);            // pure: cards, evidence rows, timeline, email
  const view = masked ? maskDeep(maskForCheck(res.value), vm, HREF_KEYS) : vm;
  return <Seance view={view} />;
}

// Ghost style on a card's art layer
const style = ghostStyle(62, { reducedMotion: false });
// → { artOpacity ≈ 0.50, blurPx ≈ 4, driftPx ≈ 13, driftPeriodS ≈ 12.5, flickerPerMin ≈ 3, flickerMaxHz: 2 }

// Board view
const page = boardView(cards, { sort: "score", q: "", livingOnly: true, page: 1 });
page.items.every((c) => LIVING_BANDS.has(c.band)); // true

// Mask
const mask = buildMask([{ key: "greenhouse:acme", names: ["Acme Labs", "acme", "acmelabs", "acme-labs"] }], []);
maskText(mask, "Acme Labs is hiring at boards.greenhouse.io/acme"); // "Company A is hiring at boards.greenhouse.io/Company A"
```

## API Routes

All routes are `GET`, run on the Node runtime (`export const runtime = "nodejs"`), read inputs only
from the query string, and return JSON (`/api/census?format=csv` returns `text/csv`).

| Route | Input validation | 200 body | Errors |
|---|---|---|---|
| `/api/check?url=` | `url`: string ≤ 2048, `classifyIntake` must be `posting` | `{ verdict: Verdict, posting: Posting, description, board, coverage }` | 400 bad-request, 422 unsupported-url / needs-board, 404 board-not-found / posting-not-listed, 503 upstream-busy, 502 upstream-error |
| `/api/company?provider=&board=` | `provider ∈ Provider`; `board` passes core's Board_Segment_Rule (via `formatPostingUrl`-compatible check, Q8) | `{ board, report: BoardReport, layoffs, coverage }` | 400, 404, 503, 502 |
| `/api/resolve?q=` | `q`: string, 1–100 chars after trim | `{ boards: ResolvedBoard[], coverage }` | 400, 429 rate-limited (per-IP bucket), 503 |
| `/api/census[?format=csv]` | `format ∈ {json, csv}` | `CensusSummary` or the CSV file named by `csvFile` | 400 bad-request (other `format`), 404 data-unavailable (JSON body `{ available: false }` for the empty state, also when the CSV file is missing) |

- **Headers:** every 2xx and 4xx response except 429 sends
  `Cache-Control: s-maxage=3600, stale-while-revalidate=86400`. 502/503 responses send
  `Cache-Control: s-maxage=60` so a brief upstream failure is not pinned for an hour (a deliberate
  refinement of the brief; Q9, decided). 429 responses send `Cache-Control: no-store`, because a
  shared cache keys on URL, not client IP. All responses send `X-Content-Type-Options: nosniff`.
- **In-memory LRU:** each route uses its `server/caches.ts` LRU keyed on the normalized input.
- **Masking:** API routes accept `mask=1` and apply the same `maskDeep` to the JSON body (URL-valued
  link fields excepted).
- **`AdapterError` → `UiError`:** `unsupported-provider`/`invalid-board` → 400; `not-found` → 404
  board-not-found ("We couldn't find a public board with that name on <Provider>"); `rate-limited` →
  503 upstream-busy ("The job board asked us to slow down; try again in a minute"); `server-error`,
  `http-error`, `malformed`, `network` → 502 upstream-error. Messages never echo raw upstream bodies.
- **Coverage statement:** every result body carries `coverage: WEIGHTS.coverageStatement`.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a
system — essentially, a formal statement about what the system should do. Properties serve as the
bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Properties 1–3 are the brief's three properties, in the brief's order. Properties 4–11 are the other
invariants this design relies on. Each maps 1:1 to a file `apps/web/test/<name>.props.test.ts`, each
test title starts with `Property N: <title>`, each runs at least 100 cases
(`fc.assert(prop, { numRuns: 100 })` or more), and each file carries the tag comment
`// Feature: haunted-ui, Property N: <property text>`.

### Property 1: Intensity monotonicity

*For all* real scores `s1 ≤ s2` in `[0, 100]` and *for all* `reducedMotion ∈ {true, false}`,
`ghostStyle(s1, opts).artOpacity ≥ ghostStyle(s2, opts).artOpacity` and
`ghostStyle(s1, opts).blurPx ≤ ghostStyle(s2, opts).blurPx`; likewise `driftPx` and `flickerPerMin`
are non-decreasing and `driftPeriodS` is non-increasing, so a higher score never gives a less ghostly
style on any axis. For every score, `0.25 ≤ artOpacity ≤ 1` and `0 ≤ blurPx ≤ 8`. Additionally, for
all scores 0–24 the style is fully solid (`artOpacity = 1`, `blurPx = 0`, `driftPx = 0`,
`flickerPerMin = 0`).

**Validates: Requirements 12.2, 12.3, 12.4**

**Generator strategy:** `fc.tuple(fc.double({min:0,max:100,noNaN:true}), fc.double({min:0,max:100,noNaN:true}))`
sorted ascending, plus `fc.integer({min:0,max:100})` pairs so band edges (24/25, 49/50, 74/75) are hit,
and `fc.boolean()` for reduced motion.

**Target test file:** `apps/web/test/intensity-monotonicity.props.test.ts`

### Property 2: Masking

*For all* sets of boards (each `{ provider, board, companyName? }`) and *for all* view models built
from them (card titles, locations, whispers, header stats, display URLs, page title, alt and aria
text, any of which may embed the real names in any letter case), the server render
(`renderToStaticMarkup`) of the masked view model contains, in its text nodes and in every attribute
other than `href`, no case-insensitive bounded occurrence of any `companyName` or board token; and
within that render every occurrence that came from the same entity key shows the same label while
distinct keys show distinct labels.

**Preconditions:** every real name has trimmed length ≥ 2, is not a provider name ("greenhouse",
"lever" or "ashby", compared case-insensitively after trimming; `buildMask` leaves those out with a
warning so coverage copy keeps them), and is not a bounded occurrence within the
label vocabulary (the word "company", or a word of 1–2 letters) or within the fixed UI vocabulary
that never passes through the Masker (component literals and copy, class names, ids, numbers, and
the verbatim UTC time strings); and distinct entity keys have case-insensitively distinct real
names (a string shared by two keys, such as one board token on two providers, goes to the key that
comes first in label order, so it cannot show the other key's label). `href` attributes are
excluded because evidence links must keep working (`haunted-design.md`).

**Validates: Requirements 24.1, 24.2, 24.3, 24.4**

**Generator strategy:** board tokens from a Board_Segment_Rule arbitrary, company names from
word arrays (mixed case, spaces, hyphens, Unicode letters); view-model strings built by interleaving
random filler with real names in random case; an entity key mapping is recorded so the test can
check label consistency by scanning which label replaced which entity.

**Target test file:** `apps/web/test/masking.props.test.ts`

### Property 3: Labels

*For all* integer scores in `[0, 100]` and the band core assigns to them, and *for all* boards of
`CardModel`s, every rendered `GhostCard` (grid and hero sizes, any lantern intensity, either motion
setting) contains a `.band-label` text node equal to `bandLabel(band) + " · " + score`, where
`bandLabel(band)` equals the label of `bandForScore(score)` (Alive 0–24, Restless 25–49, Haunted
50–74, Likely ghost 75–100).

**Validates: Requirements 13.1, 13.2, 26.4**

**Generator strategy:** cards generated from `fc.integer({min:0,max:100})` with `band =
bandForScore(score)` (and, in a second run, `band` taken from `score()` on generated core inputs via
core's public `score`, so the UI label is checked against core's real band). Render with
`@testing-library/react`; query every `article.ghost-card`.

**Target test file:** `apps/web/test/labels.props.test.ts`

### Property 4: Contrast floor

*For all* scores in `[0, 100]`, *for all* lantern intensities in `[0, 1]`, *for all* art-layer
colours (any sRGB colour, standing in for the art's brightest possible pixel under the lantern), and
*for all* text tokens used on the card plate (`--slate-text`, `--candle-amber`, `--ectoplasm`, the
title colour), the contrast ratio between the text token and `composite(plateColour, plateAlpha,
artColour)` is at least 4.5:1. Because `ghostStyle` affects only `.ghost-art`, and the lantern
light is stacked below `.ghost-plate`, the text colour and plate do not depend on score or intensity.

**Validates: Requirements 13.6, 13.7**

**Generator strategy:** `fc.record({ r, g, b })` with `fc.integer({min:0,max:255})`, score and
intensity doubles; compute with `lib/contrast.ts` (WCAG relative luminance). The plate is
`rgba(11, 13, 18, 0.82)` (`--night-ink` at 82%); worst case (white art) composites to about
`#373839`, giving `#c3cad6` roughly 7:1. A companion example test asserts, on a rendered card, that
no element containing a text node has an inline or class-derived `opacity`, `filter` or `transform`.

**Target test file:** `apps/web/test/contrast-floor.props.test.ts`

### Property 5: Motion safety

*For all* scores in `[0, 100]`, `ghostStyle(score, { reducedMotion: true })` has `driftPx = 0` and
`flickerPerMin = 0`, and its `artOpacity` and `blurPx` equal those of
`ghostStyle(score, { reducedMotion: false })`; and *for all* scores and both settings,
`flickerMaxHz < 3`. For non-finite scores (`NaN`, `±Infinity`) the style equals `ghostStyle(0, opts)`,
and out-of-range finite scores return the style of the score clamped to `[0, 100]`.

**Validates: Requirements 15.1, 15.3, 12.5**

**Generator strategy:** `fc.double({min:0,max:100,noNaN:true})` plus `fc.constantFrom(NaN, Infinity,
-Infinity, -5, 140)` for totality.

**Target test file:** `apps/web/test/motion-safety.props.test.ts`

### Property 6: Host allowlist at the API boundary

*For all* query inputs to the `/api/check`, `/api/company` and `/api/resolve` handlers (arbitrary
strings, URLs on arbitrary hosts, `gh_jid` links, IP literals, `file:`/`data:` schemes, userinfo,
ports, percent-encoding, very long strings), every request the handler passes to the injected base
`fetch` is an `https:` URL with default port whose host is in `API_HOSTS`, and the handler responds
with a status in `{200, 400, 404, 422, 429, 502, 503}` without throwing (429 only from the
`/api/resolve` per-IP token bucket).

**Validates: Requirements 23.2, 23.3, 23.4, 3.6, 3.7**

**Generator strategy:** `fc.oneof(fc.string(), fc.webUrl(), validPostingUrlArb, hostileUrlArb)`
where `hostileUrlArb` mixes supported paths with unsupported hosts; the base fetch is a recording
fake returning fixture bodies or 404. Assert on the recorded URLs and the response status.

**Target test file:** `apps/web/test/host-allowlist.props.test.ts`

### Property 7: Board view partition

*For all* arrays of `CardModel` (0–1,000 cards, unique keys), *for all* queries (`sort`, `q`,
`livingOnly`, any integer page), let `L` be the filtered, searched, sorted list. Then: collecting
`boardView(cards, {...query, page: p}).items` for `p = 1..pageCount` yields exactly `L` in order
(each card once); every page has at most 60 items; `pageCount = max(1, ceil(|L| / 60))`; and when
`livingOnly` is true, `L` contains exactly the matching cards whose band is in `LIVING_BANDS`.
`L` is ordered by the query's sort (score desc, or age desc with unknown age last, ties by key asc),
and any requested page (including < 1, > pageCount, non-integer) is clamped into `1..pageCount`.

**Validates: Requirements 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8**

**Generator strategy:** cards with random scores/bands/ages (including unknown age), titles from a
small vocabulary so searches hit; lengths biased around 59/60/61/120/121.

**Target test file:** `apps/web/test/board-view.props.test.ts`

### Property 8: Lantern falloff

*For all* rects (non-negative size), points and radii `> 0`, `lanternIntensity` is in `[0, 1]`,
equals 1 when the point lies inside the rect, equals 0 when the distance to the rect is at least the
radius, and for any two points `p, q` with `dist(p, rect) ≤ dist(q, rect)`,
`lanternIntensity(rect, p) ≥ lanternIntensity(rect, q)`.

**Validates: Requirements 14.1, 14.2, 14.3, 14.4**

**Generator strategy:** rects from four finite doubles normalised so `left ≤ right`, `top ≤ bottom`;
points within and far outside; radius `fc.double({min: 1, max: 2000})`.

**Target test file:** `apps/web/test/lantern.props.test.ts`

### Property 9: LRU bounds and freshness

*For all* sequences of `get`/`set` operations and clock advances against `createLru({ max, ttlMs,
now })`, the cache behaves like a reference model (an ordered list with TTL): `size() ≤ max` after
every step; `get(k)` returns the last value set for `k` iff `k` was not evicted as least recently
used and its TTL has not elapsed; otherwise `undefined`.

**Validates: Requirements 22.6, 22.7**

**Generator strategy:** fast-check model-based testing (`fc.commands`) with `SetCmd`, `GetCmd`,
`AdvanceClockCmd`; `max ∈ [1, 8]`, small key space to force evictions.

**Target test file:** `apps/web/test/lru.props.test.ts`

### Property 10: Every rendered claim is cited

*For all* `CheckResult`s and `CompanyResult`s built from generated core inputs (via core's public
`score` / `boardReport`), every evidence row, timeline event, header statistic and whisper that the
view-model builders emit as a claim carries an `https:` `sourceUrl` and a finite `retrievedAt`, and
its rendered form shows the retrieval time as a UTC string produced by `toUtcIso`/`formatUtc` (ending
in `Z` or "UTC"; `formatUtc` reads like `4 Dec 2026, 17:31 UTC`). Evidence items without a Citable_Source are omitted rather than rendered
uncited. Timeline events are sorted ascending (ties in kind order), and a kind with an unknown time
appears in `unknown`, never as an event at time 0. Unknown header statistics render as "unknown".

**Validates: Requirements 2.3, 5.2, 5.5, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 10.1, 10.2, 14.12, 25.1, 25.2, 25.3, 25.5**

**Generator strategy:** reuse generators shaped like core's `test/arbitraries.ts` (re-implemented in
`apps/web/test/arbitraries.ts`, since core's test files are not part of its public API) with present
and absent optional fields and non-finite numbers.

**Target test file:** `apps/web/test/citations.props.test.ts`

### Property 11: Voice in UI-authored text

*For all* Verdicts and Postings (including titles, quotes and company names seeded with banned
words), the UI-authored strings — `strongestEvidence(verdict).text`, the recruiter email subject and
body, header stat lines, error messages, empty states and `VerdictAnnouncer` text — contain no
Banned_Terms (the core-engine Property 7 list: words starting with `fake`, `scam`, `fraud`, `illegal`,
`unlawful`, `violat`, `non-compliant`, `trick`; whole words `liar`, `lying`, `lie`, `lies`; the phrase
`too good to be true`), except inside content the UI renders explicitly as a source quote
(`<q>` from `EvidenceItem.quote`) or as the posting's own title.

The whisper text is always one of the verdict's `EvidenceItem.text` values or the fixed fallback,
never a quote, title or company name.

**Validates: Requirements 7.6, 14.9, 14.10, 14.11, 26.1, 26.2, 26.3**

**Generator strategy:** arbitrary verdicts whose evidence `quote`, signal `label`, posting `title`
and company name are seeded with banned words; evidence `text` comes from a banned-term-free
generator, because core guarantees `EvidenceItem.text` has no Banned_Terms (the whisper reuses it).
Assert with `lib/voice.ts` on each UI-authored string, and that the whisper text is a member of the
verdict's evidence texts or the fallback.

**Target test file:** `apps/web/test/voice.props.test.ts`

## Error Handling

| Scenario | Condition | Response | Recovery |
|---|---|---|---|
| Unsupported link | URL parses but is not a Greenhouse/Lever/Ashby posting | 422; page shows "We can't read this board yet" + coverage statement; no score | Suggest pasting a supported link or a company name |
| `gh_jid` link without board | `parsePostingUrl` returns a Greenhouse ref without `board` | 422 needs-board, explains how to find the boards.greenhouse.io link | User pastes the board link |
| Board not found | `AdapterError.kind = "not-found"` | 404 "We couldn't find a public board…" + coverage statement only (no cards, scores or stats); never "this company has no ghost postings" | Offer `/api/resolve` search |
| Posting no longer listed | id not in board, or `isListed === false` | 404 with board source + retrieval time ("no longer listed on the board as of …") | Link to the company board |
| Upstream slow-down | `rate-limited` | 503, short cache; friendly retry copy | Polite fetch already backed off; user retries |
| Upstream failure | `server-error`, `http-error`, `malformed`, `network` | 502 upstream-error; no raw body echoed | Retry later; cached copies still served while fresh |
| Host not allowed | fetch stack refuses a URL | Treated as `network` → 502; logged as a bug (should be unreachable) | Fix adapter / allowlist |
| Census data absent or invalid | file missing or `parseCensusSummary` → `undefined` | `/census` and the home headline show `EmptyState` ("The Ghost Census is still being counted"), with no CSV link; `/api/census` 404 `{available:false}` | Appears once `census/data/` is populated |
| Stats file invalid | `parseStats` fails | Home omits the panel's numbers, keeps the explanatory copy; logged | Fix `content/stats.json` |
| Unknown values | `firstPublishedAt`, `medianAgeDays`, etc. absent | Rendered as "unknown"; never 0; not plotted on the timeline | n/a |
| Rendering error | any thrown error in a page | `app/error.tsx` with a calm message and a link home; no stack trace | Reload |

## Testing Strategy

### Unit and component testing

- **vitest** with `jsdom` and `@testing-library/react` for components; `vitest --run` only.
- `ghost-style`: anchor values at 0, 24, 25, 49, 50, 74, 75, 100; CSS variable output; NaN handling.
- `GhostCard`: structure contract (art layer `aria-hidden`, text only in the plate, whisper in
  `aria-describedby`), no opacity/filter/transform on text-bearing elements, reduced motion class.
- `BoardGrid`: living switch toggles `aria-checked` and the URL; keyboard Tab moves the lantern to the
  focused card and reveals its whisper; pagination `aria-current`.
- `mask`: collision warning, longest-first ("Acme Labs" before "Acme"), registry stability across
  two pages, `href` untouched, `displayUrl` masked.
- `recruiter-email`: Ontario paragraph present only when the `ontario` signal fired; mailto encoding.
- `intake`: the three fixture posting URLs, a board URL without a job id, `gh_jid` on a company site,
  `javascript:`/`file:` inputs, a company name.
- `warn`: `toLayoffNotices` date conversion (`YYYY-MM-DD` → UTC midnight Epoch_Ms) and exact-name
  matching with suffix stripping.
- `signal-catalogue`: one row per signal id returned by `score()` on a synthetic posting, each with a
  matching `WEIGHTS` section (guards Q10); a signal id with no section renders "unknown" points and
  is logged (Requirement 17.4).
- Route handlers: called directly with `Request` objects and injected `ServerDeps`; assert status,
  headers (`Cache-Control`), body shape, LRU hit on the second call.

### Property-based testing

**Property Test Library:** fast-check (with vitest). Files `apps/web/test/*.props.test.ts`, one per
Correctness Property 1–11, run by `npm run test:props` (the root script's glob must include
`apps/web`, see Q11). Shared generators live in `apps/web/test/arbitraries.ts`.

### Integration and end-to-end testing

- **Fixture mode:** `APPARITION_FIXTURES=1` makes `serverDeps()` use `fixtureFetch`, which serves
  `packages/core/test/fixtures/<provider>/*.json` (read-only) for the matching API URLs and 404s
  everything else, with a fixed `now`. No network in CI.
- **Playwright smoke (`apps/web/e2e/smoke.spec.ts`):** home → paste a fixture Greenhouse posting URL
  → `/check` shows a ghost card with a band label and score and at least one evidence row with a
  source link → click "See the whole board" → `/company/greenhouse/<board>` shows a grid; toggle
  "Show only the living" and check no Haunted/Likely ghost label remains; repeat with `?mask=1` and
  assert the fixture company name and token are absent from visible text. Also runs axe-core on each
  page (no serious violations) and `page.emulateMedia({ reducedMotion: "reduce" })` to assert
  `.ghost-art` has no running animations.
- **Demo timing check:** load `/check` once to warm the caches, then load it again and assert the
  ghost card is visible within 3 s of that navigation's start in fixture mode (Playwright timing
  assertion, generous margin).

## Performance Considerations

- **900-posting board:** the server computes `boardReport` once (cached); the client receives
  compact `CardModel`s (no descriptions). Only the current page (≤ 60 cards) is in the DOM.
- **Animation cost:** drift animates `transform` and flicker animates `opacity` on `.ghost-art`
  only, each card on its own compositor layer (`will-change: transform` only while visible). `blur` is
  a static `filter` set once per card, never animated. Off-screen cards pause animations.
- **Lantern:** one overlay element moved by `transform`; pointer handling throttled to one rAF;
  intensity computed for ≤ 60 visible cards per frame (O(60) arithmetic), written as a CSS variable.
- **Latency:** cold `/check` = one ATS request (≤ 1 s typical) + scoring; warm = LRU hit. Next.js
  streams the page shell immediately with a `loading.tsx` "summoning the record…" state.
- **Data files:** `warn_notices.json` (~1.6 MB) is parsed once per process and indexed by normalized
  employer name; `census-summary.json` is read once per hour via `censusLru`.
- **Fonts:** `next/font` self-hosts the three families at build time with `display: swap`.

## Security Considerations

- **SSRF:** user input never becomes a fetch URL. `classifyIntake` → `parsePostingUrl` extracts a
  `{provider, board, id}`; `fetchBoard` builds provider API URLs; `allowlistedFetch` refuses anything
  outside `API_HOSTS` (Property 6).
- **Input limits:** `url` ≤ 2048 chars, `q` ≤ 100, `board` per Board_Segment_Rule, `provider` enum,
  `format` enum, `page` integer. Census CSV download serves only the basename named in the validated
  summary and only from `census/data/` (no path segments accepted from the query).
- **Abuse:** `/api/resolve` fans out to up to 12 upstream calls; it has a per-IP token bucket
  (10 requests/minute, in memory) on top of the polite limiter, returning 429 with friendly copy.
- **Output encoding:** React escapes text; evidence `quote` and stats are rendered as text, never
  `dangerouslySetInnerHTML`. Long copy in `content/ui/*.md` is compiled at build time from
  repository files only.
- **Headers:** a Content Security Policy allowing only self for scripts, styles, fonts and images
  (no third-party origins, no trackers), with a per-request nonce (set in middleware) for the inline
  scripts the App Router emits; `Referrer-Policy: strict-origin-when-cross-origin`;
  outbound evidence links use `rel="noopener noreferrer"`.
- **Secrets:** none required in this version. `.env.example` documents `CONTACT_EMAIL` (public
  address for the employer mailto), `APPARITION_FIXTURES` (test only) and, for a later optional AI
  text feature, `AZURE_OPENAI_*` names only; AI text is out of this spec and never changes a score.
- **Polite crawling:** inherited from core's `createPoliteFetch`; the web app adds only the cache
  TTL and the allowlist. No LinkedIn or Indeed hosts are ever allowed.

## Dependencies

**Runtime:** `next` (App Router, `output: "standalone"`), `react`, `react-dom`, the workspace package
`packages/core` (public API only). Fonts via `next/font/google` (Fraunces, Inter, JetBrains Mono),
self-hosted at build.

**Dev:** `typescript`, `vitest`, `fast-check`, `@testing-library/react`, `jsdom`,
`@playwright/test`, `@axe-core/playwright`, eslint (shared config with the purity rule applied to
`apps/web/lib/**`).

**Data (read-only):** `content/stats.json`, `content/ui/*.md`, `census/data/warn_notices.json`,
`census/data/census-summary.json` and its CSV (when present), `packages/core/test/fixtures/**`
(fixture mode only), `public/art/hero.webp`.

### Open questions and dependencies on other specs

- **Q1 (census-mcp):** the census summary file does not exist yet; only `census/data/warn_notices.json`
  is present. This design defines the `CensusSummary` shape the UI consumes at
  `census/data/census-summary.json`. The `census-mcp` spec should adopt it (or the UI's parser adapts);
  until then `/census` shows the empty state.
- **Q2 (core-engine):** on a Polite_Fetch cache hit, `fetchBoard` sets `Board.retrievedAt =
  deps.now()`, which is the cache-read time, not the time the data was retrieved. The Web_App works
  around it with `withTrueRetrievalTime` (a copy with the logged retrieval time, applied before
  `score`). A core option to honour a cached retrieval time would remove the workaround.
- **Q3 (core-engine):** core exposes `Verdict.band` but no `bandForScore(score)` function or band
  display-name constant. The UI keeps `BAND_LABEL` and a `bandForScore` test oracle in
  `apps/web/lib/bands.ts`; if core exports them, the UI should import them instead.
- **Q4 (steering conflict):** the brief says "Show only the living" hides the Haunted and Likely
  ghost bands; `haunted-design.md` says it hides postings above the Alive band. This design follows
  the brief (`LIVING_BANDS = {alive, restless}`) because Restless postings carry only weak evidence;
  it is a single constant, so either reading is a one-line change. **Decided:** follow the brief;
  `haunted-design.md` should be updated to match (requirements.md Assumption A4).
- **Q5:** the Ghost Watch Crew app lives in a separate repo whose URL is not known yet. "Watch this
  posting" shows the explanation and links to the repo once `content/ui/ghost-watch.md` has it.
- **Q6 (content):** `content/stats.json` has no per-entry retrieval time and no machine-readable
  date (only the `note` "Checked 3 Dec 2026"). `product.md` requires URL + UTC retrieval time per
  claim; the file should gain a `checkedAt` ISO field (or per-stat `retrievedAt`). The loader treats
  a missing `checkedAt` as invalid.
- **Q7:** `ExternalData.history` (Internet Archive sightings) has no producer in core-engine (core
  only consumes it). The timeline's archive row and the `reposted` signal stay empty until a
  history source exists (census-mcp or a later web-side Wayback adapter, which would need
  `web.archive.org` added to `API_HOSTS`).
- **Q8 (core-engine):** core does not export a standalone Board_Segment_Rule validator. `/api/company`
  validates by checking `formatPostingUrl({ provider, board, id: <valid dummy id> }) !== null` and
  relies on `fetchBoard`'s own `invalid-board` rejection; a direct export would be cleaner.
- **Q9:** the brief puts `s-maxage=3600, stale-while-revalidate=86400` on every route. This design
  uses `s-maxage=60` for 502/503 so a transient outage isn't cached for an hour, and `no-store` for
  the resolve route's 429. **Decided** (requirements.md Assumption A9).
- **Q10 (core-engine):** `/about` needs signal ids and labels. Core exports `WEIGHTS` but not the
  signal list; the UI gets ids/labels from `score()` on a synthetic posting (every signal is always
  present in a Verdict) and assumes each signal id equals its `WeightsConfig` key (`age`, `refreshed`,
  `clones`, `evergreen`, `ontario`, `reposted`, `layoffs`, `alive`). A unit test guards the
  assumption.
- **Q11 (tooling):** the root `test:props` script must include `apps/web/**/*.props.test.ts`; that
  belongs to the root `package.json`, which this spec does not own.
- **Q12:** company-page matching of WARN notices is name-based and lives in `apps/web`. If census-mcp
  builds a shared employer matcher, the web should use it so the site, the MCP `layoff_notices` tool
  and the census agree.
