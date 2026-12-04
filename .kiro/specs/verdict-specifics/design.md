# Verdict Specifics Bugfix Design

## Overview

Two defects in `packages/core`, specified in `bugfix.md`:

1. **Value-free verdict prose.** `describeVerdict` (`packages/core/src/describe.ts`) picks one
   fixed sentence per known signal id from `SIGNAL_TEMPLATES` and never looks at the evidence, so
   the prose says "open for a long time" while the `age` evidence says "open for 742 days". Two
   values the prose must state are not in any evidence today: the first-published date (`age`)
   and the notice's state (`layoffs`).
2. **"Hamilton, NZ" counts as Ontario.** `WEIGHTS.ontario.markersNonOntario`
   (`packages/core/src/weights.ts`) lists "New Zealand" but not "NZ" or "Waikato", so
   `isOntarioLocation` in `packages/core/src/signals/ontario.ts` accepts "Hamilton, NZ" through
   the "Hamilton" marker.

Fix strategy:

- Move every signal's evidence-text template into one new internal module,
  `packages/core/src/evidence-text.ts`, as a pair: a **builder** the Signal calls to write
  `text`, and a **reader** the Describer calls to get the measured values back out of `text`.
- Extend the `age` evidence with the first-published UTC_Date and the `layoffs` evidence with
  the notice's US state code (new optional `LayoffNotice.state`).
- Rewrite each known-signal sentence in the Describer to state the values the reader returns,
  falling back to today's value-free sentence when the reader returns nothing.
- Add "NZ" and "Waikato" after "New Zealand" in the non-Ontario markers.

### Decision: how the Describer reads measured values

| Option | Numbers only from evidence | Core stays pure | Property 7 provable | Public type churn |
|---|---|---|---|---|
| A. Parse `text` with readers paired to the builders (chosen) | yes | yes | yes, see below | none beyond `LayoffNotice.state` |
| B. Add a structured `values` field to `EvidenceItem` | yes | yes | yes, but every new field must be validated like `text` | new field on a type used by `apps/web`, `apps/mcp`, census JSON and `arbitraryVerdict` |
| C. Recompute from `computedAt` and Weights_Config | no (breaks 2.12) | yes | yes | none |

**Chosen: A.** The reader is the exact inverse of the builder, defined next to it, so the format
lives in one place and a round-trip property (Property 3) catches drift. The cost is coupling
prose to the evidence wording: a later change to a template must change its reader in the same
file, and an evidence item written by an older build (for example a stored census verdict) whose
wording differs degrades to the value-free sentence instead of failing. Option B would give
cleaner reads but changes the public `EvidenceItem` shape that every consumer and the census
dataset depend on, which the brief does not need.

**Why Property 7 stays provable under A.** Every reader returns only values of these closed kinds:

- a **whole number**: a string matching `^(0|[1-9][0-9]*)$`, captured by an anchored pattern;
- a **calendar date**: three integers (year 0000–9999, month 1–12, valid day), which the
  Describer formats itself as a Display_Date with its own month-name table;
- a **Weights_Config literal**: an entry of `WEIGHTS.evergreen.phrases`,
  `WEIGHTS.ontario.markersOntario` or `WEIGHTS.ontario.usStateCodes`, chosen by equality or
  `phraseMatch` against the evidence, and returned as the config's own string, never the
  evidence substring;
- an **enumerated tag**: for example clone kind `"requisition" | "content"` or alive reason
  `"fresh" | "vacancy" | "pay"`, mapped by the Describer to its own wording.

So each prose sentence is an Apparition template plus digits, Display_Dates and config literals.
None of these can hold a Banned_Term if the config entries hold none, which a unit test pins
(see Unit Tests). No reader ever returns a substring of `text` or `quote` other than a digit run.

## Glossary

- **Bug_Condition (C)**: an input on which the unfixed code is wrong. Part C₁: a Verdict with a
  known-id Signal_Result that has nonzero points and readable measured values in its evidence,
  whose sentence omits them. Part C₂: a Signal evaluation whose evidence omits a value the prose
  must state (`age` first-published date, `layoffs` state). Part C₃: a location string that
  the original rule accepts as an Ontario_Location and that contains a Phrase_Match of "NZ" or
  "Waikato".
