# Design Document

## Overview

`packages/core` (the Core_Library) is the pure TypeScript heart of Apparition. It turns a public
job posting from a Greenhouse, Lever or Ashby board into a deterministic `Verdict`: a score from
0 to 100, a named band, and an ordered list of signals where every nonzero signal carries
evidence with an `https` source URL and a UTC retrieval time.

The library is split into two layers:

- **An I/O layer** (adapters and the polite-fetch wrapper) that touches the network only through
  an injected `fetch`, so every test runs offline against recorded fixtures.
- **A pure layer** (normalizers, signals, the scorer, the clone grouper, URL parsing and
  formatting, token generation, board reports, and the verdict describer) that is a set of pure
  functions: no network, no disk, no clock, no randomness. "Now" is always an argument.

This split is the central design decision. It makes the scoring reproducible (anyone can
recompute a score by hand from the inputs), testable without the network, and safe to run in the
web app, the MCP server and the census crawler without duplicating logic. It is also enforced:
`tech.md` and Requirement 22 forbid I/O and hidden clocks in the pure modules, and the eslint
config fails the build if a pure module imports `node:fs`, references the global `fetch`, or
calls `Date.now`, `performance.now` or `Math.random`.

Key design principles, drawn from the steering:

- **Unknown is `undefined`, never `0` and never `null`** (`tech.md`). Every "maybe unknown" field
  is an optional property whose absence means "unknown". A `NaN`/`Infinity` number and an invalid
  `payRange` are treated as unknown by every consumer. Normalizers and signals never guess.
- **Evidence, not accusations** (`product.md`). Every claim about a posting cites a source URL and
  a UTC retrieval time. Evidence `text` is Apparition-authored prose; source-derived strings go in
  `quote`. The describer keeps all posting-sourced text out of its prose so no real job title can
  smuggle a banned word (e.g. "Fraud Analyst") into user-facing copy.
- **All times are UTC epoch milliseconds** (`ats-adapters.md`). Three providers express time three
  ways (Greenhouse offset ISO, Lever epoch ms, Ashby `Z` ISO); normalizers converge them to one
  representation so the same instant always yields the same number.
- **Polite crawling** (`tech.md`): at most 1 request/second/host, the Apparition User-Agent,
  cache-first, bounded backoff on 429/5xx. Enforced in code in Polite_Fetch, not by hope.

### Research notes that inform the design

- **Provider field contracts** come from `ats-adapters.md` (verified against the live APIs): the
  Greenhouse board API (`boards-api.greenhouse.io`), the Lever postings API with its EU fallback
  host, and the Ashby posting API. The normalizers below follow those contracts exactly, and the
  recorded fixtures (Requirement 10) are authoritative where a field name or type is in doubt.
- **The Ontario signal** is grounded in `legal-signals.md`: the Ontario ESA publicly-advertised-job
  rules in force since 1 Jan 2026 for employers with 25+ employees. The wording rule there is
  binding: describe a *missing disclosure*, never "illegal", "unlawful", "violates" or
  "non-compliant". The pending NJ/CA/federal items carry no signal; they are context only.

## Architecture

### Dependency flow

```mermaid
flowchart TD
  subgraph io["I/O layer (injected fetch only)"]
    PF["polite-fetch.ts\nPolite_Fetch"]
    AD["adapters/*.ts\nfetchBoard"]
  end
  subgraph pure["Pure layer (no I/O, no clock)"]
    NZ["adapters/*-normalize.ts\nNormalizers"]
    URL["parse-url.ts\nparsePostingUrl / formatPostingUrl"]
    TOK["tokens.ts\ncandidateBoardTokens"]
    TXT["text.ts\nNormalized_Text, Phrase_Match"]
    WC["weights.ts\nWeights_Config"]
    SIG["signals/*.ts\none Signal per file"]
    CL["signals/clones.ts\ngroupClones + clones Signal"]
    SC["score.ts\nscore (Scorer)"]
    RP["report.ts\nboardReport"]
    DESC["describe.ts\ndescribeVerdict"]
  end
  types["types.ts\nexported types + AdapterError"]

  AD --> PF
  AD --> NZ
  NZ --> types
  SIG --> TXT
  SIG --> WC
  CL --> TXT
  SC --> SIG
  SC --> WC
  RP --> SC
  RP --> CL
  DESC --> WC
  DESC --> types
  URL --> types
  TOK --> WC
```

The arrows point from a module to what it depends on. Nothing in the pure layer points back into
the I/O layer. `fetchBoard` is the only bridge: it calls an injected `fetch` (wrapped by
Polite_Fetch in production) and then hands the parsed body to a pure Normalizer.

### Pipeline

```mermaid
flowchart LR
  u["posting URL"] --> p["parsePostingUrl → PostingRef"]
  p --> f["fetchBoard(provider, board, deps)"]
  f --> b["Board (normalized Postings)"]
  b --> s["score(posting, board, external, now)"]
  ext["External_Data\n(history, layoffs)"] --> s
  s --> v["Verdict (score, band, signals)"]
  v --> d["describeVerdict → prose + citations"]
  b --> r["boardReport → per-board stats + verdicts"]
```

### Module layout

