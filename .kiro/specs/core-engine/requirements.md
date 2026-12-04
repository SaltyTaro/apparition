# Requirements Document

## Introduction

`packages/core` is the pure TypeScript library at the centre of Apparition. It turns a public job
posting from a Greenhouse, Lever or Ashby job board into a deterministic ghost-likelihood
`Verdict` (score 0–100, a band, and a list of signals), where every nonzero signal carries
evidence with an `https` source URL and a UTC retrieval time.

The scope covers: npm workspace setup, the shared types, posting URL parsing and formatting, the
three job-board adapters (I/O only through an injected `fetch`) with pure normalizers tested
against recorded fixtures, a polite fetch wrapper, company-name-to-board-token candidates, the
eight signals with one exported weights configuration, scoring and bands, per-board reports, and
plain-English verdict descriptions written to the "evidence, not accusations" voice rule.

Out of scope: the web UI, the MCP server, the census crawler, fetching from the Wayback Machine
or WARN layoff sources (only their input types are defined here), on-disk caching (callers supply
a cache through an interface), and any network access in tests.

### Decisions that resolve conflicts between the brief and the steering

Steering (`.kiro/steering/*.md`) is the source of truth. Where the brief differs, these
requirements follow the steering:

1. **Unknown values are `undefined`, never `null` and never `0`.** The brief writes types such as
   `firstPublishedAt: number|null`. `tech.md` says a missing field is `undefined`. Every
   "maybe unknown" field in this spec is an optional property (`field?: T`) whose absence means
   "unknown". This includes `PostingRef.board` for `gh_jid` links, which the brief wrote as
   `board: null`.
2. **Property test files are named `*.props.test.ts`** (from `tech.md`), not `*.prop.test.ts`.
3. **Greenhouse `internal_job_id` is the requisition identifier** used for clone grouping
   (from `ats-adapters.md`), not the free-text `requisition_id` field.
4. **Lever EU links and the EU API host are supported** (from `ats-adapters.md`), in addition to
   the hosts listed in the brief.
5. **The banned-term list for user-facing text** is the union of `product.md`
   (fake, scam, fraud, lying, liar, "too good to be true", "tricking") and `legal-signals.md`
   (illegal, unlawful, violates/violation, non-compliant). "lie" and "lies" are added because
   they are forms of "lying". Prefix matching ("fraud…") is used so that "fraudulent" is caught,
   but "liar" is matched as a whole word so that "familiar" is not.

### Assumptions made where the brief and steering are silent

- A "day" is exactly 86,400,000 ms. Day counts are fractional unless a requirement says otherwise.
  Time zones never affect a day count because all times are UTC epoch milliseconds.
- "6 months" for the reposted signal means 183 days.
- The Ontario signal applies only when `now` is on or after 2026-01-01T00:00:00Z, the date the
  Ontario ESA posting rules came into force.
- A posting dated in the future is treated as 0 days old. This keeps the score monotonic in age
  (Requirement 23) and gives the employer the benefit of the doubt: a future-dated posting gets
  the "first published under 14 days ago" sign of life, so the alive signal stays within −25..0.
- Census-style board statistics exclude postings whose `isListed` is `false`, and the verdicts in
  a board report are computed against the same filtered board, so clone counts in the report and
  in its verdicts agree.
- `legal-signals.md` says to match "Ontario" in a location. Requirement 17.3 adds exclusions for
  locations that also name a non-Canadian place (Ontario, California; Hamilton, New Zealand;
  Waterloo, IA), using marker lists held in the Weights_Config.
- The bare evergreen phrase "pipeline" from the brief is narrowed to "talent pipeline" and
  "candidate pipeline", because "data pipeline" appears in many real engineering roles.
- Generic phrases such as "new role" and "new position" are not Negative_Vacancy_Statements,
  because they appear in ordinary job descriptions ("in this new role you will…") and would hide
  a missing disclosure.
- The describer keeps all posting-sourced text (titles, quotes, board tokens, URLs) out of its
  prose and returns sources as a separate citation list. A real title such as "Fraud Analyst"
  would otherwise make the voice property (correctness property 7) impossible to satisfy.
- Evidence `text` is Apparition-authored. Source-derived strings (matched location, employer name
  from a WARN notice, matched phrase context) go in `quote`.
- A date-time string without a UTC offset or `Z` is ambiguous, so normalizers treat it as unknown
  instead of guessing a time zone.
- The Ashby `compensation` field names (`summaryComponents`, `compensationType`, `minValue`,
  `maxValue`, `currencyCode`) are taken from the public Ashby posting API. Requirement 10.7 makes
  the recorded Fixture authoritative; if the recording shows different names, Requirement 8.5 is
  updated to match the Fixture.
- Percentages in board reports are unrounded numbers; rounding for display belongs to consumers.

## Glossary

