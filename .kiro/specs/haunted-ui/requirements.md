# Requirements Document

## Introduction

`haunted-ui` is `apps/web`, the Next.js App Router site for Apparition. A visitor pastes a job-posting
URL (Greenhouse, Lever or Ashby) or a company name; the Web_App uses the Core_Library
(`packages/core`) to read the public board and score the posting, then renders the result as a
haunted interface in which **ghostliness is data**: each Ghost_Card's opacity, blur, drift and
flicker come from its evidence score. The pointer and keyboard focus act as a Lantern that reveals
each card's strongest evidence. Every claim about a posting or employer shows its source link and
its UTC retrieval time, and all copy follows the "evidence, not accusations" voice rule.

These requirements are derived from `design.md` (same directory) and
`docs/briefs/02-haunted-ui.md`, and follow `.kiro/steering/` (`product.md`, `tech.md`,
`structure.md`, `haunted-design.md`, `demo-script.md`, `legal-signals.md`). The Web_App uses only
the Core_Library public API listed in `.kiro/specs/core-engine/design.md` and never re-implements
scoring. Section **Assumptions and Dependencies** at the end records the design's open questions and
how these requirements resolve them.

## Glossary

- **Web_App**: the Next.js application in `apps/web` (App Router, `output: "standalone"`, Node runtime).
- **Core_Library**: the workspace package `packages/core`, used only through its public API (`fetchBoard`, `score`, `boardReport`, `describeVerdict`, `parsePostingUrl`, `formatPostingUrl`, `candidateBoardTokens`, `createPoliteFetch`, `WEIGHTS` and the exported types).
- **Home_Page**: the page at `/`.
- **Check_Page**: the page at `/check?url=…` ("the séance") showing one posting's Verdict.
- **Company_Page**: the page at `/company/[provider]/[board]` ("the haunting") showing a whole board.
- **Census_Page**: the page at `/census` showing the Ghost Census 2026.
- **About_Page**: the page at `/about`.
- **Check_API**: the route handler `GET /api/check?url=`.
- **Company_API**: the route handler `GET /api/company?provider=&board=`.
- **Resolve_API**: the route handler `GET /api/resolve?q=`.
- **Census_API**: the route handler `GET /api/census[?format=csv]`.
- **API_Routes**: Check_API, Company_API, Resolve_API and Census_API together.
- **Verdict**: the Core_Library `Verdict` (integer `score` 0–100, `band`, ordered `signals`, `computedAt`).
- **Band**: one of `alive` (0–24), `restless` (25–49), `haunted` (50–74), `likely-ghost` (75–100).
- **Band_Label**: the display name of a Band: "Alive", "Restless", "Haunted" or "Likely ghost".
- **Score_Label**: the text `<Band_Label> · <score>`, for example "Haunted · 62".
- **Living_Bands**: the set {`alive`, `restless`} (see Assumption A4).
- **Ghost_Card**: the component that renders one posting; it has an Art_Layer and a Text_Plate.
- **Art_Layer**: the `aria-hidden` decorative element of a Ghost_Card (`.ghost-art`); the only element that receives opacity, filter or transform effects.
- **Text_Plate**: the solid element of a Ghost_Card (`.ghost-plate`) that holds the title, the Score_Label and the Whisper.
- **Ghost_Style_Mapper**: the pure function `ghostStyle(score, { reducedMotion })` returning `artOpacity`, `blurPx`, `driftPx`, `driftPeriodS`, `flickerPerMin` and `flickerMaxHz`.
- **Ghost_Anchors**: the anchor table in design.md ("Ghost intensity mapping") between which the Ghost_Style_Mapper interpolates linearly.
- **Lantern**: the pointer- and focus-driven light on the Company_Page grid, computed by `lanternIntensity(rect, point, radius)`.
- **Lantern_Radius**: 220 CSS pixels.
- **Lit_Threshold**: a Lantern intensity of 0.5; a card at or above it is lit.
- **Whisper**: the one-line strongest-evidence text of a card, produced by `strongestEvidence(verdict)`.
- **Living_Switch**: the "Show only the living" control (`role="switch"`) on the Company_Page.
- **Board_View**: the pure function `boardView(cards, query)` that filters, searches, sorts and paginates cards.
- **Page_Size**: 60 cards.
- **Board_Query**: the grid state `{ sort: "score" | "age", q, livingOnly, page }`.
- **Masker**: the pure masking functions (`collectMaskEntities`, `buildMask`, `maskText`, `maskDeep`).
- **Mask_Mode**: the state of a request whose query string contains `mask=1`.
- **Mask_Label**: "Company A", "Company B", …, "Company Z", "Company AA", … assigned per entity key `<provider>:<board>`.
- **Mask_Registry**: the process-wide, append-only list of entity keys in first-seen order that keeps Mask_Labels stable across pages.
- **Real_Name**: a board's `companyName`, its board token, or a space/hyphen variant of the company name produced by `candidateBoardTokens`.
- **Intake_Classifier**: the pure function `classifyIntake(input)` returning `posting`, `posting-needs-board`, `unsupported-url`, `company-name` or `empty`.
- **Fetch_Stack**: `allowlistedFetch(API_HOSTS, createPoliteFetch({ fetch: recordRetrieval(baseFetch), … }))`, the only fetch the Web_App passes to the Core_Library.
- **API_Hosts**: `boards-api.greenhouse.io`, `api.lever.co`, `api.eu.lever.co`, `api.ashbyhq.com`.
- **HTTP_Cache**: the response cache under `.cache/` keyed by URL (in-memory fallback when `.cache/` is not writable), with a TTL of 1 hour.
- **Retrieval_Log**: the record of the real network retrieval time per upstream URL.
- **Route_Cache**: the in-memory LRU caches `checkLru` (max 500), `companyLru` (max 100), `resolveLru` (max 200), `censusLru` (max 2), each with a TTL of 1 hour.
- **Standard_Cache_Header**: `Cache-Control: s-maxage=3600, stale-while-revalidate=86400`.
- **Short_Cache_Header**: `Cache-Control: s-maxage=60`.
- **UiError**: an error value `{ kind, status, message }` with `kind` in `bad-request`, `unsupported-url`, `needs-board`, `board-not-found`, `posting-not-listed`, `upstream-busy`, `upstream-error`, `data-unavailable`, `rate-limited`.
- **Claim**: any rendered statement about a posting or employer: an evidence row, a timeline event, a Company_Page header statistic, a layoff line, a Whisper, a home-page statistic, or a census number.
- **Source_Link**: the component that renders a Claim's `https:` source URL as a link together with its retrieval time as a UTC string (ISO 8601 ending in `Z`, or a date-time followed by "UTC").
- **Citable_Source**: an `https:` URL with a finite retrieval time in Epoch_Ms.
- **Epoch_Ms**: UTC epoch milliseconds; an absent value means unknown.
- **Coverage_Statement**: `WEIGHTS.coverageStatement` from the Core_Library (states that Apparition reads only Greenhouse, Lever and Ashby boards).
- **Unsupported_Message**: the text "We can't read this board yet" shown together with the Coverage_Statement.
- **Banned_Terms**: the core-engine Property 7 list: words starting with `fake`, `scam`, `fraud`, `illegal`, `unlawful`, `violat`, `non-compliant`, `trick`; the whole words `liar`, `lying`, `lie`, `lies`; the phrase `too good to be true`.
- **UI_Authored_Text**: text written by Apparition and rendered by the Web_App: Whisper text, recruiter email, header stat lines, timeline labels, error messages, empty states, Verdict_Announcer text, and `content/ui/*.md` copy. It excludes Source_Quotes and posting titles.
- **Source_Quote**: an `EvidenceItem.quote`, rendered in a `<q>` element.
- **Verdict_Announcer**: the `role="status"` `aria-live="polite"` region.
- **Recruiter_Email_Builder**: the pure function `buildRecruiterEmail(verdict, posting, opts)`.
- **Timeline_Builder**: the pure function `buildTimeline(posting, verdict, external)`.
- **Census_Summary**: the validated contents of `census/data/census-summary.json` (shape defined in design.md).
- **Stats_File**: the validated contents of `content/stats.json`.
- **Fixture_Mode**: the mode enabled by `APPARITION_FIXTURES=1`, in which the base fetch serves `packages/core/test/fixtures/**` and returns 404 for every other URL, with a fixed clock.
- **Reduced_Motion**: the user agent reports `prefers-reduced-motion: reduce`.
- **Signal_Order**: the order of `Verdict.signals` as returned by the Core_Library.

