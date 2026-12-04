# Implementation Plan: census-mcp

## Overview

The plan builds the feature in TypeScript (strict, Node 24, ES modules), in the order the design
layers it:

1. `packages/census` pure modules (CSV, time, numbers, seeds, names, WARN matching, probes, board
   summaries, aggregation, contract, text, summary), each followed by its property tests.
2. The census I/O shell (`census-fs`, `response-cache`, `fetch-stack`, `run`, `cli`) and the
   `npm run census` script.
3. `apps/mcp` (`apparition-mcp`): context, errors, schemas, guards, pure formatters, the four
   tools, the `census://summary` resource, the stdio server, registration and docs.
4. The Kiro Power in `powers/apparition/`.
5. The optional Archive_Reader (Requirement 23), last.
6. Final verification: regenerate `census/data/`, check it with the unchanged
   `parseCensusSummary`, and confirm `git diff` shows nothing under `packages/core/` or `apps/web/`.

Hard rule for every task: **no file under `packages/core/` or `apps/web/` is created, edited or
deleted** (Requirement 24.5). Tests may import `apps/web/lib/census-schema.ts` and
`apps/web/lib/warn.ts` by relative path, read-only. Nothing is committed to git.

## Tasks

- [ ] 1. Scaffold the `packages/census` workspace
  - [x] 1.1 Create the `@apparition/census` package skeleton
    - `packages/census/package.json` (name `@apparition/census`, `type: module`, exports `"."` → `src/index.ts`, `"./io"` → `src/io/index.ts`; scripts `build` (esbuild bundle of `src/io/cli.ts` to `dist/cli.mjs`), `typecheck` (`tsc --noEmit`); dependency `@apparition/core`; devDependency `fast-check ^4.3.0`)
    - `packages/census/tsconfig.json` extending `../../tsconfig.base.json` with `strict: true`
    - `packages/census/vitest.config.ts` plus `test/setup.ts` that makes the global `fetch` throw, following `packages/core`'s setup
    - Stub `src/index.ts` and `src/io/index.ts` (empty exports)
    - Add `esbuild` as an explicit root devDependency in the root `package.json`
    - Extend the pure-module bans in `eslint.config.js` (no fs/net imports, no global `fetch`, no `process.env`, no `Date.now()`, `new Date()`, `Math.random()`) to `packages/census/src/pure/**` and `packages/census/src/archive/{cdx,html,history}.ts`
    - _Requirements: 24.1, 24.2, 24.4, 24.5_

  - [x] 1.2 Add trimmed real fixtures for the census tests
    - `packages/census/test/fixtures/raw/{greenhouse,lever,ashby}/` copied (not moved) from `packages/core/test/fixtures/` (airbnb, palantir, openai)
    - `test/fixtures/seeds.csv`: 12 rows with the real header, the quoted `"Volta Labs, Inc."` row, one duplicate differing only in token case, and one row per skip reason
    - `test/fixtures/warn_notices.json`: a 30-notice slice of `census/data/warn_notices.json`, including `city: null` records
    - _Requirements: 24.4, 1.1, 4.3_

  - [x] 1.3 Write shared generators in `packages/census/test/arbitraries.ts`
    - `arbPosting(provider)`, `arbBoard`, `arbCensusInput`, `arbNoticeSet`, `arbUntrustedText`, as described in the design's "Generators" section (bucket-edge ages, `isListed` variants, Ontario and US locations, evergreen and vacancy phrases, clone groups, suffix/case/punctuation name variants using `WEIGHTS.companySuffixes` only, plus labs/technologies near-misses)
    - Later property tests import from this file and add only file-local helpers, so this file is not edited by other tasks
    - _Requirements: 24.3_

- [ ] 2. Implement pure foundations: CSV, time, numbers, voice and retrieval
  - [x] 2.1 Implement `packages/census/src/pure/csv.ts`
    - `csvField` (formula guard for leading `= + - @`), `printCsv` (LF, trailing LF, quote iff `,` `"` CR LF, doubled quotes, `undefined` → empty), `parseCsv` (single-pass state machine, CRLF or LF, never throws, unterminated quote → `{ ok: false, line }`)
    - _Requirements: 1.1, 11.4, 11.5, 11.6, 11.7, 11.8_

  - [x] 2.2 Implement `src/pure/time.ts` and `src/pure/numbers.ts`
    - `DAY_MS`, strict `parseIsoTimestamp` (regex plus `Date.UTC` round trip, offset applied, no `Date.parse`), `parseIsoDate`, `isoUtc`, `utcDateString`
    - `percentage` (exact integer formula, `whole = 0` → `undefined`), `round1`, `median` over `Float64Array`
    - _Requirements: 1.6, 1.7, 4.1, 5.3, 7.8_

  - [x] 2.3 Implement `src/pure/voice.ts` and `src/pure/retrieval.ts`
    - `BANNED_TERMS` (stems and whole words from the glossary, written with escapes so the file holds no literal term) and `containsBannedTerm` with letter/digit boundaries
    - `withRetrievalTime(board, t)` returning a copy with board and posting `retrievedAt` set to `t`, never mutating input
    - _Requirements: 13.1, 15.9, 20.2_

  - [x] 2.4 Write property test: CSV round trip with the formula guard
    - **Property 8: CSV round trip with the formula guard**
    - File `packages/census/test/csv.props.test.ts`, test title starts with `Property 8:`, `numRuns ≥ 100`
    - **Validates: Requirements 1.1, 11.5, 11.6, 11.7**

  - [x]* 2.5 Write property test: unterminated quoted field
    - **Property 9: An unterminated quoted field is reported, never thrown**
    - File `packages/census/test/csv.props.test.ts`
    - **Validates: Requirements 11.8**

  - [x]* 2.6 Write property test: offset timestamps
    - **Property 7: Offset timestamps parse to the same UTC instant**
    - File `packages/census/test/seeds.props.test.ts`
    - **Validates: Requirements 1.6, 1.7, 5.3**

  - [x]* 2.7 Write unit tests for numbers, voice and retrieval
    - `numbers.test.ts` (half-away-from-zero rounding, empty median), `voice.test.ts` (stems, boundaries, case), `retrieval.test.ts` (every time set, input unchanged)
    - _Requirements: 7.8, 13.1, 15.9_