- **Core_Library**: the `packages/core` npm workspace package that contains every function and type in this spec.
- **Workspace**: the npm workspaces repository root configured with `packages/*` and `apps/*`.
- **Provider**: one of the string literals `greenhouse`, `lever`, `ashby`.
- **Board_Token**: the identifier of one company's board at a Provider (Greenhouse board token, Lever company slug, Ashby organization slug).
- **Board_Segment_Rule**: a string of 1 to 100 characters drawn from ASCII letters, digits, `-`, `_` and `.`, other than the strings `.` and `..`.
- **PostingRef**: the object `{ provider: Provider, board?: string, id: string }` identifying one posting; an absent `board` means the Board_Token is unknown.
- **Posting**: the normalized posting object `{ provider, board, id, requisitionId?, title, locations: string[], url, firstPublishedAt?, updatedAt?, descriptionText, payRange?, isListed?, sourceUrl, retrievedAt }`, where all times are UTC epoch milliseconds.
- **Pay_Range**: the object `{ min: number, max: number, currency: string }` where `min` and `max` are finite numbers with `0 < min ≤ max` and `currency` is a non-empty string.
- **Board**: the object `{ provider, board, companyName?, postings: Posting[], skippedCount: number, sourceUrl, retrievedAt }` returned by an adapter.
- **Unknown_Value**: a field whose value is `undefined`. A number field holding `NaN`, `Infinity` or `-Infinity` is also treated as an Unknown_Value by every consumer, and a `payRange` that does not satisfy the Pay_Range constraints is treated as an Unknown_Value by every Signal.
- **Epoch_Ms**: an integer count of milliseconds since 1970-01-01T00:00:00Z.
- **Offset_DateTime**: a string matching `YYYY-MM-DDTHH:mm:ss`, optionally followed by `.` and 1 to 9 fractional-second digits, followed by `Z` or `±HH:MM`, that denotes a valid calendar date and time; fractional seconds beyond milliseconds are truncated.
- **Day**: exactly 86,400,000 milliseconds.
- **UTC_Date**: a date formatted as `YYYY-MM-DD` in UTC.
- **Posting_Age**: `max(0, (now − firstPublishedAt) / Day)` when both `firstPublishedAt` and `now` are finite numbers; an Unknown_Value otherwise.
- **URL_Parser**: the exported function `parsePostingUrl(url)`.
- **URL_Formatter**: the exported function `formatPostingUrl(ref)` that prints a PostingRef with a known `board` as a canonical posting URL.
- **Supported_Host**: one of `boards.greenhouse.io`, `job-boards.greenhouse.io`, `jobs.lever.co`, `jobs.eu.lever.co`, `jobs.ashbyhq.com`.
- **Adapter**: the exported async function `fetchBoard(provider, board, deps)`, where `deps` contains an injected `fetch` of type `typeof fetch` and an injected clock `now(): number`.
- **Normalizer**: the pure function, one per Provider, that converts a parsed raw API response plus `sourceUrl` and `retrievedAt` into a Board.
- **Polite_Fetch**: the exported factory that wraps an injected `fetch` with a per-host rate limit, the Apparition User-Agent, a Response_Cache lookup, and bounded backoff.
- **Response_Cache**: an injected interface with `get(url)` and `set(url, entry)` that Polite_Fetch uses; the disk implementation under `.cache/` lives outside Core_Library.
- **Apparition_User_Agent**: the header value `Apparition/0.1 (+https://github.com/SaltyTaro/apparition)`.
- **Adapter_Error**: the exported class `AdapterError`, a subclass of `Error` with `name` `"AdapterError"`, carrying `kind` (one of `unsupported-provider`, `invalid-board`, `not-found`, `rate-limited`, `server-error`, `http-error`, `malformed`, `network`), `provider`, `board`, `url` (the last URL requested, absent when no request was made), and an optional HTTP `status`.
- **Token_Generator**: the exported function `candidateBoardTokens(companyName)`.
- **Signal**: a pure function of `(posting, board, external, now, config)` that returns a Signal_Result.
- **Signal_Result**: the object `{ id, label, points: number, evidence: Evidence_Item[] }`, where `points` is an integer.
- **Evidence_Item**: the object `{ text: string, sourceUrl: string, retrievedAt: number, quote?: string }`, where `text` is Apparition-authored prose and `quote` is verbatim text from the source.
- **Valid_Source**: a `sourceUrl` that parses as a URL with the `https:` scheme together with a `retrievedAt` that is a finite Epoch_Ms.
- **External_Data**: the object `{ history?: History_Summary, layoffs?: Layoff_Notice[] }` supplied by callers; either member may be absent.
- **History_Summary**: Internet Archive data for one posting: `{ captures: { postingId: string, title: string, capturedAt: number, archiveUrl: string, retrievedAt: number }[], continuousListing?: { from: number, to: number, archiveUrl: string, retrievedAt: number } }`.
- **Layoff_Notice**: one WARN notice already matched by the caller to the posting's employer: `{ employer: string, noticeDate: number, sourceUrl: string, retrievedAt: number, location?: string, affectedCount?: number }`.
- **Weights_Config**: the single exported, frozen, TSDoc-documented object that holds every point value, threshold, and phrase list used by the Signals and the Scorer.
- **Signal_Order**: the fixed order `age`, `refreshed`, `clones`, `evergreen`, `ontario`, `reposted`, `layoffs`, `alive`.
- **Code_Unit_Order**: ascending order by UTF-16 code units, the default JavaScript string comparison.
- **Normalized_Text**: text after decoding HTML entities, removing HTML tags, converting to lower case, and collapsing every run of whitespace to one space, with leading and trailing whitespace removed.
- **Phrase_Match**: a case-insensitive occurrence of a phrase in Normalized_Text, where any run of whitespace counts as one space and the characters immediately before and after the occurrence are each a non-letter, non-digit character or the text boundary.
- **Clone_Group**: a set of two or more Postings on one Board, deduplicated by `id`, that either share the same defined `requisitionId` (a requisition group) or share the same Normalized_Text title and the same non-empty Normalized_Text description (a content group).
- **Clone_Grouper**: the exported pure function `groupClones(postings)` that returns every Clone_Group in canonical order.
- **Affirmative_Vacancy_Phrases**: the Weights_Config list, exactly: "existing vacancy", "existing position", "existing role", "is a backfill".
- **Negative_Vacancy_Phrases**: the Weights_Config list, exactly: "not an existing vacancy", "not for an existing vacancy", "not an existing position", "not an existing role", "newly created position", "newly created role", "net new position", "net new role".
- **Vacancy_Statement**: a Phrase_Match in a posting's title or description of an Affirmative_Vacancy_Phrase (an Affirmative_Vacancy_Statement) or of a Negative_Vacancy_Phrase (a Negative_Vacancy_Statement). An Affirmative_Vacancy_Statement whose text span lies inside a Negative_Vacancy_Statement span is not counted as affirmative.
- **Canonical_Vacancy_Sentence**: the Weights_Config string `This posting is for an existing vacancy.`
- **Ontario_Location**: a location string that matches the Ontario location rules in Requirement 17.
- **Scorer**: the exported function `score(posting, board, external, now, config?)`.
- **Verdict**: the object `{ ref: PostingRef, rawScore: number, score: number, band: Band, signals: Signal_Result[], computedAt: number }`.
- **Band**: one of `alive` (0–24), `restless` (25–49), `haunted` (50–74), `likely-ghost` (75–100), displayed as Alive, Restless, Haunted, Likely ghost.
- **Board_Reporter**: the exported function `boardReport(board, external, now, config?)`.
- **Counted_Posting**: a Posting in `board.postings` whose `isListed` is not `false`.
- **Describer**: the exported function `describeVerdict(verdict)` that returns `{ prose: string[], citations: { url: string, retrievedAtIso: string }[] }`.
- **Banned_Terms**: case-insensitive patterns: words starting with `fake`, `scam`, `fraud`, `illegal`, `unlawful`, `violat`, `non-compliant`, `trick`; the whole words `liar`, `lying`, `lie`, `lies`; and the phrase `too good to be true`.
- **Coverage_Statement**: the exact sentence `Apparition covers most startups and tech companies that use Greenhouse, Lever or Ashby, and can't read other job boards yet.`
- **Next_Step_Sentence**: the exact sentence `Next step: ask the recruiter whether this role is an existing vacancy and when they expect to make a hire.`
- **Fixture**: a trimmed real API response stored in `packages/core/test/fixtures/<provider>/`.
- **Pure_Module**: any source file under `packages/core/src/` that implements a Normalizer, a Signal, the Scorer, the Board_Reporter, the Clone_Grouper, the URL_Parser, the URL_Formatter, the Token_Generator or the Describer.

## Requirements

### Requirement 1: Workspace and tooling setup

**User Story:** As a contributor, I want one npm workspace with strict TypeScript and standard scripts, so that every package builds and tests the same way.

#### Acceptance Criteria

1. THE Workspace SHALL contain a root `package.json` with `"private": true`, `"type": "module"`, `"workspaces": ["packages/*", "apps/*"]`, and an `engines.node` range that requires Node 24 or later.
2. THE Workspace SHALL use npm as the only package manager, with a committed `package-lock.json` and no `pnpm-lock.yaml` or `yarn.lock` file.
3. THE Core_Library SHALL be an ES module package in `packages/core` compiled with TypeScript `strict: true`.
4. WHEN a contributor runs `npm test` from the repository root, THE Workspace SHALL run every vitest test once in non-watch mode and exit with a nonzero code if any test fails.
5. WHEN a contributor runs `npm run test:props` from the repository root, THE Workspace SHALL run only the test files whose names end in `.props.test.ts`, once, in non-watch mode.
6. WHEN a contributor runs `npm run typecheck` from the repository root, THE Workspace SHALL run `tsc --noEmit` across every workspace package and exit with a nonzero code on any type error.
7. WHEN a contributor runs `npm run lint` from the repository root, THE Workspace SHALL run eslint across every workspace package and exit with a nonzero code on any lint error.
8. THE Core_Library SHALL declare vitest and fast-check as development dependencies.
9. WHERE source code in the Core_Library uses the `any` type, THE Core_Library SHALL carry a comment on the same or preceding line explaining why.
10. THE Workspace SHALL keep secrets out of source code, fixtures, test output and configuration files, reading any secret from environment variables documented by name in `.env.example`.

