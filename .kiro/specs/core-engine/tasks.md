# Implementation Plan: core-engine

## Overview

This plan builds `packages/core` in TypeScript (strict, Node 24, ES modules), following
`design.md`. Work starts with the npm workspace and toolchain. Next come the shared types,
the Weights_Config and the text helpers. The URL parser, token generator, recorded fixtures,
normalizers, Polite_Fetch and the Adapter follow. After them come the eight signals, the Scorer,
the Board_Reporter and the Describer. The public `src/index.ts` is written last.

Each correctness property in `design.md` has its own fast-check sub-task in a `*.props.test.ts`
file under `packages/core/test/`. Each test title names the property number and title (for
example `Property 4: Bounds`), runs at least 100 cases, and carries the comment
`// Feature: core-engine, Property {n}: {property text}`. When two sub-properties share one file
(6a/6b, 8a/8b, 9a/9b), their tasks are placed in different waves so they never edit the file at
the same time.

Tasks within a wave can run in parallel, and each wave depends only on earlier waves (see the
Task Dependency Graph). Tasks never edit the same file in the same wave.

## Tasks

- [ ] 1. Set up the npm workspace and toolchain
  - [ ] 1.1 Create the root workspace configuration
    - Root `package.json`: `"private": true`, `"type": "module"`, `"workspaces": ["packages/*", "apps/*"]`, `engines.node` `>=24`
    - Root scripts: `test` (every vitest test, once, `vitest --run`), `test:props` (only files ending `.props.test.ts`, once), `typecheck` (`tsc --noEmit` across every workspace), `lint` (eslint across every workspace)
    - Root devDependencies: `typescript`, `vitest`, `eslint`, `typescript-eslint`, `@types/node`
    - `tsconfig.base.json` with `strict: true`, `module`/`moduleResolution` `NodeNext`, `target` ES2023 or later
    - `.env.example` (documents that core needs no secrets); confirm `.gitignore` covers `node_modules/`, `.env`, `.cache/` and does not ignore `.kiro/`
    - Generate and commit `package-lock.json` with npm. Do not add `pnpm-lock.yaml` or `yarn.lock`
    - _Requirements: 1.1, 1.2, 1.4, 1.5, 1.6, 1.7, 1.10_

  - [ ] 1.2 Create the `packages/core` package skeleton
    - `packages/core/package.json`: ES module, `name` `@apparition/core`, devDependencies `vitest` and `fast-check`, `test` and `typecheck` scripts
    - `packages/core/tsconfig.json` extending `tsconfig.base.json` with `strict: true`, covering `src/` and `test/`
    - `packages/core/vitest.config.ts` registering `test/setup.ts` as a setup file
    - `packages/core/test/setup.ts`: replace the global `fetch` with a stub that fails the current test when called
    - Empty `src/index.ts` placeholder so typecheck has an entry
    - _Requirements: 1.3, 1.8, 10.8_

  - [ ] 1.3 Configure eslint with the purity rules
    - Root `eslint.config.js` (flat config) with `typescript-eslint` strict rules across all workspaces
    - Require an explanatory comment for every `any` (`@typescript-eslint/no-explicit-any` plus a documented disable pattern)
    - For Pure_Module files (`src/text.ts`, `src/parse-url.ts`, `src/tokens.ts`, `src/weights.ts`, `src/adapters/shared.ts`, `src/adapters/greenhouse.ts`, `src/adapters/lever.ts`, `src/adapters/ashby.ts`, `src/signals/**`, `src/score.ts`, `src/report.ts`, `src/describe.ts`): error on imports of `node:fs`, `fs`, `node:http`, `node:https`, `node:net`; on references to global `fetch` or `process.env`; on calls to `Date.now`, argument-less `new Date()`, `performance.now`, `Math.random`
    - _Requirements: 1.7, 1.9, 22.1, 22.3_

  - [ ]* 1.4 Write a unit test for the purity lint rules
    - `packages/core/test/purity-lint.test.ts`: run the ESLint Node API on in-memory snippets placed at a Pure_Module path and assert each banned import/call reports an error, and that `src/adapters/index.ts` and `src/polite-fetch.ts` are exempt
    - _Requirements: 22.3_

