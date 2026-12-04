# Requirements Document

## Introduction

The `census-mcp` feature turns `@apparition/core` into three things people can use:

1. The **Ghost Census 2026**: a deterministic batch run (`npm run census`) that scores every
   posting on 490 seeded Greenhouse, Lever and Ashby boards and publishes an aggregate dataset
   under `census/data/` (CC BY 4.0). The web app (`apps/web`, spec `haunted-ui`) already reads
   `census/data/census-summary.json` through `parseCensusSummary` in
   `apps/web/lib/census-schema.ts`. That file is a fixed contract.
2. **`apparition-mcp`** (`apps/mcp`): an MCP server on the stdio transport with the tools
   `check_posting`, `company_report`, `census_lookup` and `layoff_notices`, and the resource
   `census://summary`.
3. **The Apparition Kiro Power** (`powers/apparition/`): `plugin.json`, `mcp.json` and steering
   that tell an agent how to answer "is this job real?".

A fourth, optional, lowest-priority part reads **Internet Archive history** of a board's public
page for live checks.

Source of truth for scope: `docs/briefs/03-census-mcp.md`. Steering that applies:
`product.md` (voice rule "evidence, not accusations", coverage honesty), `tech.md` (TypeScript
strict, Node 24, pure functions, injected `fetch`, polite crawling, vitest and fast-check),
`structure.md`, `ats-adapters.md` and `legal-signals.md`.

Placement decisions:

- The pipeline code is a new npm workspace package, `packages/census` (`@apparition/census`), so
  that it resolves `@apparition/core` through npm workspaces and can be imported by `apps/mcp`.
  Inputs and outputs stay in `census/` (`census/data/`, `census/raw/`), as `structure.md` says.
  The existing Python helpers in `census/seed/` are not changed.
- `packages/core` and `apps/web` are complete and are not changed. This feature uses only the
  public API exported from `packages/core/src/index.ts`: `score`, `boardReport`,
  `describeVerdict`, `fetchBoard`, `normalizeGreenhouse`, `normalizeLever`, `normalizeAshby`,
  `createPoliteFetch`, `parsePostingUrl`, `formatPostingUrl`, `candidateBoardTokens`,
  `groupClones`, `SIGNALS`, `WEIGHTS` and the exported types.
- Layoff matching follows the approach of `apps/web/lib/warn.ts` (hand-written guards, exact
  equality of normalized names, trailing-suffix removal with the same suffix list
  (`WEIGHTS.companySuffixes`) that never removes the last word,
  inclusive date window) and re-implements it in `packages/census`, because `apps/mcp` must not
  import from `apps/web`.

Out of scope: the web UI, deployment, LinkedIn or Indeed, user accounts, anything paid, and any
change to core's weights.

## Glossary

- **Census_Pipeline**: the batch program in `packages/census`, run with `npm run census` from the
  repository root, that reads the Census inputs and writes the Census outputs.
- **Census_Core**: the pure functions of `packages/census` (parsing, normalizing, matching,
  aggregation, serialization). They perform no I/O and read no clock.
- **Seeds_File**: `census/data/seeds.csv`, a CSV file with the header
  `company,source,provider,token,open_postings,probed_at,api_url`, one row per board.
- **Seed_Row**: one data row of the Seeds_File.
- **Census_Board**: the unique pair (provider, token) taken from a valid Seed_Row, with the
  Seed_Row's `company` as its company name, `api_url` as its source URL and `probed_at` as its
  retrieval time.
- **Raw_File**: the cached board API response body at `census/raw/{provider}/{token}.json`
  (gitignored).
- **Raw_Meta_File**: `census/raw/{provider}/{token}.meta.json`, written only when the
  Census_Pipeline fetches a missing Raw_File, holding the source URL and retrieval time of that
  fetch.
- **WARN_File**: `census/data/warn_notices.json`, shaped
  `{ meta, notices: [{ company, state, noticeDate, effectiveDate, employees, city, sourceUrl, retrievedAt }] }`,
  holding 6,004 state WARN layoff notices from CA, CO, IL, NJ, NY and WA, 2024–2026.
- **WARN_States**: the states listed in the WARN_File's `meta.states`.
- **Layoff_Notice**: core's `LayoffNotice` type.
- **Census_Now**: the Epoch_Ms "now" that every age and window in one Census_Pipeline run is
  measured from. It defaults to the latest valid `probed_at` in the Seeds_File.
- **Epoch_Ms**: an integer count of milliseconds since 1970-01-01T00:00:00Z (UTC).
- **Day**: 86,400,000 ms.
- **Unknown_Value**: a value that the inputs do not determine. In TypeScript it is an absent
  optional property (`undefined`). In JSON it is an omitted key. In CSV it is an empty field. It
  is never `0`, `null` or an empty-string date.
- **Counted_Posting**: a posting of a Census_Board that core's `boardReport` counts (a posting
  whose `isListed` is not `false`).
- **Posting_Age**: `Census_Now − firstPublishedAt` in ms, divided by Day, for a Counted_Posting
  whose `firstPublishedAt` is finite and not after Census_Now. Otherwise the Posting_Age is an
  Unknown_Value.
- **Dated_Posting**: a Counted_Posting with a known Posting_Age.
- **Age_Buckets**: six ranges of Posting_Age: 0–30 (age ≤ 30), 31–60 (30 < age ≤ 60), 61–90
  (60 < age ≤ 90), 91–180 (90 < age ≤ 180), 181–365 (180 < age ≤ 365) and 366+ (age > 365, no
  upper bound). Each is written as `{ fromDays, toDays?, count }` with `fromDays` 0, 31, 61, 91,
  181, 366 and `toDays` 30, 60, 90, 180, 365 and absent.
- **Long_Age_Thresholds**: Posting_Age strictly greater than 730, 1,095 and 1,825 Days (2, 3
  and 5 years).
- **Percentage**: `100 × part / whole`, rounded to one decimal place (round half away from
  zero), between 0 and 100 inclusive. A Percentage with `whole` = 0 is an Unknown_Value.
- **Band**: core's `Band` (`alive`, `restless`, `haunted`, `likely-ghost`), shown as Alive,
  Restless, Haunted, Likely ghost.