### Requirement 2: Shared types

**User Story:** As a developer of the web app and MCP server, I want exported, documented types for postings, boards and verdicts, so that every consumer reads the same shapes.

#### Acceptance Criteria

1. THE Core_Library SHALL export the types Provider, PostingRef, Posting, Pay_Range, Board, Evidence_Item, Signal_Result, External_Data, History_Summary, Layoff_Notice, Band and Verdict, and the class Adapter_Error, with the fields defined in the Glossary.
2. THE Core_Library SHALL represent every Unknown_Value as an absent optional property (`undefined`) in exported types.
3. THE Core_Library SHALL represent every time value in exported types as an Epoch_Ms in UTC.
4. IF a normalized time value would be `0`, negative, non-integer, or non-finite, THEN THE Normalizer SHALL store an Unknown_Value instead.
5. THE Core_Library SHALL set `Posting.sourceUrl` to the API URL the posting was fetched from and `Posting.retrievedAt` to the Epoch_Ms at which that API response was received.
6. THE Core_Library SHALL set `Posting.url` to the public posting page link reported by the Provider (`absolute_url`, `hostedUrl`, or `jobUrl`), and to the empty string when the raw value is not a string.

### Requirement 3: Posting URL parsing

**User Story:** As a job seeker, I want to paste any posting link and have Apparition recognize it, so that I get a result for supported boards and a clear "can't read this board yet" for others.

#### Acceptance Criteria

1. WHEN the URL_Parser receives a URL whose host is `boards.greenhouse.io` or `job-boards.greenhouse.io` and whose path is `/{token}/jobs/{id}`, where `token` satisfies the Board_Segment_Rule and `id` is 1 to 20 decimal digits, THE URL_Parser SHALL return `{ provider: "greenhouse", board: token, id }`.
2. WHEN the URL_Parser receives a URL whose host is not a Supported_Host and whose query string has a first `gh_jid` parameter value of 1 to 20 decimal digits, THE URL_Parser SHALL return `{ provider: "greenhouse", id }` with `board` absent.
3. WHEN the URL_Parser receives a URL whose host is `jobs.lever.co` or `jobs.eu.lever.co` and whose path is `/{company}/{uuid}` or `/{company}/{uuid}/apply`, where `company` satisfies the Board_Segment_Rule, THE URL_Parser SHALL return `{ provider: "lever", board: company, id: uuid }`.
4. WHEN the URL_Parser receives a URL whose host is `jobs.ashbyhq.com` and whose path is `/{org}/{uuid}` or `/{org}/{uuid}/application`, where `org` satisfies the Board_Segment_Rule, THE URL_Parser SHALL return `{ provider: "ashby", board: org, id: uuid }`.
5. THE URL_Parser SHALL remove leading and trailing whitespace from the input before parsing, accept both the `http` and `https` schemes, match host names case-insensitively, accept one optional trailing slash on the path, and ignore fragments and every query parameter other than `gh_jid` on hosts that are not Supported_Hosts.
6. THE URL_Parser SHALL preserve the case of the board segment in the returned `board`.
7. THE URL_Parser SHALL accept a Lever or Ashby `id` only in canonical UUID form (8-4-4-4-12 hexadecimal digits, any letter case) and return the `id` in lower case.
8. THE URL_Parser SHALL match path segments exactly as they appear in the URL, without percent-decoding, so that a board or id segment containing `%` fails the segment rules.
9. IF the URL_Parser receives a value that is not a string, a string longer than 2048 characters, a string that is not an absolute URL, a URL with a scheme other than `http` or `https`, a URL with a username or password, a URL with an explicit non-default port, a host that is not a Supported_Host and has no valid `gh_jid` parameter, or a Supported_Host whose path does not match the patterns in criteria 1, 3 and 4, THEN THE URL_Parser SHALL return `null`.
10. THE URL_Parser SHALL return without throwing an exception for every input value, including `undefined`, `null`, numbers, objects, and strings containing control characters or invalid Unicode.
11. WHEN the URL_Formatter receives a PostingRef with a known `board`, THE URL_Formatter SHALL return `https://job-boards.greenhouse.io/{board}/jobs/{id}` for Greenhouse, `https://jobs.lever.co/{board}/{id}` for Lever, and `https://jobs.ashbyhq.com/{board}/{id}` for Ashby.
12. IF the URL_Formatter receives a PostingRef whose `board` is absent or fails the Board_Segment_Rule, or whose `id` is invalid for its Provider, THEN THE URL_Formatter SHALL return `null`.
13. FOR ALL PostingRef values with a board satisfying the Board_Segment_Rule and a valid `id` for their Provider (1 to 20 decimal digits for Greenhouse, a lower-case canonical UUID for Lever and Ashby), THE URL_Parser applied to the output of the URL_Formatter SHALL return a PostingRef equal to the input (round-trip property; correctness property 9).
14. FOR ALL strings, THE URL_Parser SHALL return either `null` or a PostingRef whose `provider` is a Provider, without throwing (correctness property 9).

### Requirement 4: Adapter fetching

**User Story:** As a developer, I want one function that fetches and normalizes a company's job board through an injected `fetch`, so that I can test it offline and run it politely in production.

#### Acceptance Criteria

1. WHEN the Adapter is called with provider `greenhouse`, THE Adapter SHALL request `https://boards-api.greenhouse.io/v1/boards/{board}/jobs?content=true`.
2. WHEN the Adapter is called with provider `lever`, THE Adapter SHALL request `https://api.lever.co/v0/postings/{board}?mode=json`.
3. WHEN the Lever global host responds with HTTP 404, THE Adapter SHALL request `https://api.eu.lever.co/v0/postings/{board}?mode=json` once and treat that response as the final response.
4. WHEN the Adapter is called with provider `ashby`, THE Adapter SHALL request `https://api.ashbyhq.com/posting-api/job-board/{board}?includeCompensation=true`.
5. THE Adapter SHALL perform every network request as an HTTP GET through the `fetch` function in `deps` and send the Apparition_User_Agent in the `User-Agent` request header.
6. WHEN the final response has an HTTP 2xx status and a well-formed body, THE Adapter SHALL resolve with the Board returned by the Provider's Normalizer given the parsed body, the final request URL as `sourceUrl`, and the value of `deps.now()` read after the response arrives as `retrievedAt`.
7. IF the `provider` argument is not a Provider, THEN THE Adapter SHALL reject with an Adapter_Error of kind `unsupported-provider` without calling `fetch`.
8. IF the `board` argument is not a string satisfying the Board_Segment_Rule, THEN THE Adapter SHALL reject with an Adapter_Error of kind `invalid-board` without calling `fetch`.
9. IF the final response has HTTP status 404, THEN THE Adapter SHALL reject with an Adapter_Error of kind `not-found` that includes the status and the final request URL.
10. IF the final response has HTTP status 429, THEN THE Adapter SHALL reject with an Adapter_Error of kind `rate-limited` that includes the status.
11. IF the final response has an HTTP status from 500 to 599, THEN THE Adapter SHALL reject with an Adapter_Error of kind `server-error` that includes the status.
12. IF the final response has any other status outside 200 to 299, THEN THE Adapter SHALL reject with an Adapter_Error of kind `http-error` that includes the status.
13. IF the response body is not valid JSON, or its top level is not the Provider shape (for Greenhouse an object whose `jobs` is an array, for Lever an array, for Ashby an object whose `jobs` is an array), THEN THE Adapter SHALL reject with an Adapter_Error of kind `malformed`.
14. IF the injected `fetch` rejects or reading the response body rejects, THEN THE Adapter SHALL reject with an Adapter_Error of kind `network`.
15. THE Adapter SHALL reject only with Adapter_Error instances, and SHALL make at most 2 calls to `deps.fetch` per invocation, the Lever EU request being the only second call; retries and backoff belong to Polite_Fetch.