- [ ] 2. Checkpoint: toolchain runs
  - Run `npm test`, `npm run test:props`, `npm run typecheck` and `npm run lint` from the repo root; all must exit 0 (an empty props run is allowed at this point).
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 3. Shared types, Weights_Config and text helpers
  - [ ] 3.1 Define the shared types in `src/types.ts`
    - `Provider`, `PostingRef` (`board?`), `PayRange`, `Posting`, `Board`, `EvidenceItem`, `SignalResult`, `HistoryCapture`, `HistorySummary`, `LayoffNotice`, `ExternalData`, `Band`, `Verdict`, `CloneGroup`, `BoardReport`, `AdapterErrorKind`, the `Signal` function type, and the `AdapterError` class (`name` `"AdapterError"`, `kind`, `provider?`, `board?`, `url?`, `status?`)
    - Every unknown value is an optional property; all times are Epoch_Ms; TSDoc on every exported type
    - _Requirements: 2.1, 2.2, 2.3, 4.15_

  - [ ] 3.2 Implement the Weights_Config in `src/weights.ts`
    - `WeightsConfig` interface and the deeply frozen `WEIGHTS` constant with TSDoc stating meaning and unit on every field
    - Integer point values and thresholds for age, refreshed, clones, evergreen, ontario, reposted, layoffs, alive
    - Exact phrase lists: evergreen phrases (Req 16.2 order), Affirmative_Vacancy_Phrases, Negative_Vacancy_Phrases, Canonical_Vacancy_Sentence, company suffixes (Req 11.3), Ontario markers, non-Ontario markers, US state/territory codes, Ontario source URL and its retrieval time, `inForceFrom` = 2026-01-01T00:00:00Z, Coverage_Statement, Next_Step_Sentence
    - _Requirements: 11.3, 12.1, 12.2, 16.2, 17.1, 17.3, 17.6, 20.7_

  - [ ] 3.3 Implement text helpers in `src/text.ts`
    - `decodeEntities` (named and numeric), `stripHtml`, `collapseWhitespace` (case-preserving), `normalizeText` (Normalized_Text), `phraseMatch`/`phraseMatches` (whitespace-run-tolerant, case-insensitive, letter/digit boundary check), `toUtcDate` (`YYYY-MM-DD`)
    - Pure, total, never throws
    - _Requirements: 6.5, 7.3, 8.6, 12.10, 16.1, 16.3_

  - [ ]* 3.4 Write unit tests for the text helpers
    - `test/text.test.ts`: entity decoding, tag stripping, whitespace collapse, phrase boundaries ("data pipeline" vs "talent pipeline", "US" not matching inside "USB"), multi-space phrase matches, UTC_Date formatting
    - _Requirements: 16.1, 17.1_

  - [ ]* 3.5 Write unit tests for the Weights_Config
    - `test/weights.test.ts`: deep freeze at every level, every point value is an integer, phrase lists match the requirements exactly, and the Canonical_Vacancy_Sentence has an affirmative match, no evergreen or negative match, and starts with a word that appears in no evergreen or negative phrase
    - _Requirements: 12.1, 12.2, 16.2, 20.7_

  - [ ] 3.6 Create shared fast-check generators in `test/arbitraries.ts`
    - `arbitraryPosting`, `arbitraryBoard` (optional large size up to 5,000, kept rare), `arbitraryExternal`, `arbitraryNow`, `arbitraryVerdict` (seeded with banned words and non-finite numbers), `arbitraryPostingRef`, `boardSegment` (Board_Segment_Rule, excluding `.` and `..`), `lowerUuid`, `offsetDateTime`
    - Each emits present and absent optionals, empty strings, `NaN`/`±Infinity`, future and past dates, invalid pay ranges; provide "biased" variants that trigger signals (old dates, injected evergreen phrases, clone-heavy boards, populated external data)
    - _Requirements: 26.1, 26.3_