- **Property (P)**: the correct result on C: the sentence states the measured values from
  evidence (C₁), the evidence states the missing value (C₂), the location is not Ontario (C₃).
- **Preservation**: everything listed in bugfix.md 3.1–3.11: voice, no source text in prose,
  prose structure and point phrases, citations, signal points and evidence order, other
  location classifications, purity, and the existing tests.
- **F / F′**: the unfixed and fixed `describeVerdict`, Signals and `WEIGHTS`.
- **F_ontario(config)**: `ontarioSignal` run with a given Weights_Config. Because Signals take
  the config as an argument, `F_ontario(ORIGINAL_ONTARIO_CONFIG)` (the fixed code given the old
  marker list) reproduces the unfixed rule exactly and serves as the preservation oracle.
- **Builder / Reader**: the paired functions in `evidence-text.ts` that write and parse one
  evidence template. `read*(build*(v)) = v` for every valid `v`.
- **Measured value**: a number, date, config literal or tag a reader recovers from evidence.
- **Display_Date**: day without leading zero, English three-letter month, four-digit year,
  for example "12 Nov 2024" (bugfix.md, Introduction).
- **Value-free sentence**: the current `SIGNAL_TEMPLATES` sentence for an id, kept as the
  fallback (bugfix.md 2.11).
- **Signal_Order ids**: `age`, `refreshed`, `clones`, `evergreen`, `ontario`, `reposted`,
  `layoffs`, `alive`.

## Bug Details

### Bug Condition

Bug 1 shows whenever the Describer writes a sentence for a known signal id with nonzero points
whose evidence holds a measured value: `signalSentence(id, points)` takes no evidence argument,
so it cannot state any value. Bug 1 also has a data part: the `age` Signal builds its text from
`days` only, and `LayoffNotice` has no state field, so those values cannot reach the prose even
once the Describer reads evidence. Bug 2 shows for any location string that holds an Ontario
marker and "NZ" or "Waikato" and no other exclusion.

**Formal Specification:**
```
FUNCTION isBugCondition(X)
  INPUT: X is one of
         DescribeInput  { verdict: Verdict }
         SignalInput    { signalId, posting, board, external, now, config = WEIGHTS }
         LocationInput  { location: string }
  OUTPUT: boolean

  IF X is DescribeInput THEN                                    // C1
    RETURN EXISTS s IN listOf(X.verdict.signals) SUCH THAT
             s.id IN SignalOrderIds
             AND s.points is a number, not NaN, not 0
             AND readerFor(s.id)(s.evidence) is defined          // some measured value readable
  IF X is SignalInput THEN                                      // C2
    r := Signal[X.signalId](X.posting, X.board, X.external, X.now, X.config)
    RETURN (X.signalId = "age" AND r.points ≠ 0
              AND toUtcDate(X.posting.firstPublishedAt) matches ^\d{4}-\d{2}-\d{2}$)
        OR (X.signalId = "layoffs" AND r.points ≠ 0
              AND EXISTS qualifying notice n WITH n.state IN config.ontario.usStateCodes)
  IF X is LocationInput THEN                                    // C3
    RETURN isOntarioLocation(X.location, markersOntario, ORIGINAL_NON_ONTARIO, usState)
           AND (phraseMatch(X.location, "NZ") ≠ null
                OR phraseMatch(X.location, "Waikato") ≠ null)
END FUNCTION
```

`ORIGINAL_NON_ONTARIO` is today's list: "California", "USA", "U.S.", "US", "United States",
"New Zealand", "Bermuda", "United Kingdom", "UK", "England", "Belgium".

On C₁ the unfixed prose is wrong for every known id, because `signalSentence` never states a
value. The exploration test targets the `age` part, where the value is always readable for
scorer-produced Verdicts (the unfixed `age` evidence already states "open for N days").

### Examples

- **Age (brief example).** `firstPublishedAt` = 2024-11-12T00:00:00Z, `now` =
  2026-11-24T00:00:00Z (742 days). Unfixed prose: "The board's records show this posting has
  been open for a long time, adding 40 points." Expected: "The board's records show this posting
  has been open for 742 days (first published 12 Nov 2024), adding 40 points."
- **Age evidence.** Unfixed `text`: "This posting has been open for 742 days since it was first
  published." Expected: "This posting has been open for 742 days since it was first published on
  2024-11-12."