```
packages/core/
  package.json              ES module, strict TS, vitest + fast-check dev deps
  tsconfig.json             extends root, strict: true
  src/
    index.ts                public exports (types, functions, Weights_Config, AdapterError)
    types.ts                Provider, PostingRef, Posting, PayRange, Board, EvidenceItem,
                            SignalResult, ExternalData, HistorySummary, LayoffNotice, Band,
                            Verdict, AdapterError
    weights.ts              WEIGHTS: the single frozen Weights_Config, TSDoc on every field
    text.ts                 normalizeText, phraseMatch, decodeEntities, stripHtml helpers
    parse-url.ts            parsePostingUrl (URL_Parser), formatPostingUrl (URL_Formatter)
    tokens.ts               candidateBoardTokens (Token_Generator)
    polite-fetch.ts         createPoliteFetch (Polite_Fetch): rate limit, UA, cache, backoff
    adapters/
      index.ts              fetchBoard (Adapter): dispatch + HTTP status → AdapterError
      greenhouse.ts         normalizeGreenhouse (Greenhouse Normalizer)
      lever.ts              normalizeLever (Lever Normalizer)
      ashby.ts              normalizeAshby (Ashby Normalizer)
    signals/
      index.ts              SIGNALS: ordered list of Signal functions (Signal_Order)
      age.ts                ageSignal
      refreshed.ts          refreshedSignal
      clones.ts             groupClones (Clone_Grouper) + clonesSignal
      evergreen.ts          evergreenSignal
      ontario.ts            ontarioSignal
      reposted.ts           repostedSignal
      layoffs.ts            layoffsSignal
      alive.ts              aliveSignal
      vacancy.ts            shared Vacancy_Statement detection (affirmative/negative spans)
    score.ts                score (Scorer): combine signals, clamp, band
    report.ts               boardReport (Board_Reporter)
    describe.ts             describeVerdict (Describer)
  test/
    fixtures/
      greenhouse/airbnb.json  + airbnb.meta.json (sourceUrl, retrievedAt)
      lever/palantir.json     + palantir.meta.json
      ashby/openai.json       + openai.meta.json
    setup.ts                fails any test that calls global fetch (Requirement 10.8)
    *.test.ts               vitest unit tests
    *.props.test.ts         fast-check property tests (one per correctness property)
```

One file per signal is a hard rule from `structure.md`. A new signal is added as
`src/signals/<name>.ts`, registered in `signals/index.ts` (which defines Signal_Order), and given
a unit test plus, if it has an invariant, a property.

## Components and Interfaces

### `text.ts` — text normalization and phrase matching

Shared, pure helpers used by signals and the clone grouper.

- `decodeEntities(s: string): string` — decode HTML entities (named and numeric).
- `stripHtml(s: string): string` — remove HTML tags.
- `normalizeText(s: string): string` — produce Normalized_Text: decode entities, strip tags,
  lower-case, collapse every whitespace run to a single space, trim. (Greenhouse decodes entities
  twice around the tag strip, per Requirement 6.5; that double-decode lives in the Greenhouse
  normalizer, not here.)
- `phraseMatch(haystackNormalized: string, phrase: string): { index: number } | null` and
  `phraseMatches(...)` — a Phrase_Match is a case-insensitive occurrence where any whitespace run
  counts as one space and the characters immediately before and after are each a non-letter,
  non-digit boundary (or the text edge). Phrases are matched against already-Normalized_Text.

### `parse-url.ts` — URL parsing and formatting

```typescript
export function parsePostingUrl(url: unknown): PostingRef | null;
export function formatPostingUrl(ref: PostingRef): string | null;
```

`parsePostingUrl` never throws for any input (Requirement 3.10). Algorithm:

1. Reject non-strings, strings longer than 2048 chars. Trim whitespace.
2. Parse with the WHATWG `URL` constructor inside a try/catch; a parse failure returns `null`.
3. Reject schemes other than `http`/`https`, any username/password, any explicit non-default port.
4. Lower-case the host for comparison.
   - Greenhouse host (`boards.greenhouse.io`, `job-boards.greenhouse.io`): match path
     `/{token}/jobs/{id}` (one optional trailing slash). `token` must satisfy Board_Segment_Rule;
     `id` must be 1–20 decimal digits. Path segments are read from the raw pathname split on `/`
     **without percent-decoding** (Requirement 3.8), so a `%` in a segment fails the rule.
   - Lever host (`jobs.lever.co`, `jobs.eu.lever.co`): match `/{company}/{uuid}` or
     `/{company}/{uuid}/apply`. `uuid` must be canonical 8-4-4-4-12 hex (any case), returned
     lower-cased.
   - Ashby host (`jobs.ashbyhq.com`): match `/{org}/{uuid}` or `/{org}/{uuid}/application`,
     same UUID rule.
   - Any non-Supported_Host: look only at the first `gh_jid` query value; if it is 1–20 decimal
     digits, return `{ provider: "greenhouse", id }` with `board` absent. All other query params
     and fragments are ignored on non-Supported_Hosts.
5. The board segment preserves its original case in the returned `board` (Requirement 3.6).
6. Anything that does not match returns `null` (Requirement 3.9).

`formatPostingUrl` returns the canonical URL for a ref with a known, valid `board` and a valid
`id` for its provider, else `null`. The parse/format pair round-trips (correctness property 9).

### `tokens.ts` — candidate board tokens

```typescript
export function candidateBoardTokens(companyName: unknown): string[];
```

Pure. Computes words via NFKD normalization, combining-mark removal, lower-casing, dropping every
character other than ASCII letters/digits/space/hyphen, then splitting on space/hyphen runs.
Strips trailing corporate-suffix words (from the Weights_Config suffix list, repeatedly, while a
word remains). Returns, de-duplicated in order: words joined with no separator, words joined with
`-`, stripped words joined with no separator, stripped words joined with `-`. Drops any candidate
not matching `^[a-z0-9]+(-[a-z0-9]+)*$` or longer than 100 chars, leaving at most 4. Returns `[]`
for a non-string or a name that yields no words.