- [ ] 4. Posting URL parsing and formatting
  - [ ] 4.1 Implement `parsePostingUrl` and `formatPostingUrl` in `src/parse-url.ts`
    - Follow the design algorithm: type and length guard, trim, WHATWG `URL` in try/catch, scheme/credential/port checks, case-insensitive host match, raw (non-decoded) path segments, one optional trailing slash, Greenhouse/Lever/Ashby path patterns, `gh_jid` on non-Supported_Hosts only, preserved board case, lower-cased UUIDs
    - `formatPostingUrl` returns canonical URLs or `null` for an absent/invalid board or invalid id
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 3.11, 3.12_

  - [ ]* 4.2 Write unit tests for URL parsing and formatting
    - `test/parse-url.test.ts`: each host and path form, `/apply` and `/application`, `gh_jid` with and without other params, upper-case hosts, `%` in segments, ports, credentials, non-http schemes, >2048 chars, non-string inputs, formatter `null` cases
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.11, 3.12_

  - [ ]* 4.3 Write property test for format/parse round-trip
    - `test/url-parsing.props.test.ts`, title `Property 9a: URL parsing (format/parse round-trip)`
    - Generate a provider, a `boardSegment` and a provider-valid id; assert `parsePostingUrl(formatPostingUrl(ref))` deep-equals `ref`
    - **Property 9a: URL parsing, format/parse round-trip**
    - **Validates: Requirements 3.13, 3.11, 3.12**

  - [ ]* 4.4 Write property test for parser totality
    - Same file `test/url-parsing.props.test.ts`, title `Property 9b: URL parsing (parser totality)`
    - `fc.oneof` of unicode/control-char strings, long strings, valid URLs and `fc.anything()`; assert no throw and result is `null` or a PostingRef with a valid `provider` and string `id`
    - **Property 9b: URL parsing, parser totality**
    - **Validates: Requirements 3.14, 3.9, 3.10**

- [ ] 5. Candidate board tokens
  - [ ] 5.1 Implement `candidateBoardTokens` in `src/tokens.ts`
    - NFKD, combining-mark removal, lower-case, ASCII filter, split on space/hyphen runs, repeated suffix stripping from the Weights_Config list while a word remains, the four ordered candidates with duplicates removed, regex and 100-char filter, `[]` for non-strings and wordless names
    - _Requirements: 11.1, 11.2, 11.4, 11.5, 11.6, 11.7_

  - [ ]* 5.2 Write unit tests for the token generator
    - `test/tokens.test.ts`: "Acme Corp, Inc." → stripped variants, accented names, hyphenated names, a name that is only a suffix ("Company"), non-Latin-only names, non-string input, max 4 candidates
    - _Requirements: 11.1, 11.2, 11.4, 11.5, 11.6_