## Requirements

### Requirement 1: Home page intake

**User Story:** As a job seeker, I want one input that accepts a posting link or a company name, so that I can check a posting without learning how the site works.

#### Acceptance Criteria

1. THE Home_Page SHALL display the question "Is this job posting a ghost?" as its main heading and one labelled text input that accepts a posting URL or a company name.
2. THE Home_Page SHALL display exactly three example chips, one Greenhouse, one Lever and one Ashby posting link, each built with `formatPostingUrl` from a recorded fixture board.
3. WHEN the visitor submits input that the Intake_Classifier classifies as `posting`, THE Home_Page SHALL navigate to `/check?url=<encoded input>`, preserving `mask=1` in Mask_Mode.
4. WHEN the visitor submits input that the Intake_Classifier classifies as `company-name`, THE Home_Page SHALL request the Resolve_API with that input.
5. WHEN the Resolve_API returns exactly one board, THE Home_Page SHALL navigate to `/company/<provider>/<board>`, preserving `mask=1` in Mask_Mode.
6. WHEN the Resolve_API returns two or more boards, THE Home_Page SHALL list each board as a link to its Company_Page with its provider name and posting count.
7. WHEN the Resolve_API returns zero boards, THE Home_Page SHALL display "No supported board found" together with the Coverage_Statement.
8. WHEN the visitor submits input that the Intake_Classifier classifies as `unsupported-url`, THE Home_Page SHALL display the Unsupported_Message and no score.
9. WHEN the visitor submits input that the Intake_Classifier classifies as `posting-needs-board`, THE Home_Page SHALL display instructions to paste the job's `boards.greenhouse.io` link.
10. WHEN the visitor submits input that the Intake_Classifier classifies as `empty`, THE Home_Page SHALL keep the visitor on the Home_Page and display "Paste a posting link or type a company name" associated with the input through `aria-describedby`.
11. IF the Resolve_API request fails without a response or responds with any status other than 200, THEN THE Home_Page SHALL display the UiError message from the response body (or, when the body holds no UiError, the upstream-error message of Requirement 9.7) and a retry button.

### Requirement 2: Home page census headline, statistics and hero

**User Story:** As a job seeker or journalist, I want to see what a ghost job is and how common it is, with sources, so that I can trust the numbers.

#### Acceptance Criteria

1. WHILE a valid Census_Summary is available, THE Home_Page SHALL display the Census_Summary headline numbers (`pctOver90Days`, `pctOver365Days`, `pctInCloneGroups`) with a link to the Census_Page.
2. WHILE no valid Census_Summary is available, THE Home_Page SHALL display the census empty state "The Ghost Census is still being counted" in place of the headline numbers.
3. WHILE a valid Stats_File is available, THE Home_Page SHALL render each Stats_File entry as its headline, text and definition followed by a Source_Link for the entry's `url` with the Stats_File `checkedAt` time as the retrieval time.
4. IF `content/stats.json` is missing, fails validation, or has no parseable `checkedAt`, THEN THE Home_Page SHALL omit all statistic numbers and display the "what a ghost job is" explanatory copy from `content/ui/` only.
5. IF a Stats_File entry has a non-`https:` `url`, THEN THE Web_App SHALL drop that entry from the panel and log the dropped-entry count.
6. THE Home_Page SHALL display a night-scene hero using `public/art/hero.webp` with a descriptive `alt` text.

### Requirement 3: Intake classification

**User Story:** As a job seeker, I want the site to recognise what I pasted, so that I get a score for supported postings and a clear message otherwise.

#### Acceptance Criteria

1. WHEN the input is a string for which `parsePostingUrl` returns a reference with a board, THE Intake_Classifier SHALL return `posting` with that reference.
2. WHEN the input is a string for which `parsePostingUrl` returns a Greenhouse reference without a board, THE Intake_Classifier SHALL return `posting-needs-board`.
3. WHEN the input parses as an `http:` or `https:` URL and `parsePostingUrl` returns null, THE Intake_Classifier SHALL return `unsupported-url` with the URL's host.
4. WHEN the input is a non-URL string of 1 to 100 characters after trimming, THE Intake_Classifier SHALL return `company-name` with the trimmed string.
5. WHEN the input is not a string, is empty after trimming, or is a non-URL string longer than 100 characters, THE Intake_Classifier SHALL return `empty`.
6. WHEN the input uses a scheme other than `http:` or `https:` (for example `javascript:`, `file:`, `data:`), THE Intake_Classifier SHALL return `unsupported-url`.
7. THE Intake_Classifier SHALL return a result for every input without throwing.

### Requirement 4: Check page verdict

**User Story:** As a job seeker, I want to see a posting rendered as a ghost at its evidence score, with a text label and number, so that I understand the verdict at a glance.

#### Acceptance Criteria

