# Brief 04: bugfix spec `verdict-specifics` (spec mode, bugfix)

Found while reviewing `describeVerdict` on a real board (a Lever company where the median posting had been
open for 526 days):

## Bug 1: the verdict prose hides the measured values
`describeVerdict` produced "The board's records show this posting has been open for a long time, adding 40 points."
A job seeker can't check "a long time". The evidence items carry the exact values, but the prose drops them.
This breaks the product rule that every claim is specific and checkable.

**Expected:** each prose line for a signal with nonzero points states the measured value:
- `age`: the days open and the first-published date, e.g. "open for 742 days (first published 12 Nov 2024)"
- `clones`: how many postings share the requisition or wording
- `evergreen`: the matched phrase, in quotes
- `refreshed`: both dates
- `ontario`: the matched location
- `layoffs`: the notice's state, date and headcount
- `reposted`: the number of distinct ids and the date range
- `alive`: the specific reason

Numbers come only from the evidence, never recomputed separately.

## Bug 2: "Hamilton, NZ" is treated as Ontario
The non-Ontario markers include "New Zealand" but not "NZ" (or "Waikato"), so "Hamilton, NZ" gets the Ontario
signal. Expected: "NZ" and "Waikato" exclude it, like "New Zealand" does. Update the requirement, `weights.ts` and the pinned test.

## Bugfix workflow
1. Start with an exploration property test that **fails on the current code**. Bug 1: for any verdict where the
   age signal has nonzero points, the prose contains the integer number of days open. Bug 2: "Hamilton, NZ" gets no
   Ontario points.
2. Fix both bugs.
3. Show the same tests passing.
4. Keep Property 7 (voice) and every existing test green, and run with the vitest worker cap.