- [ ] 3. Implement seed parsing and company-name normalization
  - [x] 3.1 Implement `src/pure/seeds.ts`
    - `SEEDS_HEADER`, `parseSeeds` with the rule order provider → token → api_url (https, no userinfo/port, provider API host) → probed_at → duplicate (`provider\u0000lower(token)`, first wins); same `company` on different boards kept; `latestProbedAt`; `open_postings` kept as text only
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 1.11, 5.2_

  - [x] 3.2 Implement `src/pure/names.ts`
    - `CENSUS_SUFFIXES` (= `WEIGHTS.companySuffixes`, exactly; no technology/technologies/lab/labs), `GENERIC_NAMES`, `normalizeCompanyName` (NFKD, strip marks, lower-case, remove non `[\p{L}\p{N}\s-]`, split on `[\s-]+`, strip trailing suffixes while more than one word remains, join with one space), `isMatchableName`
    - _Requirements: 3.1, 3.2, 3.6, 3.7, 4.5, 4.7_

  - [x] 3.3 Write property test: name normalization is idempotent
    - **Property 1: Name normalization is idempotent**
    - File `packages/census/test/names.props.test.ts`
    - **Validates: Requirements 3.1, 3.2, 3.3**

  - [x] 3.4 Write property test: name normalization ignores ASCII case
    - **Property 2: Name normalization ignores ASCII case**
    - File `packages/census/test/names.props.test.ts`
    - **Validates: Requirements 3.4**

  - [x] 3.5 Write property test: name normalization ignores punctuation
    - **Property 3: Name normalization ignores punctuation**
    - File `packages/census/test/names.props.test.ts`
    - **Validates: Requirements 3.5**

  - [x]* 3.6 Write unit tests for `names.ts`
    - Requirement 3.6 examples ("Acme Corp, Inc." → `acme`, "ACME Technologies LLC" → `acme technologies`, "Acme Labs" → `acme labs`, "AT&T" → `att`, "Company" → `company`), non-string input, suffix-only name
    - Agreement with `normalizeEmployer(name, WEIGHTS.companySuffixes)` imported read-only by relative path from `apps/web/lib/warn.ts`, on a set of sample names (the 3.6 examples plus the seed-list `company` values)
    - _Requirements: 3.2, 3.6, 3.7_

  - [x]* 3.7 Write property test: seed row partition
    - **Property 6: Seed rows are partitioned by the validation rules**
    - File `packages/census/test/seeds.props.test.ts`
    - **Validates: Requirements 1.3, 1.4, 1.5, 1.6, 1.8, 1.9, 1.10**

  - [x]* 3.8 Write unit tests for `seeds.ts`
    - Fixture seeds give expected boards and skips; bad header; quoted `"Volta Labs, Inc."`; `latestProbedAt`
    - _Requirements: 1.1, 1.2, 1.8, 5.2_

- [ ] 4. Implement WARN conversion and layoff matching
  - [x] 4.1 Implement `src/pure/warn.ts`
    - `toLayoffNotices` (field mapping, guards, `meta.retrievedAt` fallback via `parseIsoTimestamp`, `dropped` count, `states`, `available: false` on bad shape), `buildNoticeIndex` (matchable keys only), `matchCompany` (exact normalized equality, both Matchable_Names, `MatchedNotice` with original and normalized names, sorted by `noticeDate` then `sourceUrl`), `inLayoffWindow` (inclusive 180-day window, non-finite → false)
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.7, 4.8, 4.9, 10.1, 19.3_

  - [x] 4.2 Write property test: layoff matching model
    - **Property 4: Layoff matching equals the exact-name model**
    - File `packages/census/test/matching.props.test.ts`
    - **Validates: Requirements 4.5, 4.6, 4.7, 4.8, 4.9**

  - [x]* 4.3 Write property test: WARN conversion
    - **Property 5: WARN conversion keeps only citable notices**
    - File `packages/census/test/matching.props.test.ts`
    - **Validates: Requirements 4.1, 4.2, 4.3, 4.4**

  - [x]* 4.4 Write unit tests for `warn.ts`
    - Fixture slice conversion, `city: null` → absent, `meta.retrievedAt` fallback, bad shape → `available: false`
    - _Requirements: 4.1, 4.3, 4.4_

- [x] 5. Checkpoint: pure foundations
  - Run `npm test`, `npm run test:props`, `npm run typecheck` and `npm run lint` from the repo root; all must pass. Ensure all tests pass, ask the user if questions arise.