### `polite-fetch.ts` — Polite_Fetch

```typescript
export interface ResponseCacheEntry { status: number; headers: [string, string][]; body: string; }
export interface ResponseCache {
  get(url: string): ResponseCacheEntry | undefined | Promise<ResponseCacheEntry | undefined>;
  set(url: string, entry: ResponseCacheEntry): void | Promise<void>;
}
export interface PoliteFetchDeps {
  fetch: typeof fetch;
  now(): number;
  sleep(ms: number): Promise<void>;
  cache?: ResponseCache;
}
export function createPoliteFetch(deps: PoliteFetchDeps): typeof fetch;
```

Behaviour (Requirement 5): per-lower-cased-host rate limiter spacing request *starts* ≥ 1000 ms
apart (retries count as requests); forces the Apparition User-Agent on every request; cache-first
for GETs (a hit skips both the network and the rate-limit wait); stores 2xx GET responses in the
cache; retries 429/5xx up to two times with a wait taken from `Retry-After` (integer seconds or
HTTP date) or else exponential backoff `1000 × 2^(n−1)` capped at 60000 ms; returns the third
response as-is; and propagates a `fetch` rejection without retrying.

### `adapters/index.ts` — the Adapter (`fetchBoard`)

```typescript
export interface AdapterDeps { fetch: typeof fetch; now(): number; }
export function fetchBoard(provider: string, board: string, deps: AdapterDeps): Promise<Board>;
```

Validates `provider` and `board` before any network call (rejecting with `unsupported-provider`
or `invalid-board`). Issues a single GET to the provider URL (for Lever, a 404 on the global host
triggers exactly one retry against the EU host; that is the only possible second `fetch` call).
Maps HTTP status to an `AdapterError` kind (`not-found`, `rate-limited`, `server-error`,
`http-error`), validates the top-level body shape (else `malformed`), and on a 2xx well-formed
body resolves with the provider Normalizer's Board using the final URL as `sourceUrl` and
`deps.now()` read after the response arrives as `retrievedAt`. A `fetch` rejection or a body-read
rejection becomes a `network` error. It rejects only with `AdapterError` instances and makes at
most two `fetch` calls. Retries and backoff are Polite_Fetch's job, not the Adapter's.

### `signals/*.ts` — the Signals

Every Signal has the same shape and is pure (Requirement 12.3):

```typescript
export type Signal = (
  posting: Posting,
  board: Board,
  external: ExternalData,
  now: number,
  config: WeightsConfig,
) => SignalResult;
```

`signals/index.ts` exports `SIGNALS: Signal[]` in Signal_Order
(`age, refreshed, clones, evergreen, ontario, reposted, layoffs, alive`). Shared signal
invariants (Requirement 12.5–12.10): an unknown input or an un-citable record yields 0 points and
no evidence; nonzero points always carry at least one Valid_Source evidence item; evidence `text`
is Apparition-authored (no Banned_Terms), with source-derived text only in `quote`; evidence
order depends only on the inputs. Per-signal algorithms are in the "Signal algorithms" subsection
below.

### `score.ts` — the Scorer

```typescript
export function score(
  posting: Posting, board: Board, external: ExternalData, now: number,
  config?: WeightsConfig,
): Verdict;
```

Evaluates every Signal in Signal_Order (including zero-point ones), sums `points` into
`rawScore`, clamps to `[0,100]` for `score`, derives `band`, sets `computedAt = now` and
`ref = { provider, board, id }`. Defaults to the exported Weights_Config. Pure; never throws, even
for non-finite numbers.

### `report.ts` — the Board_Reporter

```typescript
export function boardReport(
  board: Board, external: ExternalData, now: number, config?: WeightsConfig,
): BoardReport;
```

Computes statistics over Counted_Postings (those whose `isListed` is not `false`): `postingCount`,
`ageKnownCount`, `medianAgeDays`, `percentOver90Days`, `percentOver365Days`, `cloneGroups`,
`bandCounts`, and `verdicts` (one per Counted_Posting, scored against the filtered board so clone
counts agree). Age statistics are computed only over postings with a finite `firstPublishedAt`
not later than a finite `now`; when none exist the three age statistics are Unknown_Values. Pure.

### `describe.ts` — the Describer

```typescript
export function describeVerdict(verdict: Verdict): {
  prose: string[];
  citations: { url: string; retrievedAtIso: string }[];
};
```

Builds prose from Apparition-authored templates and numbers only: a first sentence with the score
and band display name, then one sentence per nonzero Signal_Result in order, the Coverage_Statement
always, the Next_Step_Sentence for `haunted`/`likely-ghost`, and a "no signals" sentence when every
signal is zero. Citations are one per distinct Valid_Source `sourceUrl` in first-seen order, with
the retrieval time of the first-seen item as an ISO 8601 `Z` string. It keeps posting titles,
quotes, locations, board tokens, company names and URLs out of the prose, and never emits a banned
word. Pure; never throws.

## Data Models

All types live in `src/types.ts` and are re-exported from `src/index.ts`. Times are Epoch_Ms in
UTC. Every "maybe unknown" field is an optional property; its absence means unknown.