- **Clone_Posting**: a Counted_Posting whose id is in at least one `cloneGroups` entry of its
  board's `boardReport`.
- **Ontario_Posting**: a Counted_Posting with a non-empty description that has at least one
  location core's `ontario` Signal treats as an Ontario location.
- **Ontario_Missing_Statement**: an Ontario_Posting whose Verdict has an `ontario`
  Signal_Result with nonzero points.
- **Evergreen_Phrase**: an entry of `WEIGHTS.evergreen.phrases`.
- **Census_Summary**: `census/data/census-summary.json`.
- **Census_Contract**: the `CensusSummary` interface in `.kiro/specs/haunted-ui/design.md`
  ("Data Models") as enforced, unchanged, by `parseCensusSummary` in
  `apps/web/lib/census-schema.ts`.
- **Companies_File**: `census/data/companies.json`, one row per Census_Board.
- **Postings_File**: `census/data/postings.csv`, one row per Counted_Posting.
- **Data_License_File**: `census/data/DATA_LICENSE.md`.
- **Name_Normalizer**: the pure function `normalizeCompanyName` in `packages/census`.
- **Census_Suffixes**: exactly the list `WEIGHTS.companySuffixes` from `@apparition/core`, the
  same list `apps/web/lib/warn.ts` passes to `normalizeEmployer`, with no additions. The words
  `technology`, `technologies`, `lab` and `labs` are not suffixes, so "Acme Labs" and "Acme" are
  different names.
- **Generic_Name_List**: a fixed list in `packages/census` of normalized names too common to
  attribute (for example `labs`, `technologies`, `group`, `solutions`, `services`, `systems`,
  `health`, `software`, `data`, `digital`, `global`, `partners`, `holdings`, `ai`).
- **Matchable_Name**: a normalized name that has at least 4 characters other than spaces and is
  not in the Generic_Name_List.
- **Layoff_Matcher**: the pure function in `packages/census` that pairs a company name with
  Layoff_Notices.
- **Layoff_Window**: for a reference "now" (Census_Now in the Census_Pipeline, the call's "now"
  in the MCP_Server), the period from `now − WEIGHTS.layoffs.windowDays × Day` (180 days) to
  `now`, both inclusive.
- **Provider_Order**: greenhouse, then lever, then ashby.
- **CSV_Printer** and **CSV_Parser**: the pure RFC 4180 serializer and parser in
  `packages/census` (comma separator, CRLF or LF line ends accepted, double-quote quoting).
- **MCP_Server**: `apparition-mcp` in `apps/mcp`, built on `@modelcontextprotocol/sdk` with the
  stdio transport.
- **Tool_Result**: the result of one MCP tool call: a text content item plus `structuredContent`
  JSON, with `isError: true` for an error result.
- **Friendly_Error**: an error Tool_Result whose text is a plain-language sentence saying what
  went wrong and what the caller can try next, with no stack trace, file path or internal error
  name.
- **Supported_Posting_URL**: a URL for which core's `parsePostingUrl` returns a `PostingRef`.
- **Response_Cache**: the disk cache under `.cache/`, keyed by request URL, implementing core's
  `ResponseCache` interface, that also records when each response was first received.
- **Polite_Fetch**: the `fetch` returned by core's `createPoliteFetch` (1 request per second per
  host, Apparition User-Agent, cache first, bounded backoff on 429 and 5xx).
- **Offline_Mode**: an MCP_Server mode, set by an environment variable, in which every request is
  answered from the Response_Cache or fails, and no network request is made.
- **Banned_Terms**: the words, matched case-insensitively as whole words or word stems: fake,
  scam, fraud, fraudulent, liar, lying, illegal, unlawful, violates, violation, non-compliant.
- **Authored_Text**: text written by Apparition (templates, labels, sentences). It excludes
  Source_Spans.
- **Source_Span**: a value copied from a source (posting title, company name, location, quote,
  notice employer name), shown inside a fixed delimiter so it can be told apart from
  Authored_Text.
- **Coverage_Statement**: `WEIGHTS.coverageStatement`.
- **Kiro_Power**: the installable package in `powers/apparition/`.
- **Archive_Reader**: the optional `fetchBoardHistory(provider, board, deps)` function and its
  pure parsers.
- **CDX_API**: the Internet Archive capture index at `https://web.archive.org/cdx/search/cdx`.
- **Board_Page_URL**: the public board page read by the Archive_Reader: `jobs.lever.co/{board}`,
  `jobs.ashbyhq.com/{board}`, `boards.greenhouse.io/{board}` and
  `job-boards.greenhouse.io/{board}`.

## Requirements

### Requirement 1: Read and validate the seed list

**User Story:** As a census maintainer, I want the seed list read strictly, so that a bad or
duplicate row cannot corrupt the dataset or cause a request to an unexpected host.

#### Acceptance Criteria

1. WHEN the Census_Pipeline starts, THE Census_Pipeline SHALL parse the Seeds_File with the
   CSV_Parser, including quoted fields that contain commas, quotes or line breaks.
2. IF the Seeds_File is missing, or its header row differs from
   `company,source,provider,token,open_postings,probed_at,api_url`, THEN THE Census_Pipeline
   SHALL exit with a nonzero status and a message naming the file, before writing any output.
3. IF a Seed_Row has a provider other than `greenhouse`, `lever` or `ashby`, THEN THE
   Census_Pipeline SHALL skip the Seed_Row and record it with the reason `unsupported-provider`.
4. IF a Seed_Row has a token that does not match `^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$`, THEN THE
   Census_Pipeline SHALL skip the Seed_Row and record it with the reason `invalid-token`.
5. IF a Seed_Row has an `api_url` that is not an `https:` URL on the API host of its provider
   (`boards-api.greenhouse.io`, `api.lever.co`, `api.eu.lever.co` or `api.ashbyhq.com`), THEN THE
   Census_Pipeline SHALL skip the Seed_Row and record it with the reason `invalid-api-url`.
6. IF a Seed_Row has a `probed_at` that is not an ISO 8601 timestamp with a `Z` or numeric UTC
   offset, THEN THE Census_Pipeline SHALL skip the Seed_Row and record it with the reason
   `invalid-probed-at`.