- [ ] 6. Implement core probes and per-board summaries
  - [x] 6.1 Implement `src/pure/probes.ts`
    - `findSignal(id)` lookup by result id at module load (throws clearly if core changed), `calibrateEvergreen` (one synthetic posting per phrase, distinct texts required), `evergreenPhrasesOf`, `isOntarioPosting` (ontario Signal with empty vacancy phrase lists, locations pre-filter), `isOntarioMissingStatement`
    - Uses only `SIGNALS`, `WEIGHTS` and exported types from `@apparition/core`
    - _Requirements: 9.1, 9.3, 9.5, 5.8_

  - [x] 6.2 Implement `src/pure/board-summary.ts`
    - `postingAgeDays`, `summarizeBoard` (rebuild Counted_Postings with `isListed !== false`, assert verdict ids and order match, collect ages, band counts, clone groups by kind, Clone_Postings, evergreen phrase counts, Ontario counts, matched notices), `postingCsvRow` (10 fields as in the design)
    - _Requirements: 2.11, 5.1, 7.2, 7.7, 9.1, 9.4, 11.2, 11.3, 11.4_

  - [x]* 6.3 Write property test: Ontario counts follow core's signal
    - **Property 18: Ontario counts follow core's `ontario` Signal**
    - File `packages/census/test/core-agreement.props.test.ts`
    - **Validates: Requirements 9.3, 9.4, 9.5, 7.3**

  - [x]* 6.4 Write property test: evergreen phrase counts
    - **Property 19: Evergreen phrase counts match Verdict evidence**
    - File `packages/census/test/core-agreement.props.test.ts`
    - **Validates: Requirements 9.1, 9.2**

  - [x]* 6.5 Write unit tests for `probes.ts`
    - Calibration covers all 9 phrases; a Toronto posting is an Ontario_Posting; "London" alone is not; "Toronto, ON" with an existing-vacancy sentence counts as `withStatement`
    - _Requirements: 9.1, 9.3, 9.4_

  - [x]* 6.6 Write property test: census age statistics agree with `boardReport`
    - **Property 17: Census age statistics agree with `boardReport`**
    - File `packages/census/test/core-agreement.props.test.ts`
    - **Validates: Requirements 5.1, 2.11**

  - [x]* 6.7 Write property test: postings CSV row formats
    - **Property 21: Postings CSV rows have the stated formats**
    - File `packages/census/test/csv.props.test.ts`
    - **Validates: Requirements 11.2, 11.3, 11.4**

- [ ] 7. Implement aggregation, contract validation, text and summary building
  - [x] 7.1 Implement `src/pure/aggregate.ts`
    - `createAccumulator(now)` with `add` and `result`: sort boards by Provider_Order then token (code units), totals, `providers`, `byProvider` rows, six Age_Buckets, `longAges` (730/1,095/1,825), band counts, clone groups, top 15 evergreen phrases, Ontario block (zeroed before `inForceFrom`), `layoffsStillPosting` (in-window only); result independent of `add` order
    - _Requirements: 2.1, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 8.1, 8.2, 9.2, 9.4, 9.5, 10.1, 10.2_

  - [x] 7.2 Implement `src/pure/contract.ts`
    - `validateCensusContract` applying `parseCensusSummary`'s rules strictly (reports a problem wherever the web parser would drop a row), rejecting `null` anywhere
    - _Requirements: 6.1, 6.2, 6.7_

  - [x] 7.3 Write `content/census/text.json` and implement `src/pure/text.ts`
    - Templates for `sourceNote`, methodology paragraphs (Posting_Age, Percentages, buckets, clone groups, Ontario wording with "Applies to Ontario employers with 25+ employees." and `WEIGHTS.ontario.sourceUrl`, exact-name layoff matching over the WARN_States, coverage statement, absent-company sentence, evidence-not-intent, band names, corrections URL `https://github.com/SaltyTaro/apparition/issues`) and the DATA_LICENSE template (CC BY 4.0, "Apparition Ghost Census 2026", sources incl. warn-scraper by Big Local News, snapshot time, caveats)
    - `fill`, `renderSourceNote`, `renderMethodology`, `renderDataLicense`; only numbers, dates, state codes, provider names, fixed URLs and `WEIGHTS.coverageStatement` are filled in
    - _Requirements: 6.5, 9.6, 10.3, 12.2, 12.3, 12.4, 13.1, 13.2, 13.3, 13.4_

  - [x] 7.4 Implement `src/pure/summary.ts`
    - `buildSummary` (contract block then extra fields, in the Data Models key order, optional keys only when defined; `skippedSeeds`, `skippedBoards`, `skippedPostings`, WARN fields, `inputs`, `coverageStatement`, `methodology`), `buildCompaniesFile`, `serializeJson` (2-space JSON + LF, throws on `null`, non-finite numbers, `undefined` array elements)
    - _Requirements: 1.10, 4.4, 5.5, 5.7, 6.1, 6.2, 6.3, 6.4, 6.5, 11.1, 12.1, 12.2_

  - [x] 7.5 Export the pure API from `packages/census/src/index.ts`
    - Re-export every `src/pure/*` module's public functions and types
    - _Requirements: 15.4_

  - [x]* 7.6 Write property test: aggregation is order-independent
    - **Property 11: Aggregation does not depend on board processing order**
    - File `packages/census/test/determinism.props.test.ts`
    - **Validates: Requirements 2.1, 5.7, 11.1**

  - [x] 7.7 Write property test: every Percentage is in range
    - **Property 12: Every Percentage is between 0 and 100**
    - File `packages/census/test/summary.props.test.ts`
    - **Validates: Requirements 7.1, 7.2, 7.3, 7.8**

  - [x] 7.8 Write property test: histogram and long ages
    - **Property 13: Age histogram and long-age counts account for every Dated_Posting**
    - File `packages/census/test/summary.props.test.ts`
    - **Validates: Requirements 7.4, 7.6, 7.9**

  - [x] 7.9 Write property test: band counts
    - **Property 14: Band counts account for every Counted_Posting**
    - File `packages/census/test/summary.props.test.ts`
    - **Validates: Requirements 7.10, 7.5**

  - [x] 7.10 Write property test: per-provider sums
    - **Property 15: Per-provider numbers sum to the overall totals**
    - File `packages/census/test/summary.props.test.ts`
    - **Validates: Requirements 8.1, 8.2, 8.3**

  - [x]* 7.11 Write property test: generated summaries pass the real web parser
    - **Property 16: Generated summaries pass the real web parser without losing rows**
    - File `packages/census/test/contract.props.test.ts`; imports `parseCensusSummary` from `apps/web/lib/census-schema.ts` by relative path, read-only
    - **Validates: Requirements 5.5, 6.1, 6.2, 6.3, 6.4, 6.7, 6.9, 2.11**

  - [x]* 7.12 Write property test: `layoffsStillPosting`
    - **Property 20: `layoffsStillPosting` lists exactly the in-window matches**
    - File `packages/census/test/matching.props.test.ts`
    - **Validates: Requirements 10.1, 10.2, 19.3**

  - [x]* 7.13 Write property test: generated census text voice
    - **Property 22: Generated census text follows the voice and coverage rules**
    - File `packages/census/test/text.props.test.ts`
    - **Validates: Requirements 6.5, 13.1, 13.2, 13.4**

  - [x]* 7.14 Write `packages/census/test/purity.test.ts`
    - Scan `src/pure/**` and the archive parser files for `node:fs`, `fetch(`, `Date.now`, argument-less `new Date()`, `process.` and `Math.random`, following core's `purity-lint.test.ts`
    - _Requirements: 24.2_