1. WHEN the Check_Page receives a `url` that the Intake_Classifier classifies as `posting` and the posting is listed on its board, THE Check_Page SHALL render a hero-size Ghost_Card whose Art_Layer uses the Ghost_Style_Mapper output for `Verdict.score` (an unlisted posting gets the message of Requirement 9.5 and no Ghost_Card).
2. THE Check_Page SHALL display the posting title, its locations, the Score_Label and the Coverage_Statement.
3. THE Check_Page SHALL render `describeVerdict(verdict).prose` above the evidence as the plain-English summary.
4. WHILE Reduced_Motion is off, WHEN the hero Ghost_Card mounts, THE Ghost_Card SHALL transition its Art_Layer from `artOpacity` 1 and `blurPx` 0 to the Ghost_Style_Mapper output over 1.2 seconds.
5. WHILE Reduced_Motion is on, WHEN the hero Ghost_Card mounts, THE Ghost_Card SHALL apply the final Ghost_Style_Mapper output without a transition.
6. WHEN the Check_Page has rendered a Verdict, THE Verdict_Announcer SHALL announce `Verdict: <Score_Label>. <first prose sentence>`.
7. WHILE the Check_Page is waiting for the Verdict, THE Check_Page SHALL display the loading state "Summoning the record…".
8. WHILE the HTTP_Cache and Route_Cache hold the posting's board, WHEN the Check_Page is requested, THE Web_App SHALL make the rendered Ghost_Card visible within 3 seconds of navigation start in Fixture_Mode.
9. THE Check_Page SHALL display a "See the whole board" link to the posting's Company_Page.

### Requirement 5: Check page evidence list

**User Story:** As a job seeker, I want every signal listed with its points and source, so that I can re-check the evidence myself.

#### Acceptance Criteria

1. THE Check_Page SHALL render one evidence row per `SignalResult` in Signal_Order, including zero-point signals.
2. THE Check_Page SHALL show in each evidence row the signal `label`, the signed `points`, and the `text` of each evidence item followed by a Source_Link for the item's `sourceUrl` and `retrievedAt`.
3. WHERE an evidence item has a `quote`, THE Check_Page SHALL render the quote as a Source_Quote in JetBrains Mono.
4. WHEN a signal has zero points and no evidence items, THE Check_Page SHALL show "No evidence found for this signal" in that row.
5. IF an evidence item has no Citable_Source, THEN THE Check_Page SHALL omit that item from the row and write the omission count to the server log only (the count is not shown to the visitor).

### Requirement 6: Check page timeline

**User Story:** As a job seeker, I want a timeline of when the posting appeared and changed, so that I can see how long it has been open.

#### Acceptance Criteria

1. WHEN `posting.firstPublishedAt` is finite, THE Timeline_Builder SHALL emit a "First published" event at `posting.firstPublishedAt` cited to `posting.sourceUrl` and `posting.retrievedAt`.
2. WHEN `posting.updatedAt` is finite and differs from `posting.firstPublishedAt`, THE Timeline_Builder SHALL emit a "Refreshed" event at `posting.updatedAt` cited to `posting.sourceUrl` and `posting.retrievedAt`.
3. WHERE `ExternalData.history` is supplied, THE Timeline_Builder SHALL emit one "Archive sighting" event per capture with a finite `capturedAt`, an `https:` `archiveUrl` and a finite `retrievedAt`, cited to that `archiveUrl` and `retrievedAt`.
4. THE Timeline_Builder SHALL emit a "Now" event at `verdict.computedAt` cited to `posting.sourceUrl` and `posting.retrievedAt`.
5. THE Timeline_Builder SHALL order events by time ascending, breaking ties in the order first-published, refreshed, archive-sighting, now.
6. IF `posting.firstPublishedAt` or `posting.updatedAt` is absent or non-finite, THEN THE Check_Page SHALL show that timeline entry as "unknown" and plot no event for it.
7. WHILE `ExternalData.history` is absent, THE Check_Page SHALL show "No archive sightings checked yet" in the timeline.

### Requirement 7: What you can do

**User Story:** As a job seeker, I want practical next steps, so that a bad verdict still leaves me with something useful to do.

#### Acceptance Criteria

1. THE Check_Page SHALL show an "Apply with eyes open" section with copy from `content/ui/apply-with-eyes-open.md`.
2. THE Check_Page SHALL show the recruiter email from the Recruiter_Email_Builder in a read-only text area with a copy button and a `mailto:` link that has no recipient.
3. THE Recruiter_Email_Builder SHALL produce a subject and body that contain the posting's canonical URL (`formatPostingUrl(verdict.ref)`) and ask whether the posting is for an existing vacancy and when a hiring decision is expected.
4. WHEN the `ontario` signal has points greater than 0, THE Recruiter_Email_Builder SHALL add the paragraph citing Ontario's Employment Standards Act existing-vacancy rule (in force since 1 January 2026, employers with 25 or more employees) with the ontario.ca source URL.
5. WHEN the `ontario` signal has points equal to 0, THE Recruiter_Email_Builder SHALL omit the Ontario paragraph.
6. THE Recruiter_Email_Builder SHALL produce subject and body text that contain no posting title and no Banned_Terms.
7. WHEN the copy button is activated, THE Check_Page SHALL copy the email text to the clipboard and announce "Email copied" through the Verdict_Announcer.
8. THE Check_Page SHALL show a "Watch this posting" section that explains the Ghost Watch Crew app with copy from `content/ui/ghost-watch.md`.

### Requirement 8: Employer reply

**User Story:** As an employer, I want a way to show a role is real, so that I can correct the record.

#### Acceptance Criteria

1. WHERE the `CONTACT_EMAIL` environment variable is set, THE Check_Page SHALL show "Employer? Show this role is real" as a `mailto:` link to `CONTACT_EMAIL` with a subject containing the posting's canonical URL.
2. WHERE the `CONTACT_EMAIL` environment variable is unset, THE Check_Page SHALL show "Employer? Show this role is real" as a link to `https://github.com/SaltyTaro/apparition/issues`.

### Requirement 9: Check page error states

**User Story:** As a job seeker, I want a clear, kind message when a posting can't be checked, so that I know what to try next.

#### Acceptance Criteria

1. IF the Check_Page `url` parameter is missing or classified as `empty` or `company-name`, THEN THE Check_Page SHALL show "Paste a posting link" with a link to the Home_Page.
2. IF the `url` is classified as `unsupported-url`, THEN THE Check_Page SHALL show the Unsupported_Message and no score.
3. IF the `url` is classified as `posting-needs-board`, THEN THE Check_Page SHALL show instructions to paste the job's `boards.greenhouse.io` link.
4. IF the Core_Library reports `not-found` for the board, THEN THE Check_Page SHALL show "We couldn't find a public board with that name on <Provider>" with the Coverage_Statement.
5. IF the posting id is absent from the board or the posting has `isListed === false`, THEN THE Check_Page SHALL show "This posting is no longer listed on the board" with a Source_Link to the board's `sourceUrl` and `retrievedAt` and a link to the Company_Page.
6. IF the Core_Library reports `rate-limited`, THEN THE Check_Page SHALL show "The job board asked us to slow down; try again in a minute".
7. IF the Core_Library reports `server-error`, `http-error`, `malformed` or `network`, THEN THE Check_Page SHALL show an upstream-error message that contains no upstream response body.
8. IF a page throws while rendering, THEN THE Web_App SHALL render `app/error.tsx` with a calm message, a link to the Home_Page and no stack trace.
9. WHEN a path matches no route, THE Web_App SHALL render `app/not-found.tsx` with a link to the Home_Page.