### Requirement 5: Polite fetch wrapper

**User Story:** As the maintainer, I want rate limiting, caching and backoff enforced in code, so that Apparition never floods a job board.

#### Acceptance Criteria

1. THE Polite_Fetch SHALL accept an injected `fetch`, an injected clock `now(): number`, an injected `sleep(ms): Promise<void>` function and an optional Response_Cache, and return a function of type `typeof fetch`.
2. THE Polite_Fetch SHALL space the starts of consecutive network requests to the same lower-cased host name at least 1000 milliseconds apart, measured with the injected clock and waited with the injected `sleep`, counting retries as requests.
3. THE Polite_Fetch SHALL set the `User-Agent` header of every request to the Apparition_User_Agent, replacing any caller-supplied value.
4. WHERE a Response_Cache is supplied, WHEN a GET request is made, THE Polite_Fetch SHALL look up the request URL in the Response_Cache before calling `fetch` and, when an entry exists, return a response built from the entry without a network request and without waiting on the rate limit.
5. WHERE a Response_Cache is supplied, WHEN a GET response with an HTTP 2xx status arrives, THE Polite_Fetch SHALL store its status, headers and body in the Response_Cache keyed by the request URL.
6. WHEN a response has HTTP status 429 or a status from 500 to 599 on attempt `n` (n = 1 or 2), THE Polite_Fetch SHALL wait and then retry, with the wait equal to the `Retry-After` header value when it is a non-negative integer number of seconds (× 1000 ms) or an HTTP date (that date minus the injected clock, at least 0 ms), and otherwise `1000 × 2^(n−1)` milliseconds, capped at 60000 milliseconds.
7. WHEN the third attempt also has HTTP status 429 or a status from 500 to 599, THE Polite_Fetch SHALL return that final response to the caller without a further request.
8. IF the injected `fetch` rejects, THEN THE Polite_Fetch SHALL reject with the same error without retrying.

### Requirement 6: Greenhouse normalizer

**User Story:** As a developer, I want Greenhouse responses converted to Postings with correct UTC times, so that age and refresh signals are accurate.

#### Acceptance Criteria

1. WHEN the Greenhouse Normalizer receives a job whose `first_published` is an Offset_DateTime, THE Greenhouse Normalizer SHALL set `firstPublishedAt` to the Epoch_Ms of that instant, applying the offset.
2. WHEN the Greenhouse Normalizer receives a job whose `updated_at` is an Offset_DateTime, THE Greenhouse Normalizer SHALL set `updatedAt` to the Epoch_Ms of that instant, applying the offset.
3. IF `first_published` or `updated_at` is absent, not a string, empty, or not an Offset_DateTime (including a date-time with no offset or `Z`), THEN THE Greenhouse Normalizer SHALL leave the corresponding field as an Unknown_Value.
4. THE Greenhouse Normalizer SHALL set `requisitionId` to the decimal string of `internal_job_id` when `internal_job_id` is a finite number or a non-empty string, and leave `requisitionId` as an Unknown_Value otherwise.
5. THE Greenhouse Normalizer SHALL set `descriptionText` to `content` after decoding HTML entities, then removing HTML tags, then decoding HTML entities a second time, then collapsing whitespace runs to single spaces and trimming, and to the empty string when `content` is not a string.
6. THE Greenhouse Normalizer SHALL set `locations` to a one-element array holding `location.name` when that value is a non-empty string, and to an empty array otherwise.
7. THE Greenhouse Normalizer SHALL set `Board.companyName` to the first non-empty string `company_name` among the jobs in response order, and leave `companyName` as an Unknown_Value when no job has one.
8. THE Greenhouse Normalizer SHALL leave `payRange` and `isListed` as Unknown_Values.

### Requirement 7: Lever normalizer

**User Story:** As a developer, I want Lever responses converted to Postings, so that Lever boards score with the same rules.

#### Acceptance Criteria

1. WHEN the Lever Normalizer receives a posting whose `createdAt` is a positive finite integer, THE Lever Normalizer SHALL set `firstPublishedAt` to that number, and leave `firstPublishedAt` as an Unknown_Value otherwise.
2. THE Lever Normalizer SHALL leave `updatedAt` and `requisitionId` as Unknown_Values for every Lever posting.
3. THE Lever Normalizer SHALL set `title` from `text`, `url` from `hostedUrl`, and `descriptionText` from the string values of `descriptionPlain`, the text of each entry in `lists` (with HTML removed), and `additionalPlain`, in that order, joined with single spaces and collapsed as in Normalized_Text but without changing letter case, skipping values that are not strings.
4. THE Lever Normalizer SHALL set `locations` to the non-empty string entries of `categories.allLocations` when that array has at least one such entry, otherwise to `[categories.location]` when that value is a non-empty string, and otherwise to an empty array, with duplicates removed in first-seen order.
5. WHEN a Lever posting has a `salaryRange` with finite `min` and `max` satisfying `0 < min ≤ max` and a non-empty string `currency`, THE Lever Normalizer SHALL set `payRange` to those values, and leave `payRange` as an Unknown_Value otherwise.
6. THE Lever Normalizer SHALL leave `isListed` and `Board.companyName` as Unknown_Values.

### Requirement 8: Ashby normalizer

**User Story:** As a developer, I want Ashby responses converted to Postings, including pay ranges and listing status, so that "signs of life" are counted.

#### Acceptance Criteria

1. WHEN the Ashby Normalizer receives a job whose `publishedAt` is an Offset_DateTime, THE Ashby Normalizer SHALL set `firstPublishedAt` to the Epoch_Ms of that instant, and leave `firstPublishedAt` as an Unknown_Value otherwise.
2. THE Ashby Normalizer SHALL leave `updatedAt` and `requisitionId` as Unknown_Values for every Ashby job.
3. THE Ashby Normalizer SHALL set `isListed` to the job's `isListed` value when that value is a boolean, and leave `isListed` as an Unknown_Value otherwise.
4. THE Ashby Normalizer SHALL set `locations` to `location` followed by the `location` value of each entry in `secondaryLocations`, keeping only non-empty strings and removing duplicates in first-seen order.
5. WHEN the first entry of an Ashby job's `compensation.summaryComponents` whose `compensationType` is `Salary` has finite `minValue` and `maxValue` satisfying `0 < minValue ≤ maxValue` and a non-empty string `currencyCode`, THE Ashby Normalizer SHALL set `payRange` to those values, and leave `payRange` as an Unknown_Value otherwise.
6. THE Ashby Normalizer SHALL set `descriptionText` from `descriptionPlain` collapsed as in Normalized_Text without changing letter case, and to the empty string when `descriptionPlain` is not a string.

### Requirement 9: Shared normalizer behaviour

**User Story:** As a developer, I want all normalizers to behave the same on bad records and unknown values, so that downstream code never guesses.

#### Acceptance Criteria