- [x] 8. Checkpoint: census pure layer
  - Run `npm test`, `npm run test:props`, `npm run typecheck` and `npm run lint`; all must pass. Ensure all tests pass, ask the user if questions arise.

- [ ] 9. Implement the census I/O shell and `npm run census`
  - [x] 9.1 Implement `src/io/census-fs.ts`
    - `CensusFs` interface, `nodeCensusFs()` (atomic write via `.{basename}.tmp-{pid}` + rename, `openAppend` with `commit`/`abort`), `memoryCensusFs()` with `snapshot()`
    - _Requirements: 6.6, 6.8, 11.9_

  - [x] 9.2 Implement `src/io/response-cache.ts`
    - `fileResponseCache(dir, { now, ttlMs?, retrievals, offline? })` using the web app's `<sha256(href)>.json` `{ entry, storedAt, retrievedAt }` format, TTL miss unless offline, hit records `retrievedAt` in the Retrieval_Log, I/O errors never reject (memory fallback with one stderr warning); `createRetrievalLog`
    - _Requirements: 15.8, 15.9, 15.10, 15.11_

  - [x] 9.3 Implement `src/io/fetch-stack.ts`
    - `OfflineMissError`, `createFetchStack` layering allowlist (https, default port, no userinfo, no IP literal, exact host, optional `allowUrl`) → core `createPoliteFetch` → retrieval recording → `refuse` when offline
    - Export host lists for the pipeline (four API hosts) and MCP (plus `web.archive.org`)
    - _Requirements: 2.6, 2.9, 15.8, 15.11, 15.13, 23.10_

  - [x]* 9.4 Write property test: fetch allowlist
    - **Property 23: The fetch allowlist accepts only permitted URLs**
    - File `packages/census/test/fetch-stack.props.test.ts`
    - **Validates: Requirements 2.9, 15.13, 23.10**

  - [x]* 9.5 Write unit tests for `response-cache.ts`
    - TTL miss and hit, offline ignores TTL, `retrievedAt` recorded on hit, unwritable dir falls back to memory, format compatible with web cache files (temp directory)
    - _Requirements: 15.9, 15.10, 15.11_

  - [x] 9.6 Implement `src/io/run.ts`
    - `runCensus(options, deps)` following the design's steps 1–9: seeds read and validated before any write; Census_Now from `--now` or `latestProbedAt`; WARN read; calibration; per-board loop in sorted order holding one raw body at a time (meta override, malformed and `missing-raw` skips, fetch-on-missing with raw and `.meta.json` writes, `AdapterError` kinds recorded, `boardReport(board, { layoffs }, censusNow, WEIGHTS)` with no history, rows appended before next read, raw hashed); zero counted/dated abort; contract validation; atomic writes with the summary last
    - _Requirements: 1.2, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.10, 4.4, 4.10, 5.1, 5.2, 5.3, 5.4, 5.6, 5.8, 6.6, 6.7, 6.8, 11.9, 12.1, 12.5, 23.10_

  - [x] 9.7 Write property test: byte-identical outputs
    - **Property 10: Identical inputs give byte-identical outputs**
    - File `packages/census/test/determinism.props.test.ts`; two offline `runCensus` runs on fresh `memoryCensusFs` instances
    - **Validates: Requirements 1.11, 5.6, 2.7**

  - [x]* 9.8 Write `packages/census/test/run.test.ts`
    - The run-test list in the design: four outputs, sorted read order and append-before-next-read, no fetch when raw exists, meta override, malformed skip, fetch-on-missing writes, `--offline` builds no fetch stack, each fetch failure kind, zero-dated exit with untouched targets, forced validation failure, temp-and-rename, hashes and `coreVersion`, `WEIGHTS` unchanged, stderr report
    - _Requirements: 2.1, 2.2, 2.4, 2.5, 2.6, 2.7, 2.8, 5.8, 6.6, 6.7, 6.8, 11.9, 12.1, 14.2_

  - [x] 9.9 Implement `src/io/cli.ts`, I/O exports and the root `census` script
    - `parseArgs` (`--now`, `--offline`, `--root`) and `main` (Node deps, `.cache/` under root, `coreVersion` from `packages/core/package.json` read-only, stderr report of counts and paths, `process.exitCode = 1` on failure, no env secrets read or logged)
    - Fill `src/io/index.ts` re-exports
    - Root `package.json` script `"census": "npm run build --workspace @apparition/census && node --max-old-space-size=2048 packages/census/dist/cli.mjs"`
    - _Requirements: 14.1, 14.2, 14.3, 5.3, 5.4_

  - [x] 9.10 Write `packages/census/test/fixture-summary.test.ts`
    - Run the fixture pipeline in memory, import the unchanged `parseCensusSummary` from `apps/web/lib/census-schema.ts`, assert a defined result with no dropped company row
    - Assert the methodology holds the Ontario sentence and source URL, the WARN states, the corrections URL and the absent-company sentence; the license holds the CC BY 4.0 attribution line and sources
    - _Requirements: 6.9, 9.6, 10.3, 12.2, 12.3, 12.4, 13.3_

  - [x]* 9.11 Write a repository smoke test
    - `packages/census/test/repo.test.ts`: `.gitignore` lists `census/raw/` and `.cache/`; root `package.json` has the `census` script
    - _Requirements: 12.5, 14.1_