- **Clones.** Evidence "This posting is one of 6 postings on this board that share the same
  requisition ID, …". Unfixed prose: "…lists several postings…". Expected: states 6 and "the same
  requisition ID".
- **Evergreen.** Evidence names "talent community". Expected prose quotes "talent community";
  unfixed says "talent-pool wording".
- **Layoffs.** Notice dated 2026-03-01, 120 workers, `state: "CA"`. Expected evidence: "A WARN
  layoff notice from CA dated 2026-03-01 was matched to this employer. It lists 120 affected
  workers." Expected prose states CA, 1 Mar 2026 and 120.
- **Ontario.** `locations: ["Hamilton, NZ"]`, `now` ≥ 2026-01-01, description without a
  Vacancy_Statement. Unfixed: 10 points and the missing-disclosure evidence. Expected: 0 points,
  no evidence. Same for "Hamilton, Waikato" and "hamilton, nz".
- **Edge: unreadable evidence.** An `age` Signal_Result with 25 points whose evidence `text` is
  "scam scam" (adversarial `arbitraryVerdict`). Expected: the value-free sentence, unchanged
  from today, with no word of the evidence in it.
- **Edge: date out of Display range.** `firstPublishedAt` in year 275760: the evidence states
  the days but `toUtcDate` gives an expanded year, so the `age` evidence keeps today's text and
  the prose states the days without the "(first published …)" part.

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**

- Property 7 (Voice) from `.kiro/specs/core-engine/design.md`: `describeVerdict` never throws
  and its prose holds no Banned_Term for any `arbitraryVerdict` input (bugfix.md 3.1).
- No verbatim title, quote, location string, company name, board token or URL in the prose
  (3.2).
- Prose structure: opening sentence, signal sentences in `signals` order for nonzero points,
  "No signals…" sentence, Next_Step_Sentence for `haunted`/`likely-ghost`, Coverage_Statement
  (3.3); the generic sentence for unknown ids (3.4); the point phrase at the end of each signal
  sentence (3.5).
- Citations and non-mutation of the Verdict (3.6).
- Every Signal's points, evidence count, evidence order, `sourceUrl`, `retrievedAt` and `quote`,
  and so every `score`, `rawScore` and `band`, except `ontario` on NZ/Waikato strings (3.7).
- Ontario classification of every location without an NZ/Waikato Phrase_Match (3.8).
- Evidence `text` built only from Apparition templates, numbers, UTC_Dates and config entries
  (3.9); purity and the deeply frozen Weights_Config (3.10); all existing tests except the pins
  listed in 3.11.

**Scope:**

All inputs where `isBugCondition` is false keep their current results. This includes:

- Verdicts whose nonzero signals have unknown ids, or whose evidence yields no measured value
  (adversarial or hand-built evidence): the prose is byte-identical to today.
- Every Signal's numeric output and evidence metadata, for all inputs except the C₃ locations.
- Evidence `text` of `refreshed`, `clones`, `evergreen`, `ontario`, `reposted` and `alive`:
  byte-identical (only `age` gains a date clause; `layoffs` gains a state clause only when a
  valid state is given).
- Location strings without an NZ/Waikato Phrase_Match.

## Hypothesized Root Cause

1. **The Describer ignores evidence when writing signal sentences.** `signalSentence(id,
   points)` in `describe.ts` has no evidence parameter. `SIGNAL_TEMPLATES` holds one fixed
   string per id. The loop in `describeVerdict` reads `evidence` only for citations. This is a
   direct consequence of core-engine Requirement 25.7, which kept all evidence-derived content
   out of the prose to make Property 7 easy to prove; numbers and config literals were never
   distinguished from source text.
2. **The `age` evidence omits the first-published date.** `ageSignal` builds `text` from `days`
   only (`age.ts`, evidence literal), per core-engine 13.5 as written.
3. **`LayoffNotice` has no state.** `types.ts` defines `employer`, `noticeDate`, `location`,
   `affectedCount` only, and `evidenceText` in `layoffs.ts` takes a date and a count. The state
   cannot be taken from `location`, which is source text.
4. **Incomplete non-Ontario markers.** `markersNonOntario` in `weights.ts` follows core-engine
   17.3, which lists "New Zealand" only. `isOntarioLocation` is correct; its data is not. The
   test `ontario.test.ts` "pins 'Hamilton, NZ' as an Ontario_Location" locks the wrong result in.