1. THE Normalizer SHALL be a Pure_Module function whose output depends only on its arguments.
2. IF a raw job record is not a non-null object, or lacks an `id` that is a non-empty string or a finite number, THEN THE Normalizer SHALL exclude that record from `Board.postings` and add 1 to `Board.skippedCount`.
3. THE Normalizer SHALL store every Posting `id` as a string, converting a numeric raw `id` to its decimal string, and SHALL set `title` to the empty string when a raw job record has no string title.
4. IF a raw field has a value of a type other than the type in the Provider contract in `ats-adapters.md`, THEN THE Normalizer SHALL treat that field as absent and apply the rule for an absent field.
5. THE Normalizer SHALL return a Board without throwing for every input whose top level is the Provider shape in Requirement 4.13, whatever the contents of the individual job records.
6. THE Normalizer SHALL set every Posting's `provider` and `board` to the Board's `provider` and `board`, and its `sourceUrl` and `retrievedAt` to the values passed to the Normalizer.
7. THE Normalizer SHALL keep Postings in the order of the raw response, including Postings that share an `id`.
8. FOR ALL instants between 1970-01-01T00:00:01Z and 2100-01-01T00:00:00Z at millisecond precision and FOR ALL UTC offsets from −14:00 to +14:00 in whole minutes, THE Greenhouse Normalizer given the instant as an Offset_DateTime with that offset and three fractional digits, THE Lever Normalizer given the instant as Epoch_Ms, and THE Ashby Normalizer given the instant as an Offset_DateTime ending in `Z` SHALL produce the same `firstPublishedAt` (correctness property 5).

### Requirement 10: Recorded fixtures

**User Story:** As a contributor, I want trimmed real API responses committed as fixtures, so that tests run offline against shapes the providers really return.

#### Acceptance Criteria

1. THE Core_Library SHALL contain Fixtures recorded once with read-only GET requests to `https://boards-api.greenhouse.io/v1/boards/airbnb/jobs?content=true`, `https://api.lever.co/v0/postings/palantir?mode=json`, and `https://api.ashbyhq.com/posting-api/job-board/openai?includeCompensation=true`, sent with the Apparition_User_Agent.
2. THE Core_Library SHALL trim each Fixture to between 10 and 20 postings while keeping every field name and value type of the original response.
3. WHERE the recorded response contains postings first published more than 365 days before recording, THE Core_Library SHALL keep at least 2 such postings in the Fixture.
4. WHERE the recorded Greenhouse response contains 3 or more postings sharing one `internal_job_id`, THE Core_Library SHALL keep at least 3 postings of one such group in the Fixture.
5. THE Core_Library SHALL shorten every string field in a Fixture that is longer than 2000 characters to at most 2000 characters.
6. THE Core_Library SHALL record, next to each Fixture, the source URL and the UTC retrieval time of the recording.
7. THE Core_Library SHALL derive every test response shape from a Fixture, and add no field names that the recorded response did not contain.
8. WHILE the test suite runs, THE Core_Library test setup SHALL fail any test that calls the global `fetch`.

### Requirement 11: Candidate board tokens

**User Story:** As the census crawler, I want slug guesses for a company name, so that I can probe the three providers for that company's board.

#### Acceptance Criteria

1. WHEN the Token_Generator receives a company name string, THE Token_Generator SHALL compute its words by applying Unicode NFKD normalization, removing combining marks, lower-casing, removing every character other than ASCII letters, digits, spaces and hyphens, and splitting on runs of spaces and hyphens with empty parts dropped.
2. WHEN the Token_Generator has computed the words, THE Token_Generator SHALL compute the stripped words by removing trailing words that appear in the Weights_Config suffix list, repeatedly, while at least one word remains.
3. THE Weights_Config suffix list SHALL be exactly: `inc`, `incorporated`, `llc`, `llp`, `lp`, `ltd`, `limited`, `corp`, `corporation`, `co`, `company`, `plc`, `gmbh`, `ag`, `sa`.
4. THE Token_Generator SHALL return, in this order and with later duplicates removed, the words joined with no separator, the words joined with `-`, the stripped words joined with no separator, and the stripped words joined with `-`.
5. THE Token_Generator SHALL drop every candidate that does not match `^[a-z0-9]+(-[a-z0-9]+)*$` or is longer than 100 characters, so that the result holds at most 4 candidates.
6. IF the company name is not a string, or yields no words under criterion 1 (for example an empty string, only whitespace, only punctuation, or only non-Latin letters), THEN THE Token_Generator SHALL return an empty array.
7. THE Token_Generator SHALL be a Pure_Module function that returns equal arrays for equal inputs.

### Requirement 12: Weights configuration and signal framework

**User Story:** As a journalist re-checking a score, I want every weight and phrase in one documented object, so that I can see exactly how points are assigned.

#### Acceptance Criteria

1. THE Core_Library SHALL export one Weights_Config object, frozen at every level, holding every point value, threshold, and phrase list named in Requirements 11 and 13 to 20, with a TSDoc comment on every field that states its meaning and unit.
2. THE Core_Library SHALL define every point value in the Weights_Config as an integer.
3. THE Signal SHALL be a Pure_Module function of `(posting, board, external, now, config)` that returns a Signal_Result.
4. THE Signal SHALL return a `points` value that is an integer.
5. IF an input a Signal needs is an Unknown_Value or an absent External_Data member, or the record the Signal would cite lacks a Valid_Source, THEN THE Signal SHALL return 0 points and an empty evidence array.
6. IF `now` is not a finite number, THEN THE `age`, `refreshed`, `ontario`, `layoffs` and `alive` Signals SHALL treat every condition that compares a time with `now` as not met.
7. WHEN none of a Signal's point conditions are met, THE Signal SHALL return 0 points and an empty evidence array.
8. WHEN a Signal returns nonzero points, THE Signal SHALL include at least one Evidence_Item, and every Evidence_Item it returns SHALL have a Valid_Source.
9. THE Signal SHALL order its Evidence_Items by the rule stated in that Signal's requirement, which depends only on the input values.
10. THE Signal SHALL write Evidence_Item `text` only from Apparition-authored templates, numbers and UTC_Dates, containing no Banned_Terms, and SHALL place any source-derived text (matched context, location strings, employer names) only in `quote`.

### Requirement 13: Age signal

**User Story:** As a job seeker, I want older postings to score higher, so that I can tell when a role has been open many days.

#### Acceptance Criteria

1. WHEN Posting_Age is less than 30 Days, THE `age` Signal SHALL return 0 points.
2. WHEN Posting_Age is from 30 to 180 Days inclusive, THE `age` Signal SHALL return `round(35 × (Posting_Age − 30) / 150)` points, where `round` rounds halves up.
3. WHEN Posting_Age is greater than 180 Days and less than 365 Days, THE `age` Signal SHALL return `round(35 + 5 × (Posting_Age − 180) / 185)` points, where `round` rounds halves up.
4. WHEN Posting_Age is 365 Days or greater, THE `age` Signal SHALL return 40 points.
5. WHEN the `age` Signal returns nonzero points, THE `age` Signal SHALL return exactly one Evidence_Item stating "open for N days", where N is `floor(Posting_Age)`, followed by "since it was first published on D" where D is `firstPublishedAt` as a UTC_Date when that UTC_Date has a four-digit year, with the Posting's `sourceUrl` and `retrievedAt`. (Amended by the verdict-specifics bugfix: the first-published date was added.)
6. WHEN `firstPublishedAt` is later than `now`, THE `age` Signal SHALL use a Posting_Age of 0 Days.
7. WHILE Posting_Age is an Unknown_Value, THE `age` Signal SHALL return 0 points and an empty evidence array.