7. WHEN the Census_Pipeline parses `probed_at`, THE Census_Pipeline SHALL convert the timestamp to
   Epoch_Ms in UTC, applying the stated offset.
8. WHEN two or more valid Seed_Rows share the same provider and the same lower-cased token, THE
   Census_Pipeline SHALL keep the first such Seed_Row in file order as the Census_Board and record
   each later Seed_Row with the reason `duplicate`.
9. WHEN two or more Census_Boards have the same `company` value on different boards, THE
   Census_Pipeline SHALL keep every such Census_Board as a separate board.
10. THE Census_Pipeline SHALL write the skipped Seed_Rows, with the row number and reason, to the
    `skippedSeeds` field of the Census_Summary.
11. THE Census_Pipeline SHALL treat the `open_postings` column as informational and compute every
    posting count from the board data.

### Requirement 2: Load board data one board at a time

**User Story:** As a census maintainer on a machine with limited memory, I want each board read
and scored on its own, so that the 404 MB of raw JSON never sits in memory at once.

#### Acceptance Criteria

1. THE Census_Pipeline SHALL process Census_Boards in Provider_Order, then by token in code-unit
   order, and
   SHALL hold the parsed body of at most one Raw_File in memory at a time.
2. WHEN a Census_Board's Raw_File exists, THE Census_Pipeline SHALL read the Raw_File and make no
   network request for that Census_Board.
3. WHEN a Census_Board's Raw_File exists, THE Census_Pipeline SHALL normalize the body with core's
   `normalizeGreenhouse`, `normalizeLever` or `normalizeAshby`, using the Seed_Row's `api_url` as
   the source URL and the Seed_Row's `probed_at` as the retrieval time.
4. WHERE a Raw_Meta_File exists for a Census_Board, THE Census_Pipeline SHALL use the Raw_Meta_File's
   source URL and retrieval time in place of the Seed_Row's `api_url` and `probed_at`.
5. IF a Raw_File is not valid JSON, or its top-level shape is not the provider's shape (an object
   with a `jobs` array for Greenhouse and Ashby, an array for Lever), THEN THE Census_Pipeline
   SHALL exclude the Census_Board, record the reason `malformed` in the `skippedBoards` field of
   the Census_Summary, and continue with the next Census_Board.
6. WHEN a Census_Board's Raw_File is missing and fetching is enabled, THE Census_Pipeline SHALL
   request the board through the Polite_Fetch with the Response_Cache and save the response body
   as the Raw_File and the source URL and receive time as the Raw_Meta_File.
7. WHERE the Census_Pipeline is run with the `--offline` flag, THE Census_Pipeline SHALL make no
   network request and SHALL record each Census_Board with a missing Raw_File in `skippedBoards`
   with the reason `missing-raw`.
8. IF fetching a missing Raw_File ends in an error (404, 429 or 5xx after Polite_Fetch's retries,
   another non-2xx status, a network failure or a malformed body), THEN THE Census_Pipeline SHALL
   record the Census_Board in `skippedBoards` with the matching core `AdapterErrorKind` and
   continue with the next Census_Board.
9. WHEN the Census_Pipeline fetches a board, THE Census_Pipeline SHALL send requests only to the
   URL from the Seed_Row's `api_url` or, for Lever after a 404, to the same path on
   `api.eu.lever.co`.
10. WHEN a board's raw records fail to normalize, THE Census_Pipeline SHALL add the board's
    `skippedCount` to the `skippedPostings` total in the Census_Summary.
11. WHEN a Census_Board normalizes to zero postings, THE Census_Pipeline SHALL include the
    Census_Board with a posting count of 0 and Unknown_Value age statistics.

### Requirement 3: Normalize company names

**User Story:** As a journalist, I want company names compared in a strict, predictable way, so
that a layoff notice is linked to a company only when the names really agree.

#### Acceptance Criteria

1. THE Name_Normalizer SHALL apply, in order: Unicode NFKD with combining marks removed,
   lower-casing, removal of every character other than letters, digits, whitespace and hyphens
   (a removed character does not split a word), splitting on runs of whitespace and hyphens, and
   repeated removal of a trailing word that is in Census_Suffixes while more than one word
   remains; and SHALL join the remaining words with one space.
2. IF the Name_Normalizer receives a value that is not a string, or a string with no words, THEN
   THE Name_Normalizer SHALL return the empty string.
3. FOR ALL strings `s`, THE Name_Normalizer SHALL return the same result for
   `normalizeCompanyName(normalizeCompanyName(s))` as for `normalizeCompanyName(s)` (idempotence).
4. FOR ALL strings `s` made of ASCII letters, digits, spaces and hyphens, THE Name_Normalizer SHALL
   return the same result for `s`, for `s` upper-cased and for `s` lower-cased (case invariance).
5. FOR ALL strings `s` and every insertion of characters that are not letters, digits, whitespace
   or hyphens at any positions in `s`, THE Name_Normalizer SHALL return the same result as for `s`
   (punctuation invariance).
6. THE Name_Normalizer SHALL return `acme` for "Acme Corp, Inc.", `acme technologies` for "ACME
   Technologies LLC", `acme labs` for "Acme Labs", `att` for "AT&T" and `company` for "Company".
7. FOR ALL strings `s`, THE Name_Normalizer SHALL return the same result as
   `normalizeEmployer(s, WEIGHTS.companySuffixes)` in `apps/web/lib/warn.ts` (agreement with the
   web company page).

### Requirement 4: Match companies to WARN layoff notices

**User Story:** As a job seeker, I want to know when a company that is still posting jobs filed a
layoff notice, with the notice's source, so that I can ask better questions; and as an employer,
I want no notice pinned on me by a loose name match.

#### Acceptance Criteria

1. WHEN the WARN_File is read, THE Census_Core SHALL convert each notice to a Layoff_Notice:
   `company` to `employer`, `noticeDate` (`YYYY-MM-DD`) to UTC midnight Epoch_Ms, `sourceUrl`,
   `retrievedAt` (falling back to `meta.retrievedAt`) to Epoch_Ms, `city` to `location`,
   `employees` to `affectedCount` and `state` to `state`.