- [x] 10. Checkpoint: census pipeline
  - Run `npm test`, `npm run test:props`, `npm run typecheck` and `npm run lint`; all must pass. Ensure all tests pass, ask the user if questions arise.

- [ ] 11. Scaffold `apps/mcp` and its pure building blocks
  - [x] 11.1 Create the `apparition-mcp` package skeleton
    - `apps/mcp/package.json` (name `apparition-mcp`, `type: module`, `bin` → `dist/server.mjs`, deps `@modelcontextprotocol/sdk ^1.32.0`, `@apparition/core`, `@apparition/census`; devDeps `ajv`, `fast-check`; `build` = esbuild bundle with `createRequire` banner; `typecheck`)
    - `apps/mcp/tsconfig.json` (strict), `vitest.config.ts` and `test/setup.ts` making global `fetch` throw
    - Add `no-console` (allowing `console.error`) for `apps/mcp/src/**` in `eslint.config.js`
    - _Requirements: 15.1, 15.3, 24.1, 24.4_

  - [x] 11.2 Implement messages, Source_Spans and errors
    - `content/mcp/messages.json` (all Friendly_Error and explanation sentences from the design, voice-checked)
    - `src/format/span.ts` (`span` with `⟦ ⟧`, inner delimiters replaced, `stripSpans`)
    - `src/errors.ts` (`friendlyError(kind, …)` → `isError: true` ToolResult with `{ error: { kind, message, expected? } }`; `adapterErrorResult` mapping every `AdapterErrorKind` and `OfflineMissError` cause)
    - _Requirements: 15.6, 15.7, 15.11, 15.15, 20.1_

  - [x] 11.3 Implement `src/schemas.ts` and `src/guards.ts`
    - JSON input and output schemas per tool (output `oneOf` success/error shapes from Data Models)
    - Guards: `check_posting` `{ url (1–2,048), includeHistory? }`; `company_report` exactly one form with board rule; `census_lookup` and `layoff_notices` `{ company (1–200 after trim) }`; no extra keys
    - _Requirements: 15.2, 15.6, 16.1, 17.1, 17.2, 18.1, 19.1_

  - [x] 11.4 Implement `src/context.ts` and `src/data.ts`, and document env vars
    - `readEnv` (`APPARITION_DATA_DIR`, `APPARITION_CACHE_DIR`, `APPARITION_CACHE_TTL_HOURS` with fallback to 6 and a warning, `APPARITION_OFFLINE`), `createContext` with one fetch stack per process, stderr logger, clock, optional `history` dependency (unset until task 16)
    - `DataStore` loading seeds, `companies.json` (guarded), summary text and WARN notices + index lazily, re-read on `mtimeMs` change
    - Add the four variables with comments to the root `.env.example`
    - _Requirements: 15.8, 15.10, 15.11, 15.12, 15.13, 15.14_

  - [x] 11.5 Implement the pure formatters in `src/format/`
    - `format/common.ts` (band label map, evidence/notice/citation builders with ISO `Z` times, "Source: ⟦url⟧, retrieved …" lines, "open for N days", next-step sentence for Haunted and Likely ghost, coverage statement)
    - `format/check-posting.ts`, `format/company-report.ts` (including exported `topPostings` sort: score desc, `firstPublishedAt` asc with unknown last, id), `format/census-lookup.ts`, `format/layoff-notices.ts`; each `(data, now) → { text, structuredContent }`, every Source_Span wrapped
    - _Requirements: 16.5, 16.7, 16.8, 17.7, 17.8, 17.9, 18.2, 18.3, 19.2, 19.3, 19.4, 19.5, 19.6, 20.1, 20.2, 20.3, 20.4, 20.5_

  - [x] 11.6 Write MCP test generators in `apps/mcp/test/arbitraries.ts`
    - Formatter inputs built from core `score` on generated postings, adversarial source strings (banned terms, `⟦ ⟧`, newlines), notice sets, invalid argument values
    - _Requirements: 21.4_

  - [x]* 11.7 Write `apps/mcp/test/errors.test.ts`
    - Every `AdapterErrorKind` maps to its sentence; `OfflineMissError` cause maps to `offline-miss`
    - _Requirements: 15.11, 15.15_

  - [x] 11.8 Write property test: tool text voice and spans
    - **Property 27: Tool text follows the voice rule and delimits source data**
    - File `apps/mcp/test/voice.props.test.ts`
    - **Validates: Requirements 20.1, 20.2, 20.3, 21.4**

  - [~]* 11.9 Write property test: sources and UTC times
    - **Property 28: Every fact in tool output carries a source and a UTC time**
    - File `apps/mcp/test/citations.props.test.ts`
    - **Validates: Requirements 16.7, 16.8, 17.7, 17.8, 20.4, 20.5**

  - [~]* 11.10 Write property test: output schemas
    - **Property 29: Structured content conforms to the declared output schema**
    - File `apps/mcp/test/schemas.props.test.ts` (Ajv strict mode)
    - **Validates: Requirements 15.2, 15.5**

  - [~]* 11.11 Write property test: top 10 postings order
    - **Property 31: `company_report` returns the 10 most ghost-like postings in order**
    - File `apps/mcp/test/company-report.props.test.ts`
    - **Validates: Requirements 17.8**

