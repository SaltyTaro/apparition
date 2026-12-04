# Brief 03: spec `census-mcp` (spec mode, requirements-first)

Create a feature spec named **`census-mcp`**. It turns `packages/core` into three things people can use:
the **Ghost Census** dataset, an **MCP server**, and a **Kiro Power**. Follow the steering (the voice
rule, ats-adapters, legal-signals). Reuse `packages/core`'s public API; do not duplicate scoring logic.

## 1. Ghost Census pipeline (`packages/census`, run with `npm run census`)

- **Inputs:**
  - `census/data/seeds.csv`: 490 boards. Columns: company, source, provider, token, open_postings, probed_at, api_url.
  - The cached raw board responses in `census/raw/{provider}/{token}.json` (gitignored, already downloaded). Fetch politely only if a file is missing.
  - `census/data/warn_notices.json`: `{meta, notices:[{company, state, noticeDate, effectiveDate, employees, city, sourceUrl, retrievedAt}]}`. 6,004 notices from CA, CO, IL, NJ, NY and WA, 2024–2026.
- **Layoff matching** (company name to WARN notices):
  - A pure `normalizeCompanyName`: lowercase, strip punctuation and legal suffixes (inc, llc, ltd, corp, corporation, co, company, plc, gmbh, technologies?, labs?) and collapse spaces. Match on equality of the normalized names.
  - Never fuzzy-match short names (under 4 characters) or generic words.
  - Each match records the matched notice's original name, so the evidence shows exactly what matched.
- **Run:** score every posting with core's `score()`, with a fixed `now` passed as an argument. The run is deterministic given its inputs.
  - `npm run census` defaults `now` to the latest `probed_at` in `seeds.csv` (the snapshot time), so ages describe the snapshot rather than the day the script runs.
  - Memory is limited on this machine: read and score one board file at a time, never load all 404 MB of raw JSON at once.
  - The census also measures the age distribution of postings open more than 365 days (2, 3 and 5 years or more), to inform a later review of the age weight. Report it as extra fields; don't change core's weights.
- **Outputs**, under `census/data/`:
  - `census-summary.json`. **Contract with the web app:** the file must match the `CensusSummary`
    interface in `.kiro/specs/haunted-ui/design.md` ("Data Models", `lib/census-schema.ts`) and pass
    `parseCensusSummary` in `apps/web/lib/census-schema.ts` unchanged: `edition: "2026"`,
    `generatedAt` (Epoch_Ms), `sourceNote`, `companies`, `postings`,
    `headline { pctOver90Days, pctOver365Days, pctInCloneGroups, ontarioNoStatementPct? }`,
    `ageHistogram [{ fromDays, toDays?, count }]`, `byProvider [{ provider, companies, postings, pctOver90Days }]`,
    `evergreenPhrases [{ phrase, postings }]`, `ontario { postingsInOntario, withStatement, withoutStatement }`,
    `companyRows [{ provider, board, companyName?, postings, medianAgeDays?, pctOver90Days?, boardSourceUrl (https:), retrievedAt (Epoch_Ms) }]`,
    `csvFile` (a plain basename in `census/data/`, here `"postings.csv"`) and `license: "CC BY 4.0"`.
    Extra fields are allowed and the items below go in them. Add a test that runs the real
    `parseCensusSummary` on the generated file.
    **Unknown values are omitted, never written as `null`:** the web parser rejects a row that has
    `null` in an optional field. `companyName` comes from the `company` column of `seeds.csv`
    (Lever and Ashby feeds carry no company name). `retrievedAt` for a board is when its raw file
    was fetched (the `probed_at` column, or the file's own timestamp if it records one).
    It contains:
    - totals (boards, companies, postings)
    - median age
    - % open over 30, 90 and 365 days
    - the band distribution
    - an age histogram (0–30, 31–60, 61–90, 91–180, 181–365, 365+ days)
    - the same numbers per provider
    - the 15 most common evergreen phrases
    - Ontario postings checked, and how many have the existing-vacancy disclosure
    - clone groups
    - companies with layoff notices within 180 days that are still posting
    - `generatedAt`, the inputs' hashes, and a methodology text block
  - `companies.json`: one row per board with the same stats.
  - `postings.csv`: provider, board, id, title, location, first published, age in days, score, band, and the signal ids.
  - `DATA_LICENSE.md`: CC BY 4.0, with the data's attribution and caveats.
- **Property tests:**
  - Every percentage is between 0 and 100.
  - The histogram buckets sum to the number of dated postings.
  - The per-provider totals sum to the overall totals.
  - The output is identical for identical inputs and `now`.
  - `normalizeCompanyName` is idempotent, and unaffected by case and punctuation.
  - Matching never pairs names whose normalized forms differ.

## 2. MCP server (`apps/mcp`, stdio, `@modelcontextprotocol/sdk`)

- **Tools:**
  - `check_posting({url})`: the verdict, the evidence with sources, and a plain-English description.
  - `company_report({company} | {provider, board})`: resolves the company to its boards (using `candidateBoardTokens` and the census seeds first), then returns the board report summary plus its 10 most ghost-like postings with evidence.
  - `census_lookup({company})`: the census row for that company, or a "not in census" answer.
  - `layoff_notices({company})`: the matching WARN notices, with sources.
- **Resource:** `census://summary`.
- **Output:** text and structured JSON. Errors are friendly messages, not stack traces. Every tool's text output obeys the voice rule.
- **Register it in `.kiro/settings/mcp.json`** (workspace) as `apparition`, so Kiro itself can use it while building. Add a short `apps/mcp/README.md` explaining how to use it from any MCP client.
- **Tests:**
  - A test that spawns the server over stdio and calls each tool against fixtures (no network).
  - A property test: tool text never contains a banned word.

## 3. Kiro Power (`powers/apparition/`)

- Use the current power format: `plugin.json` with name, version, description, author and keywords (keywords such as "ghost job", "job posting", "is this job real", "hiring"), plus `mcp.json` pointing at the built MCP server.
- Include steering or instructions telling the agent how to answer "is this job real?":
  - always call the tools
  - cite every source
  - use the voice rule
  - mention coverage limits
- Add `powers/apparition/README.md`, covering install (`kiro-cli powers install ./powers/apparition`) and example prompts.

## 4. Archive history (Wayback Machine): lowest priority, last wave, optional

`fetchBoardHistory(provider, board, deps)`:
- Query the Wayback CDX API for captures of the board's public page:
  - Lever: `jobs.lever.co/{board}`
  - Ashby: `jobs.ashbyhq.com/{board}`
  - Greenhouse: `boards.greenhouse.io/{board}` and `job-boards.greenhouse.io/{board}`
- Use at most 12 captures spread across the last 12 months.
- Extract the posting ids and titles from each capture's HTML.
- Return the core `HistorySummary`: for each title, the distinct ids seen, and the first and last time it was seen, with capture URLs as evidence.
- Parsing is pure and tested on recorded HTML fixtures.
- Live use only (the census does not need it).

## Out of scope

The UI (that's the `haunted-ui` spec) and deployment.