- [ ] 6. Recorded fixtures and normalizers
  - [ ] 6.1 Record and trim the provider fixtures
    - Make one read-only GET to each endpoint with `User-Agent: Apparition/0.1 (+https://github.com/SaltyTaro/apparition)`, at most one request per host, keeping raw responses only under the gitignored `.cache/`:
      - `https://boards-api.greenhouse.io/v1/boards/airbnb/jobs?content=true`
      - `https://api.lever.co/v0/postings/palantir?mode=json`
      - `https://api.ashbyhq.com/posting-api/job-board/openai?includeCompensation=true`
    - Trim each to about 15 postings (10 to 20), keeping every field name and value type; keep at least 2 postings first published more than 365 days before recording where present, and at least 3 postings sharing one Greenhouse `internal_job_id` where present; cut every string longer than 2000 chars to at most 2000
    - Write `test/fixtures/greenhouse/airbnb.json`, `test/fixtures/lever/palantir.json`, `test/fixtures/ashby/openai.json`, each with a `*.meta.json` sidecar holding `sourceUrl` and the UTC `retrievedAt`
    - If the recorded Ashby `compensation` field names differ from Requirement 8.5, note the actual names in the sidecar and report the difference to the user (the Fixture is authoritative)
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7_

  - [ ]* 6.2 Write a fixture conformance test
    - `test/fixtures.test.ts`: each fixture has its sidecar with an `https` `sourceUrl` and an ISO `retrievedAt`, 10 to 20 postings, the old and cloned postings required by 10.3/10.4 (when present), and no string field longer than 2000 chars
    - _Requirements: 10.2, 10.3, 10.4, 10.5, 10.6_

  - [ ] 6.3 Implement shared normalizer helpers in `src/adapters/shared.ts`
    - `parseOffsetDateTime` (strict Offset_DateTime grammar, valid calendar check, offset applied, fractional seconds truncated to ms, no-offset strings → `undefined`), `validEpochMs` (rejects 0, negative, non-integer, non-finite), `coerceId`, `isRecord`, `dedupeNonEmpty`, and the skip-and-count loop shared by all three normalizers
    - _Requirements: 2.4, 6.1, 6.3, 8.1, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7_

  - [ ] 6.4 Implement the Greenhouse Normalizer in `src/adapters/greenhouse.ts`
    - `normalizeGreenhouse(body, board, sourceUrl, retrievedAt)`: dates from `first_published`/`updated_at`, `requisitionId` from `internal_job_id`, double entity decode around tag strip for `content`, `locations` from `location.name`, `companyName` from first non-empty `company_name`, `url` from `absolute_url`, `payRange`/`isListed` left unknown
    - _Requirements: 2.5, 2.6, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7_

  - [ ] 6.5 Implement the Lever Normalizer in `src/adapters/lever.ts`
    - `normalizeLever(body, board, sourceUrl, retrievedAt)`: `firstPublishedAt` from positive integer `createdAt`, `title` from `text`, `url` from `hostedUrl`, description from `descriptionPlain` + HTML-stripped `lists` text + `additionalPlain`, locations from `categories.allLocations` then `categories.location`, valid `salaryRange` → `payRange`; `updatedAt`, `requisitionId`, `isListed`, `companyName` unknown
    - _Requirements: 2.5, 2.6, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7_

  - [ ] 6.6 Implement the Ashby Normalizer in `src/adapters/ashby.ts`
    - `normalizeAshby(body, board, sourceUrl, retrievedAt)`: `firstPublishedAt` from `publishedAt`, boolean `isListed`, `location` + `secondaryLocations[].location` deduped, first `Salary` summary component → `payRange` (field names per the Fixture), `descriptionText` from `descriptionPlain`, `url` from `jobUrl`; `updatedAt`, `requisitionId` unknown
    - _Requirements: 2.5, 2.6, 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7_

  - [ ]* 6.7 Write unit tests for the three normalizers
    - `test/greenhouse.test.ts`, `test/lever.test.ts`, `test/ashby.test.ts`: drive each with its Fixture and assert specific postings (dates, requisition ids, locations, pay ranges, `isListed`); add hand-trimmed edge records derived from the Fixture shape (offset with no `Z`, date with no offset, numeric `id`, missing `content`, non-object record, wrong-typed fields) and assert `skippedCount` and Unknown_Values; assert the input body is not mutated
    - _Requirements: 2.4, 6.1–6.8, 7.1–7.6, 8.1–8.6, 9.2, 9.3, 9.4, 9.5, 9.7, 22.2_

  - [ ]* 6.8 Write property test for date normalization
    - `test/date-normalization.props.test.ts`, title `Property 5: Date normalization`
    - Generate `epochMs` in [1970-01-01T00:00:01Z, 2100-01-01T00:00:00Z] and `offsetMinutes` in [−840, 840]; build a Greenhouse body with an offset ISO string (three fractional digits), a Lever body with `createdAt = epochMs`, an Ashby body with a `Z` ISO string; assert all three `firstPublishedAt` equal `epochMs`
    - **Property 5: Date normalization**
    - **Validates: Requirements 9.8, 6.1, 7.1, 8.1, 2.3**

- [ ] 7. Polite fetch wrapper
  - [ ] 7.1 Implement `createPoliteFetch` in `src/polite-fetch.ts`
    - `ResponseCache`, `ResponseCacheEntry`, `PoliteFetchDeps` interfaces; per-lower-cased-host limiter spacing request starts ≥ 1000 ms using injected `now`/`sleep` (retries count); forced Apparition_User_Agent; cache-first GET (no network, no wait on hit); store 2xx GET responses; retry 429/5xx up to twice with `Retry-After` (seconds or HTTP date) or `1000 × 2^(n−1)`, capped at 60000 ms; return the third response; propagate `fetch` rejections without retry
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8_

  - [ ]* 7.2 Write unit tests for Polite_Fetch
    - `test/polite-fetch.test.ts` with fake `fetch`, clock and `sleep`: same-host spacing, different hosts not delayed, host case-folding, UA override, cache hit skips network and wait, 2xx stored and non-2xx not stored, `Retry-After` seconds and date, exponential backoff and the 60000 ms cap, stop after the third attempt, rejection passthrough
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8_