### Requirement 14: Refreshed signal

**User Story:** As a job seeker, I want to know when an old posting was recently bumped, so that a fresh date doesn't hide its age.

#### Acceptance Criteria

1. WHEN `now − updatedAt` is from 0 to 7 Days inclusive and Posting_Age is greater than 60 Days, THE `refreshed` Signal SHALL return 10 points.
2. WHEN the `refreshed` Signal returns 10 points, THE `refreshed` Signal SHALL return exactly one Evidence_Item stating the update date and the first-published date as UTC_Dates, with the Posting's `sourceUrl` and `retrievedAt`.
3. IF `updatedAt` is later than `now`, THEN THE `refreshed` Signal SHALL return 0 points and an empty evidence array.
4. WHILE `updatedAt` or Posting_Age is an Unknown_Value, THE `refreshed` Signal SHALL return 0 points and an empty evidence array.

### Requirement 15: Clones signal and clone grouping

**User Story:** As a job seeker, I want to know when the same role is posted many times, so that I can judge whether each copy is a separate opening.

#### Acceptance Criteria

1. THE Clone_Grouper SHALL deduplicate Postings by `id`, keeping the first occurrence, and then form requisition groups by equal defined `requisitionId` and content groups by equal Normalized_Text title together with equal non-empty Normalized_Text description.
2. THE Clone_Grouper SHALL return only groups with 2 or more Postings, each group as `{ kind: "requisition" | "content", key, postingIds }`, where `key` is the `requisitionId` for a requisition group and the Normalized_Text title, a line feed character (U+000A), and the Normalized_Text description for a content group.
3. THE Clone_Grouper SHALL sort `postingIds` within each group in Code_Unit_Order, and sort the groups with all `requisition` groups before all `content` groups and by `key` in Code_Unit_Order within each kind.
4. IF a Posting has an empty Normalized_Text description, THEN THE Clone_Grouper SHALL exclude that Posting from content groups.
5. THE `clones` Signal SHALL compute the Posting's clone count as the larger of the sizes of its requisition group and its content group, formed from `board.postings` with any Posting that has the scored Posting's `id` replaced by the scored Posting (or the scored Posting appended when no such Posting exists), and SHALL use a clone count of 1 when the scored Posting is in neither kind of group.
6. WHEN the clone count is from 3 to 9, THE `clones` Signal SHALL return 10 points.
7. WHEN the clone count is 10 or greater, THE `clones` Signal SHALL return 15 points.
8. WHEN the `clones` Signal returns nonzero points, THE `clones` Signal SHALL return exactly one Evidence_Item stating the clone count and the grouping kind (requisition when the two group sizes are equal), with the Board's `sourceUrl` and `retrievedAt`.
9. FOR ALL arrays of Postings with pairwise distinct `id` values and FOR ALL permutations of each array, THE Clone_Grouper SHALL return deeply equal results (confluence; correctness property 8).
10. FOR ALL arrays of Postings, THE Clone_Grouper applied to the first occurrence of each Posting whose `id` appears in its own output SHALL return deeply equal groups to the first application (idempotence; correctness property 8).

### Requirement 16: Evergreen signal

**User Story:** As a job seeker, I want to know when a posting describes a talent pool rather than an opening, so that I can set my expectations.

#### Acceptance Criteria

1. WHEN the Posting's title or `descriptionText` contains a Phrase_Match of any Weights_Config evergreen phrase, THE `evergreen` Signal SHALL return 15 points.
2. THE Weights_Config evergreen phrases SHALL be exactly, in this order: "talent community", "talent pipeline", "candidate pipeline", "future opportunities", "future opening", "general application", "always accepting", "no current opening", "no current openings".
3. WHEN the `evergreen` Signal returns 15 points, THE `evergreen` Signal SHALL return one Evidence_Item per matched phrase in Weights_Config phrase order, each with the matched phrase in `text`, the Posting's `sourceUrl` and `retrievedAt`, and in `quote` the substring of the Normalized_Text that runs from up to 60 characters before to up to 60 characters after the first occurrence of the phrase, searching the title before the description.
4. THE `evergreen` Signal SHALL return at most 15 points regardless of the number of matched phrases.
5. WHILE the Posting's title and `descriptionText` are both empty, THE `evergreen` Signal SHALL return 0 points and an empty evidence array.

### Requirement 17: Ontario disclosure signal

**User Story:** As a job seeker in Ontario, I want to know when a posting lacks the existing-vacancy statement Ontario now requires, so that I can ask the employer about it.

#### Acceptance Criteria

1. THE `ontario` Signal SHALL treat a location string as an Ontario_Location when the string contains, case-insensitively and as a Phrase_Match, any of: "Ontario", "ON, Canada", "London, ON", "London ON", Toronto, Ottawa, Mississauga, Waterloo, Kitchener, Hamilton, Markham, Vaughan, Brampton, and no exclusion in criterion 3 applies.
2. IF a location string contains "London" but none of "London, ON", "London ON", "Ontario" or "ON, Canada", THEN THE `ontario` Signal SHALL treat the "London" occurrence as not matching criterion 1.
3. IF a location string contains, case-insensitively and as a Phrase_Match, any Weights_Config non-Ontario marker ("California", "USA", "U.S.", "US", "United States", "New Zealand", "NZ", "Waikato", "Bermuda", "United Kingdom", "UK", "England", "Belgium"; "NZ" and "Waikato" added by the verdict-specifics bugfix), or contains a comma followed by optional spaces and an upper-case two-letter United States state or territory code from the Weights_Config while containing no upper-case "ON" token after a comma or space, THEN THE `ontario` Signal SHALL treat that string as not an Ontario_Location.
4. WHILE `now` is on or after 2026-01-01T00:00:00Z, WHEN at least one of the Posting's `locations` is an Ontario_Location and the Posting's `descriptionText` is non-empty and neither the title nor `descriptionText` contains a Vacancy_Statement, THE `ontario` Signal SHALL return 10 points.
5. WHEN the `ontario` Signal returns 10 points, THE `ontario` Signal SHALL return as its first Evidence_Item one whose `text` is "Missing disclosure required since 1 Jan 2026: no existing-vacancy statement found." followed by " Searched the title and description for: " and the Affirmative_Vacancy_Phrases then the Negative_Vacancy_Phrases joined with ", " and a final ".", whose `quote` is the first Ontario_Location in `locations` order, with the Posting's `sourceUrl` and `retrievedAt`.
6. WHEN the `ontario` Signal returns 10 points, THE `ontario` Signal SHALL return as its second and last Evidence_Item one whose `text` is "Applies to Ontario employers with 25+ employees.", with `sourceUrl` `https://www.ontario.ca/document/your-guide-employment-standards-act-0/requirements-related-publicly-advertised-job` and the retrieval time stored in the Weights_Config.
7. THE `ontario` Signal SHALL write evidence text that describes missing disclosures and contains none of the words illegal, unlawful, violates, violation or non-compliant.
8. WHILE every one of the Posting's `locations` is not an Ontario_Location, or `locations` is empty, THE `ontario` Signal SHALL return 0 points and an empty evidence array.
9. WHILE `now` is earlier than 2026-01-01T00:00:00Z, THE `ontario` Signal SHALL return 0 points and an empty evidence array.

### Requirement 18: Reposted signal