## Correctness Properties

Property 1: Bug Condition - Verdict prose states measured values, and NZ/Waikato locations are not Ontario

_For any_ input where the bug condition holds (isBugCondition returns true), the fixed code SHALL
produce the correct result: for a DescribeInput, the sentence for each known-id signal with
nonzero points states every measured value its evidence yields (for `age`: "open for N days"
with N exactly the whole number stated in the `age` evidence, plus "(first published D)" when the
evidence states a displayable date), each number taken only from that signal's evidence; for a
SignalInput, the `age` evidence states the first-published UTC_Date and the `layoffs` evidence
states the valid state code; for a LocationInput, the `ontario` Signal gives 0 points and no
evidence for a Posting whose only Ontario-looking location is that string.

**Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 2.10, 2.11, 2.12, 2.13, 2.14, 2.15**

Property 2: Preservation - Unchanged scores, classification, structure and voice

_For any_ input where the bug condition does NOT hold (isBugCondition returns false), the fixed
code SHALL produce the same result as the original code, preserving: for every scoring input,
each Signal_Result's points, evidence count, evidence order, `sourceUrl`, `retrievedAt` and
`quote` (so `score`, `rawScore` and `band`) unless a location is a C₃ string; for every location
string without an NZ/Waikato Phrase_Match, the same Ontario classification as
`F_ontario(ORIGINAL_ONTARIO_CONFIG)`; for every Verdict, the same citations, the same prose
structure and point phrases, byte-identical prose when no signal yields a measured value, and
no Banned_Term in the prose (Property 7 of core-engine continues to hold).

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 3.11**

Property 3: Evidence round trip - every reader inverts its builder

_For any_ valid measured values of a signal template (whole numbers of any size, dates the
builder accepts, Weights_Config literals, enumerated tags), the reader in `evidence-text.ts`
SHALL return exactly those values from the builder's text; and _for any_ string, every reader
SHALL return only `undefined` or values of the closed kinds (digit strings, in-range calendar
dates, Weights_Config entries by identity, enumerated tags), never throwing.

**Validates: Requirements 2.11, 2.12, 3.1, 3.2, 3.9**

## Fix Implementation

### Changes Required

Assuming the root cause analysis is correct:

**File**: `packages/core/src/evidence-text.ts` (new, internal, not exported from `index.ts`)

**Functions**: one builder/reader pair per template, plus `displayDate`.

1. **Builders** (moved verbatim from the Signals, so existing text is byte-identical):
   `ageText(days, date?)`, `refreshedText(updated, published)`, `clonesText(count, kind)`,
   `evergreenText(phrase)`, `layoffText(date, count?, state?)`, `repostCaptureText(date, count)`,
   `repostSpanText(start, end, days)`, `aliveFreshText(days, freshUnderDays)`, plus the two
   fixed alive sentences as constants.
2. **Readers**: each takes `unknown`, never throws (uses `typeof` checks and anchored,
   non-backtracking patterns: literal template text around `(0|[1-9][0-9]*)` and
   `([0-9]{4})-([0-9]{2})-([0-9]{2})`), and returns the closed-kind values or `undefined`.
   - `readEvergreenPhrase(text, phrases)`: returns the first `p` in `phrases` with
     `text === evergreenText(p)`. No parsing of the quoted part at all.
   - `readLayoffState(text, codes)`: captures `[A-Z]{2}` and returns the matching entry of
     `codes`, or `undefined`.
   - `readOntarioMarker(quote, markers)`: the first marker in config order with
     `phraseMatch(quote, marker) !== null`, returned as the config string. `quote` is never
     returned.
   - Dates are returned as `{ y, m, d }` only after a `Date.UTC` round-trip check, so
     "2025-02-30" is rejected.
3. **`displayDate({ y, m, d })`**: `${d} ${MONTHS[m - 1]} ${y4}` with a fixed
   `MONTHS = ["Jan", …, "Dec"]` table and the year padded to four digits.

**File**: `packages/core/src/signals/age.ts`

**Function**: `ageSignal`