- [ ] 12. Implement the MCP tools, resource and server
  - [x] 12.1 Implement `src/tools/check-posting.ts`
    - Guard → `parsePostingUrl` (`unsupported-board`, `need-board-link`, no fetch) → clock once → `fetchBoard` (AdapterError mapping) → retrieval-time correction → find posting (`posting-not-listed` with board source span) → company name from seeds or `board.companyName` → `matchCompany` → optional history via `ctx.history` (status `not-requested` / `unavailable` until task 16) → `score` on the counted board → `describeVerdict` → formatter; `notListed` when `isListed === false`
    - _Requirements: 15.14, 15.15, 16.1, 16.2, 16.3, 16.4, 16.5, 16.6, 16.7, 16.8, 16.9_

  - [x] 12.2 Implement `src/tools/company-report.ts`
    - Seed match (normalized company or token), else `candidateBoardTokens` ≤ 3 per provider keeping 2xx boards, `no-board-found` error, ≤ 3 boards in Provider_Order, `boardReport` per board, in-window notices, `topPostings`, `resolution`
    - _Requirements: 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 17.7, 17.8, 17.9_

  - [x] 12.3 Implement `src/tools/census-lookup.ts`
    - Match `companies.json` rows by normalized name or board; `found: false` explanation; `census-unavailable` with `npm run census`
    - _Requirements: 18.1, 18.2, 18.3, 18.4_

  - [x] 12.4 Implement `src/tools/layoff-notices.ts`
    - Matchable check, `matchCompany`, newest first, ≤ 50, `total`, `inWindow`, `states`, no-match and missing-WARN explanations
    - _Requirements: 19.1, 19.2, 19.3, 19.4, 19.5, 19.6_

  - [x] 12.5 Implement `src/resources/census-summary.ts` and `src/server.ts`
    - Resource read returns raw text as `application/json` when it is an object with `edition: "2026"`, else `McpError` with the census-unavailable message
    - `createServer(ctx)` on the low-level `Server` named `apparition-mcp` (version from package.json), ListTools with schemas, CallTool dispatch with guard-first handling and `try/catch` (log stack to stderr, `internal` Friendly_Error, keep serving), ListResources/ReadResource; `main()` connects `StdioServerTransport`; all logs on stderr
    - _Requirements: 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 18.5, 18.6_

  - [~]* 12.6 Write property test: invalid arguments
    - **Property 30: Invalid arguments give a Friendly_Error and no network request**
    - File `apps/mcp/test/arguments.props.test.ts`
    - **Validates: Requirements 15.6, 16.1, 16.2, 16.3, 17.1, 17.2, 18.1, 19.1**

  - [~]* 12.7 Write property test: `layoff_notices` results
    - **Property 32: `layoff_notices` results are complete, newest first and bounded**
    - File `apps/mcp/test/layoff-notices.props.test.ts`
    - **Validates: Requirements 19.2, 19.3, 19.4, 19.6**

  - [~]* 12.8 Write `apps/mcp/test/tools.test.ts`
    - Clock read once; `notListed`; `posting-not-listed`; `company_report` seed → token guess → `no-board-found` with limits and `resolution`; `census_lookup` found / not found / unavailable; resource valid and invalid; `layoff_notices` no-match coverage text; a throwing handler gives a Friendly_Error and the next call succeeds
    - _Requirements: 15.7, 15.14, 16.5, 16.6, 17.3, 17.4, 17.5, 17.6, 17.9, 18.2, 18.3, 18.4, 18.5, 18.6, 19.5_