**User Story:** As a job seeker, I want to know when archived records show a role posted again and again, so that I can see its history beyond the current listing.

#### Acceptance Criteria

1. WHEN `external.history.captures` contains valid captures with 2 or more distinct `postingId` values whose Normalized_Text `title` equals the Posting's non-empty Normalized_Text title, THE `reposted` Signal SHALL return 15 points.
2. WHEN `external.history.continuousListing` is valid and spans 183 Days or more (`to − from ≥ 183 × Day`), THE `reposted` Signal SHALL return 15 points.
3. THE `reposted` Signal SHALL return at most 15 points when both conditions in criteria 1 and 2 hold.
4. WHEN criterion 1 holds, THE `reposted` Signal SHALL return one Evidence_Item for the earliest matching capture of each distinct `postingId`, ordered by ascending `capturedAt`, then `archiveUrl` in Code_Unit_Order, then `postingId` in Code_Unit_Order, each with its `archiveUrl` as `sourceUrl` and its `retrievedAt`.
5. WHEN criterion 2 holds, THE `reposted` Signal SHALL return, after any capture evidence, one Evidence_Item stating the listing span's start and end as UTC_Dates and its length in whole Days, with its `archiveUrl` as `sourceUrl` and its `retrievedAt`.
6. IF a capture or listing span lacks a Valid_Source, has a non-finite time, or has `to` earlier than `from`, THEN THE `reposted` Signal SHALL ignore that capture or span.
7. WHILE `external.history` is absent, or neither criterion 1 nor criterion 2 holds, THE `reposted` Signal SHALL return 0 points and an empty evidence array.

### Requirement 19: Layoffs signal

**User Story:** As a job seeker, I want to know when the employer filed a recent layoff notice, so that I can weigh that alongside the posting.

#### Acceptance Criteria

1. WHEN `external.layoffs` contains at least one valid Layoff_Notice whose `noticeDate` is from `now − 180 × Day` to `now` inclusive, THE `layoffs` Signal SHALL return 10 points.
2. WHEN the `layoffs` Signal returns 10 points, THE `layoffs` Signal SHALL return one Evidence_Item per qualifying Layoff_Notice, ordered by ascending `noticeDate` and then `sourceUrl` in Code_Unit_Order, with the notice's `sourceUrl` and `retrievedAt`.
3. THE `layoffs` Signal SHALL write each Evidence_Item `text` as "A WARN layoff notice dated D was matched to this employer." where D is the `noticeDate` as a UTC_Date, with " from XX" inserted after "notice" when the notice's optional `state` equals a Weights_Config US state code XX, followed by " It lists N affected workers." when `affectedCount` is a positive finite integer, and SHALL place the notice's `employer` in `quote`. (Amended by the verdict-specifics bugfix: the state code was added.)
4. IF a Layoff_Notice lacks a Valid_Source or has a non-finite `noticeDate`, THEN THE `layoffs` Signal SHALL ignore that notice.
5. WHILE `external.layoffs` is absent, empty, or holds no qualifying notice, THE `layoffs` Signal SHALL return 0 points and an empty evidence array.

### Requirement 20: Alive signal (signs of life)

**User Story:** As an employer, I want fresh postings, existing-vacancy statements and pay ranges to lower the score, so that real roles are recognized.

#### Acceptance Criteria

1. WHEN Posting_Age is less than 14 Days, including a future `firstPublishedAt` (Posting_Age 0), THE `alive` Signal SHALL subtract 10 points.
2. WHEN the Posting's title or `descriptionText` contains an Affirmative_Vacancy_Statement, THE `alive` Signal SHALL subtract 10 points once.
3. WHEN the Posting has a `payRange` that satisfies the Pay_Range constraints, THE `alive` Signal SHALL subtract 5 points.
4. THE `alive` Signal SHALL return points equal to the sum of the subtractions in criteria 1 to 3, in the range −25 to 0 inclusive.
5. WHEN the `alive` Signal returns nonzero points, THE `alive` Signal SHALL return one Evidence_Item per applied subtraction, in the order of criteria 1 to 3, each with the Posting's `sourceUrl` and `retrievedAt`.
6. WHILE Posting_Age is an Unknown_Value, THE `alive` Signal SHALL skip the subtraction in criterion 1.
7. THE Weights_Config Canonical_Vacancy_Sentence SHALL contain a Phrase_Match of an Affirmative_Vacancy_Phrase, SHALL contain no Phrase_Match of an evergreen phrase or a Negative_Vacancy_Phrase, and SHALL begin with a word that appears in no evergreen phrase and no Negative_Vacancy_Phrase, so that appending the sentence to any text adds no evergreen match and no negative match.

### Requirement 21: Scoring and bands

**User Story:** As anyone re-checking a result, I want the score to be a clamped sum of documented signals with a named band, so that I can recompute it by hand.

#### Acceptance Criteria

1. WHEN the Scorer is called, THE Scorer SHALL evaluate every Signal and return a Verdict whose `signals` array holds exactly one Signal_Result per Signal in Signal_Order, including Signals with 0 points, each with its evidence in the order defined by that Signal's requirement.
2. THE Scorer SHALL set `rawScore` to the sum of the `points` of all Signal_Results.
3. THE Scorer SHALL set `score` to `rawScore` clamped to the range 0 to 100 inclusive.
4. THE Scorer SHALL set `band` to `alive` for scores 0 to 24, `restless` for 25 to 49, `haunted` for 50 to 74, and `likely-ghost` for 75 to 100.
5. THE Scorer SHALL set `computedAt` to the `now` argument and `ref` to `{ provider, board, id }` of the Posting.
6. WHERE no `config` argument is supplied, THE Scorer SHALL use the exported Weights_Config.
7. THE Scorer SHALL be a Pure_Module function that returns without throwing for every Posting, Board, External_Data and `now` value matching the exported types, including non-finite numbers.

### Requirement 22: Purity of scoring code

**User Story:** As a contributor, I want the scoring code free of I/O and hidden clocks, so that any result can be reproduced from its inputs.

#### Acceptance Criteria

1. THE Pure_Module SHALL perform no network access, no file system access, no environment variable reads, and no reads of the current time or random numbers (`Date.now`, `new Date()` without arguments, `performance.now`, `Math.random`).
2. THE Pure_Module SHALL leave its input objects unmodified.
3. WHEN `npm run lint` runs, THE Workspace eslint configuration SHALL report an error for any Pure_Module that imports `node:fs`, `fs`, `node:http`, `node:https` or `node:net`, references the global `fetch` or `process.env`, or calls `Date.now`, `performance.now` or `Math.random`.

### Requirement 23: Scoring correctness properties

**User Story:** As the maintainer, I want the core invariants checked by property-based tests, so that the score stays trustworthy as weights change.

Note on property 2: only the `age`, `refreshed` and `alive` Signals read `firstPublishedAt`. With the exported Weights_Config, `age` points never decrease as Posting_Age grows, `refreshed` can only switch on (Posting_Age > 60), and `alive` can only lose its −10 (Posting_Age ≥ 14). `reposted` reads only `external.history` (including `continuousListing`), and `clones`, `evergreen`, `ontario` and `layoffs` do not read `firstPublishedAt`.

Note on property 6: with the stated preconditions, adding a valid `payRange` changes only the `alive` Signal. Appending the Canonical_Vacancy_Sentence can only add the `alive` −10, switch the `ontario` Signal off (a Vacancy_Statement is now present), or remove the Posting from a content group; by Requirement 20.7 it cannot add an evergreen match or a Negative_Vacancy_Statement, and the title precondition means it cannot create a content group. Criterion 6 makes no claim about Boards that contain another Posting with the same Normalized_Text title; a score change on such a Board is outside property 6.