### Requirement 10: Company page header

**User Story:** As a job seeker or journalist, I want a summary of a company's whole board, so that I can see patterns across its postings.

#### Acceptance Criteria

1. THE Company_Page SHALL display the `BoardReport` statistics `postingCount`, `medianAgeDays`, `percentOver90Days`, `percentOver365Days` and the number of clone groups, each with a Source_Link to the board's `sourceUrl` and `retrievedAt`.
2. IF a `BoardReport` statistic is absent, THEN THE Company_Page SHALL display that statistic as "unknown".
3. WHEN layoff notices match the board within the last `WEIGHTS.layoffs.windowDays` days, THE Company_Page SHALL display the line "N state layoff notices in the last <windowDays> days" with a Source_Link for each notice's `sourceUrl` and `retrievedAt`.
4. THE Web_App SHALL match a layoff notice to a board only when the normalized `notice.employer` equals the normalized `board.companyName` (lower-cased, punctuation removed, trailing `WEIGHTS.companySuffixes` words removed).
5. WHILE the board has no `companyName`, THE Web_App SHALL match no layoff notices to the board.
6. THE Company_Page SHALL display the Coverage_Statement.
7. IF the `provider` path segment is not a Core_Library `Provider` or the `board` segment fails board validation, THEN THE Company_Page SHALL show a bad-request message with a link to the Home_Page.
8. IF the Core_Library reports `not-found` for the board, THEN THE Company_Page SHALL show only "We couldn't find a public board with that name on <Provider>" and the Coverage_Statement, with no Ghost_Cards, no score, no Band_Label and no board statistics.
9. IF the Core_Library reports `rate-limited`, `server-error`, `http-error`, `malformed` or `network`, THEN THE Company_Page SHALL show the same messages as Requirement 9 criteria 6 and 7.

### Requirement 11: Company page grid

**User Story:** As a job seeker, I want to sort, search and filter a board's ghost cards, so that I can find the postings most likely to be real.

#### Acceptance Criteria

1. THE Company_Page SHALL render one grid-size Ghost_Card per counted posting in the `BoardReport`, each linking to its Check_Page URL (preserving `mask=1` in Mask_Mode).
2. THE Board_View SHALL return at most Page_Size cards per page.
3. FOR ALL pages 1 to `pageCount`, THE Board_View SHALL return together every card of the filtered, searched and sorted list exactly once and in order, with `pageCount = max(1, ceil(n / Page_Size))`.
4. WHEN the sort is `score`, THE Board_View SHALL order cards by score descending, then by card key ascending.
5. WHEN the sort is `age`, THE Board_View SHALL order cards by age in days descending with unknown ages last, then by card key ascending.
6. WHEN the search text is non-empty after trimming, THE Board_View SHALL keep only cards whose title or any location contains the search text, compared case-insensitively.
7. WHILE the Living_Switch is on, THE Board_View SHALL keep exactly the matching cards whose Band is in Living_Bands.
8. WHEN the requested page is below 1, above `pageCount`, or not an integer, THE Board_View SHALL clamp the page to the range 1 to `pageCount` after flooring.
9. THE Web_App SHALL trim the search text and cap the search text at 100 characters.
10. WHEN the sort, search text, Living_Switch or page changes, THE Company_Page SHALL update the URL query (`sort`, `q`, `living`, `page`), preserving `mask=1` in Mask_Mode.
11. WHEN the sort, search text or Living_Switch changes, THE Verdict_Announcer SHALL announce "Showing X of Y postings, page P of N".
12. IF the filtered list is empty, THEN THE Company_Page SHALL show "No postings match these filters" with a control that clears the search and turns the Living_Switch off.
13. IF the board has zero counted postings, THEN THE Company_Page SHALL show "This board has no open postings right now" with a Source_Link to the board's `sourceUrl` and `retrievedAt`.
14. THE Company_Page SHALL render pagination as a `nav` labelled "Pages" with `aria-current="page"` on the current page link.

### Requirement 12: Ghost intensity mapping

**User Story:** As a job seeker, I want a posting's ghostliness to follow its evidence score, so that I can scan a board and see the likely ghosts before reading.

#### Acceptance Criteria

1. THE Ghost_Style_Mapper SHALL interpolate linearly between the Ghost_Anchors for scores clamped to the range 0 to 100.
2. FOR ALL scores s1 ≤ s2, THE Ghost_Style_Mapper SHALL return for s2 an `artOpacity` and `driftPeriodS` no greater than for s1 and a `blurPx`, `driftPx` and `flickerPerMin` no smaller than for s1.
3. WHEN the score is between 0 and 24 inclusive, THE Ghost_Style_Mapper SHALL return `artOpacity` 1, `blurPx` 0, `driftPx` 0 and `flickerPerMin` 0.
4. THE Ghost_Style_Mapper SHALL return `artOpacity` between 0.25 and 1 and `blurPx` between 0 and 8 for every input.
5. IF the score is not finite, THEN THE Ghost_Style_Mapper SHALL treat the score as 0.
6. THE Ghost_Card SHALL apply the Ghost_Style_Mapper output only as CSS custom properties on the Art_Layer.

### Requirement 13: Ghost card labels and contrast

**User Story:** As a reader with low vision or no colour perception, I want every ghost state to be readable as text, so that the effects never hide information.

#### Acceptance Criteria

1. THE Ghost_Card SHALL render a `.band-label` text equal to the Score_Label for the card's `Verdict.band` and `Verdict.score`, in grid size and hero size, at every Lantern intensity and either motion setting.
2. THE Web_App SHALL map Band to Band_Label as `alive` → "Alive", `restless` → "Restless", `haunted` → "Haunted", `likely-ghost` → "Likely ghost".
3. IF `Verdict.band` differs from the Band implied by `Verdict.score` (0–24, 25–49, 50–74, 75–100), THEN THE Web_App SHALL label the card with `Verdict.band` and log the mismatch.
4. THE Ghost_Card SHALL render all text in the Text_Plate and set no `opacity`, `filter` or `transform` on any element that contains text.
5. THE Ghost_Card SHALL mark the Art_Layer `aria-hidden="true"`.
6. FOR ALL scores, Lantern intensities and Art_Layer colours, THE Ghost_Card SHALL keep a contrast ratio of at least 4.5:1 between each Text_Plate text colour and the Text_Plate background composited over the Art_Layer.
7. THE Web_App SHALL render the Lantern light below the Text_Plate in stacking order.