- [ ] 8. Adapter
  - [ ] 8.1 Implement `fetchBoard` in `src/adapters/index.ts`
    - Validate `provider` and `board` (Board_Segment_Rule) before any `fetch`; build the provider URL; one GET with the Apparition_User_Agent via `deps.fetch`; Lever 404 → one EU retry; map statuses to `not-found`/`rate-limited`/`server-error`/`http-error` with `status` and `url`; JSON parse and top-level shape check → `malformed`; `fetch`/body-read rejection → `network`; read `deps.now()` after the response and call the provider Normalizer with the final URL; reject only with `AdapterError`; at most 2 `fetch` calls
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10, 4.11, 4.12, 4.13, 4.14, 4.15_

  - [ ]* 8.2 Write unit tests for the Adapter
    - `test/adapter.test.ts` with a fake `fetch` returning Fixtures and crafted statuses: request URL per provider, UA header, Lever EU fallback, every status→kind mapping, malformed JSON and wrong shapes, network rejection, body-read rejection, no `fetch` on invalid provider/board, the two-call bound, `retrievedAt` from `deps.now()` after the response
    - _Requirements: 4.1–4.15_

- [ ] 9. Checkpoint: I/O layer and normalizers
  - Run `npm test`, `npm run test:props`, `npm run typecheck` and `npm run lint` from the repo root; all must exit 0.
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 10. Signals
  - [ ] 10.1 Implement vacancy statement detection in `src/signals/vacancy.ts`
    - Find affirmative and negative phrase spans in title and description; an affirmative span inside a negative span is not affirmative; export `hasVacancyStatement` and `hasAffirmativeVacancyStatement`
    - _Requirements: 17.4, 20.2, 20.7_

  - [ ] 10.2 Implement the `age` Signal in `src/signals/age.ts`
    - Posting_Age with future dates as 0; the piecewise rule with half-up rounding; one "open for N days" evidence item with the Posting's source; Unknown_Value, non-finite `now` and invalid source → 0 points, no evidence
    - _Requirements: 12.3, 12.4, 12.5, 12.6, 12.7, 12.8, 12.10, 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7_

  - [ ] 10.3 Implement the `refreshed` Signal in `src/signals/refreshed.ts`
    - `now − updatedAt` in [0, 7] Days and Posting_Age > 60 → 10 points; one evidence item with both dates as UTC_Dates; future/unknown `updatedAt` → 0
    - _Requirements: 12.5, 12.6, 12.8, 12.10, 14.1, 14.2, 14.3, 14.4_

  - [ ] 10.4 Implement `groupClones` and the `clones` Signal in `src/signals/clones.ts`
    - Dedupe by `id` (first occurrence), requisition groups and content groups (non-empty normalized description), `key` format, Code_Unit_Order sorting of ids and groups
    - Clone count with the scored Posting substituted or appended; 3–9 → 10, ≥10 → 15; one evidence item with count and kind (requisition on tie) and the Board's source
    - _Requirements: 12.5, 12.8, 12.10, 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8_

  - [ ] 10.5 Implement the `evergreen` Signal in `src/signals/evergreen.ts`
    - Phrase_Match of each evergreen phrase in title then description; 15 points capped; one evidence item per matched phrase in config order with the ±60-char `quote` window
    - _Requirements: 12.5, 12.8, 12.10, 16.1, 16.3, 16.4, 16.5_

  - [ ] 10.6 Implement the `ontario` Signal in `src/signals/ontario.ts`
    - Ontario_Location matching with the London rule and the non-Ontario marker/US-state exclusions; active only when `now ≥ inForceFrom`; requires non-empty description and no Vacancy_Statement; the two exact evidence items (missing-disclosure text with searched phrases and the location `quote`, then the 25+ employees note with the Ontario source); no illegal/unlawful/violates/violation/non-compliant wording
    - _Requirements: 12.5, 12.6, 12.8, 12.10, 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 17.7, 17.8, 17.9_

  - [ ] 10.7 Implement the `reposted` Signal in `src/signals/reposted.ts`
    - Ignore captures/spans without a Valid_Source, with non-finite times or `to < from`; ≥2 distinct `postingId`s with the Posting's non-empty normalized title, or a span ≥ 183 Days → 15 points (capped); capture evidence ordered by `capturedAt`, `archiveUrl`, `postingId`, then the span evidence item
    - _Requirements: 12.5, 12.8, 12.10, 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 18.7_

  - [ ] 10.8 Implement the `layoffs` Signal in `src/signals/layoffs.ts`
    - Valid notices dated in [now − 180 Days, now] → 10 points; one evidence item per notice ordered by `noticeDate` then `sourceUrl`; exact text template with optional affected count; `employer` in `quote`
    - _Requirements: 12.5, 12.6, 12.8, 12.10, 19.1, 19.2, 19.3, 19.4, 19.5_

  - [ ] 10.9 Implement the `alive` Signal in `src/signals/alive.ts`
    - −10 for Posting_Age < 14 Days (skipped when unknown), −10 once for an Affirmative_Vacancy_Statement, −5 for a valid Pay_Range; one evidence item per applied subtraction in criterion order
    - _Requirements: 12.5, 12.6, 12.8, 12.10, 20.1, 20.2, 20.3, 20.4, 20.5, 20.6_

  - [ ]* 10.10 Write unit tests for each Signal
    - `test/signals/<name>.test.ts` (one per signal plus `vacancy.test.ts`): age at 29/30/180/181/364/365 days with half rounding and future dates; refreshed window edges and future `updatedAt`; clone counts 2/3/9/10 and tie kind; each evergreen phrase and "data pipeline" not matching; the Ontario match/exclusion table (Toronto, London ON, London UK, Ontario CA, Hamilton NZ, Waterloo, IA) and the 2026-01-01 boundary; reposted capture/span cases; layoff window edges; alive combinations; unknown inputs and non-https sources → 0 points and no evidence
    - _Requirements: 12.5, 12.6, 12.7, 12.8, 13.1–13.7, 14.1–14.4, 15.5–15.8, 16.1–16.5, 17.1–17.9, 18.1–18.7, 19.1–19.5, 20.1–20.6_

  - [ ]* 10.11 Write property test for clone grouping confluence
    - `test/clone-grouping.props.test.ts`, title `Property 8a: Clone grouping (confluence)`
    - Generate postings with pairwise distinct ids (small title/description/requisition pools so groups form) and a shuffled copy; assert deep-equal `groupClones` output
    - **Property 8a: Clone grouping, confluence**
    - **Validates: Requirements 15.9, 15.1, 15.2, 15.3, 15.4**

  - [ ]* 10.12 Write property test for clone grouping idempotence
    - Same file `test/clone-grouping.props.test.ts`, title `Property 8b: Clone grouping (idempotence)`
    - Generate posting arrays that may repeat ids; rebuild from the first occurrence of each id referenced in the first output; assert deep-equal groups
    - **Property 8b: Clone grouping, idempotence**
    - **Validates: Requirements 15.10, 15.1, 15.2, 15.3, 15.4**