#### Acceptance Criteria

1. FOR ALL Postings, Boards, External_Data and `now` values, THE Scorer called twice with deeply equal inputs SHALL return deeply equal Verdicts, including the order of every Signal_Result and Evidence_Item (determinism; correctness property 1).
2. FOR ALL Postings with a finite `firstPublishedAt`, Boards, External_Data and finite `now` values, and FOR ALL finite earlier values of `firstPublishedAt`, THE Scorer using the exported Weights_Config SHALL return a `score` for the earlier `firstPublishedAt` that is greater than or equal to the `score` for the later one, with all other inputs equal (age monotonicity; correctness property 2).
3. FOR ALL inputs, THE Scorer SHALL return a Verdict whose `rawScore` equals the sum of its Signal_Result points, and in which every Signal_Result with nonzero points has at least one Evidence_Item and every Evidence_Item has a Valid_Source (accounting; correctness property 3).
4. FOR ALL inputs, including empty strings, Unknown_Values, non-finite numbers, future dates, invalid Pay_Ranges, and Boards with up to 5,000 Postings, THE Scorer SHALL return a `score` that is an integer from 0 to 100 inclusive and a `band` that matches the `score` (bounds; correctness property 4).
5. FOR ALL Postings without a valid `payRange`, Boards, External_Data and `now` values, THE Scorer using the exported Weights_Config SHALL return a `score` after setting a valid Pay_Range as `payRange` that is less than or equal to the `score` before the change (signs of life never hurt; correctness property 6).
6. FOR ALL Postings, External_Data and `now` values, and FOR ALL Boards in which no Posting with an `id` different from the scored Posting's `id` has the same Normalized_Text title as the scored Posting, THE Scorer using the exported Weights_Config SHALL return a `score` after appending a space and the Canonical_Vacancy_Sentence to `descriptionText` (or setting `descriptionText` to the sentence when it is empty), with the Board unchanged, that is less than or equal to the `score` before the change (signs of life never hurt; correctness property 6).

### Requirement 24: Board report

**User Story:** As a journalist, I want per-board statistics, so that I can compare how long companies keep postings open.

#### Acceptance Criteria

1. WHEN the Board_Reporter is called, THE Board_Reporter SHALL return `postingCount`, `ageKnownCount`, `medianAgeDays`, `percentOver90Days`, `percentOver365Days`, `cloneGroups`, `bandCounts`, and `verdicts`, computed over the Counted_Postings, with `postingCount` equal to the number of Counted_Postings.
2. THE Board_Reporter SHALL compute age statistics only over Counted_Postings whose `firstPublishedAt` is finite and not later than a finite `now`, and set `ageKnownCount` to the number of those Postings.
3. THE Board_Reporter SHALL set `medianAgeDays` to the middle fractional age in Days when `ageKnownCount` is odd, and to the mean of the two middle values when `ageKnownCount` is even and greater than 0.
4. THE Board_Reporter SHALL set `percentOver90Days` and `percentOver365Days` to the unrounded number `100 × count / ageKnownCount`, where count is the number of age-known Postings with an age strictly greater than 90 Days or 365 Days respectively.
5. IF `ageKnownCount` is 0, including a Board where every Counted_Posting has an Unknown_Value `firstPublishedAt`, THEN THE Board_Reporter SHALL leave `medianAgeDays`, `percentOver90Days` and `percentOver365Days` as Unknown_Values.
6. THE Board_Reporter SHALL set `cloneGroups` to the output of the Clone_Grouper over the Counted_Postings.
7. THE Board_Reporter SHALL set `bandCounts` to an object with exactly the keys `alive`, `restless`, `haunted` and `likely-ghost`, each holding the number of Verdicts in that Band (0 when none), with the counts summing to `postingCount`.
8. THE Board_Reporter SHALL set `verdicts` to one Verdict per Counted_Posting, in Board order, computed by the Scorer with a Board equal to the input Board but with `postings` replaced by the Counted_Postings, the given External_Data, `now` and `config`.
9. WHEN the Board has no Counted_Postings, THE Board_Reporter SHALL return `postingCount` 0, `ageKnownCount` 0, Unknown_Values for the three age statistics, an empty `cloneGroups` array, all four `bandCounts` at 0, and an empty `verdicts` array.
10. THE Board_Reporter SHALL be a Pure_Module function.

### Requirement 25: Verdict description

**User Story:** As a job seeker, I want a plain-English explanation of a verdict that cites its sources and suggests a next step, so that I can act on it without feeling judged.

#### Acceptance Criteria

1. WHEN the Describer receives a Verdict, THE Describer SHALL return prose whose first sentence states the score and the Band display name, followed by one sentence for each Signal_Result with nonzero points, in the order of the Verdict's `signals` array. For a Signal_Order id, that sentence SHALL state the measured values that signal's evidence holds (days open and first-published date, update and first-published dates, clone count and kind, matched evergreen phrases, matched Ontario marker, archive posting-ID count and date ranges, layoff state, date and headcount, signs-of-life reasons), with every number taken from the evidence; when no value can be read, it SHALL use the value-free sentence for that id. (Amended by the verdict-specifics bugfix.)
2. WHEN a Signal_Result with nonzero points has an `id` outside Signal_Order, THE Describer SHALL describe it with a generic template that states only its point value.
3. THE Describer SHALL return one citation per distinct Evidence_Item `sourceUrl` that has a Valid_Source, in first-seen order across the `signals` array and then each evidence array, with the retrieval time of that first-seen item formatted as an ISO 8601 UTC string ending in `Z`.
4. THE Describer SHALL include the Coverage_Statement in the prose of every description.
5. WHEN the Verdict's band is `haunted` or `likely-ghost`, THE Describer SHALL include the Next_Step_Sentence in the prose.
6. WHEN the Verdict has no Signal_Result with nonzero points, THE Describer SHALL include the sentence "No signals were found in the available records." in the prose.
7. THE Describer SHALL build prose only from Apparition-authored templates, numbers, dates it formats itself, and literal Weights_Config entries (evergreen phrases, Ontario markers, US state codes) selected by matching the evidence, and SHALL keep verbatim posting titles, quotes, location strings, board tokens, company names and URLs out of the prose. (Amended by the verdict-specifics bugfix: dates and Weights_Config entries were added.)
8. THE Describer SHALL describe what the records show and use the terms "signals", "evidence" and the Band display names, without attributing intent to the employer.
9. FOR ALL Verdicts, including Verdicts with non-finite numbers and invalid sources, THE Describer SHALL return without throwing and SHALL return prose containing no Banned_Terms (voice; correctness property 7).
10. THE Describer SHALL be a Pure_Module function.

### Requirement 26: Property test mapping

**User Story:** As a reviewer, I want each correctness property to map to one named property test, so that I can trace every invariant to a test.

#### Acceptance Criteria

1. THE Core_Library SHALL implement each of correctness properties 1 to 9 (Requirements 3.13, 3.14, 9.8, 15.9, 15.10, 23.1 to 23.6 and 25.9) as a fast-check test in a file named `*.props.test.ts` under `packages/core/test/`.
2. THE Core_Library SHALL name the property number and title in each property test's title (for example "Property 4: Bounds").
3. THE Core_Library SHALL run each property test with at least 100 generated cases.
