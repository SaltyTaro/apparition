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

- [x] 1. Set up the npm workspace and toolchain
  - [x] 1.1 Create the root workspace configuration
    - Root `package.json`: `"private": true`, `"type": "module"`, `"workspaces": ["packages/*", "apps/*"]`, `engines.node` `>=24`
    - Root scripts: `test` (every vitest test, once, `vitest --run`), `test:props` (only files ending `.props.test.ts`, once), `typecheck` (`tsc --noEmit` across every workspace), `lint` (eslint across every workspace)
    - Root devDependencies: `typescript`, `vitest`, `eslint`, `typescript-eslint`, `@types/node`
    - `tsconfig.base.json` with `strict: true`, `module`/`moduleResolution` `NodeNext`, `target` ES2023 or later
    - `.env.example` (documents that core needs no secrets); confirm `.gitignore` covers `node_modules/`, `.env`, `.cache/` and does not ignore `.kiro/`
    - Generate and commit `package-lock.json` with npm. Do not add `pnpm-lock.yaml` or `yarn.lock`
    - _Requirements: 1.1, 1.2, 1.4, 1.5, 1.6, 1.7, 1.10_
    - Note: added a root `vitest.config.ts` with `test.projects: ["packages/*", "apps/*"]` so per-package vitest configs (and core's `test/setup.ts`) apply, and so `scripts/hooks/hooks.test.mjs` (a `node:test` file) is not picked up by vitest. Until task 1.2 creates `packages/core`, `npm test` fails with "No projects were found"; it passes once any workspace exists.
    - Note: `test:props` is `vitest --run --passWithNoTests .props.test.ts` (vitest file filter); `typecheck` is `npm run typecheck --workspaces --if-present`, so each workspace must define its own `typecheck` script (`tsc --noEmit`). Verified with a throwaway core package (since removed): both exit nonzero on a failing test or type error. With zero workspaces, `typecheck` also exits 1 (npm finds no workspaces); this clears once task 1.2 lands.
    - Note: `lint` is `eslint .` from the root and needs the root `eslint.config.js` from task 1.3; it errors until then.
    - Note: pinned to the current stable majors that install cleanly together: TypeScript ^5.9, vitest ^3.2, eslint ^9, typescript-eslint ^8, @types/node ^24. `tsconfig.base.json` also sets `verbatimModuleSyntax`, `isolatedModules`, `noImplicitOverride`, `skipLibCheck`, `types: ["node"]`, target/lib ES2023.

  - [x] 1.2 Create the `packages/core` package skeleton
    - `packages/core/package.json`: ES module, `name` `@apparition/core`, devDependencies `vitest` and `fast-check`, `test` and `typecheck` scripts
    - `packages/core/tsconfig.json` extending `tsconfig.base.json` with `strict: true`, covering `src/` and `test/`
    - `packages/core/vitest.config.ts` registering `test/setup.ts` as a setup file
    - `packages/core/test/setup.ts`: replace the global `fetch` with a stub that fails the current test when called
    - Empty `src/index.ts` placeholder so typecheck has an entry
    - _Requirements: 1.3, 1.8, 10.8_
    - Note: core scripts are `test` (`vitest --run`), `test:props` (`vitest --run --passWithNoTests .props.test.ts`, used by the props-on-change hook) and `typecheck` (`tsc --noEmit`). devDependencies: `vitest` ^3.2 (matches root), `fast-check` ^4.3. `exports` points `.` at `./src/index.ts` (no build step yet).
    - Note: `tsconfig.json` sets `noEmit` and includes `src/**/*.ts`, `test/**/*.ts` and `vitest.config.ts`. `vitest.config.ts` names the project `core`, uses the node environment and includes `test/**/*.test.ts` (which also covers `*.props.test.ts`).
    - Note: the `test/setup.ts` stub throws on any global `fetch` call and also records it under `Symbol.for("apparition.core.unexpectedFetchCalls")`; an `afterEach` fails the test if any call was recorded, so a test still fails when the code under test catches the thrown error. The stub is reinstalled in `beforeEach` in case a test replaced the global. `test/setup.test.ts` checks the stub. Verified with a throwaway test that swallows the error: it fails.

  - [x] 1.3 Configure eslint with the purity rules
    - Root `eslint.config.js` (flat config) with `typescript-eslint` strict rules across all workspaces
    - Require an explanatory comment for every `any` (`@typescript-eslint/no-explicit-any` plus a documented disable pattern)
    - For Pure_Module files (`src/text.ts`, `src/parse-url.ts`, `src/tokens.ts`, `src/weights.ts`, `src/adapters/shared.ts`, `src/adapters/greenhouse.ts`, `src/adapters/lever.ts`, `src/adapters/ashby.ts`, `src/signals/**`, `src/score.ts`, `src/report.ts`, `src/describe.ts`): error on imports of `node:fs`, `fs`, `node:http`, `node:https`, `node:net`; on references to global `fetch` or `process.env`; on calls to `Date.now`, argument-less `new Date()`, `performance.now`, `Math.random`
    - _Requirements: 1.7, 1.9, 22.1, 22.3_
    - Note: uses `tseslint.configs.strict` (not type-checked), so lint needs no tsconfig project wiring and works while packages are created. No new dependencies: `@eslint/js` and `globals` were not added (that would touch `package-lock.json` while task 1.2 runs). The `.js`/`.mjs`/`.cjs` files get a small hand-written Node globals list plus `no-undef`.
    - Note: the `any` pattern is `// eslint-disable-next-line @typescript-eslint/no-explicit-any -- <reason>`. A local inline rule, `apparition/any-needs-reason`, errors when a `no-explicit-any` disable has no ` -- reason`. `reportUnusedDisableDirectives` is `"error"`.
    - Note: the purity bans go a little past the list in the task. They also cover `fs/*` and `node:fs/promises`-style subpaths, dynamic `import()` and `require()` of the banned modules, `Date()` called without `new`, `globalThis.fetch`, `globalThis.process` and `const { env } = process`. `typeof fetch` in type positions and an injected parameter named `fetch` are allowed. Ignored paths: `node_modules`, `dist`, `build`, `.next`, `coverage`, `next-env.d.ts`, `.cache/`, `census/raw/`.

  - [x]* 1.4 Write a unit test for the purity lint rules
    - `packages/core/test/purity-lint.test.ts`: run the ESLint Node API on in-memory snippets placed at a Pure_Module path and assert each banned import/call reports an error, and that `src/adapters/index.ts` and `src/polite-fetch.ts` are exempt
    - _Requirements: 22.3_
    - Note: eslint resolves from the root `node_modules` (hoisted), so no devDependency was added to `packages/core` and `package-lock.json` is unchanged. The test builds one `ESLint({ cwd: repoRoot })` and calls `lintText` with `filePath` = `packages/core/src/score.ts` (a Pure_Module path; the file need not exist). Each banned snippet must give exactly one severity-2 message from the expected rule (`no-restricted-imports`, `no-restricted-globals`, `no-restricted-properties` or `no-restricted-syntax`). A clean snippet (injected `fetch` parameter typed via `typeof fetch`, `new Date(ms)`) must give no messages. For the exempt paths, every banned snippet must give no message from those four rules.

- [x] 2. Checkpoint: toolchain runs
  - Run `npm test`, `npm run test:props`, `npm run typecheck` and `npm run lint` from the repo root; all must exit 0 (an empty props run is allowed at this point).
  - Ensure all tests pass, ask the user if questions arise.

- [x] 3. Shared types, Weights_Config and text helpers
  - [x] 3.1 Define the shared types in `src/types.ts`
    - `Provider`, `PostingRef` (`board?`), `PayRange`, `Posting`, `Board`, `EvidenceItem`, `SignalResult`, `HistoryCapture`, `HistorySummary`, `LayoffNotice`, `ExternalData`, `Band`, `Verdict`, `CloneGroup`, `BoardReport`, `AdapterErrorKind`, the `Signal` function type, and the `AdapterError` class (`name` `"AdapterError"`, `kind`, `provider?`, `board?`, `url?`, `status?`)
    - Every unknown value is an optional property; all times are Epoch_Ms; TSDoc on every exported type
    - _Requirements: 2.1, 2.2, 2.3, 4.15_
    - Note: the design gives no `AdapterError` constructor, so it is `new AdapterError(kind, message, details?)` where `details` is the exported `AdapterErrorDetails` (`provider?`, `board?`, `url?`, `status?`, `cause?`). `cause` is passed to `Error`'s `{ cause }`. The optional fields are `declare readonly` and assigned only when defined, so an unknown field is absent rather than an own `undefined` property. `name` is `override readonly name = "AdapterError"`; all fields are read-only.
    - Note: `HistorySummary.continuousListing` stays an inline object type, as in the design (no separate exported name). Field shapes otherwise match the design's data model exactly (mutable arrays, `Record<Band, number>` for `bandCounts`). `Signal` imports `WeightsConfig` with `import type` from `./weights.js`, so typecheck fails with TS2307 until task 3.2 adds `src/weights.ts`.

  - [x] 3.2 Implement the Weights_Config in `src/weights.ts`
    - `WeightsConfig` interface and the deeply frozen `WEIGHTS` constant with TSDoc stating meaning and unit on every field
    - Integer point values and thresholds for age, refreshed, clones, evergreen, ontario, reposted, layoffs, alive
    - Exact phrase lists: evergreen phrases (Req 16.2 order), Affirmative_Vacancy_Phrases, Negative_Vacancy_Phrases, Canonical_Vacancy_Sentence, company suffixes (Req 11.3), Ontario markers, non-Ontario markers, US state/territory codes, Ontario source URL and its retrieval time, `inForceFrom` = 2026-01-01T00:00:00Z, Coverage_Statement, Next_Step_Sentence
    - _Requirements: 11.3, 12.1, 12.2, 16.2, 17.1, 17.3, 17.6, 20.7_
    - Note: the shape follows design.md's `WeightsConfig`, with every field `readonly` and every list `readonly string[]`, split into per-signal interfaces (`AgeWeights` … `AliveWeights`) so each field carries its own TSDoc. `WEIGHTS` is typed `WeightsConfig` (which is already `Readonly`) and deep-frozen at runtime by a local recursive `deepFreeze`.
    - Note: `alive.freshPoints`/`vacancyPoints`/`payPoints` are stored as negative integers (−10, −10, −5), so a Signal adds config points directly. `age.midPoints` is 35 and `age.maxPoints` 40, matching the Req 13 formulas; the ramp's `35` and `5 = maxPoints − midPoints` come from these.
    - Note: `ontario.sourceRetrievedAt` is `Date.UTC(2026, 11, 3, 19, 3, 0)` (2026-12-03T19:03:00Z). Neither the steering nor the spec recorded a retrieval time, so the Ontario page was fetched once (read-only) during this task, and its text was checked: it confirms the 1 Jan 2026 start date, the existing-vacancy statement and the 25-employee threshold.
    - Note: `usStateCodes` holds the 50 states, DC and the 5 inhabited territories (AS, GU, MP, PR, VI): 56 codes. "ON" is not among them. Ontario markers keep the Req 17.1 order and casing (matching is case-insensitive); there is no bare "London" marker, which gives Req 17.2.

  - [x] 3.3 Implement text helpers in `src/text.ts`
    - `decodeEntities` (named and numeric), `stripHtml`, `collapseWhitespace` (case-preserving), `normalizeText` (Normalized_Text), `phraseMatch`/`phraseMatches` (whitespace-run-tolerant, case-insensitive, letter/digit boundary check), `toUtcDate` (`YYYY-MM-DD`)
    - Pure, total, never throws
    - _Requirements: 6.5, 7.3, 8.6, 12.10, 16.1, 16.3_
    - Note: every helper returns `""` / `null` / `[]` for non-string input; `toUtcDate` returns `""` for a non-finite number or one outside the Date range, and uses ISO expanded years (`+275760-…`) outside 0000–9999. text.ts imports nothing.
    - Note: `decodeEntities` is a single pass (`&amp;lt;` → `&lt;`), needs the trailing `;`, uses a fixed table (XML five, all Latin-1, common typographic entities; unknown names kept as written), maps numeric 0x80–0x9F through Windows-1252 and NUL/surrogates/>U+10FFFF to U+FFFD, as browsers do.
    - Note: `stripHtml` is a linear hand-written scanner (no backtracking regex). Block-level tags (`p`, `li`, `br`, `div`, headings, table cells, …) become one space so `<p>talent</p><p>pipeline</p>` cannot merge into one word; inline tags become nothing. Comments, `<!…>`, `<?…>` and the content of `script`/`style`/`template`/`noscript` are removed; a `<` that doesn't start a complete tag is kept.
    - Note: whitespace means the JS `\s` set (includes U+00A0 from `&nbsp;`). `phraseMatch` returns `{ index, length }` (a superset of the design's `{ index }`; `length` is needed because a whitespace run in the haystack can make the match longer than the phrase). `phraseMatches` returns all non-overlapping matches left to right. The phrase is whitespace-collapsed; an empty phrase never matches. The boundary check treats `\p{L}`, `\p{M}` (combining marks, so `cafe` doesn't match decomposed `café`) and `\p{Nd}` as letters/digits.

  - [x]* 3.4 Write unit tests for the text helpers
    - `test/text.test.ts`: entity decoding, tag stripping, whitespace collapse, phrase boundaries ("data pipeline" vs "talent pipeline", "US" not matching inside "USB"), multi-space phrase matches, UTC_Date formatting
    - _Requirements: 16.1, 17.1_
    - Note: 27 example tests. Phrase tests assert exact `{ index, length }` values, including a whitespace run in the haystack (`length` 19 for a 15-character phrase), the Req 17.1 markers "London, ON", "Ontario" and "U.S." (with "." escaped, so "USxS" doesn't match), and decomposed "café" (combining mark blocks a "cafe" match). No bug was found, so text.ts is unchanged.

  - [x]* 3.5 Write unit tests for the Weights_Config
    - `test/weights.test.ts`: deep freeze at every level, every point value is an integer, phrase lists match the requirements exactly, and the Canonical_Vacancy_Sentence has an affirmative match, no evergreen or negative match, and starts with a word that appears in no evergreen or negative phrase
    - _Requirements: 12.1, 12.2, 16.2, 20.7_
    - Note: expected lists and numbers are copied from requirements.md (Req 11.3, 13–20, 16.2, 17.1/17.3/17.4/17.6, 25.4/25.5 and the glossary), not from weights.ts; no mismatch was found, so weights.ts is unchanged. Req 12.2 is checked strictly: every number reachable from `WEIGHTS` (points, thresholds, times) must be a safe integer, plus the exact Req 13–20 values (alive points stored as −10/−10/−5). The requirements give no exact US code list or Ontario retrieval time, so those get shape checks only (distinct `^[A-Z]{2}$`, no "ON"; a positive integer). Req 20.7 also gets an example check: the sentence appended after every leading part of each evergreen/negative phrase completes no match.

  - [x] 3.6 Create shared fast-check generators in `test/arbitraries.ts`
    - `arbitraryPosting`, `arbitraryBoard` (optional large size up to 5,000, kept rare), `arbitraryExternal`, `arbitraryNow`, `arbitraryVerdict` (seeded with banned words and non-finite numbers), `arbitraryPostingRef`, `boardSegment` (Board_Segment_Rule, excluding `.` and `..`), `lowerUuid`, `offsetDateTime`
    - Each emits present and absent optionals, empty strings, `NaN`/`±Infinity`, future and past dates, invalid pay ranges; provide "biased" variants that trigger signals (old dates, injected evergreen phrases, clone-heavy boards, populated external data)
    - _Requirements: 26.1, 26.3_
    - Note: generators are factories taking options rather than constants: `arbitraryPosting({ now?, biased?, provider?, board? })`, `arbitraryBoard({ now?, biased?, provider?, board?, maxPostings? = 12, large? })`, `arbitraryExternal({ now?, biased?, title?, postingId? })`, `arbitraryNow({ finite?, biased? })`, `arbitraryPostingRef({ withBoard? })`, `arbitraryVerdict()`. The "biased" variants are `{ biased: true }`. `boardSegment`, `lowerUuid`, `greenhouseId`, `nonFinite`, `validPayRange` and `invalidPayRange` are plain arbitraries. `tsconfig.base.json` does not set `exactOptionalPropertyTypes`; absent optionals are still emitted as truly absent keys (never own `undefined`), and records use `noNullPrototype: true` so `structuredClone`/`toEqual` comparisons behave.
    - Note: with a finite `now`, time fields are generated relative to it, mixing every signal threshold age (0, 7, 14, 30, 60, 180, 183, 365 Days and their neighbours) with random ages, future dates, absolute, extreme (±8.64e15, `MAX_VALUE`), fractional and non-finite values. `arbitraryNow` is mostly 2024–2028 and includes `inForceFrom − 1`, `inForceFrom` and `inForceFrom + 1`; `{ biased: true }` gives only those realistic finite values.
    - Note: added `arbitraryScoringInput({ biased?, large? })`, which builds a coherent `{ posting, board, external, now }` (posting on the same provider/token, either taken from the board or new; captures reuse its title and id). Properties 1, 3 and 4 can use it directly. `large: true` makes about 1 board in 50 hold 1–5,000 postings by copying up to 4 templates with distinct ids, so it stays fast. Clone-heavy boards insert 3–14 postings sharing a requisition id, content, or both.
    - Note: `offsetDateTime(opts)` returns `{ iso, epochMs, offsetMinutes }` (not a bare string) so Property 5 and the normalizer tests can check the instant. Options `fractionDigits` (0–9; below 3 the instant is floored to that precision, above 3 the extra digits are random and truncated), `zulu`, `minMs`/`maxMs` (default 1970-01-01T00:00:01Z to 2100-01-01T00:00:00Z); offsets cover −14:00 to +14:00 in whole minutes.
    - Note: `arbitraryVerdict` seeds `BANNED_SAMPLES` (exported) into signal `id`, `label`, evidence `text` and `quote`; includes non-finite/fractional `rawScore`, `score`, `points`, `retrievedAt`, `computedAt`; invalid sources; signal ids outside Signal_Order; and bands outside `Band` (cast via `as string as Band`, no `any`). Posting titles/descriptions also carry banned words ("Fraud Analyst"), near-miss text ("data pipeline", "USB", "familiar", HTML-split phrases) and Ontario look-alike locations. `test/arbitraries.test.ts` samples each generator with a fixed seed (~0.3 s) to check shapes and coverage.

- [x] 4. Posting URL parsing and formatting
  - [x] 4.1 Implement `parsePostingUrl` and `formatPostingUrl` in `src/parse-url.ts`
    - Follow the design algorithm: type and length guard, trim, WHATWG `URL` in try/catch, scheme/credential/port checks, case-insensitive host match, raw (non-decoded) path segments, one optional trailing slash, Greenhouse/Lever/Ashby path patterns, `gh_jid` on non-Supported_Hosts only, preserved board case, lower-cased UUIDs
    - `formatPostingUrl` returns canonical URLs or `null` for an absent/invalid board or invalid id
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 3.11, 3.12_
    - Note: `parse-url.ts` also exports `isBoardSegment(value: unknown): value is string` (the Board_Segment_Rule). Task 8.1 should import it for the `invalid-board` check instead of writing its own copy.
    - Note: the 2048-char limit is checked before trimming; the trimmed string goes to `new URL`. A port is rejected when `URL.port !== ""`; WHATWG `URL` empties it for the scheme default, so `:443` on https (and `:80` on http) is accepted. The `gh_jid` value comes from `URLSearchParams.get` (the first one, query-decoded); Requirement 3.8's no-decoding rule covers path segments only. On a Supported_Host, `gh_jid` is ignored.
    - Note: segments come from `URL.pathname`, which keeps percent-escapes as written, but WHATWG `URL` resolves dot segments (`..`, `%2e%2e`) and turns `\` into `/` before the parser sees the path. So `https://boards.greenhouse.io/x/%2e%2e/acme/jobs/1` parses as board `acme`, the same page a browser opens. Rejecting these would mean re-scanning the raw string; I didn't think that was worth it.
    - Note: `formatPostingUrl` accepts only a lower-case UUID for Lever/Ashby (the `PostingRef.id` contract). An upper-case UUID returns `null`, because the parser lower-cases ids and would break the round-trip otherwise. It also returns `null` for a non-object ref or an unknown provider, and it never throws on plain objects. Greenhouse always formats to `job-boards.greenhouse.io`.

  - [x]* 4.2 Write unit tests for URL parsing and formatting
    - `test/parse-url.test.ts`: each host and path form, `/apply` and `/application`, `gh_jid` with and without other params, upper-case hosts, `%` in segments, ports, credentials, non-http schemes, >2048 chars, non-string inputs, formatter `null` cases
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.11, 3.12_
    - Note: 57 tests; no parser bugs found, so `parse-url.ts` is unchanged. Req 3.5 only says query params are ignored on non-Supported_Hosts; the tests also pin that query strings and fragments are ignored on Supported_Hosts (e.g. Lever's `?lever-source=`) and that `gh_jid` there is ignored, matching the 4.1 notes. Tests also cover `isBoardSegment` (`...` is allowed, `.`/`..` are not) and a few round-trip examples; the round-trip property itself stays in 4.3.

  - [x]* 4.3 Write property test for format/parse round-trip
    - `test/url-parsing.props.test.ts`, title `Property 9a: URL parsing (format/parse round-trip)`
    - Generate a provider, a `boardSegment` and a provider-valid id; assert `parsePostingUrl(formatPostingUrl(ref))` deep-equals `ref`
    - **Property 9a: URL parsing, format/parse round-trip**
    - **Validates: Requirements 3.13, 3.11, 3.12**
    - Note: the generator is built locally from `PROVIDERS`, `boardSegment` and `postingId(provider)` rather than `arbitraryPostingRef({ withBoard: true })`, so it does not depend on that helper's board-token mix. The test also asserts the formatter returns a string, uses `toStrictEqual` (no extra or `undefined` keys) and runs 200 cases. No counterexample was found. Task 4.4 adds Property 9b inside the same `describe` block (a placeholder comment marks the spot).

  - [x]* 4.4 Write property test for parser totality
    - Same file `test/url-parsing.props.test.ts`, title `Property 9b: URL parsing (parser totality)`
    - `fc.oneof` of unicode/control-char strings, long strings, valid URLs and `fc.anything()`; assert no throw and result is `null` or a PostingRef with a valid `provider` and string `id`
    - **Property 9b: URL parsing, parser totality**
    - **Validates: Requirements 3.14, 3.9, 3.10**
    - Note: no counterexample was found, so `parse-url.ts` is unchanged. Invalid Unicode comes from a custom unit that emits any UTF-16 code unit, including lone surrogates (fast-check's `"binary"` unit skips them), and that unit is mixed with `"binary"` strings. The valid-URL arm takes formatted refs and `gh_jid` links, then varies padding whitespace, host case, scheme (including `ftp:`, credentials and no scheme), ports (`:443`, `:8080`) and suffixes (`/apply`, `/application`, `//`, `#frag`, `%2F`). Long strings fall between 2040 and 2060 characters around the 2048 limit, or are random strings of up to 5,000 characters. Non-strings come from `fc.anything()` plus explicit `undefined`, `null`, `NaN`, a bigint, a function and a symbol. The test runs 500 cases. A one-off `fc.statistics` probe (not committed) showed about 6.5% of inputs parse to a PostingRef, so the non-null branch is exercised. A throw fails the predicate directly; there is no `expect(...).not.toThrow` wrapper.

- [x] 5. Candidate board tokens
  - [x] 5.1 Implement `candidateBoardTokens` in `src/tokens.ts`
    - NFKD, combining-mark removal, lower-case, ASCII filter, split on space/hyphen runs, repeated suffix stripping from the Weights_Config list while a word remains, the four ordered candidates with duplicates removed, regex and 100-char filter, `[]` for non-strings and wordless names
    - _Requirements: 11.1, 11.2, 11.4, 11.5, 11.6, 11.7_
    - Note: "while at least one word remains" is read as never stripping the last word, so "Company" gives `["company"]` and "Inc LLC" strips only `llc`. Removed characters do not split words ("AT&T" → `att`); only space/hyphen runs split. Lower-casing is locale-independent `toLowerCase()`; the ASCII filter afterwards drops any combining mark it introduces ("İ" → `i`). Candidates are checked against the regex and length before de-duplication, so the order is unchanged. Sanity-checked with a throwaway vite-node script (since removed).

  - [x]* 5.2 Write unit tests for the token generator
    - `test/tokens.test.ts`: "Acme Corp, Inc." → stripped variants, accented names, hyphenated names, a name that is only a suffix ("Company"), non-Latin-only names, non-string input, max 4 candidates
    - _Requirements: 11.1, 11.2, 11.4, 11.5, 11.6_
    - Note: 15 example tests, all passing against the 5.1 code with no change to `tokens.ts`. Besides the listed cases they pin the 5.1 notes ("Inc LLC" → strips only `llc`, "AT&T" → `att`, "İstanbul" → `istanbul`), mixed-script names keeping the Latin part ("Яндекс Cloud" → `cloud`), and the 100-char limit dropping only the hyphenated form of two 50-char words.

- [x] 6. Recorded fixtures and normalizers
  - [x] 6.1 Record and trim the provider fixtures
    - Make one read-only GET to each endpoint with `User-Agent: Apparition/0.1 (+https://github.com/SaltyTaro/apparition)`, at most one request per host, keeping raw responses only under the gitignored `.cache/`:
      - `https://boards-api.greenhouse.io/v1/boards/airbnb/jobs?content=true`
      - `https://api.lever.co/v0/postings/palantir?mode=json`
      - `https://api.ashbyhq.com/posting-api/job-board/openai?includeCompensation=true`
    - Trim each to about 15 postings (10 to 20), keeping every field name and value type; keep at least 2 postings first published more than 365 days before recording where present, and at least 3 postings sharing one Greenhouse `internal_job_id` where present; cut every string longer than 2000 chars to at most 2000
    - Write `test/fixtures/greenhouse/airbnb.json`, `test/fixtures/lever/palantir.json`, `test/fixtures/ashby/openai.json`, each with a `*.meta.json` sidecar holding `sourceUrl` and the UTC `retrievedAt`
    - If the recorded Ashby `compensation` field names differ from Requirement 8.5, note the actual names in the sidecar and report the difference to the user (the Fixture is authoritative)
    - Note: recorded 2026-12-03 (all HTTP 200, one GET per host; raw bodies in `.cache/fixtures-raw/`). Each fixture keeps 15 postings, chosen so every field path and value type of the original response stays covered. Greenhouse: 3 of 6 old postings kept, plus all 3 postings sharing `internal_job_id` 3590031; `meta.total` set to 15 (the original 190 is in the sidecar). Lever: 10 old postings kept; no posting had `salaryRange`. Ashby: 3 of 50 old postings kept. The compensation names match Requirement 8.5. `publishedAt` uses `+00:00` rather than `Z`, and no posting had `isListed: false`.
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7_

  - [x]* 6.2 Write a fixture conformance test
    - `test/fixtures.test.ts`: each fixture has its sidecar with an `https` `sourceUrl` and an ISO `retrievedAt`, 10 to 20 postings, the old and cloned postings required by 10.3/10.4 (when present), and no string field longer than 2000 chars
    - _Requirements: 10.2, 10.3, 10.4, 10.5, 10.6_
    - Note: "old" is `retrievedAt − raw date > 365 Days`, using `Date.parse` on Greenhouse `first_published` and Ashby `publishedAt`; Lever `createdAt` is already epoch ms and is used as-is. "Where present" (10.3/10.4) is read from the sidecar's `oldPostingsInOriginal` and `internalJobIdGroupsOf3PlusInOriginal`, since the untrimmed responses are not committed. The test also checks the sidecar's `sourceUrl` equals the Req 10.1 URL, `retrievedAt` matches `YYYY-MM-DDTHH:mm:ss(.sss)Z` and round-trips, and the sidecar's `keptPostingCount`/`oldPostingsKept`/`sharedInternalJobId` agree with the fixture. The 2000-char check covers string values, not keys.

  - [x] 6.3 Implement shared normalizer helpers in `src/adapters/shared.ts`
    - `parseOffsetDateTime` (strict Offset_DateTime grammar, valid calendar check, offset applied, fractional seconds truncated to ms, no-offset strings → `undefined`), `validEpochMs` (rejects 0, negative, non-integer, non-finite), `coerceId`, `isRecord`, `dedupeNonEmpty`, and the skip-and-count loop shared by all three normalizers
    - _Requirements: 2.4, 6.1, 6.3, 8.1, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7_
    - Note: the skip-and-count loop is `normalizeRecords(records: unknown, context: PostingContext, mapRecord: RecordMapper): { postings, skippedCount }`. `PostingContext` is `{ provider, board, sourceUrl, retrievedAt }`. `RecordMapper` gets each accepted record (an `isRecord` with a `coerceId`-valid `id`) and returns `PostingFields` (Posting minus provider/board/id/sourceUrl/retrievedAt). Only known Posting fields are copied, and optional fields the mapper returns as `undefined` are left off the Posting (absent, not own-`undefined`). A non-array `records` gives `{ postings: [], skippedCount: 0 }`. Board-level fields (`companyName`) stay with each normalizer. The mapper is not wrapped in try/catch, so a mapper bug shows up in tests and is not counted as a skip.
    - Note: `parseOffsetDateTime` accepts upper-case `T`/`Z` only, with no surrounding whitespace. Offsets run from `±00:00` to `±23:59`, and hour 24 and leap second 60 are rejected. It computes days with Hinnant's `days_from_civil` rather than `Date.UTC`, because `Date.UTC` maps years 0–99 to 1900–1999. The result goes through `validEpochMs`, so instants at or before the epoch give `undefined`. `validEpochMs` does not cap large integers, because Req 7.1 says any positive finite integer. `coerceId` prints integer ids with every digit (via `BigInt`, so `1e21` is not printed as `"1e+21"`) and maps `-0` to `"0"`. `isRecord` excludes arrays. `dedupeNonEmpty(unknown)` compares exactly, with no trimming. An extra `stringOrEmpty` helper covers the title and url rules (Req 2.6, 9.3).

  - [x] 6.4 Implement the Greenhouse Normalizer in `src/adapters/greenhouse.ts`
    - `normalizeGreenhouse(body, board, sourceUrl, retrievedAt)`: dates from `first_published`/`updated_at`, `requisitionId` from `internal_job_id`, double entity decode around tag strip for `content`, `locations` from `location.name`, `companyName` from first non-empty `company_name`, `url` from `absolute_url`, `payRange`/`isListed` left unknown
    - _Requirements: 2.5, 2.6, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7_
    - Note: `body` is typed `unknown` and the function is total. A non-object body, or a `jobs` that is not an array, gives a Board with no postings and `skippedCount` 0 (the Adapter rejects those as `malformed` first). `descriptionText` is `collapseWhitespace(decodeEntities(stripHtml(decodeEntities(content))))`, keeping letter case. `location.name` is kept as written, untrimmed (the Fixture has `"Berlin, Germany "`), because Req 6.6 only asks for non-empty. `companyName` scans every object entry of `jobs`, including one later skipped for a bad `id`. shared.ts was not changed.
    - Note: sanity-checked against `airbnb.json` with a throwaway vite-node script (since removed): 15 postings, 0 skipped, `companyName` "Airbnb", offsets applied (`2026-11-06T04:52:49-05:00` → `09:52:49Z`), 3 postings with `requisitionId` "3590031", no `payRange`/`isListed` keys, body not mutated. Four descriptions end in a partial tag (`<strong`, `</li`) because the Fixture cut `content` at 2000 chars. `stripHtml` keeps a `<` that doesn't start a complete tag, so 6.7 should not assert "no `<`" on those postings.

  - [x] 6.5 Implement the Lever Normalizer in `src/adapters/lever.ts`
    - `normalizeLever(body, board, sourceUrl, retrievedAt)`: `firstPublishedAt` from positive integer `createdAt`, `title` from `text`, `url` from `hostedUrl`, description from `descriptionPlain` + HTML-stripped `lists` text + `additionalPlain`, locations from `categories.allLocations` then `categories.location`, valid `salaryRange` → `payRange`; `updatedAt`, `requisitionId`, `isListed`, `companyName` unknown
    - _Requirements: 2.5, 2.6, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7_
    - Note: "the text of each entry in `lists`" is read as the entry's heading `text` then its HTML `content`, each a string or skipped; non-object entries and a non-array `lists` contribute nothing. HTML is removed with `stripHtml` first and `decodeEntities` second, so a literal `&lt;b&gt;` stays as visible text instead of being stripped as a tag. All parts are joined with spaces and passed through `collapseWhitespace` (case kept). `firstPublishedAt` uses `validEpochMs` (no cap on large integers, as in 6.3). `payRange` is a fresh `{ min, max, currency }` object, so the Posting never aliases the input; `salaryRange.interval` is not copied (Pay_Range has no such field). A non-array body gives `{ postings: [], skippedCount: 0 }` via `normalizeRecords`. shared.ts needed no change. Sanity-checked against the Palantir Fixture with a throwaway tsx script (since removed): 15 postings, 0 skipped, body unchanged, no tags or entities left in descriptions, no `payRange`/`updatedAt` keys.

  - [x] 6.6 Implement the Ashby Normalizer in `src/adapters/ashby.ts`
    - `normalizeAshby(body, board, sourceUrl, retrievedAt)`: `firstPublishedAt` from `publishedAt`, boolean `isListed`, `location` + `secondaryLocations[].location` deduped, first `Salary` summary component → `payRange` (field names per the Fixture), `descriptionText` from `descriptionPlain`, `url` from `jobUrl`; `updatedAt`, `requisitionId` unknown
    - _Requirements: 2.5, 2.6, 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7_
    - Note: `normalizeAshby(body: unknown, board: string, sourceUrl: string, retrievedAt: number): Board`, built on `normalizeRecords`; `shared.ts` needed no change. A body that is not an object, or whose `jobs` is not an array, gives `{ postings: [], skippedCount: 0 }`. `Board.companyName` is left unknown (the Ashby response has no company name field; the requirements don't name one).
    - Note: Req 8.5 is read literally: only the *first* `compensationType === "Salary"` component is used; if it is invalid (e.g. `minValue > maxValue`, `null` values), `payRange` is unknown even when a later `Salary` component is valid. Components are found by type, not position (in the Fixture `Salary` is sometimes first, sometimes second).
    - Note: Req 8.6 "collapsed as in Normalized_Text without changing letter case" is implemented as `collapseWhitespace(descriptionPlain)` only, with no entity decoding or tag stripping, because `descriptionPlain` is already plain text and stripping could eat literal text like `a < b`. Signals run `normalizeText` themselves.
    - Note: postings with `isListed: false` are kept with `isListed: false` recorded (Req 8.3), not skipped; the steering's "skip or flag" is satisfied by flagging. Non-object `secondaryLocations` entries are ignored. Sanity-checked against `openai.json` with a throwaway vite-node script (since removed): 15 postings, 0 skipped, `+00:00` dates parsed, pay ranges from the Salary component, 3 postings without pay, body unmutated.

  - [x]* 6.7 Write unit tests for the three normalizers
    - `test/greenhouse.test.ts`, `test/lever.test.ts`, `test/ashby.test.ts`: drive each with its Fixture and assert specific postings (dates, requisition ids, locations, pay ranges, `isListed`); add hand-trimmed edge records derived from the Fixture shape (offset with no `Z`, date with no offset, numeric `id`, missing `content`, non-object record, wrong-typed fields) and assert `skippedCount` and Unknown_Values; assert the input body is not mutated
    - _Requirements: 2.4, 6.1–6.8, 7.1–7.6, 8.1–8.6, 9.2, 9.3, 9.4, 9.5, 9.7, 22.2_
    - Note: 117 example tests (greenhouse 36, lever 41, ashby 40), all passing against the 6.4–6.6 code; no normalizer or shared.ts change was needed. Each file loads its Fixture and sidecar (`sourceUrl`, `retrievedAt` from the `*.meta.json`) and checks specific postings: Greenhouse 8357059 (−05:00 offset, untrimmed `"Berlin, Germany "`, exact key set), 7826337/6757302 (−04:00), the three `requisitionId` "3590031" clones; Lever's first posting (`createdAt` as-is, description order `descriptionPlain` → `lists` → `additionalPlain`); Ashby pay ranges with `Salary` in first, middle and second position, the three jobs without pay, the 13-location job. The four partial-tag Greenhouse postings are exempt from the "no `<`" check.
    - Note: edge records are `structuredClone`s of a real Fixture record with one field changed or deleted, so no new field names appear, except the Lever `salaryRange` variants (the recording has none; field names from `ats-adapters.md`) and Ashby `isListed: false` (value change only). Unknown_Values are asserted with `not.toHaveProperty` (absent key, not own-`undefined`). Each file checks: skipped records (`null`, string, number, array, `id` of `""`/`null`/absent/boolean/object) are counted and the rest kept; duplicate ids are kept in order; a non-Provider-shape body gives an empty Board with `skippedCount` 0; the Fixture body and an edge body are unchanged after normalizing (`toStrictEqual` against a clone). Greenhouse also has a record with every non-`id` field set to `[{ wrong: true }]`, which must give exactly the default Posting.

  - [x]* 6.8 Write property test for date normalization
    - `test/date-normalization.props.test.ts`, title `Property 5: Date normalization`
    - Generate `epochMs` in [1970-01-01T00:00:01Z, 2100-01-01T00:00:00Z] and `offsetMinutes` in [−840, 840]; build a Greenhouse body with an offset ISO string (three fractional digits), a Lever body with `createdAt = epochMs`, an Ashby body with a `Z` ISO string; assert all three `firstPublishedAt` equal `epochMs`
    - **Property 5: Date normalization**
    - **Validates: Requirements 9.8, 6.1, 7.1, 8.1, 2.3**
    - Note: the test does not use `offsetDateTime()` from `test/arbitraries.ts`, because that generator picks `Z` part of the time even with `zulu` unset, and its `epochMs`/offset come out of one sample. Instead it generates `epochMs` (`msBetween`) and `offsetMinutes` (`fc.integer` in [−840, 840]) independently, as the task states, and formats both ISO strings with a small local helper (always three fractional digits; offset `+00:00` stays written as an offset, not `Z`). Each body holds one minimal record (Greenhouse numeric `id` + `first_published`, Lever UUID `id` + `createdAt`, Ashby UUID `id` + `publishedAt`), and the test also asserts `skippedCount` 0 and one posting per board. 200 runs; no counterexample was found, so no src file changed.

- [x] 7. Polite fetch wrapper
  - [x] 7.1 Implement `createPoliteFetch` in `src/polite-fetch.ts`
    - `ResponseCache`, `ResponseCacheEntry`, `PoliteFetchDeps` interfaces; per-lower-cased-host limiter spacing request starts ≥ 1000 ms using injected `now`/`sleep` (retries count); forced Apparition_User_Agent; cache-first GET (no network, no wait on hit); store 2xx GET responses; retry 429/5xx up to twice with `Retry-After` (seconds or HTTP date) or `1000 × 2^(n−1)`, capped at 60000 ms; return the third response; propagate `fetch` rejections without retry
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8_
    - Note: the limiter keeps a promise queue per lower-cased `hostname` (port ignored), so concurrent calls to one host start in call order, each ≥ 1000 ms after the previous start by `deps.now()`. The start time recorded is `deps.now()` read after the `sleep`. Only request starts are serialized, not whole requests. A retry waits its backoff first and then queues for a limiter slot, so `Retry-After: 0` still gives 1000 ms spacing. Zero-length waits skip `sleep`. The User-Agent constant is module-private (not exported).
    - Note: the cache key and the URL passed to `deps.fetch` are `new URL(input).href`. A string/URL input is sent as `deps.fetch(href, { ...init, method, headers })`; a `Request` input is sent as `deps.fetch(request.clone(), { ...init, method, headers })`, so its body can be replayed on retry. Headers in `init` replace the Request's own headers, as `new Request(input, init)` does. "GET" means the upper-cased method is `GET` (HEAD is not cached). A cache hit is rebuilt as `new Response(body, { status, headers })` with a null body for 204/205/304, and its `url` is set to the request URL. An entry whose status is outside 200–599 or whose headers make the constructor throw counts as a miss. Before a 2xx GET response is returned, its body is read through `clone()` and stored. Errors from `cache.get`/`cache.set` propagate. A retried response's body is cancelled before the wait.
    - Note: `Retry-After` is trimmed. `^\d+$` means seconds. Otherwise only the three RFC 9110 HTTP-date forms (IMF-fixdate, RFC 850 with the 50-year two-digit-year rule, asctime) are accepted, parsed strictly with validated day ranges, because `Date.parse` accepts strings like "1.5". Anything else falls back to `1000 × 2^(n−1)`. A past date waits 0 ms. Every wait is capped at 60000 ms.

  - [x]* 7.2 Write unit tests for Polite_Fetch
    - `test/polite-fetch.test.ts` with fake `fetch`, clock and `sleep`: same-host spacing, different hosts not delayed, host case-folding, UA override, cache hit skips network and wait, 2xx stored and non-2xx not stored, `Retry-After` seconds and date, exponential backoff and the 60000 ms cap, stop after the third attempt, rejection passthrough
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8_
    - Note: 23 example tests. The fake clock starts at 2026-01-01T00:00:00Z and its `sleep` advances `now` instantly; the fake `fetch` records each call's URL, method, headers and start time. Beyond the listed cases they also pin: concurrent same-host calls start in call order at +0/+1000/+2000 ms; a `Retry-After` of `0` or a past date gives no backoff but the limiter still spaces the retry 1000 ms; an unparseable `Retry-After` ("1.5", "soon") falls back to `1000 × 2^(n−1)`; the 60000 ms cap is checked through `Retry-After` (seconds and date), since plain backoff only reaches 2000 ms in two retries; a rejection on a retry attempt propagates; non-GET requests neither read nor write the cache; the limiter keeps working after a rejection. No bug was found, so polite-fetch.ts is unchanged.

- [x] 8. Adapter
  - [x] 8.1 Implement `fetchBoard` in `src/adapters/index.ts`
    - Validate `provider` and `board` (Board_Segment_Rule) before any `fetch`; build the provider URL; one GET with the Apparition_User_Agent via `deps.fetch`; Lever 404 → one EU retry; map statuses to `not-found`/`rate-limited`/`server-error`/`http-error` with `status` and `url`; JSON parse and top-level shape check → `malformed`; `fetch`/body-read rejection → `network`; read `deps.now()` after the response and call the provider Normalizer with the final URL; reject only with `AdapterError`; at most 2 `fetch` calls
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10, 4.11, 4.12, 4.13, 4.14, 4.15_
    - Note: exports `AdapterDeps { fetch: typeof fetch; now(): number }` and `fetchBoard`. Each call is `deps.fetch(url, { method: "GET", headers: { "User-Agent": … } })` with a plain string URL; the User-Agent is a module-private constant (same value as polite-fetch.ts). The provider check uses `Object.hasOwn` on the provider table, so `"__proto__"`/`"toString"` are `unsupported-provider`; the board check is `isBoardSegment` from `parse-url.ts`. The board is put into the URL as given (no case change; the Board_Segment_Rule charset needs no escaping). Validation errors are rejections (the function is `async`), never synchronous throws.
    - Note: "final request URL" is the URL the Adapter passed to `fetch` (the EU URL after a Lever fallback), not `response.url`, which fake fetches leave empty and redirects would change. A discarded response (the Lever global 404, or any non-2xx final response) has its body cancelled, with cancel errors swallowed. The body is read with `response.text()` and then `JSON.parse`d, so a read rejection is `network` and a parse failure is `malformed` (with `cause`). `deps.now()` is read once, right after the body text arrives and before parsing; it is not called on error paths before the body is read.
    - Note: error details: `unsupported-provider` carries `provider` (only if it is a string); `invalid-board` carries `provider` and `board` (if a string); every later error carries `provider`, `board`, `url`, and `status` when a response existed (so `malformed` also has the 2xx status). Anything unexpected thrown by `deps` (a non-`Response` return value, a throwing `now()`) is wrapped as `network` with the original as `cause`, so the Adapter rejects only with `AdapterError`. A 2xx response with an empty body (e.g. 204) is `malformed`. Sanity-checked with a throwaway vite-node script (since removed) serving the three Fixtures: 15 postings each, Lever EU fallback after a global 404 (2 calls), every status→kind mapping, non-JSON and wrong shape → `malformed`, `fetch` and body-stream rejections → `network`, no `fetch` call for a bad provider/board.

  - [x]* 8.2 Write unit tests for the Adapter
    - `test/adapter.test.ts` with a fake `fetch` returning Fixtures and crafted statuses: request URL per provider, UA header, Lever EU fallback, every status→kind mapping, malformed JSON and wrong shapes, network rejection, body-read rejection, no `fetch` on invalid provider/board, the two-call bound, `retrievedAt` from `deps.now()` after the response
    - _Requirements: 4.1–4.15_
    - Note: 87 tests in `test/adapter.test.ts`; no bug found in `src/adapters/index.ts`, so it is unchanged. The fake `fetch` answers from a reply queue (an unexpected extra call rejects) and advances a fake clock 100 ms per call, so `retrievedAt` is checked as "after the response" (and after the Lever EU response); a streamed body confirms `now()` is read once, after the body is read. Resolved Boards are compared with `toEqual` against the provider Normalizer called directly on the Fixture with the final URL. Crafted 204/205/304 replies use a null body because the WHATWG `Response` constructor rejects a body for those statuses; 1xx statuses cannot be constructed at all, so `http-error` is covered with 3xx and 4xx codes. Beyond the listed cases the tests also cover sync throws from `fetch`, a non-`Response` return value and a throwing `now()` (all `network` with `cause`), `sourceUrl` ignoring `response.url`, provider-before-board validation order, and the 100-character board boundary.

- [x] 9. Checkpoint: I/O layer and normalizers
  - Run `npm test`, `npm run test:props`, `npm run typecheck` and `npm run lint` from the repo root; all must exit 0.
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 10. Signals
  - [x] 10.1 Implement vacancy statement detection in `src/signals/vacancy.ts`
    - Find affirmative and negative phrase spans in title and description; an affirmative span inside a negative span is not affirmative; export `hasVacancyStatement` and `hasAffirmativeVacancyStatement`
    - _Requirements: 17.4, 20.2, 20.7_
    - Note: signatures are `hasVacancyStatement(posting, config = WEIGHTS)` and `hasAffirmativeVacancyStatement(posting, config = WEIGHTS)`, where `posting` is `Pick<Posting, "title" | "descriptionText">` and `config` needs only the two phrase lists (so a full `WeightsConfig` fits). Also exported: `findVacancyStatements` (returns `{ kind, phrase, field, index, length }` spans, title first, negatives before affirmatives) for evidence quotes. Each field is run through `normalizeText` and searched separately, so no match crosses from title to description. "Inside" means containment with end points included (`a.index >= n.index` and `a.end <= n.end`, same field); an affirmative span that only partly overlaps a negative span still counts. Missing or non-string fields and non-array phrase lists are treated as empty.

  - [x] 10.2 Implement the `age` Signal in `src/signals/age.ts`
    - Posting_Age with future dates as 0; the piecewise rule with half-up rounding; one "open for N days" evidence item with the Posting's source; Unknown_Value, non-finite `now` and invalid source → 0 points, no evidence
    - _Requirements: 12.3, 12.4, 12.5, 12.6, 12.7, 12.8, 12.10, 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7_
    - Note: exports `ageSignal` (id `"age"`, label `"Posting age"`); evidence text is `This posting has been open for N days since it was first published.` The ramps use `config.age` (`midPoints × (age − noneUnderDays) / (midDays − noneUnderDays)`, then `midPoints + (maxPoints − midPoints) × (age − midDays) / (maxDays − midDays)`), which with the exported weights is exactly the Req 13.2/13.3 formulas in the same operation order. Half-up rounding compares the exact fractional part with 0.5 instead of `Math.floor(x + 0.5)`. When `now − firstPublishedAt` overflows to Infinity for two finite inputs (e.g. ±`MAX_VALUE`), the age is computed as `now/Day − firstPublishedAt/Day` so it stays finite and the result stays 40 points (keeps Property 2 monotone); N is printed with every digit via `BigInt` when it is not a safe integer. The private Valid_Source check also requires `retrievedAt` to be an integer (Epoch_Ms is an integer), slightly stricter than `refreshed.ts`'s finite-only check. Sanity-checked with a throwaway tsx script (since removed): ages 29.99/30/32.1428/32.1429/45/100/180/200/364.99/365/525 give 0/0/0/1/4/16/35/36/40/40/40; future date, unknown date, `NaN` now, `http:` source and `Infinity` retrievedAt give 0 and no evidence.

  - [x] 10.3 Implement the `refreshed` Signal in `src/signals/refreshed.ts`
    - `now − updatedAt` in [0, 7] Days and Posting_Age > 60 → 10 points; one evidence item with both dates as UTC_Dates; future/unknown `updatedAt` → 0
    - _Requirements: 12.5, 12.6, 12.8, 12.10, 14.1, 14.2, 14.3, 14.4_
    - Note: exports `refreshedSignal` (id `"refreshed"`, label `"Recently refreshed"`). Thresholds and points come from `config.refreshed`; both comparisons use Days (`(now − t) / 86_400_000`) as in the Posting_Age definition, so the 7-Day edge is inclusive and age 60.0 does not fire. The Valid_Source check is a private helper in the file (no shared signal helper exists yet). If either date has no UTC_Date (`toUtcDate` returns `""` outside the Date range), the signal returns 0 points, since the evidence could not state the date. Evidence text: "The board lists an update on U for a posting first published on F, so the recent date does not reflect how long it has been open."

  - [x] 10.4 Implement `groupClones` and the `clones` Signal in `src/signals/clones.ts`
    - Dedupe by `id` (first occurrence), requisition groups and content groups (non-empty normalized description), `key` format, Code_Unit_Order sorting of ids and groups
    - Clone count with the scored Posting substituted or appended; 3–9 → 10, ≥10 → 15; one evidence item with count and kind (requisition on tie) and the Board's source
    - _Requirements: 12.5, 12.8, 12.10, 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8_
    - Note: exports `groupClones(postings: readonly Posting[])` and `clonesSignal` (id `"clones"`, label `"Copies on the board"`). A "defined" `requisitionId` is any string, including `""` (only `undefined`/non-string is unknown); the requisition `key` is the raw id, not normalized. Sorting uses a plain `<` comparator, and keys are unique within a kind (Normalized_Text has no line feed), so the order is total. `clonesSignal` does not call `groupClones`: one O(n) pass with a `Set` of seen ids counts first-occurrence postings matching the scored posting's requisition id and content key (the scored id is pre-seeded in the seen set, which gives both substitution and append), comparing normalized titles before normalizing descriptions and skipping normalization when raw descriptions are equal. Thresholds and points come from `config.clones`; an invalid Board source gives 0 points. Evidence text: "This posting is one of N postings on this board that share the same requisition ID | the same title and description, so each copy may not be a separate opening." Valid_Source is a private helper in the file, as in refreshed.ts. Sanity run (throwaway): counts 2/3/9/10 → 0/10/10/15, tie → requisition, http source → 0, inputs unmodified, reversed input → same groups; 5,000 postings with ~2.4 KB descriptions: `groupClones` ≈ 90 ms, one signal call ≈ 60 ms.

  - [x] 10.5 Implement the `evergreen` Signal in `src/signals/evergreen.ts`
    - Phrase_Match of each evergreen phrase in title then description; 15 points capped; one evidence item per matched phrase in config order with the ±60-char `quote` window
    - _Requirements: 12.5, 12.8, 12.10, 16.1, 16.3, 16.4, 16.5_
    - Note: exports `evergreenSignal` (id `evergreen`, label "Talent-pool wording"). Title and description are both run through `normalizeText` (non-strings become `""`), and `quote` is sliced from that Normalized_Text, from up to `quoteRadius` (60) code units before the match start to up to 60 after the match end (end = `index + length`, so a whitespace run in the match is covered). If a window edge would split a surrogate pair, it moves one unit inward, so the window is "up to" 60. An invalid posting source gives 0 points and no evidence (Req 12.5), checked before matching. Config phrases are whitespace-collapsed and lower-cased before matching, and a duplicate config phrase yields no second evidence item. A non-integer or zero `evergreen.points` gives 0 points (Req 12.4). Evidence text has this form: `The posting uses the phrase "<phrase>", wording often used for a pool of future candidates rather than one open role.` The phrase in `text` comes from the config, not from the source. `isValidSource` is a file-local copy, the same as refreshed.ts, because shared helpers under `src/signals/` were off limits in this task.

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