### Requirement 14: Lantern

**User Story:** As a job seeker using a pointer or a keyboard, I want a lantern that reveals each card's strongest evidence, so that I can explore a board quickly.

#### Acceptance Criteria

1. THE Lantern SHALL return an intensity between 0 and 1 for every rect, point and radius.
2. WHEN the point lies inside a card's rect, THE Lantern SHALL return intensity 1 for that card.
3. WHEN the distance from the point to a card's rect is at least the Lantern_Radius, or no point is present, THE Lantern SHALL return intensity 0 for that card.
4. FOR ALL pairs of points p and q with distance(p, rect) ≤ distance(q, rect), THE Lantern SHALL return an intensity for p no smaller than for q.
5. WHEN a Ghost_Card receives keyboard focus, THE Company_Page SHALL set that card's Lantern intensity to 1 and draw a visible `--candle-amber` focus ring.
6. WHEN a Ghost_Card's Lantern intensity is at or above the Lit_Threshold, THE Ghost_Card SHALL visually reveal its Whisper.
7. THE Ghost_Card SHALL keep its Whisper in the DOM and referenced by `aria-describedby` at every Lantern intensity.
8. WHEN the pointer leaves the grid, THE Company_Page SHALL clear the Lantern point and keep the focused card lit.
9. THE Whisper SHALL use the `text` of the evidence item of the highest-points signal with positive points and a Citable_Source, breaking ties by Signal_Order.
10. WHEN no signal has positive points and a Citable_Source, THE Whisper SHALL use the evidence `text` of the most negative signal that has a Citable_Source.
11. WHEN no signal has nonzero points and a Citable_Source, THE Whisper SHALL use "No ghost signals found in this posting's record."
12. WHERE a Whisper has a source, THE Ghost_Card SHALL render the Whisper with a Source_Link.

### Requirement 15: Reduced motion and flicker safety

**User Story:** As a reader who is sensitive to motion, I want drift and flicker to stop when I ask for reduced motion, so that the site is comfortable to use.

#### Acceptance Criteria

1. WHILE Reduced_Motion is on, THE Ghost_Style_Mapper SHALL return `driftPx` 0 and `flickerPerMin` 0 and the same `artOpacity` and `blurPx` as with Reduced_Motion off.
2. WHILE Reduced_Motion is on, THE Web_App SHALL set `animation: none` on every Art_Layer and on the entrance fade through a `prefers-reduced-motion: reduce` media query.
3. THE Ghost_Style_Mapper SHALL return a `flickerMaxHz` below 3 for every input.
4. THE Web_App SHALL animate only `transform` (drift) and `opacity` (flicker) on the Art_Layer and keep `filter: blur()` static.

### Requirement 16: Census page

**User Story:** As a journalist or regulator, I want the Ghost Census numbers with methodology and a downloadable dataset, so that I can report on ghost postings.

#### Acceptance Criteria

1. WHILE a valid Census_Summary is available, THE Census_Page SHALL display the headline numbers, an age histogram, a breakdown by provider, the most common evergreen phrases and the Ontario disclosure coverage (`postingsInOntario`, `withStatement`, `withoutStatement`).
2. WHILE a valid Census_Summary is available, THE Census_Page SHALL display a company table sortable by company, provider, postings, median age and percent over 90 days, with a Source_Link per row to `boardSourceUrl` and `retrievedAt`.
3. THE Census_Page SHALL display the methodology and caveats from `content/ui/` and the Census_Summary `generatedAt` as a UTC time.
4. WHILE a valid Census_Summary is available, THE Census_Page SHALL link to the CSV download at `/api/census?format=csv` labelled with the licence "CC BY 4.0".
5. IF `census/data/census-summary.json` is missing or fails validation, THEN THE Census_Page SHALL show the empty state "The Ghost Census is still being counted" and the methodology, and no CSV download link.
6. IF a Census_Summary company row has a non-`https:` `boardSourceUrl` or a non-finite `retrievedAt`, THEN THE Web_App SHALL drop that row and log the dropped-row count.
7. IF `medianAgeDays` or `pctOver90Days` is absent in a company row, THEN THE Census_Page SHALL display that cell as "unknown".

### Requirement 17: About page

**User Story:** As a job seeker, journalist or employer, I want to see exactly how the score is computed, so that I can re-check it.

#### Acceptance Criteria

1. THE About_Page SHALL display one row per signal id returned in a Core_Library `Verdict`, with its label and its point values from the matching `WEIGHTS` section, generated at build or request time from the Core_Library.
2. THE About_Page SHALL display the data sources, the voice rule "evidence, not accusations", the limitation that only Greenhouse, Lever and Ashby boards are read, and how employers can reply.
3. THE About_Page SHALL display the Band ranges Alive 0–24, Restless 25–49, Haunted 50–74, Likely ghost 75–100.
4. IF a signal id returned in a Verdict has no matching `WEIGHTS` section, THEN THE About_Page SHALL display that signal's row with its label and "unknown" as its point values, and log the signal id.

### Requirement 18: Check API

**User Story:** As a developer or the Web_App client, I want a JSON verdict endpoint, so that the posting check is available outside the page.

#### Acceptance Criteria

1. WHEN the Check_API receives a `url` of at most 2,048 characters that the Intake_Classifier classifies as `posting` and the posting is listed, THE Check_API SHALL respond 200 with `{ verdict, posting, description, board, coverage }` where `coverage` is the Coverage_Statement.
2. IF the `url` is missing, longer than 2,048 characters, or classified as `empty` or `company-name`, THEN THE Check_API SHALL respond 400 with a `bad-request` UiError.
3. IF the `url` is classified as `unsupported-url` or `posting-needs-board`, THEN THE Check_API SHALL respond 422 with an `unsupported-url` or `needs-board` UiError.
4. IF the board is not found or the posting is not listed, THEN THE Check_API SHALL respond 404 with a `board-not-found` or `posting-not-listed` UiError.
5. IF the Core_Library reports `rate-limited`, THEN THE Check_API SHALL respond 503 with an `upstream-busy` UiError.
6. IF the Core_Library reports `server-error`, `http-error`, `malformed` or `network`, THEN THE Check_API SHALL respond 502 with an `upstream-error` UiError whose message contains no upstream response body.

### Requirement 19: Company API

**User Story:** As a developer or the Web_App client, I want a JSON board-report endpoint, so that board data is available outside the page.

#### Acceptance Criteria