```typescript
export type Provider = "greenhouse" | "lever" | "ashby";

export interface PostingRef {
  provider: Provider;
  board?: string;   // absent => Board_Token unknown (e.g. gh_jid links)
  id: string;
}

export interface PayRange { min: number; max: number; currency: string; } // 0 < min <= max

export interface Posting {
  provider: Provider;
  board: string;
  id: string;
  requisitionId?: string;
  title: string;
  locations: string[];
  url: string;
  firstPublishedAt?: number;  // Epoch_Ms
  updatedAt?: number;         // Epoch_Ms
  descriptionText: string;
  payRange?: PayRange;
  isListed?: boolean;
  sourceUrl: string;
  retrievedAt: number;        // Epoch_Ms
}

export interface Board {
  provider: Provider;
  board: string;
  companyName?: string;
  postings: Posting[];
  skippedCount: number;
  sourceUrl: string;
  retrievedAt: number;
}

export interface EvidenceItem {
  text: string;          // Apparition-authored prose, no Banned_Terms
  sourceUrl: string;     // must be https for a Valid_Source
  retrievedAt: number;   // Epoch_Ms
  quote?: string;        // verbatim source-derived text
}

export interface SignalResult {
  id: string;
  label: string;
  points: number;        // integer
  evidence: EvidenceItem[];
}

export interface HistoryCapture {
  postingId: string; title: string; capturedAt: number; archiveUrl: string; retrievedAt: number;
}
export interface HistorySummary {
  captures: HistoryCapture[];
  continuousListing?: { from: number; to: number; archiveUrl: string; retrievedAt: number };
}
export interface LayoffNotice {
  employer: string; noticeDate: number; sourceUrl: string; retrievedAt: number;
  location?: string; affectedCount?: number;
}
export interface ExternalData { history?: HistorySummary; layoffs?: LayoffNotice[]; }

export type Band = "alive" | "restless" | "haunted" | "likely-ghost";

export interface Verdict {
  ref: PostingRef;
  rawScore: number;
  score: number;         // integer 0..100
  band: Band;
  signals: SignalResult[];
  computedAt: number;
}

export interface BoardReport {
  postingCount: number;
  ageKnownCount: number;
  medianAgeDays?: number;
  percentOver90Days?: number;
  percentOver365Days?: number;
  cloneGroups: CloneGroup[];
  bandCounts: Record<Band, number>;
  verdicts: Verdict[];
}

export interface CloneGroup {
  kind: "requisition" | "content";
  key: string;
  postingIds: string[];
}

export type AdapterErrorKind =
  | "unsupported-provider" | "invalid-board" | "not-found" | "rate-limited"
  | "server-error" | "http-error" | "malformed" | "network";

export class AdapterError extends Error {
  name = "AdapterError";
  kind: AdapterErrorKind;
  provider?: string;
  board?: string;
  url?: string;       // last URL requested; absent when no request was made
  status?: number;
}
```

### Weights_Config (`weights.ts`)

A single `Object.freeze`d, deeply frozen, TSDoc-documented constant holding every point value,
threshold and phrase list. Shape (point values are integers):

```typescript
export interface WeightsConfig {
  age: { noneUnderDays: number; midDays: number; maxDays: number; midPoints: number; maxPoints: number };
  refreshed: { points: number; withinDays: number; olderThanDays: number };
  clones: { smallPoints: number; largePoints: number; smallMin: number; largeMin: number };
  evergreen: { points: number; phrases: string[]; quoteRadius: number };
  ontario: {
    points: number; inForceFrom: number; markersOntario: string[];
    markersNonOntario: string[]; usStateCodes: string[]; sourceUrl: string; sourceRetrievedAt: number;
  };
  reposted: { points: number; distinctIdsMin: number; continuousDays: number };
  layoffs: { points: number; windowDays: number };
  alive: { freshPoints: number; vacancyPoints: number; payPoints: number; freshUnderDays: number };
  affirmativeVacancyPhrases: string[];
  negativeVacancyPhrases: string[];
  canonicalVacancySentence: string;   // "This posting is for an existing vacancy."
  companySuffixes: string[];
  coverageStatement: string;
  nextStepSentence: string;
}
export const WEIGHTS: Readonly<WeightsConfig>;
```

### Signal algorithms

Each signal returns `{ id, label, points, evidence }`. "Day" is 86,400,000 ms.
Posting_Age = `max(0, (now − firstPublishedAt) / Day)` when both are finite, else unknown.

- **age** (0–40): 0 under 30 days; `round(35 × (age−30)/150)` for 30–180 (halves up);
  `round(35 + 5 × (age−180)/185)` for >180 and <365; 40 at ≥365. A future `firstPublishedAt` is
  age 0. Unknown age ⇒ 0. Nonzero ⇒ one evidence item "open for N days" (`N = floor(age)`) with
  the posting's source.
- **refreshed** (+10): `now − updatedAt` in `[0, 7]` days **and** age > 60 days. A future
  `updatedAt` or unknown `updatedAt`/age ⇒ 0. One evidence item naming update and first-published
  dates as UTC_Dates.
- **clones** (+10 / +15): uses `groupClones` (below). Clone count = larger of the scored posting's
  requisition-group and content-group sizes within `board.postings` (with the scored posting
  substituted by `id`, or appended); 1 if in neither. 3–9 ⇒ 10; ≥10 ⇒ 15. One evidence item with
  the count and grouping kind (requisition when the two sizes tie), carrying the Board's source.
- **evergreen** (+15, capped): a Phrase_Match of any evergreen phrase in title or description ⇒ 15.
  One evidence item per matched phrase in Weights_Config order; `quote` is the ±60-char window
  around the first occurrence (title searched before description).
- **ontario** (+10): only when `now ≥ 2026-01-01T00:00:00Z`. Fires when at least one location is an
  Ontario_Location (match rules + exclusions from Requirement 17 and `legal-signals.md`), the
  description is non-empty, and neither title nor description contains a Vacancy_Statement. Two
  evidence items: the missing-disclosure sentence (quote = matched location) and the "25+
  employees" note with the Ontario source URL and the Weights_Config retrieval time. Text describes
  a missing disclosure; it never says illegal/unlawful/violates/violation/non-compliant.