- [ ] 11. Scorer
  - [ ] 11.1 Implement the signal registry and the Scorer
    - `src/signals/index.ts`: `SIGNALS` in Signal_Order (`age, refreshed, clones, evergreen, ontario, reposted, layoffs, alive`)
    - `src/score.ts`: evaluate every Signal, `rawScore` as the sum, clamp to [0, 100], band thresholds, `computedAt = now`, `ref` from the Posting, default `WEIGHTS`; never throws, never mutates inputs
    - _Requirements: 21.1, 21.2, 21.3, 21.4, 21.5, 21.6, 21.7, 22.1, 22.2_

  - [ ]* 11.2 Write unit tests for the Scorer
    - `test/score.test.ts`: example Verdicts in each of the four bands, band edges 24/25/49/50/74/75, negative `rawScore` clamped to 0, `rawScore` above 100 clamped, eight signals always present in order, default config used
    - _Requirements: 21.1, 21.2, 21.3, 21.4, 21.5, 21.6_

  - [ ]* 11.3 Write property test for determinism
    - `test/determinism.props.test.ts`, title `Property 1: Determinism`
    - Score full-range arbitrary inputs, deep-clone, score again; assert deep-equal Verdicts with identical signal and evidence order, and inputs unmodified
    - **Property 1: Determinism**
    - **Validates: Requirements 23.1, 21.1, 22.1, 22.2**

  - [ ]* 11.4 Write property test for age monotonicity
    - `test/age-monotonicity.props.test.ts`, title `Property 2: Age monotonicity`
    - Generate finite `now`, finite `firstPublishedAt` and finite `earlier ≤ firstPublishedAt`; assert `score(earlier) >= score(later)` with all else equal
    - **Property 2: Age monotonicity**
    - **Validates: Requirements 23.2, 13.1, 13.2, 13.3, 13.4, 13.6, 14.1, 20.1**

  - [ ]* 11.5 Write property test for accounting
    - `test/accounting.props.test.ts`, title `Property 3: Accounting`
    - Use the biased generators; assert `rawScore === sum(points)` and every nonzero signal has ≥1 evidence item, each with an `https:` `sourceUrl` and a finite `retrievedAt`
    - **Property 3: Accounting**
    - **Validates: Requirements 23.3, 12.8, 21.2**

  - [ ]* 11.6 Write property test for bounds
    - `test/bounds.props.test.ts`, title `Property 4: Bounds`
    - Adversarial inputs (empty strings, `undefined`, `NaN`, `±Infinity`, far-future/past dates, invalid pay ranges, rare boards up to 5,000 postings); assert integer `score` in [0, 100] and a matching `band`
    - **Property 4: Bounds**
    - **Validates: Requirements 23.4, 21.3, 21.4, 21.7**

  - [ ]* 11.7 Write property test for adding a pay range
    - `test/signs-of-life.props.test.ts`, title `Property 6a: Signs of life never hurt (pay range)`
    - Generate a posting without a valid `payRange` and a valid Pay_Range; assert `score(after) <= score(before)`
    - **Property 6a: Signs of life never hurt, adding a pay range**
    - **Validates: Requirements 23.5, 20.3**

  - [ ]* 11.8 Write property test for adding an existing-vacancy statement
    - Same file `test/signs-of-life.props.test.ts`, title `Property 6b: Signs of life never hurt (existing-vacancy statement)`
    - Generate a board where no other-id posting shares the scored posting's normalized title; append a space and the Canonical_Vacancy_Sentence (or set it when the description is empty), board otherwise unchanged; assert `score(after) <= score(before)`
    - **Property 6b: Signs of life never hurt, adding an existing-vacancy statement**
    - **Validates: Requirements 23.6, 20.2, 20.7, 17.4**

