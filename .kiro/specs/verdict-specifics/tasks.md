# Implementation Plan

All test commands run from the repo root, **one test command at a time** (never two vitest
processes in parallel), under the existing vitest cap of `maxWorkers: 4, minWorkers: 1` set in
the root `vitest.config.ts` and `packages/core/vitest.config.ts`. Do not add worker flags. Do not
make git commits.

- [x] 1. Write bug condition exploration test
  - **Property 1: Bug Condition** - Verdict prose states measured values, and NZ/Waikato locations are not Ontario
  - **CRITICAL**: This test MUST FAIL on unfixed code. The failure confirms the bug exists
  - **DO NOT attempt to fix the test or the code when it fails**
  - **NOTE**: This test encodes the expected behavior. It validates the fix when it passes after implementation
  - **GOAL**: Surface counterexamples that demonstrate the bug exists
  - **Scoped PBT Approach**: the bugs are deterministic, so scope each property to the concrete failing cases below
  - Create `packages/core/test/verdict-specifics.props.test.ts`; each test title names "Property 1: Bug Condition"
  - Bug condition (isBugCondition from design): C₁ a Verdict with a known-id signal with nonzero points whose evidence holds a readable value; C₂ an `age` or `layoffs` Signal evaluation whose evidence omits the first-published date or valid state code; C₃ a location the original rule accepts as Ontario that contains an "NZ" or "Waikato" Phrase_Match
  - Case 1 (age prose, property): generate `arbitraryScoringInput({ biased: true })`, score it, `fc.pre` on nonzero `age` points; read N from the `age` evidence with `/open for (0|[1-9][0-9]*) days/`, also check N = floor(max(0, (now − firstPublishedAt) / DAY)); assert some prose line contains `open for ${N} days`
  - Case 2 (brief example): firstPublishedAt 2024-11-12T00:00:00Z, now 2026-11-24T00:00:00Z; assert prose contains "open for 742 days (first published 12 Nov 2024)"
  - Case 3 (Ontario): "Hamilton, NZ", "Hamilton, Waikato", "hamilton, nz", plus generated `${ontarioMarker}, ${variant}` with variant in "NZ", "nz", "Waikato", "WAIKATO"; call `ontarioSignal` with `WEIGHTS`, now ≥ 2026-01-01T00:00:00Z, a non-empty description without a Vacancy_Statement and a valid source; assert 0 points and no evidence
  - Case 4 (age evidence date): firstPublishedAt in years 0000–9999 with nonzero age points; assert the evidence `text` contains "first published on YYYY-MM-DD"
  - Expected behavior asserted (expectedBehavior from design): sentence states "open for N days (first published D)" with N taken only from evidence; `age` evidence states the UTC_Date; `ontario` gives 0 points for C₃ strings
  - Run alone: `npx vitest --run packages/core/test/verdict-specifics.props.test.ts` (one test command at a time, existing maxWorkers 4 cap)
  - **EXPECTED OUTCOME**: Test FAILS (this is correct, it proves the bug exists)
  - Document the counterexamples in the test file header comment (for example "…open for a long time, adding 40 points." with no day count; `ontarioSignal` returns 10 points for "Hamilton, NZ"; age evidence lacks "first published on"). If any case passes unexpectedly, stop and re-examine the root cause in design.md
  - Mark complete when the test is written, run, and the failure is documented
  - _Requirements: 1.1, 1.2, 1.11, 1.12, 2.1, 2.2, 2.12, 2.13, 2.14_