- **reposted** (+15, capped): from `external.history`. Fires if ≥2 distinct `postingId`s have the
  posting's normalized title, or `continuousListing` spans ≥183 days. Capture evidence (one per
  distinct id, earliest capture, ordered) then, if applicable, a span evidence item. Invalid/
  un-sourced captures or spans are ignored.
- **layoffs** (+10): a valid Layoff_Notice with `noticeDate` in `[now−180d, now]`. One evidence
  item per qualifying notice, ordered by `noticeDate` then `sourceUrl`; `quote` is the employer.
- **alive** (−25..0): −10 when age < 14 days (incl. future/age 0; skipped when age unknown); −10
  once for an Affirmative_Vacancy_Statement in title/description; −5 for a valid `payRange`. One
  evidence item per applied subtraction, in criterion order.

### Vacancy statement detection (`signals/vacancy.ts`)

A shared helper finds Affirmative_Vacancy_Phrase and Negative_Vacancy_Phrase spans (Phrase_Match)
in title and description. An affirmative span that lies inside a negative span is not counted as
affirmative (so "not an existing vacancy" is negative, not affirmative). Used by `ontario`
(presence of any Vacancy_Statement blocks the signal) and `alive` (an Affirmative_Vacancy_Statement
subtracts 10).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a
system — essentially, a formal statement about what the system should do. Properties serve as the
bridge between human-readable specifications and machine-verifiable correctness guarantees.*

These nine properties are the ones in `docs/briefs/01-core-engine.md`, kept in the brief's order,
each refined by `requirements.md`. Each property lists the requirement IDs it validates, the
fast-check generator strategy, and the target `*.props.test.ts` file (per `tech.md`; each test
names its property number and title in its test title). Property tests run with at least 100
generated cases (Requirement 26.3). Properties 6, 8 and 9 are each a single brief property
expressed as two sub-properties, matching the requirements; they keep their brief number with a
letter suffix and are implemented as separate tests in the same file.

### Property 1: Determinism

*For all* Postings, Boards, External_Data and `now` values, scoring the same deeply-equal inputs
twice returns deeply-equal Verdicts, including the order of every Signal_Result and every
Evidence_Item.

**Preconditions:** none (holds for all inputs, including Unknown_Values and non-finite numbers).

**Generator strategy:** an `arbitraryPosting`, `arbitraryBoard`, `arbitraryExternal` and
`arbitraryNow` that each emit the full range — present and absent optional fields, empty strings,
`NaN`/`±Infinity`, future and past dates, invalid pay ranges. Score once, deep-clone the inputs,
score again; assert `deepEqual(v1, v2)` and that signal/evidence arrays are identical in order.
Also assert the inputs are unmodified (Requirement 22.2).

**Validates: Requirements 23.1, 21.1, 22.1, 22.2**

**Target test file:** `test/determinism.props.test.ts`

### Property 2: Age monotonicity

*For all* Postings with a finite `firstPublishedAt`, Boards, External_Data and finite `now`
values, and *for all* finite earlier values of `firstPublishedAt`, the `score` for the earlier
`firstPublishedAt` is greater than or equal to the `score` for the later one, with all other
inputs equal (using the exported Weights_Config).

**Preconditions:** `firstPublishedAt` and `now` finite; the alternative timestamp is
`≤ firstPublishedAt` and finite. Only `age`, `refreshed` and `alive` read `firstPublishedAt`; with
the exported weights `age` is non-decreasing in age, `refreshed` can only switch on past 60 days,
and `alive` can only lose its −10 past 14 days — so an earlier date never lowers the score.

**Generator strategy:** generate a posting with a finite `firstPublishedAt`, a finite `now`, and a
finite `earlier ≤ firstPublishedAt` (e.g. generate `now`, then two times `≤ now`). Score both
variants; assert `score(earlier) >= score(later)`.

**Validates: Requirements 23.2, 13.1, 13.2, 13.3, 13.4, 13.6, 14.1, 20.1**

**Target test file:** `test/age-monotonicity.props.test.ts`

### Property 3: Accounting

*For all* inputs, the Verdict's `rawScore` equals the sum of its Signal_Result `points`, and every
Signal_Result with nonzero points has at least one Evidence_Item, with every Evidence_Item
carrying a Valid_Source (an `https` `sourceUrl` and a finite Epoch_Ms `retrievedAt`).

**Preconditions:** none.

**Generator strategy:** the full arbitrary inputs from Property 1, biased to actually trigger
signals (older dates, evergreen phrases injected into descriptions, clone-heavy boards, populated
`external`). Assert `rawScore === sum(points)`; for each `points !== 0` signal assert
`evidence.length >= 1` and every item has `new URL(sourceUrl).protocol === "https:"` and
`Number.isFinite(retrievedAt)`.

**Validates: Requirements 23.3, 12.8, 21.2**

**Target test file:** `test/accounting.props.test.ts`

### Property 4: Bounds

*For all* inputs — including empty strings, Unknown_Values, non-finite numbers, future dates,
invalid Pay_Ranges, and Boards with up to 5,000 Postings — the Scorer returns a `score` that is an
integer from 0 to 100 inclusive and a `band` that matches the `score` (alive 0–24, restless 25–49,
haunted 50–74, likely-ghost 75–100).

**Preconditions:** none; adversarial inputs are explicitly in scope.