1. **Add the date**: compute `toUtcDate(firstPublishedAt)`. When it matches
   `^\d{4}-\d{2}-\d{2}$`, write `ageText(days, date)`: "This posting has been open for N days
   since it was first published on YYYY-MM-DD." Otherwise write `ageText(days)`, today's text.
   Points, `sourceUrl`, `retrievedAt` unchanged (bugfix.md 2.2, 3.7).

**Files**: `packages/core/src/types.ts`, `packages/core/src/signals/layoffs.ts`

1. **`LayoffNotice.state?: string`**: optional, documented as a two-letter US state or territory
   code. Absent means unknown. Exported type gains one optional field; no consumer breaks.
2. **`evidenceText`**: when `notice.state` is a string equal to an entry of
   `config.ontario.usStateCodes`, write "A WARN layoff notice from XX dated YYYY-MM-DD was
   matched to this employer." Otherwise today's text exactly. The written code is the config's
   entry. Points, order, `sourceUrl`, `retrievedAt` and `quote` unchanged (2.9).

**Files**: `refreshed.ts`, `clones.ts`, `evergreen.ts`, `reposted.ts`, `alive.ts`

1. **Use the builders**: replace inline template literals with the builder calls. No change to
   output text (checked by the existing pinned tests and Property 2).

**File**: `packages/core/src/weights.ts`

1. **Markers**: `markersNonOntario` becomes "California", "USA", "U.S.", "US", "United States",
   "New Zealand", "NZ", "Waikato", "Bermuda", "United Kingdom", "UK", "England", "Belgium"
   (2.15). `ontario.ts` needs no code change: `matchesAny` already does case-insensitive
   Phrase_Matches. Accepted side effect: any location with a standalone "nz" token is excluded;
   no Ontario place name has one.

**File**: `packages/core/src/describe.ts`

**Functions**: `signalSentence`, `describeVerdict`, new `measuredSentence(id, evidence, points)`

1. **Pass evidence**: in the loop, call `measuredSentence(id, listOf(read(signal,
   "evidence")), points)`. It returns a sentence start or `undefined`; on `undefined`, use the
   current `signalSentence` unchanged (2.11, 3.4).