- [x] 2. Write preservation property tests (BEFORE implementing fix)
  - **Property 2: Preservation** - Unchanged scores, classification, structure and voice
  - **IMPORTANT**: Follow observation-first methodology: observe the UNFIXED code on inputs where isBugCondition is false, then assert those observations
  - Add tests to `packages/core/test/verdict-specifics.props.test.ts` with titles naming "Property 2: Preservation"
  - Snapshot (fixed seed): with a fixed fast-check seed and run count, score `arbitraryScoringInput` inputs that have no C₃ location on the UNFIXED code and record, per signal, points, evidence length and each item's `sourceUrl`, `retrievedAt`, `quote`, plus `score`, `rawScore`, `band`, to `packages/core/test/fixtures/verdict-specifics/preservation-snapshot.json`; the test re-generates with the same seed and compares
  - Ontario classification oracle: build `ORIGINAL_ONTARIO_CONFIG` (`WEIGHTS` with the old `markersNonOntario` list: "California", "USA", "U.S.", "US", "United States", "New Zealand", "Bermuda", "United Kingdom", "UK", "England", "Belgium"); for generated locations from Ontario markers, non-Ontario markers, ", XX" state codes and "ON" tokens, filtered to no NZ/Waikato Phrase_Match, plus the fixed list in bugfix.md 3.8 ("Hamilton, ON", "Hamilton", "Toronto, ON", "Ottawa" Ontario; "Hamilton, New Zealand", "Hamilton, Bermuda", "London", "London, UK", "Ontario, CA", "Waterloo, IA" not Ontario), assert `ontarioSignal` gives equal results with `ORIGINAL_ONTARIO_CONFIG` and `WEIGHTS`
  - Describer structure: for any `arbitraryVerdict`, assert the opening score/Band sentence, signal sentences in `signals` order for nonzero points only, each ending with the point phrase, the "No signals were found in the available records." sentence when none, the Next_Step_Sentence for `haunted`/`likely-ghost`, the closing Coverage_Statement, the citation list, and that the Verdict is unmodified
  - Value-free prose: for Verdicts whose nonzero signals have unknown ids or evidence no reader accepts, prose is byte-identical to the value-free templates (rebuilt from the `SIGNAL_TEMPLATES` sentences kept in `describe.ts`)
  - Voice: confirm `packages/core/test/voice.props.test.ts` (core-engine Property 7) passes unchanged
  - Run, one test command at a time with the existing maxWorkers 4 cap: `npx vitest --run packages/core/test/verdict-specifics.props.test.ts -t "Property 2"`, then `npx vitest --run packages/core/test/voice.props.test.ts`
  - **EXPECTED OUTCOME**: Tests PASS on unfixed code (confirms the baseline to preserve)
  - Mark complete when the tests are written, the snapshot is recorded, and the tests pass on unfixed code
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10_