- [ ] 13. Register, document and integration-test the MCP server
  - [-] 13.1 Add `.kiro/settings/mcp.json` and `apps/mcp/README.md`
    - `{ "mcpServers": { "apparition": { "command": "node", "args": ["apps/mcp/dist/server.mjs"] } } }`, no secrets
    - README: build command, launch command, the four env variables, each tool and the resource with an example call, coverage limits
    - _Requirements: 21.1, 21.2, 15.12_
  - Note: `apps/mcp/README.md` is written. `.kiro/settings/mcp.json` could not be created because a workspace permission rule blocks writes to that path; add it by hand with `{ "mcpServers": { "apparition": { "command": "node", "args": ["apps/mcp/dist/server.mjs"] } } }`.

  - [x] 13.2 Write the stdio integration test
    - `apps/mcp/test/fixtures/cache/` (recorded responses stored under URL hashes with `retrievedAt`), `test/fixtures/data/` (seeds, companies, summary, WARN slice), `test/no-network.mjs`, a `globalSetup` that builds `dist/server.mjs`
    - `apps/mcp/test/stdio.test.ts`: spawn with `StdioClientTransport`, `APPARITION_OFFLINE=1`, temp cache dir; list tools and resources; call all four tools and read `census://summary`; stdout is JSON-RPC only; no network attempt reported on stderr; an offline cache miss gives `offline-miss`
    - _Requirements: 15.1, 15.2, 15.3, 15.11, 21.3, 24.4_

  - [~]* 13.3 Write `apps/mcp/test/config.test.ts`
    - `.kiro/settings/mcp.json` launches `node apps/mcp/dist/server.mjs` with no secret env; `.env.example` lists the four variables
    - _Requirements: 15.12, 21.1_

- [x] 14. Checkpoint: MCP server
  - Run `npm test`, `npm run test:props`, `npm run typecheck` and `npm run lint`; all must pass. Ensure all tests pass, ask the user if questions arise.

- [ ] 15. Create the Apparition Kiro Power
  - [x] 15.1 Write the files in `powers/apparition/`
    - `plugin.json` (name, version `0.1.0`, description, author, keywords incl. "ghost job", "job posting", "is this job real", "hiring")
    - `mcp.json` launching `apparition-mcp`
    - `steering/apparition.md` (call tools first, "{Band} · {score}", cite URL and UTC time, voice terms, a fenced "words to avoid" block as the only place banned words appear, coverage statement, next-step question)
    - `README.md` (install `kiro-cli powers install ./powers/apparition`, build and link step, env vars, four example prompts)
    - _Requirements: 22.1, 22.2, 22.3, 22.4, 22.5_

  - [~]* 15.2 Write `apps/mcp/test/power.test.ts`
    - Required fields and keywords, `mcp.json` command, required steering and README text, no Banned_Term outside the steering's words-to-avoid block
    - _Requirements: 22.1, 22.2, 22.3, 22.4, 22.5_

- [ ] 16. Implement the Archive_Reader (optional, lowest priority; skip the whole task if time is short)
  - Skipped (time box for the hackathon submission): the Archive_Reader was not built; `check_posting` reports `history.status: "unavailable"` for `includeHistory: true`.
  - [~] 16.1 Implement the pure archive parsers and add fixtures
    - `src/archive/cdx.ts` (`boardPageUrls`, `buildCdxUrl`, `parseCdx` total, `selectMonthlyCaptures`), `src/archive/html.ts` (`extractPostings` via hrefs through `parsePostingUrl` plus Ashby `__appData` scan, id format filter, `try/catch` → `[]`), `src/archive/history.ts` (`buildBoardHistory`, `historyForPosting` with `continuousListing` rule)
    - Recorded CDX JSON and capture HTML for one board per provider under `packages/census/test/fixtures/archive/`
    - _Requirements: 23.1, 23.2, 23.3, 23.4, 23.5, 23.6, 23.7, 23.8_

  - [~] 16.2 Write property test: archive parsers are total
    - **Property 24: Archive parsers are total and return only well-formed ids**
    - File `packages/census/test/archive.props.test.ts` (required by Requirement 24.3 once the reader exists)
    - **Validates: Requirements 23.3, 23.4, 23.5**

  - [~]* 16.3 Write property test: monthly capture selection
    - **Property 25: Monthly capture selection**
    - File `packages/census/test/archive.props.test.ts`
    - **Validates: Requirements 23.1, 23.2**

  - [~]* 16.4 Write property test: `continuousListing`
    - **Property 26: `continuousListing` only for unbroken sightings**
    - File `packages/census/test/archive.props.test.ts`
    - **Validates: Requirements 23.6, 23.7, 23.8**

  - [~] 16.5 Implement `src/archive/fetch-history.ts` and export the archive API
    - `fetchBoardHistory(provider, board, { fetch, now })`: CDX query per Board_Page_URL through the injected Polite_Fetch, capture fetch via `id_` URLs, evidence URL and Retrieval_Log time, CDX failure → empty history with `available: false`, failed capture skipped
    - Add archive parser exports to `src/index.ts`; `fetchBoardHistory` exported from `src/io/index.ts`, never imported by `run.ts`
    - _Requirements: 23.1, 23.6, 23.9, 23.10_

  - [~] 16.6 Wire archive history into `check_posting`
    - Set `ctx.history` in `apps/mcp/src/context.ts` to `fetchBoardHistory` over the MCP fetch stack; in `tools/check-posting.ts`, with `includeHistory: true`, pass `historyForPosting(...)` as `external.history`, or score without it and report `history.status: "unavailable"` with the explanatory sentence
    - _Requirements: 16.9, 23.9_

  - [~]* 16.7 Write archive unit tests
    - `packages/census/test/archive.test.ts` (fixture ids and titles, exact CDX URLs for 12 months with status 200, CDX failure → empty history); extend `apps/mcp/test/tools.test.ts` for `includeHistory` included and unavailable
    - _Requirements: 16.9, 23.1, 23.3, 23.9_