2. **Per-id sentence starts** (the point phrase and full stop are still appended by
   `pointsPhrase`, 3.5). Each states only the values its reader returned:
   - `age`: "The board's records show this posting has been open for N days (first published
     D)". The parenthetical is dropped when no displayable date was read. N is the digit string
     from the first evidence item whose `text` the age reader accepts.
   - `refreshed`: "The board shows an update on D₁ to a posting first published on D₂".
   - `clones`: "The board lists N postings that share the same requisition ID" or "… the same
     title and description".
   - `evergreen`: 'The description uses the phrase "p₁"' (and ', "p₂"' … in evidence order)
     ', wording often used for a pool of future candidates'.
   - `ontario`: "No existing-vacancy statement was found in this posting located in M", with M
     the Ontario marker from `readOntarioMarker(evidence[0].quote, WEIGHTS.ontario.markersOntario)`.
   - `reposted`: "Internet Archive records show N posting IDs with this title, captured from D₁
     to D₂" and/or "listed from D₃ to D₄, L days without a break", joined with "and".
   - `layoffs`: "A WARN layoff notice [from XX] dated D[, listing N affected workers,] was found
     for this employer", one clause per notice in evidence order joined with "; ".
   - `alive`: "The records show signs of life: " + reasons in evidence order ("the posting was
     first published N days ago", "it states that it is for an existing vacancy", "it lists a
     pay range").
   A signal sentence is the measured form when at least one value is read; values that cannot be
   read are left out of it.
3. **No recomputation**: `measuredSentence` reads nothing but the evidence and `WEIGHTS` lists
   (2.12). It never reads `computedAt`, `score` or `rawScore`.
4. **Header comment**: update the Voice note to list the four closed kinds of filler.

**File**: `.kiro/specs/core-engine/requirements.md`

1. **Amend** 13.5, 17.3, 19.3, 25.1 and 25.7 as listed in bugfix.md, Introduction.

**Pinned tests to update** (bugfix.md 3.11): `test/signals/ontario.test.ts` (the "Hamilton, NZ"
pin flips to 0 points), `test/weights.test.ts` (marker list), `test/signals/age.test.ts` and
`test/signals/layoffs.test.ts` (evidence text where a date or state now appears),
`test/describe.test.ts` line 70 ("open for a long time" becomes "open for 400 days"; the fixture
at line 32 has no date, so no parenthetical).

**Test support**: `test/arbitraries.ts` gains an optional `state` on generated Layoff_Notices
(valid codes, invalid codes, banned strings) and, inside `arbitraryVerdict`, evidence `text`
shaped like each template with adversarial fillers (for example
`The posting uses the phrase "scam", …` and `A WARN layoff notice from XX…` with a banned XX),
so Property 7 exercises the readers.

## Testing Strategy

### Validation Approach

First run an exploration test on the unfixed code and watch it fail, which confirms the root
causes above. Then apply the fix and run the same test, the preservation property and the full
suite. Test commands run from the repo root, one at a time; the root `vitest.config.ts` and
`packages/core/vitest.config.ts` already set `maxWorkers: 4, minWorkers: 1`, so no extra flag
is needed and no two vitest processes run in parallel.

### Exploratory Bug Condition Checking

**Goal**: surface counterexamples on the UNFIXED code. If a case passes unexpectedly, the root
cause is wrong and must be re-examined before fixing.

**Test Plan**: new file `packages/core/test/verdict-specifics.props.test.ts`, test titles naming
"Property 1: Bug Condition". Run it alone on the unfixed code:
`npx vitest --run packages/core/test/verdict-specifics.props.test.ts`.

**Test Cases**:

1. **Age prose states days (property)**: generate `arbitraryScoringInput({ biased: true })`,
   score it, keep Verdicts whose `age` result has nonzero points (`fc.pre`). Read N from the
   `age` evidence with `/open for (0|[1-9][0-9]*) days/` and also check
   `N = floor(max(0, (now − firstPublishedAt) / DAY))` from the input. Assert some prose line
   contains `open for ${N} days`. Will fail on unfixed code ("a long time").
2. **Age brief example**: 2024-11-12 → 2026-11-24. Assert the prose line contains
   "open for 742 days (first published 12 Nov 2024)". Will fail on unfixed code.
3. **Hamilton, NZ (property and examples)**: for the fixed strings "Hamilton, NZ",
   "Hamilton, Waikato", "hamilton, nz", and generated `${ontarioMarker}, ${variant}` with
   `variant` from "NZ", "nz", "Waikato", "WAIKATO", call `ontarioSignal` with `WEIGHTS`, `now` ≥
   2026-01-01, a non-empty description without a Vacancy_Statement and a valid source. Assert 0
   points and no evidence. Will fail on unfixed code (10 points).
4. **Age evidence date (edge)**: for `firstPublishedAt` in years 0000–9999 with nonzero age
   points, assert the evidence contains "first published on YYYY-MM-DD". Will fail on unfixed
   code.

**Expected Counterexamples**:

- Prose "…open for a long time, adding N points." with no digits for the days.
- `ontarioSignal` returning 10 points for "Hamilton, NZ".
- Confirms causes 1, 2 and 4; cause 3 is confirmed by the type (no `state` field).

### Fix Checking

**Goal**: for all inputs where the bug condition holds, the fixed code gives the expected result.

**Pseudocode:**
```
FOR ALL X WHERE isBugCondition(X) DO
  IF X is DescribeInput THEN
    prose := describeVerdict_fixed(X.verdict).prose
    FOR EACH known-id signal s WITH nonzero points DO
      v := readerFor(s.id)(s.evidence)
      IF v defined THEN ASSERT sentenceFor(s) states every value in v, formatted as above
      ASSERT every digit run in sentenceFor(s) other than the point value occurs in v
    END FOR
  IF X is SignalInput THEN
    r := Signal_fixed[X.signalId](...)
    ASSERT r.evidence states the first-published UTC_Date (age) or the state code (layoffs)
  IF X is LocationInput THEN
    ASSERT ontarioSignal_fixed(postingAt(X.location), …, WEIGHTS).points = 0
END FOR
```

The second assertion in the DescribeInput branch checks 2.12: the prose holds no number that the
evidence does not state.

### Preservation Checking

**Goal**: for all inputs where the bug condition does NOT hold, the fixed code gives the same
result as the original.

**Pseudocode:**
```
FOR ALL X WHERE NOT isBugCondition(X) DO
  IF X is LocationInput THEN
    ASSERT ontarioSignal(postingAt(X.location), …, ORIGINAL_ONTARIO_CONFIG)
         = ontarioSignal(postingAt(X.location), …, WEIGHTS)
  IF X is a scoring input with no C3 location THEN
    ASSERT for each i: score_fixed(X).signals[i] equals the original in points, evidence
           length, and each item's sourceUrl, retrievedAt, quote
           AND score, rawScore, band are equal
  IF X is DescribeInput THEN
    ASSERT describeVerdict_fixed(X.verdict) = describeVerdict_original(X.verdict)
END FOR
```

`ORIGINAL_ONTARIO_CONFIG` is `WEIGHTS` with `ontario.markersNonOntario` set back to the old
list, which reproduces the original rule because Signals take the config as an argument. For the
scoring branch, the original signal numbers are recorded as a snapshot from the unfixed code
before the fix, over a fixed fast-check seed, and compared after. For the DescribeInput branch,
the original prose for value-free Verdicts is today's fixed sentence per id, so the test
rebuilds it from the value-free templates kept in `describe.ts`.

**Testing Approach**: property-based testing fits preservation here because the input space
(postings, boards, histories, notices, adversarial Verdicts) is large and the existing
generators in `test/arbitraries.ts` already cover its edges (non-finite numbers, invalid
sources, banned strings).

**Test Plan**: observe on the UNFIXED code first, record the snapshot, then write the
properties.

**Test Cases**:

1. **Ontario classification**: generated location strings from Ontario markers, non-Ontario
   markers, ", XX" state codes and "ON" tokens, filtered to no NZ/Waikato Phrase_Match, plus the
   fixed list in bugfix.md 3.8. Same points as `ORIGINAL_ONTARIO_CONFIG`.
2. **Signal numbers**: same points, evidence metadata and band for scorer inputs with no C₃
   location.
3. **Describer structure**: for any `arbitraryVerdict`, sentence count, sentence order, the
   point phrase ending each signal sentence, the opening and closing sentences, and the citation
   list are as before; for Verdicts where no reader returns a value, prose is byte-identical.
4. **Voice**: existing `test/voice.props.test.ts` (core-engine Property 7) runs unchanged, now
   with template-shaped adversarial evidence from the extended `arbitraryVerdict`.

### Unit Tests

- `test/evidence-text.test.ts`: each builder's exact text (pins today's wording for the six
  unchanged templates); each reader on its builder's output, on near-misses (extra spaces,
  leading zeros, "2025-02-30", year "+275760"), and on non-strings.