**Generator strategy:** an adversarial generator mixing empty strings, `undefined`, `NaN`,
`±Infinity`, far-future/past dates and invalid pay ranges, plus a board sized up to 5,000 postings
(use `fc.array(..., { maxLength: 5000 })`, kept rare to bound runtime). Assert
`Number.isInteger(score) && 0 <= score && score <= 100` and that `band` equals the band computed
from `score` by the documented thresholds.

**Validates: Requirements 23.4, 21.3, 21.4, 21.7**

**Target test file:** `test/bounds.props.test.ts`

### Property 5: Date normalization

*For all* instants between 1970-01-01T00:00:01Z and 2100-01-01T00:00:00Z at millisecond precision,
and *for all* UTC offsets from −14:00 to +14:00 in whole minutes, the Greenhouse Normalizer given
the instant as an Offset_DateTime with that offset (three fractional digits), the Lever Normalizer
given the instant as Epoch_Ms, and the Ashby Normalizer given the instant as an Offset_DateTime
ending in `Z`, all produce the same `firstPublishedAt`.

**Preconditions:** the instant is inside the stated range and the offset is a whole-minute offset
in `[−840, +840]` minutes.

**Generator strategy:** generate `epochMs` in the range and `offsetMinutes` in `[-840, 840]`.
Build the Greenhouse ISO string for that instant with the chosen offset, a Lever job with
`createdAt = epochMs`, and an Ashby ISO string ending in `Z`; run each provider's normalizer (each
wrapped in its minimal provider body shape); assert the three `firstPublishedAt` values are equal
to each other and to `epochMs` (truncated to ms).

**Validates: Requirements 9.8, 6.1, 7.1, 8.1, 2.3**

**Target test file:** `test/date-normalization.props.test.ts`

### Property 6: Signs of life never hurt

This is brief property 6. The requirements split it into two code paths (Requirements 23.5 and
23.6) with different preconditions, so the property is stated as two sub-statements (6a and 6b)
implemented as two tests in the same file.

**6a — adding a pay range:** *For all* Postings without a valid `payRange`, Boards, External_Data
and `now` values, the `score` after setting a valid Pay_Range as `payRange` is less than or equal
to the `score` before the change (using the exported Weights_Config). Precondition: the original
posting has no valid `payRange`; a valid Pay_Range changes only the `alive` signal (a −5), so the
score cannot rise.

**6b — adding an existing-vacancy statement:** *For all* Postings, External_Data and `now` values,
and *for all* Boards in which no Posting with an `id` different from the scored Posting's `id` has
the same Normalized_Text title as the scored Posting, appending a space and the
Canonical_Vacancy_Sentence to `descriptionText` (or setting `descriptionText` to the sentence when
it is empty), with the Board otherwise unchanged, yields a `score` less than or equal to the
`score` before the change (using the exported Weights_Config). Precondition: the board contains no
*other* posting (different id) sharing the scored posting's normalized title. By Requirement 20.7
the canonical sentence adds no evergreen match and no Negative_Vacancy_Statement; it can only add
the `alive` −10, switch `ontario` off, or drop the posting from a content group — all
non-increasing. The title precondition rules out creating a new content group. Boards with another
same-title posting are explicitly outside this property.

**Generator strategy:** for 6a, generate a posting whose `payRange` is absent or invalid plus a
valid Pay_Range (`0 < min <= max`, non-empty currency); score before/after setting it; assert
`after <= before`. For 6b, generate posting + external + now and a board whose other postings are
relabelled so none shares the scored posting's normalized title; score before; append the sentence
(mirroring the change into the matching board posting); score after; assert `after <= before`.

**Validates: Requirements 23.5, 23.6, 20.2, 20.3, 20.7, 17.4**

**Target test file:** `test/signs-of-life.props.test.ts` (titles "Property 6a: ..." and
"Property 6b: ...")

### Property 7: Voice

*For all* Verdicts — including Verdicts with non-finite numbers and invalid sources, and evidence
whose `quote`/`text` contains banned words copied from adversarial postings — `describeVerdict`
returns without throwing and returns prose containing no Banned_Terms.

**Preconditions:** none. Banned_Terms = words starting with `fake`, `scam`, `fraud`, `illegal`,
`unlawful`, `violat`, `non-compliant`, `trick`; whole words `liar`, `lying`, `lie`, `lies`; the
phrase `too good to be true` (case-insensitive).

**Generator strategy:** generate arbitrary Verdicts, deliberately seeding evidence `text`/`quote`
and signal `label`/`id` with banned words and non-finite `retrievedAt`/`score`. Call
`describeVerdict`; assert it does not throw, and that `prose.join(" ")` matches none of the
Banned_Terms patterns (prefix patterns anchored at a word boundary, `liar` as a whole word so
"familiar" is allowed).

**Validates: Requirements 25.9, 25.7, 25.8, 12.10**

**Target test file:** `test/voice.props.test.ts`

### Property 8: Clone grouping

This is brief property 8. The requirements state confluence (Requirement 15.9) and idempotence
(Requirement 15.10) separately, so the property is stated as two sub-statements (8a and 8b)
implemented as two tests in the same file.

**8a — confluence (order independence):** *For all* arrays of Postings with pairwise distinct `id`
values and *for all* permutations of each array, `groupClones` returns deeply-equal results.
Precondition: `id` values are pairwise distinct (so permutation is well-defined; deduplication is
covered by 8b).

**8b — idempotence:** *For all* arrays of Postings, applying `groupClones` to the first occurrence
of each Posting whose `id` appears in the first application's output returns deeply-equal groups to
the first application. Precondition: none; duplicate ids are allowed and exercise the
dedup-by-first-occurrence rule.