- [x] 3. Fix value-free verdict prose and the NZ/Waikato Ontario classification

  - [x] 3.1 Create `packages/core/src/evidence-text.ts` with builders, readers and `displayDate`
    - Internal module, not exported from `packages/core/src/index.ts`; pure, no I/O, no clock
    - Builders moved verbatim from the Signals so existing text stays byte-identical: `ageText(days, date?)`, `refreshedText(updated, published)`, `clonesText(count, kind)`, `evergreenText(phrase)`, `layoffText(date, count?, state?)`, `repostCaptureText(date, count)`, `repostSpanText(start, end, days)`, `aliveFreshText(days, freshUnderDays)`, plus the two fixed alive sentences as constants
    - Readers take `unknown`, never throw, use `typeof` checks and anchored non-backtracking patterns around `(0|[1-9][0-9]*)` and `([0-9]{4})-([0-9]{2})-([0-9]{2})`, and return only closed kinds: digit strings, `{ y, m, d }` dates validated by a `Date.UTC` round trip, Weights_Config entries by identity, enumerated tags (`"requisition" | "content"`, `"fresh" | "vacancy" | "pay"`), or `undefined`
    - `readEvergreenPhrase(text, phrases)`: first `p` with `text === evergreenText(p)`; `readLayoffState(text, codes)`: captured `[A-Z]{2}` mapped to the matching entry of `codes`; `readOntarioMarker(quote, markers)`: first marker in config order with `phraseMatch(quote, marker) !== null`, never returning `quote`
    - `displayDate({ y, m, d })`: `${d} ${MONTHS[m - 1]} ${yyyy}` with a fixed month table, year padded to four digits
    - _Bug_Condition: isBugCondition(X) part C₁ from design (readable value in evidence)_
    - _Expected_Behavior: readers return exactly the builder's values; Display_Date format from bugfix.md Introduction_
    - _Preservation: builder text byte-identical for refreshed, clones, evergreen, ontario, reposted, alive (3.9)_
    - _Requirements: 2.11, 2.12, 3.1, 3.2, 3.9, 3.10_

  - [x] 3.2 Write evidence round-trip property test and evidence-text unit tests
    - **Property 3: Evidence round trip** - every reader inverts its builder
    - Create `packages/core/test/evidence-text.props.test.ts` (title names "Property 3: Evidence round trip"): for any valid values (whole numbers of any size, builder-accepted dates, config literals, tags) `read*(build*(v))` equals `v`; for any string or non-string, readers return `undefined` or closed-kind values and never throw
    - Create `packages/core/test/evidence-text.test.ts`: exact builder text (pins today's wording for the six unchanged templates); readers on near-misses (extra spaces, leading zeros, "2025-02-30", year "+275760") and non-strings
    - Add a config test: no entry of `evergreen.phrases`, `ontario.markersOntario` or `ontario.usStateCodes` matches a Banned_Term pattern
    - Run, one test command at a time with the existing maxWorkers 4 cap: `npx vitest --run packages/core/test/evidence-text.props.test.ts`, then `npx vitest --run packages/core/test/evidence-text.test.ts`
    - _Requirements: 2.11, 2.12, 3.1, 3.2, 3.9_

  - [x] 3.3 Add the first-published date to `age` evidence and switch Signals to the builders
    - `packages/core/src/signals/age.ts`: compute `toUtcDate(firstPublishedAt)`; when it matches `^\d{4}-\d{2}-\d{2}$`, write `ageText(days, date)` ("This posting has been open for N days since it was first published on YYYY-MM-DD."), otherwise today's text via `ageText(days)`; points, `sourceUrl`, `retrievedAt` unchanged
    - `refreshed.ts`, `clones.ts`, `evergreen.ts`, `reposted.ts`, `alive.ts`: replace inline template literals with builder calls, output text unchanged
    - _Bug_Condition: isBugCondition(X) part C₂ (signalId = "age")_
    - _Expected_Behavior: age evidence states floor(Posting_Age) and the UTC_Date (2.2)_
    - _Preservation: points, evidence count, order, sourceUrl, retrievedAt, quote unchanged (3.7, 3.9)_
    - _Requirements: 1.2, 2.2, 3.7, 3.9_

  - [x] 3.4 Add optional `LayoffNotice.state` and state the code in `layoffs` evidence
    - `packages/core/src/types.ts`: `state?: string`, documented as a two-letter US state or territory code; absent means unknown
    - `packages/core/src/signals/layoffs.ts`: when `notice.state` is a string equal to an entry of `config.ontario.usStateCodes`, write "A WARN layoff notice from XX dated YYYY-MM-DD was matched to this employer." using the config's entry; otherwise today's text exactly
    - _Bug_Condition: isBugCondition(X) part C₂ (signalId = "layoffs", valid state)_
    - _Expected_Behavior: state code in evidence `text` only when valid (2.9)_
    - _Preservation: points, order, sourceUrl, retrievedAt, quote unchanged (3.7)_
    - _Requirements: 1.9, 2.9, 3.7, 3.9_

  - [x] 3.5 Add "NZ" and "Waikato" to the non-Ontario markers
    - `packages/core/src/weights.ts`: `markersNonOntario` becomes "California", "USA", "U.S.", "US", "United States", "New Zealand", "NZ", "Waikato", "Bermuda", "United Kingdom", "UK", "England", "Belgium"; Weights_Config stays deeply frozen; no change to `ontario.ts`
    - _Bug_Condition: isBugCondition(X) part C₃_
    - _Expected_Behavior: NZ/Waikato Phrase_Match strings are not Ontario_Location (2.13, 2.14, 2.15)_
    - _Preservation: classification of strings without NZ/Waikato unchanged (3.8, 3.10)_
    - _Requirements: 1.11, 1.12, 2.13, 2.14, 2.15, 3.8, 3.10_

  - [x] 3.6 Write measured sentences in `describe.ts`
    - Add `measuredSentence(id, evidence, points)`; in the `describeVerdict` loop call it with `listOf(read(signal, "evidence"))`; on `undefined` fall back to the current `signalSentence` unchanged; unknown ids keep the generic template
    - Sentence starts per id, followed by the existing `pointsPhrase`: `age` "…has been open for N days (first published D)" (parenthetical dropped without a displayable date); `refreshed` update and first-published Display_Dates; `clones` count plus "the same requisition ID" or "the same title and description"; `evergreen` each config phrase in double quotes in evidence order; `ontario` the config marker from `readOntarioMarker(evidence[0].quote, WEIGHTS.ontario.markersOntario)`; `reposted` posting-ID count and capture date range and/or listing span start, end and days, joined with "and"; `layoffs` per notice "[from XX] dated D[, listing N affected workers,]" joined with "; "; `alive` the applied reasons in evidence order
    - Read only evidence and `WEIGHTS` lists, never `computedAt`, `score` or `rawScore`; update the Voice header comment to list the four closed kinds of filler
    - _Bug_Condition: isBugCondition(X) part C₁_
    - _Expected_Behavior: expectedBehavior from design: each sentence states every readable measured value, numbers only from evidence (2.1, 2.3–2.8, 2.10, 2.11, 2.12)_
    - _Preservation: Property 7 voice, no source text, structure, point phrases, citations, generic template (3.1–3.6)_
    - _Requirements: 1.1, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.10, 2.1, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.10, 2.11, 2.12, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6_

  - [x] 3.7 Extend test arbitraries for the new reader paths
    - `packages/core/test/arbitraries.ts`: optional `state` on generated Layoff_Notices (valid codes, invalid codes, banned strings); inside `arbitraryVerdict`, evidence `text` shaped like each template with adversarial fillers (for example `The posting uses the phrase "scam", …` and `A WARN layoff notice from XX…` with a banned XX)
    - Run, one test command at a time with the existing maxWorkers 4 cap: `npx vitest --run packages/core/test/arbitraries.test.ts`, then `npx vitest --run packages/core/test/voice.props.test.ts`
    - _Requirements: 3.1, 3.2_

  - [x] 3.8 Amend core-engine requirements and update the pinned tests
    - `.kiro/specs/core-engine/requirements.md`: amend 13.5, 17.3, 19.3, 25.1 and 25.7 as listed in bugfix.md, Introduction
    - Update pins (bugfix.md 3.11 only): `packages/core/test/signals/ontario.test.ts` ("Hamilton, NZ" flips to 0 points, add "Hamilton, Waikato"); `packages/core/test/weights.test.ts` (marker list); `packages/core/test/signals/age.test.ts` and `packages/core/test/signals/layoffs.test.ts` (evidence text with and without date/state); `packages/core/test/describe.test.ts` ("open for a long time" becomes "open for 400 days", no parenthetical for the dateless fixture)
    - Add to `packages/core/test/describe.test.ts`: one measured-sentence example per signal id, the fallback for unreadable evidence, the age sentence without a date, an ontario `quote` with a Banned_Term next to "Toronto" (prose says only "Toronto"), layoffs with an invalid state
    - Add integration checks in `packages/core/test/score.test.ts` or `report.test.ts` (recorded Lever fixture: every nonzero `age` sentence states its days and every number in the prose appears in that signal's evidence) and `packages/core/test/index.test.ts` (public exports unchanged apart from `LayoffNotice.state`)
    - Run each touched test file, one test command at a time with the existing maxWorkers 4 cap, for example `npx vitest --run packages/core/test/describe.test.ts`
    - _Requirements: 2.1–2.15, 3.11_

  - [x] 3.9 Verify bug condition exploration test now passes
    - **Property 1: Expected Behavior** - Verdict prose states measured values, and NZ/Waikato locations are not Ontario
    - **IMPORTANT**: Re-run the SAME test from task 1. Do NOT write a new test
    - Extend its DescribeInput cases to the fix check in design: for every known id with nonzero points, the sentence states each value the reader returns, and every digit run other than the point value occurs in the evidence (2.12); `layoffs` evidence states a valid state code
    - Run: `npx vitest --run packages/core/test/verdict-specifics.props.test.ts -t "Property 1"` (one test command at a time, existing maxWorkers 4 cap)
    - **EXPECTED OUTCOME**: Test PASSES (confirms the bug is fixed)
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 2.10, 2.11, 2.12, 2.13, 2.14, 2.15_

  - [x] 3.10 Verify preservation tests still pass
    - **Property 2: Preservation** - Unchanged scores, classification, structure and voice
    - **IMPORTANT**: Re-run the SAME tests from task 2 against the snapshot recorded on unfixed code. Do NOT write new tests or regenerate the snapshot
    - Run, one test command at a time with the existing maxWorkers 4 cap: `npx vitest --run packages/core/test/verdict-specifics.props.test.ts -t "Property 2"`, then `npx vitest --run packages/core/test/voice.props.test.ts`
    - **EXPECTED OUTCOME**: Tests PASS (confirms no regressions)
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10_

- [x] 4. Checkpoint - Ensure all tests pass
  - From the repo root, one command at a time with the existing vitest maxWorkers 4 cap: `npm test`, then `npm run test:props`, then `npm run typecheck`, then `npm run lint`
  - Every existing test passes except the pins deliberately updated in 3.8 (bugfix.md 3.11)
  - No git commits. Ask the user if questions arise
  - _Requirements: 3.10, 3.11_