- [ ] 12. Checkpoint: scoring
  - Run `npm test`, `npm run test:props`, `npm run typecheck` and `npm run lint` from the repo root; all must exit 0.
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 13. Board report and verdict description
  - [ ] 13.1 Implement `boardReport` in `src/report.ts`
    - Filter Counted_Postings (`isListed !== false`); age stats over finite, non-future ages with finite `now`; median (odd/even), unrounded percentages over 90 and 365 Days, Unknown_Values when `ageKnownCount` is 0; `cloneGroups` from `groupClones`; verdicts scored against the filtered Board; `bandCounts` with all four keys
    - _Requirements: 24.1, 24.2, 24.3, 24.4, 24.5, 24.6, 24.7, 24.8, 24.9, 24.10_

  - [ ]* 13.2 Write unit tests for the Board_Reporter
    - `test/report.test.ts`: odd and even medians, strict >90/>365 thresholds, `isListed: false` exclusion, all-unknown dates, empty board, non-finite `now`, band counts summing to `postingCount`, verdict clone counts matching the filtered board
    - _Requirements: 24.1–24.9_

  - [ ] 13.3 Implement `describeVerdict` in `src/describe.ts`
    - Opening sentence with score and band display name; one template sentence per nonzero signal in order (generic points-only template for unknown ids); Coverage_Statement always; Next_Step_Sentence for `haunted`/`likely-ghost`; "No signals were found in the available records." when all zero; citations per distinct Valid_Source URL in first-seen order with ISO `Z` times; no titles, quotes, locations, board tokens, company names or URLs in prose; safe handling of non-finite numbers and unknown bands; never throws
    - _Requirements: 25.1, 25.2, 25.3, 25.4, 25.5, 25.6, 25.7, 25.8, 25.10_

  - [ ]* 13.4 Write unit tests for the Describer
    - `test/describe.test.ts`: prose for each band, coverage statement always present, next-step sentence only for haunted/likely-ghost, no-signals sentence, generic template, citation de-duplication and ISO formatting, invalid sources excluded from citations, a "Fraud Analyst" quote kept out of prose
    - _Requirements: 25.1–25.8_

  - [ ]* 13.5 Write property test for voice
    - `test/voice.props.test.ts`, title `Property 7: Voice`
    - Use `arbitraryVerdict` seeded with banned words in `text`, `quote`, `label` and `id` and with non-finite numbers; assert no throw and that `prose.join(" ")` matches no Banned_Terms pattern (prefix words, whole-word `liar`/`lying`/`lie`/`lies`, "too good to be true")
    - **Property 7: Voice**
    - **Validates: Requirements 25.9, 25.7, 25.8, 12.10**