- [x] 17. Final verification
  - [x] 17.1 Regenerate the dataset and test the committed summary with the real web parser
    - Run `npm run census` from the repo root (reads `census/raw/`, fetches only missing boards politely) to write `census/data/census-summary.json`, `companies.json`, `postings.csv` and `DATA_LICENSE.md`
    - Add `packages/census/test/committed-summary.test.ts`: read `census/data/census-summary.json`, run the unchanged `parseCensusSummary` from `apps/web/lib/census-schema.ts`, assert a defined result, no `log` call, and `companyRows.length === companies`
    - _Requirements: 6.1, 6.9, 12.5, 14.1_

  - [x] 17.2 Confirm nothing changed under `packages/core/` or `apps/web/`
    - `git diff --stat HEAD -- packages/core apps/web` and `git status --porcelain -- packages/core apps/web` must both print nothing; if either does, revert those changes (do not commit)
    - _Requirements: 24.5_

- [x] 18. Final checkpoint
  - Run `npm test`, `npm run test:props`, `npm run typecheck` and `npm run lint`; all must pass. Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP.
- Some test sub-tasks are deliberately **not** optional because a requirement makes the test itself a deliverable: Properties 1, 2, 3, 4, 8, 10, 12, 13, 14, 15 and 24 (Requirement 24.3), Property 27 (Requirement 21.4), the fixture `parseCensusSummary` test 9.10 (Requirement 6.9), and the stdio integration test 13.2 (Requirement 21.3).
- Task 16 (Archive_Reader) is optional as a whole (Requirement 23). If it is skipped, `check_posting` reports `history.status: "unavailable"` for `includeHistory: true`.
- Every property test lives in the `*.props.test.ts` file named by its design property, uses `numRuns ≥ 100`, has a title starting `Property N:`, and carries the comment `// Feature: census-mcp, Property N: <title>`.
- Tests that share a file are placed in different waves in the dependency graph so they never edit the same file at once.
- No task edits `packages/core/` or `apps/web/`. Tests import from them read-only. Nothing is committed.
- Each task references specific requirement clauses for traceability; checkpoints run the four root commands.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3", "2.1", "2.2", "2.3", "3.2"] },
    { "id": 2, "tasks": ["2.4", "2.6", "2.7", "3.1", "3.3", "3.6", "4.1"] },
    { "id": 3, "tasks": ["2.5", "3.4", "3.7", "3.8", "4.2", "4.4"] },
    { "id": 4, "tasks": ["3.5", "4.3"] },
    { "id": 5, "tasks": ["5"] },
    { "id": 6, "tasks": ["6.1", "7.2"] },
    { "id": 7, "tasks": ["6.2", "6.3", "6.5"] },
    { "id": 8, "tasks": ["6.4", "6.7", "7.1"] },
    { "id": 9, "tasks": ["6.6", "7.3"] },
    { "id": 10, "tasks": ["7.4", "7.13"] },
    { "id": 11, "tasks": ["7.5", "7.6", "7.7", "7.11", "7.12", "7.14"] },
    { "id": 12, "tasks": ["7.8"] },
    { "id": 13, "tasks": ["7.9"] },
    { "id": 14, "tasks": ["7.10"] },
    { "id": 15, "tasks": ["8"] },
    { "id": 16, "tasks": ["9.1", "9.2"] },
    { "id": 17, "tasks": ["9.3", "9.5"] },
    { "id": 18, "tasks": ["9.4", "9.6"] },
    { "id": 19, "tasks": ["9.7", "9.8", "9.9"] },
    { "id": 20, "tasks": ["9.10", "9.11"] },
    { "id": 21, "tasks": ["10"] },
    { "id": 22, "tasks": ["11.1"] },
    { "id": 23, "tasks": ["11.2", "11.3", "11.4"] },
    { "id": 24, "tasks": ["11.5", "11.6", "11.7"] },
    { "id": 25, "tasks": ["11.8", "11.9", "11.10", "11.11", "12.1", "12.2", "12.3", "12.4"] },
    { "id": 26, "tasks": ["12.5", "12.6", "12.7"] },
    { "id": 27, "tasks": ["12.8", "13.1"] },
    { "id": 28, "tasks": ["13.2", "13.3"] },
    { "id": 29, "tasks": ["14"] },
    { "id": 30, "tasks": ["15.1", "16.1"] },
    { "id": 31, "tasks": ["15.2", "16.2", "16.5"] },
    { "id": 32, "tasks": ["16.3", "16.6"] },
    { "id": 33, "tasks": ["16.4", "16.7"] },
    { "id": 34, "tasks": ["17.1"] },
    { "id": 35, "tasks": ["17.2"] },
    { "id": 36, "tasks": ["18"] }
  ]
}
```