1. WHEN the Company_API receives a valid `provider` and `board`, THE Company_API SHALL respond 200 with `{ board, report, layoffs, coverage }`.
2. IF `provider` is not a Core_Library `Provider` or `board` fails board validation, THEN THE Company_API SHALL respond 400 with a `bad-request` UiError.
3. IF the board is not found, THEN THE Company_API SHALL respond 404 with a `board-not-found` UiError.
4. IF the Core_Library reports `rate-limited`, THEN THE Company_API SHALL respond 503 with an `upstream-busy` UiError.
5. IF the Core_Library reports `server-error`, `http-error`, `malformed` or `network`, THEN THE Company_API SHALL respond 502 with an `upstream-error` UiError whose message contains no upstream response body.

### Requirement 20: Resolve API

**User Story:** As a job seeker who knows only the company name, I want the site to find its boards, so that I can check its postings.

#### Acceptance Criteria

1. WHEN the Resolve_API receives a `q` of 1 to 100 characters after trimming, THE Resolve_API SHALL try each Core_Library `Provider` with each token from `candidateBoardTokens(q)` and respond 200 with `{ boards, coverage }` listing only the boards found, each with provider, board, `companyName` when known and posting count.
2. THE Resolve_API SHALL make at most 12 Core_Library `fetchBoard` calls per request.
3. IF `q` is missing, not a string, or outside 1 to 100 characters after trimming, THEN THE Resolve_API SHALL respond 400 with a `bad-request` UiError.
4. IF no board is found and at least one call failed with an error kind other than `not-found` or `invalid-board`, THEN THE Resolve_API SHALL respond 503 with an `upstream-busy` UiError.
5. IF one client IP sends more than 10 Resolve_API requests within 60 seconds, THEN THE Resolve_API SHALL respond 429 with a `rate-limited` UiError and the header `Cache-Control: no-store`.

### Requirement 21: Census API

**User Story:** As a journalist, I want the census as JSON and CSV, so that I can analyse it myself.

#### Acceptance Criteria

1. WHILE a valid Census_Summary is available, WHEN the Census_API receives no `format` or `format=json`, THE Census_API SHALL respond 200 with the Census_Summary.
2. WHILE a valid Census_Summary is available, WHEN the Census_API receives `format=csv`, THE Census_API SHALL respond 200 with `Content-Type: text/csv` and the file in `census/data/` named by the Census_Summary `csvFile` basename.
3. IF no valid Census_Summary is available, or the named CSV file is missing for `format=csv`, THEN THE Census_API SHALL respond 404 with `{ available: false }`.
4. IF `format` is a value other than `json` or `csv`, THEN THE Census_API SHALL respond 400 with a `bad-request` UiError.
5. THE Census_API SHALL read the CSV only from `census/data/` using the validated basename and accept no path from the query string.

### Requirement 22: Response caching

**User Story:** As the operator, I want responses cached, so that the site stays fast and polite to the job boards.

#### Acceptance Criteria

1. WHEN an API_Route responds with status 200, 400, 404 or 422, THE API_Route SHALL send the Standard_Cache_Header.
2. WHEN an API_Route responds with status 502 or 503, THE API_Route SHALL send the Short_Cache_Header.
3. WHEN an API_Route responds with status 429, THE API_Route SHALL send `Cache-Control: no-store`.
4. THE API_Routes SHALL send `X-Content-Type-Options: nosniff` on every response.
5. WHEN an API_Route or page service receives a request whose normalized input is held unexpired in its Route_Cache, THE Web_App SHALL return the cached result without calling the Core_Library `fetchBoard`.
6. THE Route_Cache SHALL hold at most its configured maximum number of entries after every operation, evicting the least recently used entry first.
7. WHEN a Route_Cache entry is older than 1 hour, THE Route_Cache SHALL treat the entry as absent.
8. THE Web_App SHALL store in a Route_Cache only successful results and 404 or 422 results.

### Requirement 23: Upstream fetching and the host allowlist

**User Story:** As the operator, I want the server to fetch only the supported job-board APIs, politely, so that the site can't be used to reach arbitrary hosts.

#### Acceptance Criteria

1. THE Web_App SHALL pass the Fetch_Stack as the `fetch` dependency of every Core_Library `fetchBoard` call.
2. IF a request passed to the Fetch_Stack is not an `https:` URL on the default port whose host is in API_Hosts, THEN THE Fetch_Stack SHALL reject with `TypeError("host not allowed")` before calling the base fetch.
3. FOR ALL inputs to the Check_API, Company_API and Resolve_API, THE API_Routes SHALL respond with a status in {200, 400, 404, 422, 429, 502, 503} without throwing.
4. THE Web_App SHALL derive upstream URLs only from `parsePostingUrl` and `fetchBoard`, and SHALL use no user input as a fetch URL.
5. THE Web_App SHALL rely on Core_Library `createPoliteFetch` for the 1 request per second per host limit, the Apparition User-Agent, cache-first reads and backoff.
6. WHEN an HTTP_Cache entry is older than 1 hour, THE HTTP_Cache SHALL return no entry, so that the board is fetched again.
7. IF `.cache/` is not writable, THEN THE HTTP_Cache SHALL keep entries in memory.
8. WHEN a board is served from the HTTP_Cache, THE Web_App SHALL set the board's and each posting's `retrievedAt` to the Retrieval_Log time of the original network retrieval before calling `score` or `boardReport`.
9. IF an HTTP_Cache entry has no Retrieval_Log time, THEN THE HTTP_Cache SHALL return no entry, so that the board is fetched again and the cache-read time is never cited as a retrieval time.

### Requirement 24: Demo mask mode

**User Story:** As the demo presenter, I want `?mask=1` to replace company names with "Company A/B/…", so that the video shows no third-party trademarks.

#### Acceptance Criteria

1. WHILE Mask_Mode is on, THE Web_App SHALL replace every case-insensitive occurrence of a Real_Name bounded by non-letter, non-digit characters with the entity's Mask_Label in all visible text, the page `<title>`, `og:*` metadata, `alt` text and `aria-label` text of every page.
2. WHILE Mask_Mode is on, THE Web_App SHALL apply the Masker to view models on the server before rendering or serialising to client components, so that unmasked Real_Names are absent from the HTML and client payload except in `href` attributes.
3. WHILE Mask_Mode is on, THE Web_App SHALL keep `href` attribute values unmasked so that evidence links work.
4. THE Masker SHALL assign one Mask_Label per entity key, assign distinct Mask_Labels to distinct entity keys, and give the same entity key the same Mask_Label within one render.
5. THE Mask_Registry SHALL give an entity key the same Mask_Label on every page for the life of the server process.
6. THE Masker SHALL replace longer Real_Names before shorter ones and SHALL not re-scan inserted Mask_Labels.
7. WHILE Mask_Mode is on, THE Web_App SHALL preserve `mask=1` on every internal link, navigation and API request.
8. WHILE Mask_Mode is on, THE API_Routes SHALL apply the Masker to the JSON body except link-valued fields.
9. WHILE Mask_Mode is on, THE Home_Page SHALL label the example chips "Company A posting", "Company B posting" and "Company C posting".
10. IF a Real_Name has fewer than 2 characters after trimming, THEN THE Masker SHALL leave that Real_Name out of the replacements and log a warning naming the entity key.
11. IF a Real_Name is a bounded occurrence of the word "company" or of a 1–2 letter word, THEN THE Masker SHALL still replace that Real_Name and log a warning naming the entity key.