- [ ] 14. Public API wiring
  - [ ] 14.1 Write the public exports in `src/index.ts`
    - Re-export every type from `types.ts`, `AdapterError`, `WEIGHTS` and `WeightsConfig`, `parsePostingUrl`, `formatPostingUrl`, `candidateBoardTokens`, `createPoliteFetch` and its interfaces, `fetchBoard`, `normalizeGreenhouse`, `normalizeLever`, `normalizeAshby`, `groupClones`, `SIGNALS`, `score`, `boardReport`, `describeVerdict`
    - _Requirements: 2.1, 12.1_

  - [ ]* 14.2 Write an export smoke test
    - `test/index.test.ts`: import from `../src/index.js`, assert every listed export is defined, and run one end-to-end example (Fixture → normalizer → `score` → `describeVerdict`) with an injected `now`
    - _Requirements: 2.1, 21.1, 25.1_

- [ ] 15. Final checkpoint
  - Run `npm test`, `npm run test:props`, `npm run typecheck` and `npm run lint` from the repo root; all must exit 0, and every `*.props.test.ts` file runs at least 100 cases per property.
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP. The property tests are
  the ones the brief and `tech.md` expect, so skip them only deliberately.
- `src/adapters/shared.ts` (task 6.3) is a small addition to the design's module layout. It holds
  the Offset_DateTime parser and record helpers that all three normalizers share, and it counts
  as a Pure_Module for the lint rule.
- Task 6.1 is the only task that touches the network. It makes one read-only GET per endpoint
  with the Apparition User-Agent. No test touches the network (`test/setup.ts` fails any global
  `fetch` call).
- Each property test names its property number in its title and maps 1:1 to the Correctness
  Properties in `design.md`. Sub-properties 6a/6b, 8a/8b and 9a/9b share a file, so they sit in
  separate waves.
- Signal unit tests (10.10) are one task writing one file per signal under `test/signals/`.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3"] },
    { "id": 2, "tasks": ["1.4"] },
    { "id": 3, "tasks": ["2"] },
    { "id": 4, "tasks": ["3.1", "3.2", "3.3", "6.1"] },
    { "id": 5, "tasks": ["3.4", "3.5", "3.6", "4.1", "5.1", "6.2", "6.3", "7.1"] },
    { "id": 6, "tasks": ["4.2", "4.3", "5.2", "6.4", "6.5", "6.6", "7.2"] },
    { "id": 7, "tasks": ["4.4", "6.7", "6.8", "8.1"] },
    { "id": 8, "tasks": ["8.2"] },
    { "id": 9, "tasks": ["9"] },
    { "id": 10, "tasks": ["10.1", "10.2", "10.3", "10.4", "10.5", "10.7", "10.8"] },
    { "id": 11, "tasks": ["10.6", "10.9", "10.11"] },
    { "id": 12, "tasks": ["10.10", "10.12"] },
    { "id": 13, "tasks": ["11.1"] },
    { "id": 14, "tasks": ["11.2", "11.3", "11.4", "11.5", "11.6", "11.7"] },
    { "id": 15, "tasks": ["11.8"] },
    { "id": 16, "tasks": ["12"] },
    { "id": 17, "tasks": ["13.1", "13.3"] },
    { "id": 18, "tasks": ["13.2", "13.4", "13.5"] },
    { "id": 19, "tasks": ["14.1"] },
    { "id": 20, "tasks": ["14.2"] },
    { "id": 21, "tasks": ["15"] }
  ]
}
```