2. IF a WARN notice has no non-empty `company`, no `https:` `sourceUrl`, a `noticeDate` that is
   not a real calendar date, or no parseable retrieval time, THEN THE Census_Core SHALL drop the
   notice and count it in `warnNoticesDropped`.
3. IF a WARN notice's `city` is not a non-empty string, its `employees` is not a non-negative safe
   integer, or its `state` is not two upper-case letters, THEN THE Census_Core SHALL leave the
   matching Layoff_Notice field absent as an Unknown_Value.
4. IF the WARN_File is missing or not of the expected shape, THEN THE Census_Pipeline SHALL use an
   empty notice list and set `warnAvailable: false` in the Census_Summary.
5. WHEN the Layoff_Matcher compares a company name with a notice, THE Layoff_Matcher SHALL pair them
   only when both normalized names are Matchable_Names and the normalized names are equal.
6. FOR ALL pairs returned by the Layoff_Matcher, THE Layoff_Matcher SHALL return pairs whose
   normalized company name equals the normalized notice employer (no pair with differing
   normalized forms).
7. IF the normalized company name is not a Matchable_Name, THEN THE Layoff_Matcher SHALL return no
   notices for that company.
8. THE Layoff_Matcher SHALL record, for each match, the notice's original employer name and the
   shared normalized name.
9. THE Layoff_Matcher SHALL order matched notices by ascending `noticeDate`, then by `sourceUrl`.
10. WHEN the Census_Pipeline scores a Census_Board, THE Census_Pipeline SHALL pass the board's
    matched Layoff_Notices to core as `external.layoffs`, and SHALL leave `external.history`
    absent.

### Requirement 5: Score every posting deterministically

**User Story:** As a regulator, I want the census to be re-runnable with the same result, so that
anyone can check the numbers.

#### Acceptance Criteria

1. THE Census_Pipeline SHALL compute each Census_Board's statistics and Verdicts with core's
   `boardReport(board, external, Census_Now, WEIGHTS)` and SHALL perform no scoring of its own.
2. WHEN the Census_Pipeline is run without a `--now` argument, THE Census_Pipeline SHALL set
   Census_Now to the latest `probed_at` among valid Seed_Rows.
3. WHERE the Census_Pipeline is run with `--now <ISO 8601 timestamp>`, THE Census_Pipeline SHALL
   set Census_Now to that timestamp converted to Epoch_Ms.
4. IF the `--now` value does not parse, or no valid Seed_Row exists, THEN THE Census_Pipeline
   SHALL exit with a nonzero status before writing any output.
5. THE Census_Pipeline SHALL set `generatedAt` in the Census_Summary to Census_Now.
6. FOR ALL identical input files and an identical Census_Now, THE Census_Pipeline SHALL write
   byte-identical Census_Summary, Companies_File and Postings_File outputs.
7. THE Census_Core SHALL sort every output list by a stated total order and SHALL write JSON keys
   in a fixed order.
8. THE Census_Pipeline SHALL leave `WEIGHTS` unchanged and SHALL use `WEIGHTS` as the scoring
   configuration.

### Requirement 6: Census_Summary matches the web contract

**User Story:** As the haunted-ui maintainer, I want the census file to load in the web app with
no code change, so that the `/census` page shows the real numbers.

#### Acceptance Criteria

1. THE Census_Pipeline SHALL write the Census_Summary with `edition: "2026"`, `generatedAt`,
   `sourceNote`, `companies`, `postings`, `headline`, `ageHistogram`, `byProvider`,
   `evergreenPhrases`, `ontario`, `companyRows`, `csvFile: "postings.csv"` and
   `license: "CC BY 4.0"`, typed as in the Census_Contract.
2. THE Census_Pipeline SHALL omit every Unknown_Value key and SHALL write no `null` value anywhere
   in the Census_Summary.
3. THE Census_Pipeline SHALL set `companies` to the number of included Census_Boards and
   `postings` to the number of Counted_Postings.