### Requirement 25: Every claim is cited

**User Story:** As a job seeker or journalist, I want every fact to show where it came from and when, so that I can verify it.

#### Acceptance Criteria

1. THE Web_App SHALL render every Claim with a Source_Link to a Citable_Source.
2. THE Source_Link SHALL format the retrieval time with `toUtcIso` or `formatUtc` as UTC (ending in `Z` or "UTC").
3. IF a Claim has no Citable_Source, THEN THE Web_App SHALL omit the Claim and log the omission, and SHALL omit the Claim even when the log write fails.
4. THE Web_App SHALL render outbound Source_Links with `rel="noopener noreferrer"`.
5. THE Web_App SHALL display an unknown value as "unknown" and SHALL not display an unknown value as 0.

### Requirement 26: Voice rule

**User Story:** As a job seeker or employer, I want the site to describe evidence and not accuse anyone, so that the results are fair.

#### Acceptance Criteria

1. THE Web_App SHALL produce UI_Authored_Text that contains no Banned_Terms, for every Verdict and Posting, including titles, quotes and company names seeded with Banned_Terms.
2. THE Whisper SHALL use only Apparition-authored `EvidenceItem.text` and SHALL exclude Source_Quotes, posting titles and company names.
3. THE Web_App SHALL render Source_Quotes only inside `<q>` elements and posting titles only as titles.
4. THE Web_App SHALL use the Band_Labels as the only names for score bands.
5. THE Web_App SHALL store user-facing copy longer than a label in `content/ui/*.md`.

### Requirement 27: Coverage honesty

**User Story:** As a job seeker, I want to know which boards the site can read, so that I don't assume a company is clean because it isn't covered.

#### Acceptance Criteria

1. THE Web_App SHALL display the Coverage_Statement on the Check_Page, the Company_Page, the Census_Page and in the site footer.
2. THE Check_API, Company_API and Resolve_API SHALL include `coverage` with the Coverage_Statement in every 200 response body.
3. WHEN a link is not a supported Greenhouse, Lever or Ashby posting, THE Web_App SHALL show the Unsupported_Message instead of a score.

### Requirement 28: Accessibility

**User Story:** As a reader using a keyboard or a screen reader, I want the haunted interface to be fully usable, so that the spooky design never locks me out.

#### Acceptance Criteria

1. THE Web_App SHALL meet WCAG 2.2 level AA, verified by axe-core reporting no serious or critical violations on the Home_Page, Check_Page, Company_Page, Census_Page and About_Page in Fixture_Mode.
2. THE Web_App SHALL render `header`, `nav`, `main` and `footer` landmarks and a skip link to `main` on every page.
3. THE Web_App SHALL show a visible focus indicator on every focusable element.
4. THE Living_Switch SHALL be operable with Space and Enter and expose its state through `aria-checked`.
5. THE Web_App SHALL make every action available by pointer also available by keyboard; a Whisper revealed by pointer proximity SHALL be revealed by keyboard focus on its Ghost_Card alone, with no extra key press.
6. THE Web_App SHALL render one Verdict_Announcer per page.

### Requirement 29: Performance on large boards

**User Story:** As a job seeker browsing a large board, I want scrolling and the lantern to stay smooth, so that the effects don't get in the way.

#### Acceptance Criteria

1. WHILE the Company_Page shows a board of 900 postings, THE Company_Page SHALL keep at most Page_Size Ghost_Cards in the DOM.
2. THE Company_Page SHALL update the Lantern position at most once per animation frame using one overlay element moved by `transform`.
3. THE Company_Page SHALL compute Lantern intensity on each frame only for cards on the current page that intersect the viewport.
4. WHILE a Ghost_Card is off the current page or outside the viewport, THE Ghost_Card SHALL set `animation-play-state: paused` on its Art_Layer.
5. THE Company_API and Company_Page SHALL send cards to the client without posting descriptions.

### Requirement 30: Fonts, trackers and headers

**User Story:** As a privacy-minded visitor, I want the site to load nothing from third parties, so that my visit isn't tracked.

#### Acceptance Criteria

1. THE Web_App SHALL load Fraunces (headings and scores), Inter (body) and JetBrains Mono (dates, IDs, URLs, quotes) through `next/font`, self-hosted at build time with `display: swap`.
2. THE Web_App SHALL load scripts, styles, fonts and images only from its own origin, verified by Playwright recording no requests to other origins in Fixture_Mode.
3. THE Web_App SHALL send a Content-Security-Policy header that allows scripts, styles, fonts and images from `'self'` only, with a per-request nonce for Next.js inline scripts.
4. THE Web_App SHALL send `Referrer-Policy: strict-origin-when-cross-origin`.
5. THE Web_App SHALL read configuration (`CONTACT_EMAIL`, `APPARITION_FIXTURES`) only from environment variables documented by name in `apps/web/.env.example`.

### Requirement 31: Unit and component tests

**User Story:** As a maintainer, I want unit and component tests for the UI logic, so that changes don't break the haunted behaviour.

#### Acceptance Criteria

1. THE Web_App test suite SHALL run with vitest in single-run mode, with jsdom and `@testing-library/react` for components, from `npm test`.
2. THE Web_App test suite SHALL include example tests asserting that the Ghost_Style_Mapper returns exactly the Ghost_Anchors table values (`artOpacity`, `blurPx`, `driftPx`, `driftPeriodS`, `flickerPerMin`) at scores 0, 24, 25, 49, 50, 74, 75 and 100.
3. THE Web_App test suite SHALL include component tests for the Ghost_Card structure (Art_Layer `aria-hidden`, text only in the Text_Plate, Whisper in `aria-describedby`).
4. THE Web_App test suite SHALL include component tests for the Living_Switch (`aria-checked` and URL update), keyboard focus lighting a card and revealing its Whisper, and pagination `aria-current`.
5. THE Web_App test suite SHALL include unit tests for the Intake_Classifier on the three fixture posting URLs, a board URL without a job id, a `gh_jid` link on a company site, `javascript:` and `file:` inputs, and a company name.
6. THE Web_App test suite SHALL include unit tests for the Recruiter_Email_Builder Ontario paragraph and `mailto:` encoding, for layoff matching with suffix stripping, and for the About_Page signal catalogue matching `WEIGHTS`.
7. THE Web_App test suite SHALL include route-handler tests that call each API_Route with a `Request` and injected dependencies and assert status, `Cache-Control`, body shape and a Route_Cache hit on the second call.