**Generator strategy:** for 8a, generate a posting array with distinct ids (a `fc.uniqueArray`
keyed on `id`, or ids assigned from an index) and a shuffled copy; assert
`deepEqual(groupClones(arr), groupClones(shuffled))`. For 8b, generate posting arrays that may
contain duplicate ids; run `g1 = groupClones(arr)`; collect the ids referenced in `g1`; rebuild
the posting list as the first-occurrence posting for each such id (in order); run `g2 =
groupClones(rebuilt)`; assert `deepEqual(g1, g2)`.

**Validates: Requirements 15.9, 15.10, 15.1, 15.2, 15.3, 15.4**

**Target test file:** `test/clone-grouping.props.test.ts` (titles "Property 8a: ..." and
"Property 8b: ...")

### Property 9: URL parsing

This is brief property 9. The requirements state the round-trip (Requirement 3.13) and totality
(Requirement 3.14) separately, so the property is stated as two sub-statements (9a and 9b)
implemented as two tests in the same file.

**9a — format/parse round-trip:** *For all* PostingRef values with a `board` satisfying the
Board_Segment_Rule and an `id` valid for their Provider (1–20 decimal digits for Greenhouse, a
lower-case canonical UUID for Lever and Ashby), `parsePostingUrl(formatPostingUrl(ref))` returns a
PostingRef equal to the input. Precondition: `board` satisfies the Board_Segment_Rule (1–100 chars
of ASCII letters/digits/`-`/`_`/`.`, not `.` or `..`); `id` is valid for the provider and, for
Lever/Ashby, a lower-case canonical UUID.

**9b — parser totality:** *For all* string inputs (and non-string values), `parsePostingUrl`
returns either `null` or a PostingRef whose `provider` is a valid Provider, and never throws.
Precondition: none; inputs include control characters, invalid Unicode, very long strings,
`undefined`, `null`, numbers and objects.

**Generator strategy:** for 9a, generate `provider`, a Board_Segment_Rule string (a custom
arbitrary excluding `.` and `..`), and a provider-valid `id` (digit string for Greenhouse;
lower-case UUID for Lever/Ashby); build the ref, `formatPostingUrl`, `parsePostingUrl`, assert
`deepEqual` to the input ref. For 9b, use `fc.oneof` of `fc.string()` (incl. unicode and control
chars), long strings, known-valid URLs, and non-string values (`fc.anything()`); assert the call
does not throw and the result is `null` or `{ provider ∈ {greenhouse,lever,ashby}, id: string }`.

**Validates: Requirements 3.13, 3.14, 3.9, 3.10, 3.11, 3.12**

**Target test file:** `test/url-parsing.props.test.ts` (titles "Property 9a: ..." and
"Property 9b: ...")

## Error Handling

### Adapter errors (I/O layer)

`fetchBoard` rejects only with `AdapterError`, mapping each failure to a `kind` (Requirement 4):

| Condition | `kind` | includes |
|---|---|---|
| `provider` not a Provider (no fetch made) | `unsupported-provider` | provider |
| `board` fails Board_Segment_Rule (no fetch made) | `invalid-board` | provider, board |
| HTTP 404 (after Lever EU fallback) | `not-found` | status, url |
| HTTP 429 | `rate-limited` | status, url |
| HTTP 500–599 | `server-error` | status, url |
| other non-2xx | `http-error` | status, url |
| body not JSON or not the provider shape | `malformed` | url |
| injected `fetch` or body read rejects | `network` | url if a request was made |

Validation happens before any network call, so a bad `provider`/`board` never hits the network.
The Adapter makes at most two `fetch` calls (the Lever EU retry is the only second call). Retries,
backoff and rate limiting are Polite_Fetch's responsibility, not the Adapter's.

### Polite_Fetch degradation

Polite_Fetch retries 429/5xx up to twice with bounded, capped backoff and honours `Retry-After`;
after the third such response it returns that response rather than looping. A `fetch` rejection
propagates unchanged (no retry). A cache hit bypasses both the network and the rate-limit wait.

### Pure layer: total functions, never throw

The pure functions are total — they return a defined result for every input rather than throwing:

- `parsePostingUrl` returns `null` on any invalid or non-string input (Property 9b).
- Normalizers skip malformed job records (incrementing `Board.skippedCount`) and treat any field
  of the wrong type as absent, so they return a Board for any body of the provider shape
  (Requirement 9.5). A record that is not an object or lacks a usable `id` is excluded.
- Signals treat every Unknown_Value, non-finite number, invalid `payRange`, absent External_Data
  member, or un-citable record as "condition not met": 0 points, no evidence (Requirement 12.5–12.7).
  When `now` is non-finite, every time-comparing signal treats its conditions as not met
  (Requirement 12.6).
- `score`, `boardReport`, `describeVerdict` and `candidateBoardTokens` never throw and never mutate
  their inputs, even for non-finite numbers and adversarial strings (Requirements 21.7, 24.10,
  25.9, 22.2). Properties 1, 4 and 7 exercise this directly.

### Unknown vs error

Unknown data is not an error. A missing or malformed field becomes an Unknown_Value (an absent
optional property) and simply produces no points and no evidence. Apparition never guesses a value
and never fabricates a source; a claim without a Valid_Source does not appear in any evidence item.

## Testing Strategy

PBT **is** appropriate for this feature: the scoring pipeline, normalizers, clone grouper, URL
parser/formatter and token generator are pure functions with clear input/output behaviour and a
large input space, and the brief states nine universal invariants. The I/O layer (adapters,
Polite_Fetch) is tested with example/integration tests using a fake `fetch`, fake clock and fake
`sleep`, not PBT, because its behaviour is a deterministic mapping from HTTP status to outcome and
does not benefit from randomized input.