- A config test: no entry of `evergreen.phrases`, `ontario.markersOntario` or
  `ontario.usStateCodes` matches a Banned_Term pattern. This is the premise of the Property 7
  argument.
- `test/describe.test.ts`: one example per signal id with the expected measured sentence, the
  fallback for unreadable evidence, the age sentence without a date, an ontario `quote`
  containing a Banned_Term next to "Toronto" (prose says "Toronto" only), and layoffs with an
  invalid state.
- `test/signals/ontario.test.ts`: the flipped "Hamilton, NZ" pin plus "Hamilton, Waikato";
  `test/signals/age.test.ts` and `test/signals/layoffs.test.ts`: new evidence text with and
  without date/state.

### Property-Based Tests

All in `*.props.test.ts`, titles naming the property, run by `npm run test:props`:

- `test/verdict-specifics.props.test.ts`, "Property 1: Bug Condition": the exploration cases
  above, which then become the fix check (prose values for every known id, evidence date and
  state, NZ/Waikato).
- `test/verdict-specifics.props.test.ts`, "Property 2: Preservation": classification oracle,
  signal-number snapshot, Describer structure.
- `test/evidence-text.props.test.ts`, "Property 3: Evidence round trip": builder/reader
  inverses and the closed-kind output of readers on arbitrary strings.

### Integration Tests

- `test/score.test.ts` / `test/report.test.ts`: score a recorded Lever fixture board and
  describe each Verdict; every `age` sentence with nonzero points states its days, and every
  number in the prose appears in that signal's evidence.
- `test/index.test.ts`: the public exports are unchanged apart from `LayoffNotice.state`
  (`evidence-text.ts` is not exported).
- Full suite after the fix, one command at a time from the repo root: `npm test`, then
  `npm run test:props`, then `npm run typecheck`, then `npm run lint`.