### Requirement 32: Property-based tests

**User Story:** As a maintainer, I want the interface invariants checked over generated inputs, so that edge cases are found automatically.

#### Acceptance Criteria

1. THE Web_App test suite SHALL implement each Correctness Property 1 to 11 of design.md as one fast-check test in `apps/web/test/<name>.props.test.ts` whose title starts with `Property N: <title>`.
2. THE Web_App test suite SHALL run each property test for at least 100 generated cases.
3. THE Web_App test suite SHALL tag each property test file with the comment `// Feature: haunted-ui, Property N: <property text>`.
4. THE `npm run test:props` command SHALL run the Web_App property tests.

### Requirement 33: End-to-end smoke test

**User Story:** As a maintainer, I want one browser test of the demo path, so that the main flow works before every release.

#### Acceptance Criteria

1. THE Playwright smoke test SHALL run in Fixture_Mode with no network access beyond the Web_App.
2. THE Playwright smoke test SHALL paste a fixture Greenhouse posting URL on the Home_Page, reach the Check_Page, and assert a Ghost_Card with a Score_Label and at least one evidence row with a Source_Link.
3. THE Playwright smoke test SHALL follow "See the whole board" to the Company_Page, assert a grid of Ghost_Cards, turn on the Living_Switch, and assert that no "Haunted" or "Likely ghost" Score_Label remains.
4. THE Playwright smoke test SHALL repeat the path with `?mask=1` and assert that the fixture company name and board token are absent from visible text.
5. WHILE the browser emulates Reduced_Motion, THE Playwright smoke test SHALL assert that no Art_Layer has a running animation.
6. THE Playwright smoke test SHALL run axe-core on each visited page and assert no serious or critical violations.
7. THE Playwright smoke test SHALL warm the caches by loading the Check_Page URL once, then load the same URL again and assert that the Ghost_Card is visible within 3 seconds of that second navigation's start.

## Assumptions and Dependencies

These record design.md's open questions (Q1–Q12) and other decisions taken while deriving the
requirements. Items marked **decided** are reflected in the criteria above and in design.md.

- **A1 (Q1, census-mcp, open):** `census/data/census-summary.json` does not exist yet. The Web_App consumes the `CensusSummary` shape defined in design.md. Until the census-mcp spec produces it, the Census_Page, the Home_Page census headline and the Census_API show their empty states (Requirements 2.2, 16.5, 21.3).
- **A2 (Q2, core-engine, decided as a workaround):** on a cache hit, core's `fetchBoard` stamps `retrievedAt` with the read time. The Web_App corrects it from the Retrieval_Log before scoring (Requirement 23.8). A core option to honour cached retrieval times would remove the workaround.
- **A3 (Q3, core-engine, open):** core exports no band display names or `bandForScore`. The Web_App keeps `BAND_LABEL` and a `bandForScore` oracle in `apps/web/lib/bands.ts`; the label follows `Verdict.band` (Requirement 13.3).
- **A4 (Q4, decided):** "Show only the living" follows the brief: Living_Bands = {`alive`, `restless`}, hiding Haunted and Likely ghost. `haunted-design.md` says "hides postings above the Alive band"; that steering line should be updated to match (outside this spec's files).
- **A5 (Q5, open):** the Ghost Watch Crew repository URL is unknown. "Watch this posting" shows the explanation only until `content/ui/ghost-watch.md` contains the link.
- **A6 (Q6, content, open):** `content/stats.json` has no machine-readable `checkedAt` (only the note "Checked 3 Dec 2026"). Until a `checkedAt` ISO field is added, the Home_Page omits the statistic numbers (Requirement 2.4), because a claim without a retrieval time does not ship.
- **A7 (Q7, open):** no Internet Archive history source exists. The timeline shows "No archive sightings checked yet" (Requirement 6.7) and the `reposted` signal stays at zero points. Adding a Wayback source would need `web.archive.org` in API_Hosts.
- **A8 (Q8, core-engine, open):** core exports no board-token validator. Board validation means `formatPostingUrl({ provider, board, id: <valid dummy id> }) !== null`, backed by `fetchBoard`'s `invalid-board` rejection.
- **A9 (Q9, decided):** 502 and 503 responses use the Short_Cache_Header (`s-maxage=60`) instead of the brief's one-hour header, so a brief upstream outage is not pinned for an hour (Requirement 22.2). 429 responses use `no-store` because a shared cache keys on URL, not client IP (Requirement 22.3).
- **A10 (Q10, core-engine, open):** core exports `WEIGHTS` but no signal list. The About_Page gets signal ids and labels from `score()` on a synthetic posting and assumes each id equals its `WeightsConfig` key; a unit test guards the assumption (Requirement 31.6).
- **A11 (Q11, tooling, open):** the root `test:props` script must include `apps/web/**/*.props.test.ts` (Requirement 32.4). The root `package.json` is outside this spec's files.
- **A12 (Q12, open):** layoff matching is exact normalized-name matching in `apps/web` (Requirements 10.4, 10.5). If census-mcp builds a shared employer matcher, the Web_App should switch to it.
- **A13 (decided):** the recruiter email's Ontario paragraph appears iff the `ontario` signal has points greater than 0 (design.md previously said both "nonzero" and "> 0").
- **A14 (decided):** the employer reply falls back to the repository issues page when `CONTACT_EMAIL` is unset (Requirement 8.2).
- **A15 (decided):** a company-name search with exactly one board navigates straight to its Company_Page; with several boards the Home_Page lists them (Requirements 1.5, 1.6).
- **A16 (out of scope):** Mask_Mode masks what the Web_App renders. The browser address bar and the text the presenter types into the input still show real URLs; the demo recording must crop the address bar and paste through a masked example chip or a pre-masked recording.
- **A17 (out of scope):** optional AI text (Azure OpenAI) is not part of this spec.
- **A18 (decided, requirements analysis):** the analysis questions could not be answered interactively, so these were resolved from design.md: the Home_Page treats every non-200 Resolve_API outcome as an error with retry (1.11; the Resolve_API itself never returns 502); omitted-evidence counts go to the server log only (5.5); a not-found board shows no cards, scores or statistics (10.8); the CSV link is hidden in the census empty state (16.5); an About_Page signal with no `WEIGHTS` section shows "unknown" points (17.4); an HTTP_Cache entry without a Retrieval_Log time is a miss (23.9); names under 2 characters are not masked, while label-vocabulary collisions are masked and warned (24.10, 24.11); keyboard focus alone reveals a Whisper (28.5); anchor tests assert exact table values (31.2); the warm-cache timing is measured on a second navigation from its start (4.8, 33.7). Requirement 11.13 needed no change: with postings present, the board Source_Link appears on the header statistics (10.1).