### Tooling and conventions

- **vitest** for unit tests, **fast-check** for property tests (both declared as dev dependencies,
  Requirement 1.8). We use the existing fast-check library; property testing is never hand-rolled.
- Property tests live in `packages/core/test/*.props.test.ts` (per `tech.md`; note the `props`
  spelling, resolving the brief's `*.prop.test.ts`). Each maps 1:1 to a numbered correctness
  property and names the property number and title in its test title, e.g.
  `"Property 4: Bounds"`.
- Each property test runs at least 100 generated cases (`fc.assert(prop, { numRuns: 100 })` or
  more; Requirement 26.3) and is tagged with a comment:
  `// Feature: core-engine, Property {n}: {property text}`.
- `test/setup.ts` fails any test that calls the global `fetch` (Requirement 10.8); all adapter
  tests inject a fake `fetch`.
- `npm run test:props` runs only the `*.props.test.ts` files; `npm test` runs every test once in
  non-watch mode (Requirement 1.4–1.5). Tests are run with `vitest --run`, never watch mode.

### Property tests (map 1:1 to Correctness Properties)

| Property | Test file | Title in test |
|---|---|---|
| 1 Determinism | `determinism.props.test.ts` | Property 1: Determinism |
| 2 Age monotonicity | `age-monotonicity.props.test.ts` | Property 2: Age monotonicity |
| 3 Accounting | `accounting.props.test.ts` | Property 3: Accounting |
| 4 Bounds | `bounds.props.test.ts` | Property 4: Bounds |
| 5 Date normalization | `date-normalization.props.test.ts` | Property 5: Date normalization |
| 6a/6b Signs of life | `signs-of-life.props.test.ts` | Property 6a / 6b: Signs of life never hurt |
| 7 Voice | `voice.props.test.ts` | Property 7: Voice |
| 8a/8b Clone grouping | `clone-grouping.props.test.ts` | Property 8a / 8b: Clone grouping |
| 9a/9b URL parsing | `url-parsing.props.test.ts` | Property 9a / 9b: URL parsing |

A shared `test/arbitraries.ts` holds the reusable generators (`arbitraryPosting`,
`arbitraryBoard`, `arbitraryExternal`, `arbitraryNow`, `arbitraryVerdict`, `arbitraryPostingRef`,
`boardSegment`, `offsetDateTime`), each emitting present/absent optionals, empty strings, and
non-finite numbers so adversarial cases are covered by default.

### Unit and example tests (focused, not exhaustive)

Property tests carry the burden of broad input coverage; unit tests cover concrete examples, edge
cases and the I/O layer:

- **Normalizers (Requirements 6–9):** drive each normalizer with its recorded Fixture and assert
  specific postings normalize as expected (dates, `requisitionId` from `internal_job_id`,
  `locations`, `payRange`, `isListed`, `skippedCount` for malformed records). Include a few
  hand-trimmed edge records (offset with no `Z`, numeric `id`, missing `content`).
- **Adapter (Requirement 4):** a fake `fetch` returns fixtures and crafted status codes; assert the
  right URL per provider, the Lever EU fallback on 404, each status→`AdapterError.kind` mapping,
  the `malformed` cases, the `network` case, the at-most-two-calls bound, and the `retrievedAt`
  from `deps.now()`.
- **Polite_Fetch (Requirement 5):** fake `fetch`, `now` and `sleep`; assert ≥1000 ms spacing per
  host, forced User-Agent, cache-first read, 2xx cache write, `Retry-After` and exponential backoff
  math with the 60000 ms cap, the three-attempt stop, and rejection passthrough.
- **Signals (Requirements 13–20):** example tests at each threshold and boundary (age at 29/30/180/
  365 days with half-rounding, refreshed window edges and future `updatedAt`, clone counts at 2/3/
  9/10, each evergreen phrase, the Ontario match/exclusion table and the before/after 2026-01-01
  boundary, reposted capture/span cases, layoff window edges, alive subtraction combinations).
- **Clone grouper (Requirement 15):** example groups (requisition vs content, ordering, empty-
  description exclusion) complementing Properties 8a/8b.
- **Scorer/report/describe:** example verdicts across all four bands; `boardReport` statistics
  (median odd/even, percentage thresholds, `isListed:false` exclusion, empty board); `describe`
  prose content (coverage statement always present, next-step sentence for haunted/likely-ghost,
  "no signals" sentence, citation de-duplication and ISO formatting).
- **Fixtures (Requirement 10):** a test asserting each fixture has its `sourceUrl`/`retrievedAt`
  sidecar, 10–20 postings, the required old and cloned postings, and no field longer than 2000
  chars.
- **Purity (Requirement 22):** the eslint config (an example-level check) fails any pure module
  that imports `node:fs`/`fs`/`node:http`/`node:https`/`node:net`, references global `fetch` or
  `process.env`, or calls `Date.now`/`performance.now`/`Math.random`. Property 1 additionally
  asserts inputs are left unmodified.

### Test data

Fixtures are trimmed real responses recorded once (read-only GET, Apparition User-Agent) from the
Airbnb Greenhouse board, the Palantir Lever board and the OpenAI Ashby board, stored under
`packages/core/test/fixtures/<provider>/` with a sidecar recording the source URL and UTC
retrieval time. Every test response shape is derived from a Fixture; no field name the recorded
response lacked is invented. Where a fixture field name or type disagrees with this design (e.g.
the Ashby `compensation` component names), the Fixture is authoritative and the normalizer and
Requirement 8.5 are reconciled to it.