4. THE Census_Pipeline SHALL write each `companyRows` entry with `provider`, `board`,
   `companyName` (the Seed_Row's `company`, omitted when empty), `postings`, `medianAgeDays`
   (rounded to one decimal place, omitted when unknown), `pctOver90Days` (a Percentage, omitted
   when unknown), `boardSourceUrl` (the board's
   `https:` source URL) and `retrievedAt` (the board's retrieval time as Epoch_Ms).
5. THE Census_Pipeline SHALL write `sourceNote` as a non-empty sentence that names the snapshot
   time in UTC, the three providers and the Coverage_Statement.
6. IF the Census_Pipeline has zero Dated_Postings or zero Counted_Postings, THEN THE
   Census_Pipeline SHALL exit with a nonzero status and SHALL leave any existing Census_Summary
   unchanged.
7. WHEN the Census_Pipeline has built the Census_Summary, THE Census_Pipeline SHALL validate the
   result against the Census_Contract shape and SHALL exit with a nonzero status, without
   replacing the existing file, when validation fails.
8. THE Census_Pipeline SHALL write every output by writing a temporary file in `census/data/` and
   renaming the temporary file over the target.
9. THE Census_Pipeline test suite SHALL include a test that runs the unchanged
   `parseCensusSummary` from `apps/web/lib/census-schema.ts` on a generated Census_Summary and
   asserts that the result is defined and that no company row is dropped.

### Requirement 7: Headline numbers and distributions

**User Story:** As a journalist, I want headline numbers about ghost-like postings with a clear
basis, so that I can report them accurately.

#### Acceptance Criteria

1. THE Census_Pipeline SHALL write `headline.pctOver90Days` and `headline.pctOver365Days` as the
   Percentage of Dated_Postings with Posting_Age strictly greater than 90 and 365 Days.
2. THE Census_Pipeline SHALL write `headline.pctInCloneGroups` as the Percentage of
   Counted_Postings that are Clone_Postings.
3. WHERE at least one Ontario_Posting exists, THE Census_Pipeline SHALL write
   `headline.ontarioNoStatementPct` as the Percentage of Ontario_Postings that are
   Ontario_Missing_Statement postings.
4. THE Census_Pipeline SHALL write `ageHistogram` as the six Age_Buckets in ascending `fromDays`
   order, each with the count of Dated_Postings whose Posting_Age falls in that bucket.
5. THE Census_Pipeline SHALL write, as extra fields, the total Census_Boards, the distinct
   normalized company names, the Counted_Postings, the Dated_Postings, the median Posting_Age
   (rounded to one decimal place), the Percentage of Dated_Postings open more than 30 Days, and
   the count of Counted_Postings in each Band.
6. THE Census_Pipeline SHALL write, in an extra field `longAges`, the count and Percentage of
   Dated_Postings above each Long_Age_Threshold.
7. THE Census_Pipeline SHALL write, in an extra field `cloneGroups`, the number of clone groups of
   each kind (`requisition`, `content`) and the number of Clone_Postings.
8. FOR ALL generated Census_Summaries, THE Census_Pipeline SHALL write every Percentage field as a
   number from 0 to 100 inclusive.
9. FOR ALL generated Census_Summaries, THE Census_Pipeline SHALL write `ageHistogram` counts that
   sum to the number of Dated_Postings.
10. FOR ALL generated Census_Summaries, THE Census_Pipeline SHALL write Band counts that sum to the
    number of Counted_Postings.

### Requirement 8: Per-provider numbers

**User Story:** As a journalist, I want the same numbers per job-board provider, so that I can
tell whether a pattern belongs to one provider.

#### Acceptance Criteria

1. THE Census_Pipeline SHALL write, in an extra field `providers`, one entry per provider with at
   least one included Census_Board, holding the same statistics as Requirement 7 for that
   provider's boards.
2. THE Census_Pipeline SHALL write `byProvider` with one row per `providers` entry that has at
   least one Dated_Posting, as `{ provider, companies, postings, pctOver90Days }`, ordered
   in Provider_Order.
3. FOR ALL generated Census_Summaries, THE Census_Pipeline SHALL write `providers` entries whose
   boards, Counted_Postings, Dated_Postings, Band counts and Age_Bucket counts each sum to the
   overall totals.

### Requirement 9: Evergreen phrases and Ontario disclosure counts

**User Story:** As a regulator, I want to see the most common talent-pool wording and how many
Ontario postings state whether they are for an existing vacancy, so that I can see the size of
each pattern.

#### Acceptance Criteria

1. THE Census_Pipeline SHALL count, for each Evergreen_Phrase, the Counted_Postings whose
   `evergreen` Signal_Result has evidence for that phrase.
2. THE Census_Pipeline SHALL write `evergreenPhrases` as the 15 Evergreen_Phrases with the highest
   nonzero counts, ordered by descending count and then by phrase in code-unit order.
3. THE Census_Pipeline SHALL decide whether a posting is an Ontario_Posting and whether a posting
   is an Ontario_Missing_Statement posting using only core's public API, with the location rules
   of core's `ontario` Signal.
4. THE Census_Pipeline SHALL write `ontario` as `{ postingsInOntario, withStatement,
   withoutStatement }`, where `postingsInOntario` is the count of Ontario_Postings,
   `withoutStatement` is the count of Ontario_Missing_Statement postings and `withStatement` is
   their difference.
5. WHILE Census_Now is before `WEIGHTS.ontario.inForceFrom`, THE Census_Pipeline SHALL write all
   three `ontario` counts as 0 and omit `headline.ontarioNoStatementPct`.
6. THE Census_Pipeline SHALL describe the Ontario counts in the methodology text as missing
   disclosures, with the sentence "Applies to Ontario employers with 25+ employees." and the
   Ontario source URL from `legal-signals.md`.

### Requirement 10: Companies still posting after layoff notices

**User Story:** As a journalist, I want the list of companies that filed a layoff notice in the
last 180 days and still have open postings, with each notice's source, so that I can follow up.

#### Acceptance Criteria

1. THE Census_Pipeline SHALL write, in an extra field `layoffsStillPosting`, one entry per
   Census_Board with at least one Counted_Posting and at least one matched Layoff_Notice whose
   `noticeDate` is in the Layoff_Window ending at Census_Now.
2. THE Census_Pipeline SHALL write each `layoffsStillPosting` entry with provider, board, company
   name, Counted_Posting count, and for each in-window notice: the original employer name, the
   normalized name, state, notice date as `YYYY-MM-DD`, affected count when known, `sourceUrl`
   and `retrievedAt`.
3. THE Census_Pipeline SHALL state in the methodology text that layoff matching uses exact
   normalized names, covers only the WARN_States, and can miss notices filed under a different
   legal name.

### Requirement 11: Companies file, postings file and CSV round trip

**User Story:** As a researcher, I want per-board and per-posting data in plain formats, so that I
can run my own analysis.

#### Acceptance Criteria

1. THE Census_Pipeline SHALL write the Companies_File as a JSON array with one row per included
   Census_Board, ordered by Provider_Order then board, holding the `companyRows` fields plus Dated_Posting
   count, `pctOver365Days` when known, Band counts, Clone_Posting count, matched notice count and
   the Ontario counts.
2. THE Census_Pipeline SHALL write the Postings_File with the header
   `provider,board,id,title,location,first_published,age_days,score,band,signal_ids` and one row
   per Counted_Posting, ordered by Provider_Order, board and then the board's posting order.
3. THE Census_Pipeline SHALL write `first_published` as an ISO 8601 UTC timestamp ending in `Z`,
   `age_days` as the Posting_Age rounded down to a whole number, `location` as the posting's
   locations joined with `; `, and `signal_ids` as the ids of the Signal_Results with nonzero
   points joined with `;` in Signal_Order.
4. WHEN a Postings_File value is an Unknown_Value, THE CSV_Printer SHALL write an empty field.
5. THE CSV_Printer SHALL quote every field that contains a comma, a double quote, a CR or an LF, and
   SHALL double each double quote inside a quoted field.
6. WHEN a field begins with `=`, `+`, `-` or `@`, THE CSV_Printer SHALL prefix the field with a
   single quote so spreadsheet programs do not run the field as a formula.
7. FOR ALL lists of rows of strings, THE CSV_Parser SHALL return, when parsing the CSV_Printer's
   output of those rows, rows equal to the input rows with the formula prefix of criterion 6
   applied (round trip).
8. IF the CSV_Parser reaches the end of input inside a quoted field, THEN THE CSV_Parser SHALL
   return an error naming the line where the quoted field started.
9. WHILE writing the Postings_File, THE Census_Pipeline SHALL append each board's rows before
   reading the next Raw_File.

### Requirement 12: Provenance, methodology and license

**User Story:** As a dataset user, I want to know where every number came from and how I may
reuse it, so that I can cite it correctly.

#### Acceptance Criteria

1. THE Census_Pipeline SHALL write, in an extra field `inputs`, the SHA-256 hex digest of the
   Seeds_File, of the WARN_File and of the ordered concatenation of the per-board Raw_File
   digests, plus the `@apparition/core` package version.
2. THE Census_Pipeline SHALL write, in an extra field `methodology`, a text block that states how
   Posting_Age, the Percentages, the Age_Buckets, clone groups, Ontario counts and layoff matches
   are computed, the Coverage_Statement, and that scores describe evidence and not intent.
3. THE Census_Pipeline SHALL write the Data_License_File stating the CC BY 4.0 license, the
   attribution line "Apparition Ghost Census 2026", the data sources (Greenhouse, Lever and Ashby
   public board APIs, and state WARN notices collected with warn-scraper by Big Local News), the
   snapshot time and the caveats from the methodology.
4. THE Census_Pipeline SHALL include in the Data_License_File and the methodology text a way for
   employers to correct the record (the project's GitHub issues URL).
5. THE Census_Pipeline SHALL keep `census/raw/` and `.cache/` out of version control and SHALL
   write the Census_Summary, Companies_File, Postings_File and Data_License_File to the committed
   `census/data/` directory.

### Requirement 13: Voice and coverage in generated text

**User Story:** As a product owner, I want every generated sentence to follow "evidence, not
accusations" and to state what Apparition can't see, so that no one is accused on thin evidence.

#### Acceptance Criteria

1. THE Census_Pipeline SHALL produce `sourceNote`, the methodology text and the Data_License_File
   with Authored_Text that contains no Banned_Term.
2. THE Census_Pipeline SHALL include the Coverage_Statement in the methodology text and the
   Data_License_File.
3. THE Census_Pipeline SHALL state in the methodology text that a company absent from the census,
   or with low scores, may still have postings that Apparition cannot read.
4. THE Census_Pipeline SHALL refer to the score bands only as Alive, Restless, Haunted and Likely
   ghost.

### Requirement 14: Census command

**User Story:** As a census maintainer, I want one command that runs the whole census and reports
what it did, so that a rerun is simple.

#### Acceptance Criteria

1. THE repository root `package.json` SHALL define the script `census`, which runs the
   Census_Pipeline.
2. WHEN the Census_Pipeline finishes, THE Census_Pipeline SHALL print to standard error the counts
   of included boards, skipped Seed_Rows, skipped boards, Counted_Postings, Dated_Postings and
   matched layoff boards, and the output file paths.
3. THE Census_Pipeline SHALL read no secret and SHALL write no secret, token or credential to any
   output or log.

### Requirement 15: MCP server basics

**User Story:** As a developer using any MCP client, I want an Apparition server over stdio, so
that my agent can check postings with sourced evidence.

#### Acceptance Criteria

1. THE MCP_Server SHALL run on the stdio transport of `@modelcontextprotocol/sdk` under the name
   `apparition-mcp` and SHALL register the tools `check_posting`, `company_report`,
   `census_lookup` and `layoff_notices` and the resource `census://summary`.
2. THE MCP_Server SHALL declare an input schema and an output schema for each tool.
3. THE MCP_Server SHALL write protocol messages only to standard output and SHALL write every log
   line to standard error.
4. THE MCP_Server SHALL implement each tool as a thin wrapper that calls `@apparition/core` and
   `@apparition/census` for parsing, fetching, scoring, description and matching.
5. WHEN a tool call succeeds, THE MCP_Server SHALL return a Tool_Result with a text item and
   `structuredContent` that conforms to the tool's output schema.
6. IF a tool's arguments fail its input schema, THEN THE MCP_Server SHALL return a Friendly_Error
   that names the expected arguments, without making any network request.
7. IF a tool call throws an unexpected error, THEN THE MCP_Server SHALL return a Friendly_Error,
   log the error detail to standard error, and keep serving later calls.
8. THE MCP_Server SHALL send every network request through one Polite_Fetch per process, with the
   Response_Cache under the directory named by `APPARITION_CACHE_DIR` (default `.cache/` at the
   repository root).
9. WHEN the Response_Cache answers a request, THE MCP_Server SHALL report the board's
   `retrievedAt` as the time the cached response was first received.
10. WHEN a Response_Cache entry is older than `APPARITION_CACHE_TTL_HOURS` (default 6 hours), THE
    MCP_Server SHALL treat the entry as a cache miss.
11. WHERE Offline_Mode is set (`APPARITION_OFFLINE=1`), THE MCP_Server SHALL answer every request
    from the Response_Cache regardless of age, make no network request, and return a Friendly_Error
    saying the board is not available offline when the cache has no entry.
12. THE MCP_Server SHALL read the census data directory from `APPARITION_DATA_DIR` (default
    `census/data/` at the repository root), and every environment variable name SHALL be
    documented in `.env.example`.
13. THE MCP_Server SHALL send requests only to the provider API hosts named in Requirement 1.5
    and, for the Archive_Reader, to `web.archive.org`.
14. THE MCP_Server SHALL read its "now" from the system clock once per tool call and pass that
    value to core as an argument.
15. IF a board request fails with a core `AdapterError`, THEN THE MCP_Server SHALL return a
    Friendly_Error for that error kind: `not-found` (the board was not found, it may have moved or
    closed), `rate-limited` and `server-error` (the job board is busy, try again in a few
    minutes), `network` (the job board could not be reached), `malformed` and `http-error` (the
    job board sent a response Apparition cannot read).

### Requirement 16: Tool `check_posting`

**User Story:** As a job seeker, I want to paste a posting link and get the verdict with sources,
so that I can decide whether to spend time on the application.

#### Acceptance Criteria

1. THE `check_posting` tool SHALL accept `{ url: string }` with a `url` of 1 to 2,048 characters.
2. IF the `url` is not a Supported_Posting_URL, THEN THE `check_posting` tool SHALL return a
   Friendly_Error saying "We can't read this board yet", naming Greenhouse, Lever and Ashby, and
   SHALL make no network request.
3. IF the parsed `PostingRef` has no board (a `gh_jid` link on a company site), THEN THE
   `check_posting` tool SHALL return a Friendly_Error asking for the `boards.greenhouse.io` or
   `job-boards.greenhouse.io` link, and SHALL make no network request.
4. WHEN the `url` is a Supported_Posting_URL with a board, THE `check_posting` tool SHALL fetch the
   board with core's `fetchBoard`, find the posting by id, match Layoff_Notices for the board's
   company name (the census Seed_Row's `company` when the board is in the Seeds_File, otherwise
   the Board's `companyName`), and score the posting with core's `score`.
5. IF the posting's `isListed` is `false`, THEN THE `check_posting` tool SHALL return the verdict
   and state that the board marks the posting as not publicly listed.
6. IF the board has no posting with the requested id, THEN THE `check_posting` tool SHALL return a
   Friendly_Error saying the posting is no longer listed on the board, with the board's source URL.
7. WHEN the `check_posting` tool returns a verdict, THE `check_posting` tool SHALL return the score,
   the Band display name, every Signal_Result with nonzero points and its evidence (text, source
   URL, retrieval time as ISO 8601 UTC, quote), the prose and citations of core's
   `describeVerdict`, and the Coverage_Statement.
8. WHEN the `check_posting` tool writes the text item, THE `check_posting` tool SHALL show the
   score as "{Band display name} · {score}" and list every citation's source URL with its
   retrieval time in UTC.
9. WHERE the Archive_Reader is implemented and the call sets `includeHistory: true`, THE
   `check_posting` tool SHALL pass the posting's Internet Archive history to `score` as
   `external.history`.

### Requirement 17: Tool `company_report`

**User Story:** As a job seeker, I want a company's overall record and its most ghost-like
postings, so that I can see whether a pattern goes beyond one posting.

#### Acceptance Criteria

1. THE `company_report` tool SHALL accept exactly one of `{ company: string }` (1 to 200
   characters) or `{ provider: "greenhouse" | "lever" | "ashby", board: string }`.
2. IF both forms, or neither form, are given, THEN THE `company_report` tool SHALL return a
   Friendly_Error that shows the two accepted forms.
3. WHEN `{ company }` is given, THE `company_report` tool SHALL first select the census Seed_Rows
   whose normalized `company` equals the normalized input or whose token equals the input
   case-insensitively.
4. WHEN no census Seed_Row matches the `company`, THE `company_report` tool SHALL try core's
   `candidateBoardTokens(company)`, at most 3 candidates per provider, and keep the boards that
   return a 2xx response.
5. THE `company_report` tool SHALL report on at most 3 boards per call, ordered by Provider_Order
   and board.
6. IF no board is found for the `company`, THEN THE `company_report` tool SHALL return a
   Friendly_Error saying that no Greenhouse, Lever or Ashby board was found under that name, that
   the company may use another job board, and suggesting the `{ provider, board }` form.
7. WHEN a board is found, THE `company_report` tool SHALL return core's `boardReport` statistics
   (posting count, dated count, median age, Percentages over 90 and 365 days, Band counts, clone
   group count), matched in-window Layoff_Notices with sources, the board's source URL and
   retrieval time, and the Coverage_Statement.
8. THE `company_report` tool SHALL return the 10 Verdicts with the highest scores, ordered by
   descending score, then ascending `firstPublishedAt` with unknown dates last, then id, each with
   title, posting URL, score, Band and evidence with sources.
9. WHEN the `company_report` tool resolves a company to a board, THE `company_report` tool SHALL
   state in the result how the board was found (census seed list, token guess or given directly).

### Requirement 18: Tool `census_lookup` and resource `census://summary`

**User Story:** As a journalist, I want to look up a company's census row from my agent, so that I
can quote the snapshot numbers with their source.

#### Acceptance Criteria

1. THE `census_lookup` tool SHALL accept `{ company: string }` with 1 to 200 characters.
2. WHEN `census_lookup` is called, THE `census_lookup` tool SHALL return every Companies_File row
   whose normalized company name equals the normalized input or whose board equals the input
   case-insensitively, with the census `generatedAt` as ISO 8601 UTC and each row's
   `boardSourceUrl` and `retrievedAt`.
3. IF no row matches, THEN THE `census_lookup` tool SHALL return a non-error result with
   `found: false`, saying the company is not in the 2026 census and that this does not show
   anything about the company's postings.
4. IF the Companies_File is missing or does not parse, THEN THE `census_lookup` tool SHALL return a
   Friendly_Error saying the census data is not available and how to generate it (`npm run
   census`).
5. WHEN a client reads `census://summary`, THE MCP_Server SHALL return the Census_Summary content
   with MIME type `application/json`.
6. IF the Census_Summary is missing or is not a JSON object with `edition: "2026"`, THEN THE
   MCP_Server SHALL return a resource error saying the census data is not available.

### Requirement 19: Tool `layoff_notices`

**User Story:** As a job seeker, I want to see a company's state layoff notices with their
sources, so that I can weigh them myself.

#### Acceptance Criteria

1. THE `layoff_notices` tool SHALL accept `{ company: string }` with 1 to 200 characters.
2. WHEN `layoff_notices` is called with a company whose normalized name is a Matchable_Name, THE
   `layoff_notices` tool SHALL return the Layoff_Notices that the Layoff_Matcher pairs with the
   company, newest first, at most 50, with the total count.
3. THE `layoff_notices` tool SHALL return, for each notice, the original employer name, the
   normalized name it matched on, state, notice date as `YYYY-MM-DD`, city when known, affected
   count when known, `sourceUrl`, `retrievedAt` as ISO 8601 UTC, and whether the notice date is in
   the Layoff_Window ending at the call's "now".
4. IF the company's normalized name is not a Matchable_Name, THEN THE `layoff_notices` tool SHALL
   return a non-error result with no notices, explaining that the name is too short or too common
   to match reliably and asking for the company's full legal name.
5. WHEN no notice matches, THE `layoff_notices` tool SHALL state that no notice was found in the
   WARN_States, and that notices from other states or under another legal name are not covered.
6. THE `layoff_notices` tool SHALL list the WARN_States in every result.

### Requirement 20: Voice rule in tool output

**User Story:** As a product owner, I want the MCP tools to speak like the rest of Apparition, so
that an agent quoting them never accuses an employer.

#### Acceptance Criteria

1. THE MCP_Server SHALL wrap every Source_Span in tool text in a fixed delimiter.
2. FOR ALL tool inputs and all board, Verdict and notice data, THE MCP_Server SHALL produce tool
   text whose Authored_Text contains no Banned_Term (property test over the text formatters).
3. THE MCP_Server SHALL describe results with the terms "signals", "evidence", "likely ghost" and
   "open for N days", and SHALL name bands only as Alive, Restless, Haunted and Likely ghost.
4. THE MCP_Server SHALL attach a source URL and a UTC retrieval time to every fact about a posting
   or an employer in tool output.
5. WHEN a tool result reports a Haunted or Likely ghost verdict, THE MCP_Server SHALL include core's
   next-step sentence (`WEIGHTS.nextStepSentence`).

### Requirement 21: MCP registration, docs and tests

**User Story:** As a Kiro user, I want the server registered in the workspace and documented, so
that Kiro and other MCP clients can use the server.

#### Acceptance Criteria

1. THE repository SHALL register the MCP_Server in `.kiro/settings/mcp.json` under the name
   `apparition`, launching the built server with `node`, with no secret in the file.
2. THE repository SHALL include `apps/mcp/README.md` describing the build command, the launch
   command, the environment variables, each tool and the resource with an example call, and the
   coverage limits.
3. THE `apps/mcp` test suite SHALL include a test that spawns the built MCP_Server over stdio in
   Offline_Mode with a cache directory seeded from recorded fixtures, calls each of the four tools
   and reads `census://summary`, and asserts that no network request is made.
4. THE `apps/mcp` test suite SHALL include a fast-check property test for Requirement 20.2 in a
   file named `*.props.test.ts`.

### Requirement 22: Kiro Power

**User Story:** As a Kiro user, I want to install an Apparition Power, so that my agent answers "is
this job real?" with Apparition's tools and sources.

#### Acceptance Criteria

1. THE Kiro_Power SHALL include `powers/apparition/plugin.json` with `name`, `version`,
   `description`, `author` and `keywords`, including "ghost job", "job posting", "is this job
   real" and "hiring".
2. THE Kiro_Power SHALL include `powers/apparition/mcp.json` that launches the built MCP_Server.
3. THE Kiro_Power SHALL include steering in `powers/apparition/steering/` that tells the agent to
   call the Apparition tools before answering, cite the source URL and retrieval time of every
   fact, follow the voice rule, and state the Coverage_Statement.
4. THE Kiro_Power SHALL include `powers/apparition/README.md` with the install command
   `kiro-cli powers install ./powers/apparition`, the build step the MCP_Server needs, and at
   least three example prompts.
5. THE Kiro_Power files SHALL contain Authored_Text with no Banned_Term, other than the steering's
   list of words to avoid.

### Requirement 23: Internet Archive history (optional, lowest priority)

**User Story:** As a job seeker, I want to see whether a role has been posted again and again over
the past year, so that I can judge how long the company has been looking.

#### Acceptance Criteria

1. WHERE the Archive_Reader is implemented, THE Archive_Reader SHALL query the CDX_API through an
   injected Polite_Fetch for captures with status 200 of each Board_Page_URL of the board's
   provider in the 12 months before the given "now".
2. WHERE the Archive_Reader is implemented, THE Archive_Reader SHALL select at most 12 captures,
   at most one per calendar month (UTC), taking the latest capture in each month.
3. WHERE the Archive_Reader is implemented, THE Archive_Reader SHALL parse the CDX_API response
   and each capture's HTML with pure functions that return posting ids and titles, tested against
   recorded fixtures.
4. WHERE the Archive_Reader is implemented, THE Archive_Reader SHALL keep only extracted posting
   ids that match the provider's id format (1 to 20 decimal digits for Greenhouse, a canonical
   UUID for Lever and Ashby).
5. FOR ALL input strings, THE Archive_Reader's parsers SHALL return a result without throwing.
6. WHERE the Archive_Reader is implemented, THE Archive_Reader SHALL return core's
   `HistorySummary` with one `HistoryCapture` per (capture, posting) pair, citing the capture's
   archive URL and retrieval time.
7. WHERE the Archive_Reader is implemented, THE Archive_Reader SHALL return, per normalized title,
   the distinct posting ids seen and the first and last capture times, with capture URLs.
8. WHERE the Archive_Reader is implemented, THE Archive_Reader SHALL set `continuousListing` for a
   posting only when the posting id appears in every selected capture from its first to its last
   sighting, and leave `continuousListing` absent otherwise.
9. IF the CDX_API request fails or returns a malformed body, THEN THE Archive_Reader SHALL return
   a `HistorySummary` with no captures, and THE `check_posting` tool SHALL score without history
   and state that archive history was not available.
10. THE Census_Pipeline SHALL make no Internet Archive request.

### Requirement 24: Language, tooling and test conventions

**User Story:** As a maintainer, I want the new packages to follow the repository's conventions,
so that they build, type-check and test like the rest.

#### Acceptance Criteria

1. THE `packages/census` and `apps/mcp` packages SHALL be TypeScript ES modules for Node 24 with
   `strict: true`, run by `npm run typecheck`, `npm run lint` and `npm test` from the root.
2. THE Census_Core SHALL take every time value, including "now", as an argument and SHALL perform
   no file, network or clock access.
3. THE `packages/census` test suite SHALL implement each fast-check property of Requirements 3.3,
   3.4, 3.5, 4.6, 5.6, 7.8, 7.9, 7.10, 8.3, 11.7 and 23.5 in `*.props.test.ts` files, one test per numbered
   correctness property in `design.md`, each named after its property.
4. THE `packages/census` and `apps/mcp` test suites SHALL run without network access, using
   trimmed real responses as fixtures.
5. THE feature SHALL make no change to files under `packages/core/` or `apps/web/`.
