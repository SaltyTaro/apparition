# Bugfix Requirements Document

## Introduction

Two defects in `packages/core`, found while reviewing verdicts for a real Lever board whose median
posting had been open for 526 days (brief: `docs/briefs/04-bugfix-verdict-specifics.md`).

**Bug 1: the verdict prose hides the measured values.** `describeVerdict` writes one sentence per
signal with nonzero points, but each sentence is a fixed template ("The board's records show this
posting has been open for a long time, adding 40 points."). The evidence items hold the exact
values (days open, clone count, matched phrase, dates), and the prose drops them. A job seeker
cannot check "a long time". This breaks the product rule that every claim is specific and
checkable. Two values the brief asks for are not in the evidence at all today: the `age` evidence
does not state the first-published date, and the `layoffs` evidence does not state the notice's
state.

**Bug 2: "Hamilton, NZ" is treated as an Ontario location.** The non-Ontario markers include
"New Zealand" but not "NZ" or "Waikato", so a posting located in "Hamilton, NZ" or
"Hamilton, Waikato" gets the `ontario` signal's 10 points and a "missing disclosure" evidence item.
The current test suite pins this wrong behavior
(`packages/core/test/signals/ontario.test.ts`, "pins 'Hamilton, NZ' as an Ontario_Location").

**Constraint that shapes the fix: the voice property.** Core-engine Requirement 25.7 keeps all
posting-sourced text (titles, quotes, location strings, company names, board tokens, URLs) out of
the prose, because Property 7 (Voice) must hold even when an adversarial posting puts Banned_Terms
in evidence `text` or `quote`. The brief asks for the matched evergreen phrase and the matched
Ontario location in the prose. Both can be stated without copying source text: the matched
evergreen phrase is always an entry of the Weights_Config evergreen phrase list, and the matched
Ontario location can be stated as the Weights_Config Ontario marker that matched (for example
"Toronto"), never the verbatim location string. Likewise a layoff notice's state is stated only as
a Weights_Config US state code. So the prose may contain numbers, Describer-formatted dates, and
literal Weights_Config list entries, and still no source-derived string.

**Core-engine requirements this fix amends** (`.kiro/specs/core-engine/requirements.md`):

- 13.5 (`age` evidence): also states the first-published date.
- 17.3 (non-Ontario markers): adds "NZ" and "Waikato" after "New Zealand".
- 19.3 (`layoffs` evidence): also states the notice's state when it is a known US state code; the
  Layoff_Notice gains an optional state.
- 25.1 (signal sentences): each sentence for a known signal id states the measured values from that
  signal's evidence.
- 25.7 (prose sources): prose may also contain Describer-formatted dates and literal Weights_Config
  entries (evergreen phrases, Ontario markers, US state codes) selected by matching the evidence;
  verbatim titles, quotes, location strings, company names, board tokens and URLs stay out.

In this document, a **Display_Date** is a UTC calendar date written as the day of the month without
a leading zero, the English three-letter month abbreviation, and the four-digit year, for example
"12 Nov 2024".

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN a Verdict's `age` Signal_Result has nonzero points THEN the system writes "has been open for a long time" and states neither the number of days open nor the first-published date, although the evidence states "open for N days"

1.2 WHEN the `age` Signal returns nonzero points THEN the system writes an Evidence_Item that states the days open but not the first-published date, so no evidence item carries that date for the prose to cite

1.3 WHEN a Verdict's `refreshed` Signal_Result has nonzero points THEN the system writes "a recent update to a posting that has been open for months" and states neither the update date nor the first-published date

1.4 WHEN a Verdict's `clones` Signal_Result has nonzero points THEN the system writes "several postings" and states neither the clone count nor whether the postings share a requisition ID or the same title and description

1.5 WHEN a Verdict's `evergreen` Signal_Result has nonzero points THEN the system writes "talent-pool wording" and does not state which phrase matched

1.6 WHEN a Verdict's `ontario` Signal_Result has nonzero points THEN the system writes "this Ontario posting" and does not state which Ontario location matched

1.7 WHEN a Verdict's `reposted` Signal_Result has nonzero points THEN the system writes "reposted or listed for a long time" and states neither the number of distinct posting IDs nor the date range of the archived records

1.8 WHEN a Verdict's `layoffs` Signal_Result has nonzero points THEN the system writes "A recent state layoff notice was found" and states neither the notice's state, its date, nor its headcount

1.9 WHEN the `layoffs` Signal returns nonzero points THEN the system writes Evidence_Items that do not state the notice's state, because a Layoff_Notice has no state field

1.10 WHEN a Verdict's `alive` Signal_Result has nonzero points THEN the system writes "signs of life, such as a recent first publication, an existing-vacancy statement or a published pay range" and does not state which of those reasons applied

1.11 WHEN a Posting location string contains "NZ" as a Phrase_Match together with an Ontario marker (for example "Hamilton, NZ") and no other exclusion applies THEN the system treats it as an Ontario_Location and, from 2026-01-01T00:00:00Z on, gives the `ontario` Signal 10 points when no Vacancy_Statement is present

1.12 WHEN a Posting location string contains "Waikato" as a Phrase_Match together with an Ontario marker (for example "Hamilton, Waikato") and no other exclusion applies THEN the system treats it as an Ontario_Location and, from 2026-01-01T00:00:00Z on, gives the `ontario` Signal 10 points when no Vacancy_Statement is present

### Expected Behavior (Correct)

2.1 WHEN a Verdict's `age` Signal_Result has nonzero points THEN the system SHALL write a sentence stating "open for N days (first published D)", where N is the whole number of days stated in that signal's evidence and D is the first-published date stated in that evidence, written as a Display_Date

2.2 WHEN the `age` Signal returns nonzero points THEN the system SHALL write an Evidence_Item that states both the days open, `floor(Posting_Age)`, and the first-published date as a UTC_Date, with unchanged points, `sourceUrl` and `retrievedAt`

2.3 WHEN a Verdict's `refreshed` Signal_Result has nonzero points THEN the system SHALL write a sentence stating the update date and the first-published date taken from that signal's evidence, each written as a Display_Date

2.4 WHEN a Verdict's `clones` Signal_Result has nonzero points THEN the system SHALL write a sentence stating the clone count taken from that signal's evidence and whether the postings share a requisition ID or the same title and description

2.5 WHEN a Verdict's `evergreen` Signal_Result has nonzero points THEN the system SHALL write a sentence stating, in double quotes, each matched phrase, where a matched phrase is written only as the literal Weights_Config evergreen phrase that the evidence names, in evidence order

2.6 WHEN a Verdict's `ontario` Signal_Result has nonzero points THEN the system SHALL write a sentence stating the matched Ontario location as the literal Weights_Config Ontario marker that matches the first evidence item's `quote` (the first marker in Weights_Config order that matches), and SHALL never copy the `quote` itself into the prose

2.7 WHEN a Verdict's `reposted` Signal_Result has nonzero points THEN the system SHALL write a sentence stating the number of distinct posting IDs and the earliest and latest capture dates when the evidence includes capture items, and the listing span's start date, end date and length in days when the evidence includes a listing-span item, with every number and date taken from that signal's evidence and every date written as a Display_Date

2.8 WHEN a Verdict's `layoffs` Signal_Result has nonzero points THEN the system SHALL write a sentence stating, for each notice in evidence order, its date as a Display_Date, its affected-worker count when the evidence states one, and its state when the evidence states one, with the state written only as a literal Weights_Config US state code

2.9 WHEN the `layoffs` Signal returns nonzero points for a Layoff_Notice whose optional state is one of the Weights_Config US state codes THEN the system SHALL state that code in the notice's Evidence_Item `text`, and WHEN the state is absent or not one of those codes THEN the system SHALL omit it, with unchanged points, order, `sourceUrl`, `retrievedAt` and `quote`

2.10 WHEN a Verdict's `alive` Signal_Result has nonzero points THEN the system SHALL write a sentence naming each applied reason in evidence order: the posting was first published N days ago (with N taken from the evidence) when the posting is fresh, the posting states that it is for an existing vacancy, and the posting lists a pay range

2.11 WHEN a known signal id has nonzero points but its evidence does not yield a measured value the Describer can read (missing, malformed or adversarial evidence) THEN the system SHALL write that signal's current value-free sentence instead, never throwing and never copying evidence `text` or `quote` into the prose

2.12 WHEN the Describer states a number in the prose THEN the system SHALL take it only from the signal's Evidence_Items, and SHALL never recompute it from the Verdict's `computedAt`, `score`, `rawScore` or the Weights_Config

2.13 WHEN a Posting location string contains "NZ" as a case-insensitive Phrase_Match (for example "Hamilton, NZ") THEN the system SHALL treat that string as not an Ontario_Location, as it does for "New Zealand"

2.14 WHEN a Posting location string contains "Waikato" as a case-insensitive Phrase_Match (for example "Hamilton, Waikato") THEN the system SHALL treat that string as not an Ontario_Location, as it does for "New Zealand"

2.15 WHEN the Weights_Config is read THEN the system SHALL list the non-Ontario markers exactly as "California", "USA", "U.S.", "US", "United States", "New Zealand", "NZ", "Waikato", "Bermuda", "United Kingdom", "UK", "England", "Belgium"

### Unchanged Behavior (Regression Prevention)

3.1 WHEN the Describer receives any Verdict, including Verdicts with non-finite numbers, invalid sources, and Banned_Terms in signal ids, labels, evidence `text`, evidence `quote` and board tokens THEN the system SHALL CONTINUE TO return without throwing and return prose containing no Banned_Terms (Property 7: Voice)

3.2 WHEN the Describer receives any Verdict THEN the system SHALL CONTINUE TO keep verbatim posting titles, evidence quotes, location strings, company names, board tokens and URLs out of the prose

3.3 WHEN the Describer receives any Verdict THEN the system SHALL CONTINUE TO open with the score and Band display name sentence, write signal sentences in `signals` order for nonzero points only, add the Next_Step_Sentence for `haunted` and `likely-ghost`, add the "No signals were found in the available records." sentence when no signal has nonzero points, and end with the Coverage_Statement

3.4 WHEN a nonzero Signal_Result has an id outside Signal_Order THEN the system SHALL CONTINUE TO describe it with the generic template that states only its point value

3.5 WHEN a signal sentence is written THEN the system SHALL CONTINUE TO end it with the point phrase ("adding N points", "adding 1 point", "lowering the score by N points", or the unreadable-points phrase)

3.6 WHEN the Describer receives any Verdict THEN the system SHALL CONTINUE TO return the same citation list (one entry per distinct Valid_Source URL, first-seen order, ISO 8601 `Z` retrieval time) and leave the Verdict unmodified

3.7 WHEN any Signal is evaluated THEN the system SHALL CONTINUE TO return the same points, evidence count, evidence order, `sourceUrl`, `retrievedAt` and `quote` as before, so every Verdict's `score`, `rawScore` and `band` are unchanged except for the `ontario` Signal on location strings matched by "NZ" or "Waikato"

3.8 WHEN a location string contains no "NZ" or "Waikato" Phrase_Match THEN the system SHALL CONTINUE TO classify it as an Ontario_Location or not exactly as before, including "Hamilton, ON", bare "Hamilton", "Toronto, ON" and "Ottawa" as Ontario, and "Hamilton, New Zealand", "Hamilton, Bermuda", bare "London", "London, UK", "Ontario, CA" and "Waterloo, IA" as not Ontario

3.9 WHEN a Signal writes Evidence_Item `text` THEN the system SHALL CONTINUE TO use only Apparition-authored templates, numbers, UTC_Dates and Weights_Config entries, with no Banned_Terms, and keep source-derived text only in `quote`

3.10 WHEN the Describer, the Signals, the Scorer or the Weights_Config are used THEN the system SHALL CONTINUE TO be Pure_Modules with no I/O, no clock and no randomness, and the Weights_Config SHALL CONTINUE TO be deeply frozen

3.11 WHEN `npm test`, `npm run test:props`, `npm run typecheck` and `npm run lint` run with the vitest worker cap THEN the system SHALL CONTINUE TO pass every existing test, except pinned expectations deliberately updated by this fix (the "Hamilton, NZ" pin, the pinned Weights_Config marker list, the pinned `age` and `layoffs` evidence text, and pinned describe prose such as "open for a long time")
