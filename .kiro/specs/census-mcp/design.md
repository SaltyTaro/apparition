# Design Document: census-mcp

## Overview

This feature adds three deliverables on top of the finished `@apparition/core`, and one optional
reader:

1. **The Ghost Census 2026** (`packages/census`, `npm run census`): a batch run that reads
   `census/data/seeds.csv`, the cached board responses in `census/raw/`, and
   `census/data/warn_notices.json`. It scores every posting with core's `boardReport` at one fixed
   Census_Now and writes `census-summary.json`, `companies.json`, `postings.csv` and
   `DATA_LICENSE.md` to `census/data/`.
2. **`apparition-mcp`** (`apps/mcp`): a stdio MCP server with the tools `check_posting`,
   `company_report`, `census_lookup` and `layoff_notices` and the resource `census://summary`.
3. **The Apparition Kiro Power** (`powers/apparition/`): `plugin.json`, `mcp.json`, steering and a
   README.
4. **Archive_Reader** (optional, last): `fetchBoardHistory(provider, board, deps)` in
   `packages/census`, used only by `check_posting` with `includeHistory: true`.

The design follows three fixed constraints from the requirements:

- **No changes under `packages/core/` or `apps/web/`.** Everything below uses only the exports of
  `packages/core/src/index.ts`. Where the census needs something core keeps private (Ontario
  location rules, evergreen phrase identity, the vacancy check), it gets it by calling an exported
  Signal from `SIGNALS` with a constructed input. Section "Deriving census counts from core's
  public API" describes these calls.
- **`census-summary.json` must pass the unchanged `parseCensusSummary`** in
  `apps/web/lib/census-schema.ts`, with no company row dropped. Section "Data Models" gives the
  exact output shape. A runtime validator in the pipeline and a test that imports the real web
  parser both check it.
- **Pure functions take time and I/O as arguments.** Parsing, normalizing, matching, aggregation,
  text rendering and serialization live in `packages/census/src/pure/`. They read no clock, file or
  network. The I/O shells (`packages/census/src/io/`, `apps/mcp/src/`) are thin.

### Key design decisions

| # | Decision | Alternatives considered | Why |
|---|---|---|---|
| D1 | Pipeline code is a new workspace package `@apparition/census` in `packages/census`. Data stays in `census/`. | Put TypeScript under `census/` | Needs `@apparition/core` through npm workspaces and must be importable by `apps/mcp` (Requirement 15.4). |
| D2 | Ontario and evergreen counts come from Verdict evidence plus **probe calls** to `SIGNALS[4]` (`ontario`) and `SIGNALS[3]` (`evergreen`). | Copy core's private helpers (`isOntarioLocation`, `normalizeText`, `evergreenText`) | Copying would let census rules drift from the scoring rules. Probes use the real rules (resolves Requirement 9.3). |
| D3 | The MCP server uses the SDK's low-level `Server` class with hand-written JSON Schemas and hand-written argument guards. | `McpServer.registerTool` with zod | We control the error text for bad arguments (Requirement 15.6 needs a Friendly_Error naming the expected arguments). This also avoids adding zod, and matches the repo's habit of hand-written guards (`census-schema.ts`, `warn.ts`). |
| D4 | Both `apps/mcp` and the census CLI are bundled with esbuild into one `.mjs` file each. | `tsx` at runtime; Node type stripping | Core's sources use `./x.js` specifiers for `.ts` files. Node's type stripping does not remap those, and esbuild does. A single bundled file is also what the Power and `.kiro/settings/mcp.json` launch. |
| D5 | The disk Response_Cache uses the same file format as the web app's `.cache/` (`<sha256(url)>.json` holding `{ entry, storedAt, retrievedAt }`) and is re-implemented in `packages/census/src/io/response-cache.ts`. | Import from `apps/web/server` | `apps/mcp` must not import `apps/web`. Using the same format lets web and MCP share `.cache/`, with each applying its own TTL. |
| D6 | Long generated text (methodology, `sourceNote`, the DATA_LICENSE template, MCP message sentences) lives in JSON templates under `content/census/` and `content/mcp/`, imported statically. | Inline strings in TypeScript | `structure.md` puts copy longer than a label in `content/`, where the voice-guard hook checks it. A static JSON import is module loading, so the pure renderers stay pure. |
| D7 | Layoff matching re-implements the `apps/web/lib/warn.ts` approach in `packages/census/src/pure/warn.ts`, with the differences listed under "Layoff matching: differences from `apps/web/lib/warn.ts`". | Import `warn.ts` | Not allowed across apps. The census adds a minimum name length (Matchable_Name). The suffix list is `WEIGHTS.companySuffixes`, identical to the web app's on purpose, so the census, the MCP server and the web company page normalize names the same way. |
| D8 | Board ages are measured from **one** Census_Now (the latest valid `probed_at`) for every board. | Per-board `probed_at` | Requirement 5.2. All probes ran within minutes of each other (18:15 to 18:26 UTC on 2026-12-03), so the difference is under 0.01 days. |

### Research findings that shape the design

- **Core public API** (`packages/core/src/index.ts`): `boardReport(board, external, now, config)`
  returns `postingCount`, `ageKnownCount`, unrounded `percentOver90Days`/`percentOver365Days`,
  `medianAgeDays`, `cloneGroups`, `bandCounts` and one Verdict per Counted_Posting in board order.
  Counted_Postings are postings with `isListed !== false`, the same rule the census uses.
  `fetchBoard` sets `retrievedAt = deps.now()` after the body arrives, so a cache hit reports the
  read time, not the first-received time. The web app corrects this with a Retrieval_Log
  (`apps/web/server/fetch-stack.ts`, "Assumption A2"), and the MCP server does the same
  (Requirement 15.9).
- **`createPoliteFetch`** stores only `{ status, headers, body }` in the `ResponseCache`, and
  stores only 2xx GET responses. The first-received time and the TTL are therefore the disk
  cache's job (D5).
- **Evergreen evidence** (`signals/evergreen.ts`): one item per matched phrase, in config order,
  with `text = evergreenText(phrase)`. `evergreenText` is not exported, so the census builds the
  text-to-phrase map with a calibration probe (see D2).
- **Ontario rule** (`signals/ontario.ts`): the signal fires when `now >= inForceFrom`, a location
  is an Ontario_Location, the Normalized_Text description is non-empty, and there is no
  affirmative or negative Vacancy_Statement. The vacancy check reads only
  `config.affirmativeVacancyPhrases` and `config.negativeVacancyPhrases`
  (`signals/vacancy.ts`). With both lists empty, the signal fires exactly when the posting has an
  Ontario_Location and a non-empty description. That is the definition of an Ontario_Posting.
- **Layoffs signal** (`signals/layoffs.ts`) applies the 180-day window itself, so the census
  passes every matched notice as `external.layoffs` (Requirement 4.10), and windows only for its
  own lists.
- **Inputs on disk** (checked 2026-12-03): `seeds.csv` has 490 data rows (157 Greenhouse, 44
  Lever, 288 Ashby), all `probed_at` values end in `+00:00`, and one `company` value is quoted
  (`"Volta Labs, Inc."`). `census/raw/` is 404 MB; the largest files are 41 MB (`pulse`) and
  38 MB (`spacex`). No `*.meta.json` files exist yet. `warn_notices.json` has `meta.states`
  `CA, CO, IL, NJ, NY, WA`, `meta.retrievedAt` `2026-12-03T18:18:08+00:00`, and notices with
  `city: null` in places, which must become an Unknown_Value.
- **MCP SDK**: `@modelcontextprotocol/sdk` v1 (latest 1.32.x) provides `Server`
  (`@modelcontextprotocol/sdk/server/index.js`), `StdioServerTransport`
  (`.../server/stdio.js`), the request schemas in `.../types.js`, and `Client` with
  `StdioClientTransport` for the spawn test. The `main` branch has moved to split v2 packages
  (`@modelcontextprotocol/server`). `tech.md` names `@modelcontextprotocol/sdk`, so this design
  pins `^1.32.0`.
  ([SDK README](https://github.com/modelcontextprotocol/typescript-sdk))
- **Internet Archive CDX API**: `https://web.archive.org/cdx/search/cdx?url=…&from=…&to=…&output=json&fl=timestamp,original,statuscode&filter=statuscode:200&collapse=timestamp:8`
  returns a JSON array whose first row is the field names. Timestamps are 14-digit UTC
  `YYYYMMDDhhmmss`. The raw capture body is at `https://web.archive.org/web/{timestamp}id_/{original}`,
  and the human-readable capture is at `https://web.archive.org/web/{timestamp}/{original}`.

## Architecture

```mermaid
flowchart LR
  subgraph inputs[census/ inputs]
    S[data/seeds.csv]
    R["raw/{provider}/{token}.json (+ .meta.json)"]
    W[data/warn_notices.json]
  end
  subgraph census["packages/census (@apparition/census)"]
    CLI[io/cli.ts\nargv, exit codes]
    RUN[io/run.ts\norchestrator]
    FS[io/census-fs.ts\nread, atomic write]
    FST[io/fetch-stack.ts\nallowlist + Polite_Fetch\n+ Retrieval_Log + offline]
    RC[io/response-cache.ts\n.cache/ disk cache]
    P[pure/*\ncsv, seeds, names, warn,\nprobes, board-summary,\naggregate, summary, text,\ncontract, voice]
    AR[archive/*\ncdx + html parsers (pure)\nfetch-history.ts (I/O)]
  end
  CORE["@apparition/core\nboardReport, score, describeVerdict,\nnormalize*, fetchBoard, createPoliteFetch,\nparsePostingUrl, formatPostingUrl,\ncandidateBoardTokens, groupClones,\nSIGNALS, WEIGHTS"]
  subgraph outputs[census/data outputs]
    O1[census-summary.json]
    O2[companies.json]
    O3[postings.csv]
    O4[DATA_LICENSE.md]
  end
  subgraph mcp["apps/mcp (apparition-mcp, stdio)"]
    SRV[src/server.ts\nlow-level Server]
    CTX[src/context.ts\nenv, deps]
    T1[tools/check-posting.ts]
    T2[tools/company-report.ts]
    T3[tools/census-lookup.ts]
    T4[tools/layoff-notices.ts]
    RES[resources/census-summary.ts]
    FMT[format/*\npure text + structured output]
  end
  S --> RUN
  R --> RUN
  W --> RUN
  CLI --> RUN
  RUN --> FS
  RUN --> FST --> RC
  RUN --> P
  P --> CORE
  RUN --> CORE
  RUN --> O1 & O2 & O3 & O4
  SRV --> T1 & T2 & T3 & T4 & RES
  T1 & T2 & T3 & T4 --> FMT
  T1 & T2 & T3 & T4 --> P
  T1 & T2 --> CORE
  T1 --> AR
  CTX --> FST
  O1 --> RES
  O2 --> T3
  S --> T2
  W --> T4
  PW[powers/apparition\nplugin.json, mcp.json,\nsteering/, README] -.launches.-> SRV
```

### Pipeline run, one board at a time

```mermaid
sequenceDiagram
  participant CLI as cli.ts
  participant Run as run.ts
  participant FS as CensusFs
  participant Net as fetch stack
  participant Pure as pure/*
  participant Core as @apparition/core
  CLI->>Run: runCensus(options, deps)
  Run->>FS: read seeds.csv, warn_notices.json
  Run->>Pure: parseSeeds → boards, skippedSeeds, censusNow
  Run->>Pure: toLayoffNotices → notices, dropped; buildNoticeIndex
  Run->>Pure: calibrateEvergreen(WEIGHTS)
  loop each Census_Board in Provider_Order, token order
    Run->>FS: raw exists?
    alt missing and not --offline
      Run->>Net: fetchBoard(provider, token) via Polite_Fetch + .cache/
      Net-->>Run: Board + captured body + retrieval time
      Run->>FS: write raw/{provider}/{token}.json and .meta.json
    end
    Run->>FS: read raw text (one board only)
    Run->>Pure: parse + shape check → body
    Run->>Core: normalize{Provider}(body, token, sourceUrl, retrievedAt)
    Run->>Pure: matchCompany(seed.company, index)
    Run->>Core: boardReport(board, { layoffs }, censusNow, WEIGHTS)
    Run->>Pure: summarizeBoard(seed, board, report, probes, censusNow) → BoardSummary + CSV rows
    Run->>FS: append rows to postings.csv temp file
    Run->>Pure: accumulator.add(BoardSummary)
    Note over Run: body, Board and BoardReport go out of scope here
  end
  Run->>Pure: buildSummary(accumulator, meta) → CensusSummaryOut
  Run->>Pure: validateCensusContract(summary)
  Run->>FS: write temp files, then rename over targets
  Run-->>CLI: RunReport (counts, paths) → stderr
```

`summarizeBoard` returns only small values: counts, the board's Posting_Ages as a
`Float64Array`, phrase counts and matched notices. The parsed body, the `Board` and the
`BoardReport` are dropped before the next file is read (Requirement 2.1). The largest raw file is
41 MB of text. Its parsed form and Verdicts fit comfortably in the default Node heap, and the CLI
also sets `--max-old-space-size=2048` as a margin.

### MCP request flow

```mermaid
sequenceDiagram
  participant Client as MCP client
  participant Srv as server.ts
  participant Tool as tools/check-posting.ts
  participant Ctx as Context
  participant Core as @apparition/core
  participant Cen as @apparition/census
  Client->>Srv: tools/call check_posting { url }
  Srv->>Tool: validate args (guards.ts)
  alt invalid / unsupported URL
    Tool-->>Srv: Friendly_Error (no fetch)
  else
    Tool->>Ctx: now = clock() (once)
    Tool->>Core: parsePostingUrl(url)
    Tool->>Core: fetchBoard(provider, board, { fetch: ctx.fetch, now: ctx.clock })
    Tool->>Ctx: retrievals.get(board.sourceUrl)
    Tool->>Cen: withRetrievalTime(board, t)
    Tool->>Cen: companyNameFor(board, seeds) → matchCompany(name, index)
    Tool->>Core: score(posting, countedBoard, external, now, WEIGHTS)
    Tool->>Core: describeVerdict(verdict)
    Tool->>Tool: format/check-posting.ts → { text, structuredContent }
  end
  Srv-->>Client: CallToolResult
```

## Components and Interfaces

### Package layout

```
packages/census/
  package.json            name @apparition/census, type module, exports "." → src/index.ts,
                          "./io" → src/io/index.ts; scripts build (esbuild), typecheck, test
  tsconfig.json           extends ../../tsconfig.base.json, strict
  vitest.config.ts        setup file fails any global fetch call (like core's test/setup.ts)
  src/index.ts            public pure API (re-exports pure/* and archive/parse-*)
  src/pure/
    csv.ts                printCsv, parseCsv, csvField
    time.ts               parseIsoTimestamp, isoUtc, utcDateString, DAY_MS
    numbers.ts            percentage, round1, median
    seeds.ts              parseSeeds, SEEDS_HEADER, SkipReason
    names.ts              normalizeCompanyName, CENSUS_SUFFIXES, GENERIC_NAMES, isMatchableName
    warn.ts               toLayoffNotices, buildNoticeIndex, matchCompany, inLayoffWindow
    probes.ts             calibrateEvergreen, evergreenPhrasesOf, isOntarioPosting, isOntarioMissingStatement
    board-summary.ts      postingAgeDays, summarizeBoard, postingCsvRow
    aggregate.ts          createAccumulator (add, result)
    summary.ts            buildSummary, buildCompaniesFile, serializeJson
    contract.ts           validateCensusContract (mirror of parseCensusSummary rules)
    text.ts               renderSourceNote, renderMethodology, renderDataLicense, fill
    voice.ts              BANNED_TERMS, containsBannedTerm
    retrieval.ts          withRetrievalTime(board, t)
  src/archive/
    cdx.ts                buildCdxUrl, parseCdx, selectMonthlyCaptures         (pure)
    html.ts               extractPostings(provider, board, html)                 (pure)
    history.ts            buildBoardHistory, historyForPosting                   (pure)
    fetch-history.ts      fetchBoardHistory(provider, board, deps)               (I/O via injected fetch)
  src/io/
    index.ts              re-exports the I/O helpers below
    census-fs.ts          CensusFs interface + nodeCensusFs(root)
    response-cache.ts     fileResponseCache(dir, { now, ttlMs?, retrievals, offline? })
    fetch-stack.ts        createFetchStack({ hosts, cacheDir, ttlMs, offline, baseFetch, now, sleep })
    run.ts                runCensus(options, deps) → RunReport
    cli.ts                parseArgs, main (process.exitCode, stderr only)
  test/ …                 unit, *.props.test.ts, fixtures/ (trimmed raw responses, seeds, warn)
apps/mcp/
  package.json            name apparition-mcp, bin apparition-mcp → dist/server.mjs,
                          deps @modelcontextprotocol/sdk ^1.32.0, @apparition/core, @apparition/census
  src/server.ts           createServer(ctx) + main() (stdio)
  src/context.ts          readEnv(env, repoRoot) → Config; createContext(config) → Context
  src/schemas.ts          JSON input and output schemas per tool
  src/guards.ts           parseCheckPostingArgs, parseCompanyReportArgs, parseCompanyArgs
  src/errors.ts           friendlyError(kind, …) → ToolResult; adapterErrorResult(err)
  src/data.ts             loadSeeds, loadCompanies, loadSummaryText, loadNotices (cached per mtime)
  src/tools/check-posting.ts
  src/tools/company-report.ts
  src/tools/census-lookup.ts
  src/tools/layoff-notices.ts
  src/resources/census-summary.ts
  src/format/span.ts      span(value), stripSpans(text), SPAN_OPEN "⟦", SPAN_CLOSE "⟧"
  src/format/*.ts         pure text + structured builders per tool
  test/ …                 unit, voice.props.test.ts, stdio.test.ts, fixtures/cache/
content/census/text.json  sourceNote, methodology paragraphs, DATA_LICENSE template
content/mcp/messages.json friendly error and explanation sentences
powers/apparition/        plugin.json, mcp.json, steering/apparition.md, README.md
.kiro/settings/mcp.json   { "mcpServers": { "apparition": { "command": "node", "args": ["apps/mcp/dist/server.mjs"] } } }
```

Root `package.json` gains `"census": "npm run build --workspace @apparition/census && node --max-old-space-size=2048 packages/census/dist/cli.mjs"`.
The `apparition-mcp` build script is
`esbuild src/server.ts --bundle --platform=node --target=node24 --format=esm --outfile=dist/server.mjs`,
with a `createRequire` banner for the SDK's CommonJS dependencies. `esbuild` becomes an explicit
root devDependency. It is already in `node_modules` through vitest.

### Pure census modules (`packages/census/src/pure/`)

#### `csv.ts`

```ts
export type CsvRow = readonly string[];
/** Formula-guarded field text: a field starting with = + - @ gets a leading "'" (11.6). */
export function csvField(value: string | undefined): string;
/** Rows → RFC 4180 text, LF line ends, trailing LF. undefined → empty field (11.4).
 *  A field is quoted iff it contains , " CR or LF; inner quotes are doubled (11.5). */
export function printCsv(rows: readonly (readonly (string | undefined)[])[]): string;
export type CsvParseResult = { ok: true; rows: string[][] } | { ok: false; error: string; line: number };
/** RFC 4180 parse; accepts CRLF or LF; never throws. An unterminated quoted field gives
 *  { ok: false, line: <1-based line where the field started> } (11.8). */
export function parseCsv(text: string): CsvParseResult;
```

The parser is a single-pass state machine with states field-start, unquoted, quoted and
quote-in-quoted. A trailing line end does not create an empty last row. An empty input gives
`[]`. `printCsv` writes rows one at a time, so `run.ts` can append each board's rows before it
reads the next file (Requirement 11.9).

#### `time.ts`

```ts
export const DAY_MS = 86_400_000;
/** Strict ISO 8601 date-time with Z or ±hh:mm / ±hhmm offset, seconds required, optional
 *  fraction; real calendar date; → UTC Epoch_Ms. Anything else → undefined (1.6, 1.7). */
export function parseIsoTimestamp(text: unknown): number | undefined;
/** YYYY-MM-DD as UTC midnight, real calendar dates only (same rules as warn.ts parseIsoDate). */
export function parseIsoDate(text: unknown): number | undefined;
export function isoUtc(ms: number): string;          // new Date(ms).toISOString(), ends in Z
export function utcDateString(ms: number): string;   // YYYY-MM-DD
```

`parseIsoTimestamp` matches
`^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,9})?(Z|[+-]\d{2}:?\d{2})$`. It checks the
fields with `Date.UTC` round-tripping and subtracts the offset. It does not use `Date.parse`,
which accepts loose forms.

#### `numbers.ts`

```ts
/** Percentage of integers part/whole: 100·part/whole rounded to 1 dp, half away from zero,
 *  computed exactly as floor((2000·part + whole) / (2·whole)) / 10. whole = 0 → undefined. */
export function percentage(part: number, whole: number): number | undefined;
/** Round a non-negative finite number to 1 dp, half away from zero. */
export function round1(x: number): number;
/** Median of a Float64Array (mean of middle two for even length); empty → undefined. */
export function median(values: Float64Array): number | undefined;
```

Integer arithmetic gives the same tenths on every machine. `0 ≤ part ≤ whole` gives a result in
`[0, 100]` (Requirement 7.8).

#### `seeds.ts`

```ts
export const SEEDS_HEADER = "company,source,provider,token,open_postings,probed_at,api_url";
export type SkipReason = "unsupported-provider" | "invalid-token" | "invalid-api-url" | "invalid-probed-at" | "duplicate";
export interface SeedRow { row: number; company: string; source: string; provider: string; token: string;
                           openPostings: string; probedAt: string; apiUrl: string }
export interface CensusBoard { provider: Provider; token: string; company: string; seedRow: number;
                               sourceUrl: string; retrievedAt: number }
export type SeedsResult =
  | { ok: true; boards: CensusBoard[]; skipped: { row: number; reason: SkipReason }[]; latestProbedAt?: number }
  | { ok: false; error: "bad-header" | "csv-error"; message: string };
export function parseSeeds(text: string): SeedsResult;
```

Rules, applied in this order to each data row (`row` is the 1-based data-row number, with the
header excluded):

1. provider ∈ {greenhouse, lever, ashby}, else `unsupported-provider`;
2. token matches `^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$`, else `invalid-token`;
3. `api_url` parses, is `https:`, has no userinfo or port, and its host is the provider's API host
   (`boards-api.greenhouse.io`; `api.lever.co` or `api.eu.lever.co`; `api.ashbyhq.com`), else
   `invalid-api-url`;
4. `probed_at` passes `parseIsoTimestamp`, else `invalid-probed-at`;
5. `provider + "\u0000" + token.toLowerCase()` has not been seen before, else `duplicate`. The
   first row in file order wins (1.8). Rows with the same `company` on different boards are all
   kept (1.9).

A row with fewer or more than 7 fields fails rule 1 with `unsupported-provider`, and the guard
reads missing fields as `""`. `boards` come back in file order; `run.ts` sorts them into
Provider_Order, then token in code-unit order (2.1). `open_postings` is kept as text and never
read for counts (1.11).

#### `names.ts`

```ts
export const CENSUS_SUFFIXES: readonly string[]; // = WEIGHTS.companySuffixes (exactly the web app's list)
export const GENERIC_NAMES: ReadonlySet<string>; // labs, lab, technologies, technology, group, solutions, services,
                                                 // systems, health, software, data, digital, global, partners,
                                                 // holdings, ai, company, corporation, consulting, capital,
                                                 // network, networks, media, energy, bank, inc, llc
export function normalizeCompanyName(name: unknown): string;
export function isMatchableName(normalized: string): boolean; // ≥ 4 non-space chars and not in GENERIC_NAMES
```

`normalizeCompanyName` runs the same pipeline as `normalizeEmployer` in `warn.ts`: NFKD, remove
`\p{M}`, lower-case, remove `[^\p{L}\p{N}\s-]`, split on `[\s-]+`, drop empty words, strip
trailing words in `CENSUS_SUFFIXES` while more than one word remains, and join with one space.
Non-string input or no words gives `""`. The output contains only letters, digits and single
spaces, and its last word may be a suffix only when it is the only word. Running the function
again therefore changes nothing (Requirement 3.3). Because the pipeline and the suffix list are
the same as `warn.ts`, `normalizeCompanyName(s) === normalizeEmployer(s, WEIGHTS.companySuffixes)`
for every string `s` (Requirement 3.7).

Check against Requirement 3.6: "Acme Corp, Inc." → words `acme corp inc` → `acme`. "ACME
Technologies LLC" → words `acme technologies llc` → `acme technologies` (`technologies` is not a
suffix). "Acme Labs" → `acme labs`. "AT&T" → `att`. "Company" → `company`.

One edge case needs care for case invariance (3.4). Lower-casing `İ` (U+0130) gives two code
points. Requirement 3.4 is stated only over ASCII, and the ASCII path has no such cases.

#### `warn.ts` (census)

```ts
export interface WarnRead { notices: LayoffNotice[]; dropped: number; states: string[]; available: boolean }
export function toLayoffNotices(json: unknown): WarnRead;
export interface NoticeIndex { readonly byName: ReadonlyMap<string, readonly LayoffNotice[]> } // matchable keys only
export function buildNoticeIndex(notices: readonly LayoffNotice[]): NoticeIndex;
export interface MatchedNotice { notice: LayoffNotice; employerName: string; normalizedName: string }
/** All notices whose normalized employer equals normalizeCompanyName(company), when that is a
 *  Matchable_Name; sorted by noticeDate asc, then sourceUrl (code units). Not windowed. */
export function matchCompany(company: unknown, index: NoticeIndex): MatchedNotice[];
/** now − WEIGHTS.layoffs.windowDays·Day ≤ noticeDate ≤ now. Non-finite → false. */
export function inLayoffWindow(noticeDate: number, now: number): boolean;
```

`toLayoffNotices` maps fields as in Requirement 4.1. Each record is kept only when `company`,
`sourceUrl` (`https:`), `noticeDate` (a real `YYYY-MM-DD`) and a retrieval time all pass. The
retrieval time is `parseIsoTimestamp(retrievedAt) ?? parseIsoTimestamp(meta.retrievedAt)`.
Failed records are counted in `dropped`. `city` must be a non-empty string, `employees` a
non-negative safe integer, and `state` must match `^[A-Z]{2}$`; a field that fails is left absent
(4.3). `effectiveDate` is not read. A non-object, or an object without a `notices` array, gives
`{ notices: [], dropped: 0, states: [], available: false }` (4.4). `states` lists the entries of
`meta.states` that match `^[A-Z]{2}$`, in file order.

##### Layoff matching: differences from `apps/web/lib/warn.ts`

| # | `apps/web/lib/warn.ts` | `packages/census/src/pure/warn.ts` | Why |
|---|---|---|---|
| 1 | Any non-empty normalized name can match | Both names must be Matchable_Names (≥ 4 non-space characters, not in `GENERIC_NAMES`) | Brief: "Never fuzzy-match short names (under 4 characters) or generic words." This prevents "AI", "Data" or "Labs" from attaching notices to an unrelated employer (4.5, 4.7). |
| 2 | `matchLayoffs` filters to the 180-day window | `matchCompany` returns every match. The window is applied by core's `layoffs` Signal, by `layoffsStillPosting` (10.1) and by the `inWindow` flag of `layoff_notices` (19.3). | `layoff_notices` must list older notices too, with a flag. Core already windows for scoring. |
| 3 | Returns bare `LayoffNotice[]` | Returns `MatchedNotice` with `employerName` (original) and `normalizedName` | Requirement 4.8: the evidence shows exactly what matched. |
| 4 | Matches on `board.companyName` (absent for Lever and Ashby) | Census: the Seed_Row `company`. MCP: the Seed_Row `company` when the board is in the seed list, else `board.companyName` (16.4). | Lever and Ashby feeds carry no company name. |
| 5 | Retrieval time parsed with `Date.parse` | Strict `parseIsoTimestamp` (Z or numeric offset required) | `Date.parse` accepts strings with no zone and reads them as local time, which would make retrieval times depend on the machine. Requirement 1.6 uses the same strict rule for `probed_at`. |
| 6 | Dropped records are silent | Dropped records are counted (`warnNoticesDropped`), and `meta.states` is read (`warnStates`) | Requirements 4.2, 10.3 and 19.6. |
| 7 | Memoized index in a module-level `WeakMap` | Explicit `buildNoticeIndex` value passed to `matchCompany` | No hidden module state in pure code. The pipeline builds the index once per run, and the MCP builds it once per file version. |

The rest is the same as `warn.ts`: the NFKD, punctuation and splitting steps; the suffix list
(`WEIGHTS.companySuffixes`, with no additions); never removing the last word; exact equality
with no prefix or fuzzy matching; real-calendar-date checks; the `https:` source requirement;
field guards; and the order by `noticeDate`, then `sourceUrl`. Normalization is identical to the
web app's, so for any name that is a Matchable_Name the census, the MCP server and the web company
page produce the same normalized key ("Acme Labs" stays `acme labs` and never matches `acme`). The
surfaces can still differ in what they return because of differences 1 (the Matchable_Name
minimum), 2 (windowing) and 4 (which company name is used). `layoff_notices` text
shows the normalized name it matched on, so readers can see exactly which names were compared.

#### `probes.ts`: deriving census counts from core's public API

Core exports `SIGNALS` in Signal_Order (`age, refreshed, clones, evergreen, ontario, reposted,
layoffs, alive`). The module looks signals up by result id, never by position:
`findSignal(id)` runs each Signal once on a fixed dummy posting at module load and keeps the one
whose result `id` matches. If any id is missing, it throws at load, which fails the run early
with a clear message.

```ts
export interface EvergreenCalibration { readonly byText: ReadonlyMap<string, string> } // evidence text → phrase
export function calibrateEvergreen(config: WeightsConfig): EvergreenCalibration;
export function evergreenPhrasesOf(verdict: Verdict, cal: EvergreenCalibration): string[];
export function isOntarioPosting(posting: Posting, board: Board, now: number): boolean;
export function isOntarioMissingStatement(verdict: Verdict): boolean;
```

- **Evergreen (Requirement 9.1).** `calibrateEvergreen` builds a synthetic posting for each
  phrase `p` in `WEIGHTS.evergreen.phrases`, with title `""`, `descriptionText` = `p`, an `https:`
  source and `retrievedAt` 0. It runs the evergreen Signal with
  `{ ...WEIGHTS, evergreen: { ...WEIGHTS.evergreen, phrases: [p] } }` and maps
  `result.evidence[0].text` → `p`. If any phrase gives no evidence, or two phrases give the same
  text, it throws. `evergreenPhrasesOf` reads the Verdict's `evergreen` result, looks up each
  evidence `text` in the map, and returns the distinct phrases found. A posting counts once per
  phrase.
- **Ontario_Posting (Requirement 9.3).** `isOntarioPosting` calls the ontario Signal on
  `{ ...posting, title: "" }` with
  `{ ...WEIGHTS, affirmativeVacancyPhrases: [], negativeVacancyPhrases: [] }` and `now`. With no
  vacancy phrases, the signal fires exactly when `now ≥ inForceFrom`, some location is an
  Ontario_Location (core's markers, exclusions and US-state rule) and the Normalized_Text
  description is non-empty. Those are the Ontario_Posting conditions, using core's own location
  rules. Changing the config here only classifies postings. Every score still comes from
  `boardReport(…, WEIGHTS)` (Requirement 5.8). The probe runs only after a cheap pre-filter: a
  posting with no locations is skipped.
- **Ontario_Missing_Statement.** `isOntarioMissingStatement` is true when the Verdict's `ontario`
  result has nonzero points. That Verdict came from `WEIGHTS`, so any posting it marks also passes
  the probe: the probe's conditions are a subset of the full signal's. This gives
  `withoutStatement ≤ postingsInOntario` and `withStatement = postingsInOntario −
  withoutStatement ≥ 0`.
- **Before `inForceFrom` (Requirement 9.5).** The probe and the signal both return 0. The
  accumulator also forces the three counts to 0 and omits `ontarioNoStatementPct` when
  `censusNow < WEIGHTS.ontario.inForceFrom`.
- **Clone_Posting (Requirement 7.2).** A Clone_Posting is a counted posting whose id is in any
  `report.cloneGroups[*].postingIds`. Clone-group counts by kind come straight from
  `report.cloneGroups`.

#### `board-summary.ts`

```ts
/** Same rule as core report.ts knownAgeDays: finite firstPublishedAt ≤ now → (now − t)/Day. */
export function postingAgeDays(posting: Posting, now: number): number | undefined;
export interface BoardSummary {
  provider: Provider; board: string; companyName?: string; normalizedName: string;
  sourceUrl: string; retrievedAt: number; skippedPostings: number;
  counted: number; ages: Float64Array;                 // Posting_Ages of Dated_Postings
  bandCounts: Record<Band, number>;
  cloneGroups: { requisition: number; content: number }; clonePostings: number;
  evergreen: ReadonlyMap<string, number>;              // phrase → postings
  ontario: { postingsInOntario: number; withoutStatement: number };
  matched: MatchedNotice[];                            // all matches (not windowed)
}
export function summarizeBoard(input: {
  census: CensusBoard; board: Board; report: BoardReport; matched: MatchedNotice[];
  now: number; calibration: EvergreenCalibration;
}): { summary: BoardSummary; rows: (string | undefined)[][] };
export function postingCsvRow(posting: Posting, verdict: Verdict, now: number): (string | undefined)[];
```

`summarizeBoard` rebuilds the Counted_Posting list with the same rule as core
(`isListed !== false`) and asserts `verdicts.length === counted.length` and
`verdicts[i].ref.id === counted[i].id`. On a mismatch it throws an internal error naming the
board. The row for each posting is
`provider, board, id, title, locations.join("; "), isoUtc(firstPublishedAt)?, floor(age)?, score, band, nonzero signal ids joined with ";" in Verdict order`.
Unknown values are `undefined`, which prints as an empty field (Requirement 11.3, 11.4).

#### `aggregate.ts`

```ts
export interface Accumulator { add(s: BoardSummary): void; result(): Aggregate }
export function createAccumulator(now: number): Accumulator;
```

The accumulator stores one `BoardSummary` per board, without the age arrays copied twice. At
`result()` it sorts the boards by Provider_Order, then board in code-unit order. It then computes
totals, per-provider entries, the histogram, long ages, band counts, phrase counts and the
`layoffsStillPosting` entries. Every number in the result depends only on the multiset of
summaries, never on the order of `add` calls (Property 11). Age arrays are concatenated into one
`Float64Array` for the overall median and percentages, about 8 bytes per Dated_Posting.

#### `summary.ts`

```ts
export interface SummaryMeta {
  now: number; skippedSeeds: { row: number; reason: SkipReason }[];
  skippedBoards: { provider: Provider; board: string; reason: SkipBoardReason }[];
  warn: WarnRead; inputs: { seedsSha256: string; warnSha256?: string; rawSha256: string; coreVersion: string };
}
export function buildSummary(agg: Aggregate, meta: SummaryMeta): CensusSummaryOut;
export function buildCompaniesFile(agg: Aggregate): CompanyFileRow[];
/** JSON.stringify(value, null, 2) + "\n"; objects are built in declared key order. */
export function serializeJson(value: unknown): string;
```

Every object is built with an object literal in the key order of the Data Models section, and an
optional key is added only when its value is defined. Nothing is ever set to `null` or to an own
`undefined`. `serializeJson` additionally throws if it meets a `null`, a non-finite number or an
`undefined` array element (Requirement 6.2).

#### `contract.ts`

`validateCensusContract(value: unknown): { ok: true } | { ok: false; problems: string[] }`
applies the rules of `parseCensusSummary` in a stricter form. Where the web parser would drop a
company row, this validator reports a problem instead. The checks are: top-level types,
`edition`, `license`, plain-basename `csvFile`, the `[0, 100]` range for every Percentage, counts
≥ 0, `toDays ≥ fromDays`, provider names, non-empty strings, and `https:` `boardSourceUrl` with a
finite `retrievedAt` on **every** row. It also rejects `null` anywhere. `run.ts` refuses to
replace the summary when this fails (6.7). The parity test (Property 14) makes sure that "passes
this validator" implies "the real web parser keeps every row".

#### `text.ts` and `content/census/text.json`

```ts
export function fill(template: string, values: Readonly<Record<string, string | number>>): string; // {name} placeholders
export function renderSourceNote(now: number): string;
export function renderMethodology(agg: Aggregate, warn: WarnRead, now: number): string[];
export function renderDataLicense(agg: Aggregate, warn: WarnRead, now: number): string;
```

The templates in `content/census/text.json` are Apparition-authored sentences. The values filled
in are restricted to numbers, ISO or `YYYY-MM-DD` dates, `WEIGHTS.coverageStatement`, the state
codes, the provider display names and fixed URLs. No company name, title or other source text is
ever placed into these texts. The templates contain:

- **`sourceNote`**: "Snapshot of public Greenhouse, Lever and Ashby job boards taken
  {snapshotUtc} UTC. {coverageStatement}" (Requirement 6.5).
- **The methodology paragraphs (Requirements 12.2, 9.6, 10.3, 13.2, 13.3):**
  - Posting_Age is measured from the snapshot time to `firstPublishedAt`.
  - Percentages are rounded to one decimal place.
  - The age buckets are listed.
  - Clone groups mean a shared requisition ID, or the same title and description.
  - The Ontario counts describe missing existing-vacancy disclosures. The text includes the
    sentence "Applies to Ontario employers with 25+ employees." and `WEIGHTS.ontario.sourceUrl`.
  - Layoff matching uses exact normalized names, covers only {states}, and can miss notices filed
    under a different legal name.
  - The coverage statement.
  - A company that is absent from the census, or has low scores, may still have postings that
    Apparition cannot read.
  - Scores describe evidence in public records, not intent. Bands are named Alive, Restless,
    Haunted and Likely ghost.
  - Employers can correct the record at `https://github.com/SaltyTaro/apparition/issues`.
- **The DATA_LICENSE template (Requirement 12.3, 12.4):**
  - CC BY 4.0, with the attribution line "Apparition Ghost Census 2026".
  - Sources: the Greenhouse, Lever and Ashby public board APIs, and state WARN notices collected
    with warn-scraper by Big Local News.
  - The snapshot time.
  - The caveats, the coverage statement and the corrections URL.

#### `voice.ts`

`BANNED_TERMS` holds the Requirements glossary list: stems `fake`, `scam`, `fraud`, `illegal`,
`unlawful`, `violat`, `non-compliant`, and whole words `liar`, `lying`. `containsBannedTerm`
matches case-insensitively, with letter and digit boundaries like `apps/web/lib/voice.ts`. The
source writes some terms with `\u0061` escapes, as `apps/web/lib/voice.ts` does, so the file
itself never contains the literal words.

#### `retrieval.ts`

`withRetrievalTime(board, t)` returns a copy of the board in which `board.retrievedAt` and every
`posting.retrievedAt` are `t`. It is used when the Response_Cache served the board and the real
first-received time differs from `fetchBoard`'s `deps.now()` (Requirement 15.9). It never mutates
its input.

### Census I/O (`packages/census/src/io/`)

#### `census-fs.ts`

```ts
export interface CensusFs {
  readText(path: string): Promise<string | undefined>;    // undefined when missing
  readBytes(path: string): Promise<Uint8Array | undefined>;
  exists(path: string): Promise<boolean>;
  writeAtomic(path: string, text: string): Promise<void>; // temp in same dir + rename (6.8)
  openAppend(path: string): Promise<{ append(text: string): Promise<void>; commit(): Promise<void>; abort(): Promise<void> }>;
}
export function nodeCensusFs(): CensusFs;
export function memoryCensusFs(files?: Record<string, string>): CensusFs & { snapshot(): Record<string, string> };
```

Temporary files are named `.{basename}.tmp-{pid}` in the target's directory.
`openAppend(...).commit()` renames the temp file over the target, and `abort()` deletes it.
`memoryCensusFs` drives the determinism and pipeline tests.

#### `response-cache.ts`

```ts
export function fileResponseCache(dir: string, opts: {
  now(): number; ttlMs?: number;            // undefined = no expiry (pipeline); MCP: hours·3,600,000
  retrievals: RetrievalLog; offline?: boolean; // offline: ignore TTL (15.11)
}): ResponseCache;
export interface RetrievalLog { get(url: string): number | undefined; record(url: string, t: number): void }
export function createRetrievalLog(): RetrievalLog;
```

The file format is `<dir>/<sha256(new URL(url).href)>.json` holding
`{ entry: { status, headers, body }, storedAt, retrievedAt }`, the same as the web app.

- `get` returns `undefined` when the file is missing or unreadable, when it has no finite
  `retrievedAt`, or when `now − storedAt > ttlMs` and the cache is not offline (15.10). A hit
  records the stored `retrievedAt` in the Retrieval_Log.
- `set` writes `retrievedAt` from the Retrieval_Log (the real network time), with temp file and
  rename.
- I/O errors never reject. A failed write is logged once to stderr, and the cache then works in
  memory for the rest of the process.

#### `fetch-stack.ts`

```ts
export class OfflineMissError extends Error {}   // name "OfflineMissError"
export function createFetchStack(opts: {
  hosts: readonly string[]; cacheDir: string; ttlMs?: number; offline: boolean;
  baseFetch: typeof fetch; now(): number; sleep(ms: number): Promise<void>;
  allowUrl?(url: URL): boolean;                   // pipeline: only the seed api_url and its EU twin (2.9)
}): { fetch: typeof fetch; retrievals: RetrievalLog };
```

The layers, from outermost to innermost:

`allowlisted(hosts, allowUrl)` → `createPoliteFetch({ fetch: recordRetrieval(offline ? refuse : baseFetch), now, sleep, cache })`.

- **Allowlist.** Only `https:`, default port, no userinfo, no IP literal, and an exact host
  match. Anything else rejects with `TypeError("host not allowed")` before any I/O
  (Requirements 15.13, 2.9).
- **Rate limit, User-Agent, cache-first reads and backoff.** These come from core's
  `createPoliteFetch` unchanged: 1 request per second per host, the Apparition User-Agent, a
  cache-first GET, and up to 2 retries on 429 or 5xx with capped exponential backoff.
- **Offline.** In offline mode the innermost fetch is `refuse`, which rejects with
  `OfflineMissError`, and the cache ignores TTL. A cache hit never reaches `refuse`, and a miss
  becomes `AdapterError("network", { cause: OfflineMissError })` inside `fetchBoard`.
  The MCP maps this to the "not available offline" message (15.11). The pipeline's `--offline`
  never builds a fetch stack; a missing raw file is recorded as `missing-raw` (2.7).
- **Hosts.** The pipeline allows `boards-api.greenhouse.io`, `api.lever.co`, `api.eu.lever.co`
  and `api.ashbyhq.com`, with `allowUrl` = "equals the seed `api_url`, or is its path on
  `api.eu.lever.co` for Lever". The MCP allows the same four hosts plus `web.archive.org`.

#### `run.ts`

```ts
export interface RunOptions { root: string; now?: string; offline: boolean }
export interface RunDeps { fs: CensusFs; fetchStack?: () => { fetch: typeof fetch; retrievals: RetrievalLog };
                           clock(): number; log(line: string): void; sha256(bytes: Uint8Array | string): string;
                           coreVersion: string }
export type RunReport =
  | { ok: true; boards: number; skippedSeeds: number; skippedBoards: number; counted: number; dated: number;
      layoffBoards: number; outputs: string[] }
  | { ok: false; message: string };
export function runCensus(options: RunOptions, deps: RunDeps): Promise<RunReport>;
```

Steps:

1. Read `census/data/seeds.csv`. If it is missing, or `parseSeeds` reports `bad-header` or
   `csv-error`, return `ok: false` with the file named, before any write (1.2).
2. Set `censusNow`. With `--now`, use `parseIsoTimestamp(now)`, and fail if it is undefined.
   Without it, use `latestProbedAt`, and fail if there is no valid row (5.2–5.4).
3. Read `warn_notices.json`. If the file is missing or not JSON, treat it as `available: false`.
   Then run `toLayoffNotices` and `buildNoticeIndex`.
4. Run `calibrateEvergreen(WEIGHTS)`.
5. Open the append target `census/data/postings.csv` and write the header row.
6. For each board, in sorted order:
   1. Look for the raw file at `census/raw/{provider}/{token}.json`.
      - If it is missing and `offline` is set, record `missing-raw`.
      - If it is missing and fetching is enabled, call `fetchBoard(provider, token, { fetch, now: clock })`
        through the fetch stack with a body-capturing wrapper. On success, write the captured
        2xx body as the raw file, and `{ sourceUrl, retrievedAt }` as `.meta.json`. Here
        `retrievedAt` is the Retrieval_Log time for the final URL, or `board.retrievedAt`. On an
        `AdapterError`, record `err.kind` (2.6, 2.8).
   2. Read the raw text, then `JSON.parse` it and check its shape: an object with a `jobs` array
      for Greenhouse and Ashby, an array for Lever. If either step fails, record `malformed` and
      continue (2.5).
   3. Take the source URL and retrieval time from the `.meta.json` when it has an `https:`
      `sourceUrl` and a valid `retrievedAt` (2.4). Otherwise use the seed's `api_url` and
      `probed_at` (2.3).
   4. Normalize with the provider's `normalize*` function. Add `board.skippedCount` to
      `skippedPostings` (2.10).
   5. Call `matchCompany(census.company, index)`, then
      `boardReport(board, { layoffs: matched.map(m => m.notice) }, censusNow, WEIGHTS)`. Leave
      `history` absent (4.10, 5.1).
   6. Call `summarizeBoard`, append its rows, and pass the summary to the accumulator. Hash the
      raw text.
7. If `counted === 0` or `dated === 0`, abort the append and return `ok: false`. Existing files
   are not touched (6.6).
8. Build the summary, the companies file, the methodology and the license. Run
   `validateCensusContract`. If it fails, abort and return `ok: false` (6.7).
9. Write `companies.json`, `DATA_LICENSE.md` and `census-summary.json` with `writeAtomic`, and
   commit `postings.csv`. The summary is written last, so a crash leaves the old summary in
   place.

Hashes: `seedsSha256` and `warnSha256` are taken over the file bytes. `rawSha256` is the SHA-256
of the concatenation of `"{provider}/{token} {sha256(rawText)}\n"` over included boards in
processing order (12.1). `coreVersion` is the `version` field of `packages/core/package.json`,
read by the CLI shell. A board that needed fetching is processed from the file just written, so a
later offline rerun produces the same bytes.

#### `cli.ts`

`main(argv, env)` parses `--now <iso>`, `--offline` and `--root <dir>` (default `process.cwd()`;
`npm run census` runs from the repository root). It builds the Node deps: real `fetch`,
`Date.now`, `setTimeout`-based `sleep`, `node:crypto`, and `.cache/` under the root. It calls
`runCensus`, prints the RunReport counts and output paths to stderr (14.2), and sets
`process.exitCode = 1` on failure. It reads no environment secret and logs no headers (14.3).

### Archive_Reader (`packages/census/src/archive/`, optional)

```ts
export function boardPageUrls(provider: Provider, board: string): string[]; // host/path without scheme
export function buildCdxUrl(pageUrl: string, now: number): string; // from = now − 365 days, to = now (yyyyMMdd)
export interface CdxCapture { timestamp: string; capturedAt: number; original: string }
export function parseCdx(text: string): CdxCapture[];                 // never throws; status 200 rows only
export function selectMonthlyCaptures(c: readonly CdxCapture[], now: number): CdxCapture[]; // ≤ 12, latest per UTC month
export function extractPostings(provider: Provider, board: string, html: string): { id: string; title: string }[];
export function buildBoardHistory(captures: { capture: CdxCapture; postings: { id: string; title: string }[];
                                              archiveUrl: string; retrievedAt: number }[]): BoardHistory;
export function historyForPosting(h: BoardHistory, postingId: string, title: string): HistorySummary;
export function fetchBoardHistory(provider: Provider, board: string,
  deps: { fetch: typeof fetch; now(): number }): Promise<BoardHistory>;
```

- **CDX query (23.1).** One request per Board_Page_URL (two for Greenhouse), through the injected
  Polite_Fetch, so `web.archive.org` gets at most 1 request per second. The query is
  `url={page}&from={yyyyMMdd}&to={yyyyMMdd}&output=json&fl=timestamp,original,statuscode&filter=statuscode:200&collapse=timestamp:8`.
  Each request returns at most one row per day.
- **Selection (23.2).** Keep captures with `now − 365 days ≤ capturedAt ≤ now`, group them by UTC
  `YYYY-MM`, and keep the latest capture in each month. Then keep the 12 latest months, and order
  the result by `capturedAt` ascending.
- **Fetching captures.** Fetch `https://web.archive.org/web/{timestamp}id_/{original}`. The
  evidence `archiveUrl` is `https://web.archive.org/web/{timestamp}/{original}`, and
  `retrievedAt` is the Retrieval_Log time.
- **Extraction (23.3, 23.4).**
  - Find every `href` value, resolve it against the original page URL after removing a
    `/web/{ts}[a-z_]*/` prefix, and run it through core's `parsePostingUrl`. Keep refs whose
    provider and board (case-insensitive) match.
  - For Ashby, also scan `"id":"<uuid>"` … `"title":"<text>"` pairs in the embedded
    `window.__appData` JSON, read with a bounded regex.
  - Titles are the anchor or JSON text with tags stripped, entities decoded and whitespace
    collapsed, cut to 300 characters.
  - Ids must match `^[0-9]{1,20}$` for Greenhouse or a lower-case canonical UUID for Lever and
    Ashby; others are dropped.
  - Every parser wraps its body in `try/catch` and returns `[]` on any failure (23.5).
- **History (23.6–23.8).** `BoardHistory` holds one `HistoryCapture` per (capture, posting) pair,
  plus `byTitle: { title, postingIds, firstSeen, lastSeen, captureUrls }[]` keyed by the
  normalized title (NFKC, lower-cased, whitespace collapsed).
  - `historyForPosting` returns the captures whose `postingId` equals the posting's id or whose
    normalized title equals the posting's.
  - `continuousListing` is set only when the id appears in at least 2 selected captures and in
    every selected capture from its first sighting to its last. The value is `{ from: first
    capturedAt, to: last capturedAt, archiveUrl: last capture, retrievedAt }`. Otherwise it is
    absent.
- **Failures (23.9).** Any CDX failure (non-2xx, network, malformed) gives a `BoardHistory` with
  no captures and `available: false`. A failed capture fetch only skips that capture.
- **Scope (23.10).** The census pipeline never imports `fetch-history.ts`. A test checks that the
  census fetch stack's allowlist excludes `web.archive.org`.

### MCP server (`apps/mcp`)

#### `context.ts`

```ts
export interface Config { dataDir: string; cacheDir: string; ttlMs: number; offline: boolean; repoRoot: string }
export function readEnv(env: NodeJS.ProcessEnv, repoRoot: string): Config;
export interface Context {
  clock(): number; fetch: typeof fetch; retrievals: RetrievalLog; log(line: string): void;
  data: DataStore; // seeds, companies.json, census-summary text, WARN notices + index, all lazy
}
export function createContext(config: Config): Context;
```

| Variable | Default | Meaning |
|---|---|---|
| `APPARITION_DATA_DIR` | `<repoRoot>/census/data` | Census data directory (15.12) |
| `APPARITION_CACHE_DIR` | `<repoRoot>/.cache` | Response_Cache directory (15.8) |
| `APPARITION_CACHE_TTL_HOURS` | `6` | Cache entry lifetime. A non-numeric or non-positive value falls back to 6, with a stderr warning (15.10). |
| `APPARITION_OFFLINE` | unset | `1` = Offline_Mode (15.11) |

`repoRoot` is `fileURLToPath(new URL("../../../", import.meta.url))` from `apps/mcp/dist/server.mjs`.
All four names are added to the root `.env.example` with comments. None of them is a secret.
There is **one** fetch stack per process (15.8). The `DataStore` reads files on first use and
re-reads a file when its `mtimeMs` changes. Each file is parsed with the census pure parsers
(`parseSeeds`, `toLayoffNotices`, plus a guard for `companies.json`).

#### `server.ts`

```ts
export function createServer(ctx: Context): Server; // name "apparition-mcp", version from package.json
export async function main(): Promise<void>;          // connects StdioServerTransport
```

It uses the low-level `Server` (D3) with `capabilities: { tools: {}, resources: {} }`.

- **`ListTools`** returns the four tools, each with `inputSchema` and `outputSchema` from
  `schemas.ts` (15.2).
- **`CallTool`** dispatches by name. An unknown name gives a Friendly_Error. Each handler runs
  inside `try/catch`, so an unexpected throw is logged to stderr with its stack and answered with
  a Friendly_Error, and the server keeps running (15.7).
- **`ListResources`** returns `census://summary` (`application/json`).
- **`ReadResource`** returns the raw file text when `JSON.parse` gives an object with
  `edition === "2026"` (18.5). Otherwise it throws
  `McpError(ErrorCode.InternalError, messages.censusUnavailable)` (18.6).
- **stdout is the protocol only (15.3).** The logger writes to `process.stderr`, and ESLint's
  `no-console` rule (allowing `console.error`) applies to `apps/mcp/src`.

#### Tool result envelope

```ts
type ToolResult = { content: [{ type: "text"; text: string }]; structuredContent: Record<string, unknown>; isError?: true };
```

Each output schema is `{ type: "object", oneOf: [<success shape>, <error shape>] }`. The error
shape is `{ error: { kind: string, message: string, expected?: string } }`. A Friendly_Error
always sets `isError: true`, a `content` text equal to `error.message`, and the error
`structuredContent`. Messages come from `content/mcp/messages.json`. They contain no stack, path
or internal error name.

#### `guards.ts` and input schemas

| Tool | Input | Guard rules |
|---|---|---|
| `check_posting` | `{ url: string, includeHistory?: boolean }` | `url` is a string of 1–2,048 characters. No other keys. |
| `company_report` | `{ company: string }` **or** `{ provider: "greenhouse"\|"lever"\|"ashby", board: string }` | Exactly one form. `company` is 1–200 characters after trim. `board` must pass core's Board_Segment rule, checked with `parsePostingUrl`-compatible `^[A-Za-z0-9._-]{1,100}$` and not `.` or `..`. |
| `census_lookup` | `{ company: string }` | 1–200 characters after trim. |
| `layoff_notices` | `{ company: string }` | 1–200 characters after trim. |

A guard failure returns `friendlyError("invalid-arguments", { expected })`, where `expected`
spells out the accepted forms (for example `{ "company": "Acme" } or { "provider": "lever",
"board": "acme" }`). This happens before the Context's fetch is touched (15.6, 17.2).

#### `tools/check-posting.ts`

1. Guard the arguments, then `ref = parsePostingUrl(url)`.
   - If `ref` is `null`, return the `unsupported-board` Friendly_Error: "We can't read this board
     yet. Apparition reads Greenhouse, Lever and Ashby job boards." (16.2).
   - If `ref.board` is absent, return the `need-board-link` error asking for the
     `boards.greenhouse.io` or `job-boards.greenhouse.io` link (16.3).
2. Set `now = ctx.clock()`, once (15.14). Run `fetchBoard`. On an `AdapterError`, return the
   result of `adapterErrorResult(err)` (15.15, 15.11).
3. If `ctx.retrievals.get(board.sourceUrl)` gives `t`, set `board = withRetrievalTime(board, t)`.
4. Find the posting by `id`. If it is not found, return the `posting-not-listed` error, with the
   board's source URL in a span (16.6).
5. Set `company` to the seed `company` for `(provider, lower(board))` if present, else
   `board.companyName`. Then `matched = matchCompany(company, index)`.
6. If `includeHistory` is set, call `fetchBoardHistory` and then `historyForPosting`. When
   history is unavailable, record `history: { status: "unavailable" }` (16.9, 23.9).
7. Run `verdict = score(posting, countedBoard, { layoffs, history? }, now, WEIGHTS)`, where
   `countedBoard` holds the board's postings with `isListed !== false` plus this posting. That
   matches `boardReport`, so clone counts agree with the company report. Then
   `description = describeVerdict(verdict)`.
8. Format the result (16.5, 16.7, 16.8): structured verdict, nonzero signals with evidence (ISO
   UTC times), prose, citations, coverage statement, in-window matched notices, and
   `notListed: true` when `isListed === false`.

#### `tools/company-report.ts`

1. Guard. With the `{ provider, board }` form, `resolution = "given"`.
2. With the `{ company }` form:
   - Look for Seed_Rows where `normalizeCompanyName(row.company)` is non-empty and equals the
     normalized input, or where `token.toLowerCase()` equals the trimmed lower-case input. These
     give `resolution = "census-seed"` (17.3).
   - If there are none, take `candidateBoardTokens(company).slice(0, 3)` for each provider and
     call `fetchBoard` for each. Keep the boards that succeed, with
     `resolution = "token-guess"` (17.4). Provider probes run in parallel and tokens run in
     sequence, and the per-host limiter spaces the requests.
   - If none succeed, return the `no-board-found` Friendly_Error (17.6).
3. Keep at most 3 boards in Provider_Order, then board order (17.5). For each board:
   - Correct the retrieval time (as in `check_posting`), match notices, and run
     `report = boardReport(board, { layoffs }, now, WEIGHTS)`.
   - Return the statistics, rounded with `round1` for display (17.7), and the in-window notices.
   - Return the top 10 Verdicts sorted by score descending, then `firstPublishedAt` ascending
     with unknown last, then id in code-unit order (17.8). Each Verdict includes its title,
     `formatPostingUrl(ref) ?? posting.url`, band and evidence.
   - Return the `resolution` (17.9).
4. If every board fails to fetch, return the Friendly_Error for the first `AdapterError`.

#### `tools/census-lookup.ts`

The tool loads `companies.json` and `census-summary.json`'s `generatedAt`. Missing or unparsable
data gives the `census-unavailable` error with "run `npm run census`" (18.4). It matches rows by
`normalizeCompanyName(row.companyName)` equal to the normalized input (non-empty), or by
`row.board.toLowerCase()` equal to the lower-cased input (18.2). With no match it returns
`{ found: false, … }` with the explanation that the company is not in the 2026 census and that
this does not show anything about the company's postings (18.3).

#### `tools/layoff-notices.ts`

The tool normalizes the input.

- If the name is not a Matchable_Name, it returns `{ notices: [], total: 0, reason: "name-not-matchable", … }`,
  explaining that the name is too short or too common and asking for the full legal name (19.4).
- Otherwise it runs `matchCompany`, reverses the result to newest first, keeps the first 50, and
  reports `total` (19.2). Each notice carries `inWindow: inLayoffWindow(noticeDate, now)` (19.3).
- When nothing matches, the text says no notice was found in the listed states, and that notices
  from other states or under another legal name are not covered (19.5).
- Every result includes `states` (19.6).

#### `format/*` and Source_Spans

- `span(value)` returns `⟦value⟧`. It first replaces any `⟦` or `⟧` inside `value` with `[` or
  `]`, so spans never nest and `stripSpans` can remove them unambiguously (20.1).
  `stripSpans(text)` removes every `⟦…⟧`.
- **Source_Spans** are titles, company names, board tokens, locations, quotes, notice employer
  names, user-supplied input echoed back, and URLs. URLs count as source data because a path can
  contain any word. Core's evidence `text` and `describeVerdict` prose are Authored_Text: core's
  voice property 7 already guarantees them. They are inserted as-is.
- **Band names.** The score line is `"{bandLabel} · {score}"`, with `bandLabel` from a fixed map
  `alive → Alive`, `restless → Restless`, `haunted → Haunted`, `likely-ghost → Likely ghost`
  (16.8, 20.3).
- **Ages.** Age wording uses "open for N days".
- **Next step.** Haunted and Likely ghost results append `WEIGHTS.nextStepSentence` (20.5).
- **Citations.** Every fact line in the text ends with `Source: ⟦url⟧, retrieved YYYY-MM-DDTHH:MM:SSZ`.
  Every fact object in `structuredContent` has `sourceUrl` and `retrievedAt` (ISO 8601 `Z`)
  (20.4).

Formatters are pure: `(data, now) → { text, structuredContent }`. Property 23 runs them on
generated data.

#### `errors.ts`: AdapterError mapping (15.15)

| `kind` | Message key | Sentence (from `content/mcp/messages.json`) |
|---|---|---|
| `not-found` | `board-not-found` | The job board was not found. It may have moved or closed. Check the link, or try `company_report` with the company name. |
| `rate-limited`, `server-error` | `board-busy` | The job board is busy right now. Try again in a few minutes. |
| `network` (cause not `OfflineMissError`) | `board-unreachable` | The job board could not be reached. Check your connection and try again. |
| `network` (cause `OfflineMissError`) | `offline-miss` | This board is not available offline. Run once with network access to cache it. |
| `malformed`, `http-error` | `board-unreadable` | The job board sent a response Apparition cannot read. Try again later. |
| `invalid-board`, `unsupported-provider` | `unsupported-board` | (same as 16.2) |

### Kiro Power (`powers/apparition/`)

- **`plugin.json`:** `{ "name": "apparition", "version": "0.1.0", "description": "…", "author": "SaltyTaro", "keywords": ["ghost job", "job posting", "is this job real", "hiring", "job search", "greenhouse", "lever", "ashby"] }` (22.1).
- **`mcp.json`:** `{ "mcpServers": { "apparition": { "command": "apparition-mcp", "args": [], "env": {} } } }`.
  The bin is put on `PATH` by the README build step
  `npm install && npm run build --workspace apparition-mcp && npm link --workspace apparition-mcp` (22.2).
  The workspace `.kiro/settings/mcp.json` uses `node apps/mcp/dist/server.mjs` instead, because
  Kiro starts workspace servers in the workspace root (21.1).
- **`steering/apparition.md`** (22.3). It tells the agent to:
  - call `check_posting` or `company_report` before answering "is this job real?";
  - quote the band as "{Band} · {score}";
  - cite every fact with its URL and UTC retrieval time;
  - use "signals", "evidence", "likely ghost" and "open for N days";
  - never use the listed words to avoid. That list is the only place they appear (22.5);
  - always state the coverage statement;
  - suggest the next-step question for Haunted and Likely ghost.
- **`README.md`** (22.4): the install command `kiro-cli powers install ./powers/apparition`, the
  build step, the environment variables, and four example prompts. The prompts are "Is this job
  real? <link>", "How does Acme's job board look?", "Is Acme in the Ghost Census?" and "Has Acme
  filed layoff notices?".

## Data Models

### Shared conventions

- Every time value inside the system is UTC Epoch_Ms. JSON files written by the census keep
  Epoch_Ms where the web contract requires it (`generatedAt`, `retrievedAt`). Human-facing dates
  (notice dates, CSV `first_published`, MCP text and structured output) use ISO 8601 `Z` strings
  or `YYYY-MM-DD`.
- An Unknown_Value is an absent key. No `null` value is written anywhere (6.2).
- Provider_Order is `greenhouse < lever < ashby`. "Board order" means the token in code-unit order
  (`<`, never `localeCompare`).

### `census/data/census-summary.json` (`CensusSummaryOut`)

The keys are written in exactly the order below. Keys marked † are optional and omitted when
unknown. The first block is the Census_Contract, which matches `CensusSummary` in
`apps/web/lib/census-schema.ts` and `.kiro/specs/haunted-ui/design.md` field for field. The
second block is extra fields, which the web parser ignores and does not copy.

```ts
interface CensusSummaryOut {
  // ---- Census_Contract (parseCensusSummary) ----
  edition: "2026";
  generatedAt: number;            // = censusNow (Epoch_Ms, integer) (5.5)
  sourceNote: string;             // non-empty, renderSourceNote (6.5)
  companies: number;              // included Census_Boards (6.3)
  postings: number;               // Counted_Postings (6.3)
  headline: {
    pctOver90Days: number;        // Percentage(dated with age > 90, dated) (7.1)
    pctOver365Days: number;       // Percentage(dated with age > 365, dated) (7.1)
    pctInCloneGroups: number;     // Percentage(clonePostings, counted) (7.2)
    ontarioNoStatementPct?: number; // † Percentage(withoutStatement, postingsInOntario) when > 0 Ontario postings and now ≥ inForceFrom (7.3, 9.5)
  };
  ageHistogram: [                 // exactly six, ascending fromDays (7.4)
    { fromDays: 0,   toDays: 30,  count: number },
    { fromDays: 31,  toDays: 60,  count: number },
    { fromDays: 61,  toDays: 90,  count: number },
    { fromDays: 91,  toDays: 180, count: number },
    { fromDays: 181, toDays: 365, count: number },
    { fromDays: 366,              count: number }   // toDays omitted, never null
  ];
  byProvider: { provider: Provider; companies: number; postings: number; pctOver90Days: number }[];
                                  // providers with ≥ 1 Dated_Posting, Provider_Order (8.2)
  evergreenPhrases: { phrase: string; postings: number }[]; // ≤ 15, count desc, phrase asc, nonzero only (9.2)
  ontario: { postingsInOntario: number; withStatement: number; withoutStatement: number }; // (9.4)
  companyRows: CompanyRow[];      // one per included board, Provider_Order then board (6.4)
  csvFile: "postings.csv";
  license: "CC BY 4.0";

  // ---- extra fields (ignored by the web parser) ----
  totals: {
    boards: number; distinctCompanies: number; postings: number; datedPostings: number;
    medianAgeDays: number;        // round1 (7.5)
    pctOver30Days: number;        // Percentage (7.5)
    bandCounts: { alive: number; restless: number; haunted: number; "likely-ghost": number }; // (7.5)
  };
  longAges: { overDays: 730 | 1095 | 1825; postings: number; pct: number }[]; // ascending overDays (7.6)
  cloneGroups: { requisitionGroups: number; contentGroups: number; clonePostings: number }; // (7.7)
  providers: ProviderStats[];     // every provider with ≥ 1 included board, Provider_Order (8.1)
  layoffsStillPosting: LayoffBoardEntry[]; // Provider_Order then board (10.1, 10.2)
  warnAvailable: boolean;         // (4.4)
  warnStates: string[];           // meta.states, file order
  warnNoticesRead: number;
  warnNoticesDropped: number;     // (4.2)
  skippedSeeds: { row: number; reason: SkipReason }[]; // row ascending (1.10)
  skippedBoards: { provider: Provider; board: string; reason: SkipBoardReason }[]; // processing order (2.5, 2.7, 2.8)
  skippedPostings: number;        // Σ board.skippedCount (2.10)
  inputs: { seedsSha256: string; warnSha256?: string; rawSha256: string; coreVersion: string }; // † warnSha256 when file present (12.1)
  coverageStatement: string;      // WEIGHTS.coverageStatement
  methodology: string[];          // paragraphs (12.2)
}

interface CompanyRow {            // exactly the contract's companyRows entry
  provider: Provider;
  board: string;                  // the seed token, as written in seeds.csv (non-empty by validation)
  companyName?: string;           // † seed `company` trimmed; omitted when empty
  postings: number;               // counted
  medianAgeDays?: number;         // † round1(report median); omitted when no Dated_Posting
  pctOver90Days?: number;         // † Percentage over the board's Dated_Postings
  boardSourceUrl: string;         // https: (seed api_url or meta sourceUrl)
  retrievedAt: number;            // Epoch_Ms (probed_at or meta retrievedAt)
}

interface ProviderStats {
  provider: Provider; boards: number; postings: number; datedPostings: number;
  medianAgeDays?: number; pctOver30Days?: number; pctOver90Days?: number; pctOver365Days?: number;
  pctInCloneGroups?: number;      // † when postings > 0
  bandCounts: Record<Band, number>;
  ageHistogram: { fromDays: number; toDays?: number; count: number }[]; // six buckets
  longAges: { overDays: number; postings: number; pct?: number }[];
  cloneGroups: { requisitionGroups: number; contentGroups: number; clonePostings: number };
}

interface LayoffBoardEntry {
  provider: Provider; board: string; companyName: string; postings: number;
  notices: {                      // in-window only, noticeDate asc then sourceUrl
    employerName: string; normalizedName: string; state?: string;
    noticeDate: string;           // YYYY-MM-DD
    affectedCount?: number; sourceUrl: string; retrievedAt: number;
  }[];
}

type SkipBoardReason = "malformed" | "missing-raw" | AdapterErrorKind;
```

Why this passes `parseCensusSummary` unchanged, rule by rule:

| Web rule | How the output satisfies it |
|---|---|
| `edition === "2026"`, `license === "CC BY 4.0"` | Literal constants. |
| `generatedAt` finite | `censusNow` is a finite integer (5.4 rejects anything else). |
| `sourceNote` non-empty after trim | The template always has text. |
| `companies`, `postings` counts | Non-negative integers. |
| `csvFile` plain basename | `"postings.csv"`. |
| `headline` three Percentages in `[0, 100]`; optional `ontarioNoStatementPct` absent or in range | `percentage` with `0 ≤ part ≤ whole`. The pipeline refuses to write when `dated = 0` or `counted = 0` (6.6), so all three are defined. |
| Every `ageHistogram` entry: counts ≥ 0, `toDays ≥ fromDays` when present | Fixed bucket table. The last bucket omits `toDays`. |
| `byProvider` rows: provider, counts, `pctOver90Days` in range (required) | Only providers with ≥ 1 Dated_Posting are listed, so `pctOver90Days` is always defined (8.2). |
| `evergreenPhrases`: non-empty phrase, count ≥ 0 | Phrases come from `WEIGHTS`, and counts are > 0. |
| `ontario` three counts | Non-negative, with `withStatement = in − without ≥ 0` (Property 16). |
| `companyRows` rows kept only with an `https:` URL, finite `retrievedAt`, non-empty `board`, and optional fields absent or valid | `boardSourceUrl` is the seed `api_url`, already checked as `https:` (1.5), or a meta URL accepted only if `https:`. `retrievedAt` comes from `parseIsoTimestamp`. `board` matches the token regex. `companyName` is omitted when empty. `medianAgeDays ≥ 0`. `pctOver90Days` is in range. |
| Any `null` in an optional field drops a row or fails the file | `serializeJson` throws on `null` (6.2). |

### `census/data/companies.json` (`CompanyFileRow[]`)

```ts
interface CompanyFileRow extends CompanyRow {   // same key order as CompanyRow, then:
  datedPostings: number;
  pctOver365Days?: number;                       // †
  bandCounts: Record<Band, number>;
  clonePostings: number;
  matchedNotices: number;                        // all matches, any date
  inWindowNotices: number;                       // matches in the Layoff_Window at censusNow
  ontario: { postingsInOntario: number; withStatement: number; withoutStatement: number };
  skippedPostings: number;
}
```

Rows are in Provider_Order, then board order (11.1). The file is a JSON array serialized with
`serializeJson`.

### `census/data/postings.csv`

The header is `provider,board,id,title,location,first_published,age_days,score,band,signal_ids`,
followed by one row per Counted_Posting in board processing order, then the board's posting order
(11.2). The file uses LF line ends, UTF-8 without BOM, and a trailing LF.

| Column | Value |
|---|---|
| `provider`, `board`, `id` | As normalized. `board` is the seed token. |
| `title` | Posting title. |
| `location` | `locations.join("; ")`, empty when there are none. |
| `first_published` | `isoUtc(firstPublishedAt)` (ends in `Z`), empty when unknown. |
| `age_days` | `Math.floor(Posting_Age)`, empty when unknown. |
| `score` | Integer 0–100. |
| `band` | `alive`, `restless`, `haunted` or `likely-ghost` (the machine value; display names are used in text only). |
| `signal_ids` | Ids of nonzero Signal_Results in Signal_Order, joined with `;`. |

Every field goes through `csvField`, the formula guard (11.6), and then RFC 4180 quoting (11.5).

### Raw files

- `census/raw/{provider}/{token}.json` is the raw API body text, exactly as received.
- `census/raw/{provider}/{token}.meta.json` holds
  `{ "sourceUrl": "https://…", "retrievedAt": "2026-…Z", "httpStatus": 200, "userAgent": "Apparition/0.1 (+https://github.com/SaltyTaro/apparition)" }`.
  It is read with the same guards as any input. An invalid meta file is ignored and the seed
  values are used.

### MCP structured outputs (success shapes)

```ts
interface EvidenceOut { text: string; sourceUrl: string; retrievedAt: string /* ISO Z */; quote?: string }
interface SignalOut { id: string; label: string; points: number; evidence: EvidenceOut[] }
interface NoticeOut { employerName: string; normalizedName: string; state?: string; noticeDate: string;
                      city?: string; affectedCount?: number; sourceUrl: string; retrievedAt: string; inWindow: boolean }

interface CheckPostingOut {
  posting: { provider: Provider; board: string; id: string; title: string; url: string; locations: string[];
             firstPublishedAt?: string; notListed?: true };
  verdict: { score: number; band: Band; bandLabel: string; signals: SignalOut[] /* nonzero only */ };
  description: { prose: string[]; citations: { url: string; retrievedAt: string }[] };
  board: { sourceUrl: string; retrievedAt: string; companyName?: string; companyNameFrom?: "census-seed" | "board" };
  layoffNotices: NoticeOut[];                     // in-window matches used by the score
  history: { status: "not-requested" | "included" | "unavailable"; captures?: number };
  coverageStatement: string; nextStep?: string;
}
interface CompanyReportOut {
  resolution: "census-seed" | "token-guess" | "given";
  boards: {
    provider: Provider; board: string; companyName?: string; sourceUrl: string; retrievedAt: string;
    postingCount: number; datedCount: number; medianAgeDays?: number; pctOver90Days?: number; pctOver365Days?: number;
    bandCounts: Record<Band, number>; cloneGroupCount: number; layoffNotices: NoticeOut[];
    topPostings: { id: string; title: string; url: string; score: number; band: Band; bandLabel: string;
                   firstPublishedAt?: string; signals: SignalOut[] }[];     // ≤ 10
  }[];                                                                       // ≤ 3
  coverageStatement: string;
}
interface CensusLookupOut {
  found: boolean; generatedAt?: string;
  rows: (CompanyRowOut & { boardSourceUrl: string; retrievedAt: string })[];
  explanation?: string; coverageStatement: string;
}
interface LayoffNoticesOut {
  company: string; normalizedName: string; matchable: boolean; total: number; notices: NoticeOut[]; // ≤ 50, newest first
  states: string[]; windowDays: number; explanation?: string;
}
```

## Correctness Properties


*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Each property below is implemented by exactly one fast-check test (at least 100 runs) in the
named `*.props.test.ts` file. The test title starts with `Property N:`. Properties 1–26 live in
`packages/census/test/`, and Properties 27–32 in `apps/mcp/test/`.

Coverage check against the brief (`docs/briefs/03-census-mcp.md`, "Property tests" and MCP
"Tests"):

| Brief item | Property |
|---|---|
| Every percentage is between 0 and 100 | 12 |
| The histogram buckets sum to the number of dated postings | 13 |
| The per-provider totals sum to the overall totals | 15 |
| The output is identical for identical inputs and `now` | 10 |
| `normalizeCompanyName` is idempotent | 1 |
| … and unaffected by case | 2 |
| … and by punctuation | 3 |
| Matching never pairs names whose normalized forms differ | 4 |
| A test that runs the real `parseCensusSummary` on the generated file | 16 (property) and the fixture-run unit test |
| Tool text never contains a banned word | 27 |

Coverage check against Requirement 24.3:

| Criterion | 3.3 | 3.4 | 3.5 | 4.6 | 5.6 | 7.8 | 7.9 | 7.10 | 8.3 | 11.7 | 23.5 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Property | 1 | 2 | 3 | 4 | 10 | 12 | 13 | 14 | 15 | 8 | 24 |

Reflection on redundancy (criteria merged into one test):

- 4.5, 4.6, 4.7, 4.8 and 4.9 are merged into one model-based property (4). An exact model
  implies "never pairs differing forms", "non-matchable gives nothing", the recorded names and
  the order.
- 2.9 and 15.13 are the same allowlist predicate with different host lists (23).
- 11.5 and 11.6 are implied by the round trip (8) together with its "unquoted fields have no
  special characters" clause.
- 6.1–6.4, 6.2 and 6.9 are merged into the contract property (16).
- 20.4, 20.5, 16.7 and 16.8 are merged into the citation property (28).
- All input-bound criteria (15.6, 16.1, 16.2, 17.1, 17.2, 18.1, 19.1) are merged into 30.
- `withRetrievalTime` (15.9) is too simple for its own property and gets a unit test.

### Property 1: Name normalization is idempotent

*For any* string `s` (including arbitrary Unicode, punctuation, suffix words and whitespace),
`normalizeCompanyName(normalizeCompanyName(s)) === normalizeCompanyName(s)`.

**Validates: Requirements 3.1, 3.2, 3.3**

File: `packages/census/test/names.props.test.ts`

### Property 2: Name normalization ignores ASCII case

*For any* string `s` built from ASCII letters, digits, spaces, hyphens and `CENSUS_SUFFIXES`
words (that is, `WEIGHTS.companySuffixes` words only), `normalizeCompanyName(s) === normalizeCompanyName(s.toUpperCase()) === normalizeCompanyName(s.toLowerCase())`.

**Validates: Requirements 3.4**

File: `packages/census/test/names.props.test.ts`

### Property 3: Name normalization ignores punctuation

*For any* string `s` and any insertion of punctuation characters (characters whose NFKD form
has no letter, digit, whitespace or hyphen, for example `& . , ' " ( ) ! ®`) at any positions
of `s`, the normalized result equals `normalizeCompanyName(s)`. Characters such as `™` (NFKD
"TM") are not punctuation in this sense.

**Validates: Requirements 3.5**

File: `packages/census/test/names.props.test.ts`

### Property 4: Layoff matching equals the exact-name model

*For any* list of Layoff_Notices and any company name, `matchCompany(company,
buildNoticeIndex(notices))` returns the same list as this model:

- `[]` when `normalizeCompanyName(company)` is not a Matchable_Name;
- otherwise, every notice whose normalized employer equals the normalized company, each as
  `{ notice, employerName: notice.employer, normalizedName }`, sorted by `noticeDate` ascending,
  then `sourceUrl` in code-unit order.

In particular, no returned pair has differing normalized names. The generators mix in names that
differ only by a `WEIGHTS.companySuffixes` suffix, case or punctuation, short names, names from
`GENERIC_NAMES`, and near-miss names such as "Acme" against "Acme Labs", "Acme Technologies" and
"Acme Labs Group" (none of which may match, because `labs` and `technologies` are not suffixes).

**Validates: Requirements 4.5, 4.6, 4.7, 4.8, 4.9**

File: `packages/census/test/matching.props.test.ts`

### Property 5: WARN conversion keeps only citable notices

*For any* JSON value shaped like `{ meta, notices: [...] }` with arbitrary field values
(including `null`, wrong types, impossible dates, non-`https:` URLs and timestamps without a
zone), `toLayoffNotices` satisfies all of these:

- it never throws;
- `notices.length + dropped === input.notices.length`;
- every kept notice has a non-empty `employer`, an `https:` `sourceUrl`, a `noticeDate` equal to
  UTC midnight of a real calendar date, and a finite `retrievedAt`;
- every optional field is present exactly when its input passes its guard (`location`,
  `affectedCount`, `state`), and is never `null`.

**Validates: Requirements 4.1, 4.2, 4.3, 4.4**

File: `packages/census/test/matching.props.test.ts`

### Property 6: Seed rows are partitioned by the validation rules

*For any* list of seed rows (mixing valid rows, invalid providers, tokens, URLs and timestamps,
and duplicates that differ only in token case), `parseSeeds` puts every data row in exactly one
place:

- either it becomes a Census_Board that satisfies every rule of Requirements 1.3–1.6;
- or it appears in `skipped` with the reason of the first rule it fails, in the order provider,
  token, api_url, probed_at, duplicate.

Each `(provider, lower(token))` key appears in at most one Census_Board, and that board is the
first valid row with the key in file order. Rows with equal `company` values on different keys
are all kept.

**Validates: Requirements 1.3, 1.4, 1.5, 1.6, 1.8, 1.9, 1.10**

File: `packages/census/test/seeds.props.test.ts`

### Property 7: Offset timestamps parse to the same UTC instant

*For any* Epoch_Ms `t` (whole seconds plus 0–3 fractional digits, years 1970–9999) and any offset
from −14:00 to +14:00 written as `Z` (for zero), `±hh:mm` or `±hhmm`, formatting `t` as local time
at that offset and parsing it with `parseIsoTimestamp` gives `t`. *For any* string that lacks a
zone designator or names an impossible date, the result is `undefined`.

**Validates: Requirements 1.6, 1.7, 5.3**

File: `packages/census/test/seeds.props.test.ts`

### Property 8: CSV round trip with the formula guard

*For any* list of rows of arbitrary strings (including commas, quotes, CR, LF, CRLF, empty
strings, leading `= + - @` and non-ASCII), `parseCsv(printCsv(rows))` is `{ ok: true }` with rows
equal to `rows`, after the formula guard has been applied to each field (a leading `'` added to
fields that start with `=`, `+`, `-` or `@`). Also, every field that `printCsv` writes without
quotes contains no comma, double quote, CR or LF. Rows consisting of a single empty field are
excluded from the generator, because RFC 4180 cannot tell them apart from a blank line.

**Validates: Requirements 1.1, 11.5, 11.6, 11.7**

File: `packages/census/test/csv.props.test.ts`

### Property 9: An unterminated quoted field is reported, never thrown

*For any* printed CSV text and any position inside a quoted field, `parseCsv` of the text cut at
that position returns `{ ok: false, line }`, where `line` is the 1-based line on which that quoted
field started. For any string at all, `parseCsv` returns without throwing.

**Validates: Requirements 11.8**

File: `packages/census/test/csv.props.test.ts`

### Property 10: Identical inputs give byte-identical outputs

*For any* generated census input set and any `--now`, two runs of `runCensus` on fresh
`memoryCensusFs` instances in offline mode give byte-identical `census-summary.json`,
`companies.json` and `postings.csv`. The input set contains a seeds file, Greenhouse-, Lever- and
Ashby-shaped raw files (some malformed or missing), optional meta files and a WARN file. Each run
starts with new module-level state: a fresh calibration, index and accumulator. Changing only the
`open_postings` column changes no output byte except `inputs.seedsSha256`.

**Validates: Requirements 1.11, 5.6, 2.7**

File: `packages/census/test/determinism.props.test.ts`

### Property 11: Aggregation does not depend on board processing order

*For any* list of `BoardSummary` values and any permutation of it, adding them to
`createAccumulator(now)` in either order and then calling `buildSummary` and
`buildCompaniesFile` gives equal `serializeJson` output. Every output list is sorted by its stated
total order (Provider_Order then board, bucket order, phrase order, notice order).

**Validates: Requirements 2.1, 5.7, 11.1**

File: `packages/census/test/determinism.props.test.ts`

### Property 12: Every Percentage is between 0 and 100

*For any* generated set of boards, every Percentage field in the built Census_Summary and
companies file lies in `[0, 100]` and has at most one decimal place. These fields are the
`headline.*` values, `totals.pctOver30Days`, `byProvider[*].pctOver90Days`, `providers[*].pct*`,
`longAges[*].pct`, `companyRows[*].pctOver90Days` and `pctOver365Days`. Every Percentage also
equals `percentage(part, whole)` for its stated part and whole (the headline values are checked
against a direct count over the generated postings). *For any* integers `0 ≤ part ≤ whole`,
`percentage(part, whole)` is in `[0, 100]`, and `percentage(part, 0)` is `undefined`.

**Validates: Requirements 7.1, 7.2, 7.3, 7.8**

File: `packages/census/test/summary.props.test.ts`

### Property 13: Age histogram and long-age counts account for every Dated_Posting

*For any* generated set of boards, all of the following hold:

- `ageHistogram` has the six fixed buckets in order;
- the bucket counts sum to `totals.datedPostings`;
- each Dated_Posting falls in the bucket given by its Posting_Age, including ages exactly 30, 60,
  90, 180, 365 and 365 + ε days;
- `longAges` counts are non-increasing in `overDays`, each is ≤ the 366+ bucket count, and each
  equals the number of Dated_Postings with Posting_Age strictly greater than its threshold.

**Validates: Requirements 7.4, 7.6, 7.9**

File: `packages/census/test/summary.props.test.ts`

### Property 14: Band counts account for every Counted_Posting

*For any* generated set of boards, `totals.bandCounts` sums to `postings` (the Counted_Postings),
and each board's `companies.json` `bandCounts` sums to that row's `postings`.

**Validates: Requirements 7.10, 7.5**

File: `packages/census/test/summary.props.test.ts`

### Property 15: Per-provider numbers sum to the overall totals

*For any* generated set of boards, all of the following hold:

- across `providers`, the sums of `boards`, `postings`, `datedPostings`, each `bandCounts` band,
  each `ageHistogram` bucket and `cloneGroups.clonePostings` equal the overall `companies`,
  `postings`, `totals.datedPostings`, `totals.bandCounts`, `ageHistogram` and
  `cloneGroups.clonePostings`;
- `byProvider` holds exactly the providers with `datedPostings > 0`, in Provider_Order, with
  `companies` and `postings` equal to that provider's `boards` and `postings`.

**Validates: Requirements 8.1, 8.2, 8.3**

File: `packages/census/test/summary.props.test.ts`

### Property 16: Generated summaries pass the real web parser without losing rows

*For any* generated set of boards with at least one Dated_Posting, `buildSummary` gives a
value for which all of the following hold:

- `validateCensusContract` returns `ok`;
- `serializeJson` contains no `null`;
- after `JSON.parse(serializeJson(summary))`, the unchanged `parseCensusSummary` from
  `apps/web/lib/census-schema.ts` returns a defined result, never calls its `log`, keeps
  `companyRows.length === companies`, and returns every contract field equal to the generated
  one.

The board generator includes zero-posting boards, boards with no dated postings, empty company
names, and boards with only unlisted postings.

**Validates: Requirements 5.5, 6.1, 6.2, 6.3, 6.4, 6.7, 6.9, 2.11**

File: `packages/census/test/contract.props.test.ts`

### Property 17: Census age statistics agree with `boardReport`

*For any* generated Board and `now`, all of the following hold:

- the census's own Posting_Age list has length `report.ageKnownCount`;
- its median equals `report.medianAgeDays`;
- its counts over 90 and 365 days, divided by the dated count, equal `report.percentOver90Days`
  and `report.percentOver365Days` (exact for integers, 1e-9 relative tolerance);
- the rebuilt Counted_Posting list matches `report.verdicts` by id and order.

This keeps the census and core's report consistent, so the census scores nothing itself.

**Validates: Requirements 5.1, 2.11**

File: `packages/census/test/core-agreement.props.test.ts`

### Property 18: Ontario counts follow core's `ontario` Signal

*For any* generated posting (with locations drawn from core's Ontario markers, non-Ontario
markers, `", XX"` US state forms, `ON` tokens and free text; descriptions that are empty,
tag-only or with and without vacancy phrases) and any `now` before or after
`WEIGHTS.ontario.inForceFrom`, all of the following hold:

- if the posting's Verdict has a nonzero `ontario` result, `isOntarioPosting` is true;
- `isOntarioPosting(p, now)` equals the generator's label for `p`: `now ≥ inForceFrom`, at
  least one location built as an Ontario_Location (an Ontario marker with no non-Ontario marker
  and no `", XX"` US state code unless an `ON` token is present), and a description built
  non-empty (not empty, whitespace or tags only). Vacancy phrases in the title or description
  never change the result;
- for any generated board, the built `ontario` block has
  `withStatement + withoutStatement === postingsInOntario` and `withStatement ≥ 0`;
- when `now < inForceFrom`, all three counts are 0 and `ontarioNoStatementPct` is absent.

**Validates: Requirements 9.3, 9.4, 9.5, 7.3**

File: `packages/census/test/core-agreement.props.test.ts`

### Property 19: Evergreen phrase counts match Verdict evidence

*For any* generated board (descriptions and titles containing random subsets of
`WEIGHTS.evergreen.phrases` in mixed case and spacing), all of the following hold:

- for each phrase, the census count equals the number of Counted_Postings whose Verdict
  `evergreen` result has an evidence item whose `text` names that phrase;
- `calibrateEvergreen(WEIGHTS)` maps distinct evidence texts to distinct phrases, covering all of
  them;
- `evergreenPhrases` holds the ≤ 15 phrases with the highest nonzero counts, ordered by count
  descending, then phrase in code-unit order.

**Validates: Requirements 9.1, 9.2**

File: `packages/census/test/core-agreement.props.test.ts`

### Property 20: `layoffsStillPosting` lists exactly the in-window matches

*For any* generated boards, notices and Census_Now:

- a board appears in `layoffsStillPosting` iff it has ≥ 1 Counted_Posting and ≥ 1 matched notice
  with `now − 180 × Day ≤ noticeDate ≤ now`;
- each entry's notices are exactly those in-window matches, in `noticeDate` then `sourceUrl`
  order, with `noticeDate` written as the `YYYY-MM-DD` of the Epoch_Ms, and with the original
  employer name, the normalized name, `sourceUrl` and `retrievedAt` copied from the match;
- *for any* `noticeDate` and `now`, `inLayoffWindow` agrees with the inclusive window predicate,
  including both edges and non-finite values (false).

**Validates: Requirements 10.1, 10.2, 19.3**

File: `packages/census/test/matching.props.test.ts`

### Property 21: Postings CSV rows have the stated formats

*For any* generated posting and its Verdict at `now`, `postingCsvRow` gives 10 fields such that:

- `first_published` is empty iff `firstPublishedAt` is unknown, and otherwise ends in `Z` and
  parses back to `firstPublishedAt` truncated to the millisecond;
- `age_days` is empty iff the Posting_Age is unknown, and otherwise equals
  `Math.floor(Posting_Age)`;
- `location` equals `locations.join("; ")`;
- `band` is one of the four Band ids;
- `signal_ids` lists the ids of the nonzero Signal_Results in Signal_Order, joined with `;`.

**Validates: Requirements 11.2, 11.3, 11.4**

File: `packages/census/test/csv.props.test.ts`

### Property 22: Generated census text follows the voice and coverage rules

*For any* aggregate (arbitrary counts, dates and WARN state lists),
`renderSourceNote`, `renderMethodology` and `renderDataLicense` give text that satisfies all of
these:

- it contains no Banned_Term;
- it contains `WEIGHTS.coverageStatement`;
- it names bands only as Alive, Restless, Haunted and Likely ghost (no `likely-ghost`-style ids
  in prose);
- `sourceNote` is non-empty and contains the snapshot time in ISO UTC and the words Greenhouse,
  Lever and Ashby.

**Validates: Requirements 6.5, 13.1, 13.2, 13.4**

File: `packages/census/test/text.props.test.ts`

### Property 23: The fetch allowlist accepts only permitted URLs

*For any* URL string (generated from schemes, userinfo, ports, IP literals, case and
trailing-dot host variants, and the allowed hosts), the MCP allowlist accepts it iff it is
`https:`, has the default port, no userinfo, no IP literal, and a lower-cased host in
{`boards-api.greenhouse.io`, `api.lever.co`, `api.eu.lever.co`, `api.ashbyhq.com`,
`web.archive.org`}. The pipeline allowlist for a seed with `api_url` `u` accepts a URL iff its
`href` equals `u`, or, for Lever, equals `u` with the host replaced by `api.eu.lever.co`. A refused
URL rejects before the inner fetch is called.

**Validates: Requirements 2.9, 15.13, 23.10**

File: `packages/census/test/fetch-stack.props.test.ts`

### Property 24: Archive parsers are total and return only well-formed ids

*For any* string (random text, truncated or corrupted recorded CDX JSON and capture HTML from
the fixtures, and adversarial nesting), `parseCdx`, `extractPostings` (for each provider) and
`selectMonthlyCaptures` return without throwing. Every returned posting id matches
`^[0-9]{1,20}$` for Greenhouse or the lower-case canonical UUID form for Lever and Ashby. Every
CDX capture has a 14-digit timestamp and a finite `capturedAt`.

**Validates: Requirements 23.3, 23.4, 23.5**

File: `packages/census/test/archive.props.test.ts`

### Property 25: Monthly capture selection

*For any* list of CDX captures and `now`, `selectMonthlyCaptures` returns at most 12 captures,
and all of the following hold:

- every capture is within `[now − 365 days, now]`;
- no two captures share a UTC month;
- each is the latest input capture of its month;
- the months are the latest months that have captures;
- the result is ordered by `capturedAt` ascending.

**Validates: Requirements 23.1, 23.2**

File: `packages/census/test/archive.props.test.ts`

### Property 26: `continuousListing` only for unbroken sightings

*For any* sequence of selected captures, each with a set of posting ids and titles:

- `buildBoardHistory` records, per normalized title, exactly the distinct ids seen and the
  first and last capture times;
- `historyForPosting(h, id, title)` sets `continuousListing` iff `id` appears in at least two
  captures and in every capture from its first sighting to its last. When set, `from` and `to`
  are those sightings' `capturedAt` values, and `archiveUrl` is the last sighting's URL.

**Validates: Requirements 23.6, 23.7, 23.8**

File: `packages/census/test/archive.props.test.ts`

### Property 27: Tool text follows the voice rule and delimits source data

*For any* tool input and any board, Verdict and notice data, including adversarial titles,
company names, board tokens, quotes, employer names and URLs that contain Banned_Terms, `⟦`, `⟧`
and newlines, every pure formatter (`check_posting`, `company_report`, `census_lookup`,
`layoff_notices` success texts and every Friendly_Error) produces text that satisfies all of
these:

- `stripSpans(text)` contains no Banned_Term;
- every source string from the data appears in the text only inside a `⟦…⟧` span;
- band names appear only as Alive, Restless, Haunted or Likely ghost.

The verdicts in the data come from core's `score` on generated postings.

**Validates: Requirements 20.1, 20.2, 20.3, 21.4**

File: `apps/mcp/test/voice.props.test.ts`

### Property 28: Every fact in tool output carries a source and a UTC time

*For any* data passed to the `check_posting` and `company_report` formatters, all of the
following hold:

- every evidence and notice object in `structuredContent` has an `https:` `sourceUrl` and a
  `retrievedAt` matching `^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$`;
- every nonzero Signal_Result appears with all its evidence;
- the text contains `"{bandLabel} · {score}"` and, for every citation of `describeVerdict`, the
  citation URL span and its retrieval time;
- `WEIGHTS.nextStepSentence` appears iff the band is `haunted` or `likely-ghost`;
- `WEIGHTS.coverageStatement` is always present.

**Validates: Requirements 16.7, 16.8, 17.7, 17.8, 20.4, 20.5**

File: `apps/mcp/test/citations.props.test.ts`

### Property 29: Structured content conforms to the declared output schema

*For any* data passed to each tool formatter, and for any Friendly_Error, the result's
`structuredContent` validates against that tool's `outputSchema` from `schemas.ts`, checked with
Ajv in strict mode. Friendly_Errors also have `isError: true`, and success results have no
`isError`.

**Validates: Requirements 15.2, 15.5**

File: `apps/mcp/test/schemas.props.test.ts`

### Property 30: Invalid arguments give a Friendly_Error and no network request

*For any* argument value for any tool that fails the tool's input rules, and *for any* `url` string
for which `parsePostingUrl` returns `null` or a ref without a board, the tool handler (run with a
Context whose `fetch` records calls) returns `isError: true` and makes zero fetch calls. Such
argument values include non-objects, missing or extra keys, wrong types, strings of length 0 or
over the limit, and both or neither `company_report` forms. The message names the expected
arguments, or the supported boards for URLs. The text has no stack trace, file path or error
class name (it contains no `at `-frame lines and no `Error:`).

**Validates: Requirements 15.6, 16.1, 16.2, 16.3, 17.1, 17.2, 18.1, 19.1**

File: `apps/mcp/test/arguments.props.test.ts`

### Property 31: `company_report` returns the 10 most ghost-like postings in order

*For any* list of Verdicts with their postings, `topPostings` returns `min(10, n)` entries equal
to the first `min(10, n)` of the full list sorted by this key:

1. score descending;
2. `firstPublishedAt` ascending, with unknown values last;
3. id in code-unit order.

**Validates: Requirements 17.8**

File: `apps/mcp/test/company-report.props.test.ts`

### Property 32: `layoff_notices` results are complete, newest first and bounded

*For any* notice index, company name and `now`, the `layoff_notices` result satisfies all of
these:

- `total` equals `matchCompany(company, index).length`;
- `notices` is the first `min(50, total)` of that list in reverse (newest first);
- each notice has `inWindow === inLayoffWindow(noticeDate, now)`;
- `states` equals the WARN_States;
- when the normalized name is not a Matchable_Name, the result is not an error, has
  `matchable: false` and `total: 0`, and asks for the full legal name.

**Validates: Requirements 19.2, 19.3, 19.4, 19.6**

File: `apps/mcp/test/layoff-notices.props.test.ts`

## Error Handling

### Census pipeline

| Condition | Behavior | Exit | Outputs |
|---|---|---|---|
| `seeds.csv` missing, CSV error, or header differs | stderr: `census: {path}: {problem}` | 1 | Untouched (1.2) |
| `--now` does not parse, or no valid Seed_Row | stderr names the problem | 1 | Untouched (5.4) |
| Seed_Row fails a rule | Recorded in `skippedSeeds` with `row` and `reason` | — | Run continues (1.3–1.8) |
| WARN file missing, not JSON or wrong shape | `warnAvailable: false`, empty notices, one stderr warning | — | Run continues (4.4) |
| WARN record fails a guard | Counted in `warnNoticesDropped` | — | (4.2) |
| Raw file not JSON or wrong top-level shape | `skippedBoards` `malformed` | — | (2.5) |
| Raw file missing with `--offline` | `skippedBoards` `missing-raw` | — | (2.7) |
| Fetch fails (`AdapterError`) | `skippedBoards` with `err.kind` (`not-found`, `rate-limited`, `server-error`, `http-error`, `malformed`, `network`) | — | (2.8). Polite_Fetch has already backed off twice on 429/5xx, so the board is not retried again in this run. |
| Raw meta file invalid | Ignored, seed values used, one stderr warning | — | (2.4) |
| Records fail to normalize | `skippedPostings += board.skippedCount` | — | (2.10) |
| Verdict/posting mismatch (internal invariant) | stderr `census: internal error on {provider}/{token}` | 1 | Temp files removed, targets untouched |
| Zero Counted_Postings or zero Dated_Postings | stderr explains | 1 | Untouched (6.6) |
| `validateCensusContract` fails | stderr lists up to 20 problems | 1 | Untouched (6.7) |
| Disk write or rename fails | stderr names the path | 1 | Earlier renames stand. The summary is renamed last, so the old summary is never replaced by a partial set. |
| Evergreen calibration or signal lookup fails (core changed shape) | stderr `census: core's evergreen/ontario signal changed; update probes.ts` | 1 | Untouched |

stderr lines never include response bodies, headers or environment values (14.3).

### MCP server

| Condition | Result |
|---|---|
| Arguments fail the guards | Friendly_Error `invalid-arguments` with `expected`, and no fetch (15.6) |
| Unsupported or boardless posting URL | `unsupported-board` / `need-board-link`, and no fetch (16.2, 16.3) |
| `AdapterError` | Mapped by kind (table in "errors.ts"). The board is not cached when non-2xx, because Polite_Fetch caches only 2xx (15.15). |
| Offline cache miss | `offline-miss` (15.11) |
| Posting id not on the board | `posting-not-listed`, with the board source URL span (16.6) |
| No board found for a company | `no-board-found`, suggesting `{ provider, board }` (17.6) |
| `companies.json` or summary missing or invalid | `census-unavailable` with "run `npm run census`" (18.4). The resource read returns an `McpError` (18.6). |
| `seeds.csv` missing | `company_report` skips the seed step and goes straight to token guessing. `check_posting` falls back to `board.companyName`. |
| WARN file missing | Matching returns `[]`, and `layoff_notices` says the notice data is not available. This is a non-error result with `states: []`. |
| Archive CDX or capture failure | Scoring runs without history, and `history.status: "unavailable"` with a sentence saying so (23.9). |
| Unexpected exception in a handler | Logged to stderr with its stack, then a Friendly_Error `internal` ("Something went wrong while checking this. Try again; if it keeps happening, please open an issue."). The server keeps serving (15.7). |
| Invalid `APPARITION_CACHE_TTL_HOURS` | Falls back to 6 hours, with one stderr warning |
| Cache directory not writable | The cache switches to memory for the process, with one stderr warning |

## Testing Strategy

### Tools and conventions

- **vitest** runs the unit tests and **fast-check** (`^4.3.0`) the property tests. Property tests
  live in `*.props.test.ts` and run under `npm run test:props`.
- Each property test is configured with `{ numRuns: 100 }` or more. Its title names the property,
  and a tag comment sits above it, for example:
  `// Feature: census-mcp, Property 4: Layoff matching equals the exact-name model`.
- Each correctness property has exactly one property test.
- `packages/census/vitest.config.ts` and `apps/mcp/vitest.config.ts` (projects of the root
  config) use a setup file that makes the global `fetch` throw, as core does, so no test can reach
  the network (24.4).
- Fixtures are trimmed real responses. `packages/census/test/fixtures/raw/{provider}/` is copied
  from core's fixtures (airbnb, palantir, openai). Fixtures also include a 12-row
  `seeds.csv` with a quoted company, a duplicate and one row for each skip reason, a 30-notice
  `warn_notices.json` slice with `null` cities, and recorded CDX and capture HTML for one
  board of each provider under `test/fixtures/archive/` (23.3).

### Generators (shared `test/arbitraries.ts` per package)

- **`arbPosting(provider)`** builds core `Posting` values with these traits:
  - `firstPublishedAt` absent, in the future, or 0–2,000 days old, with exact bucket edges
    weighted in;
  - `isListed` true, false or absent;
  - locations drawn from Ontario markers, US state forms and free text;
  - descriptions built from evergreen phrases, vacancy phrases, HTML fragments and empty text;
  - shared `requisitionId`s and duplicated title and description pairs, so clone groups form.
- **`arbBoard`** builds boards of 0–40 postings with an `https:` source.
- **`arbCensusInput`** builds a seeds file, raw bodies in each provider's real field shape
  (following the fixtures), optional meta files and WARN JSON.
- **`arbNoticeSet`** builds notices whose employer names are derived from board company names
  through suffix changes (words from `WEIGHTS.companySuffixes` only), case and punctuation
  changes, plus unrelated names and near-misses that add `labs`, `lab`, `technology` or
  `technologies` (which must not match).
- **`arbUntrustedText`** builds strings with banned terms in mixed case, span delimiters,
  newlines and RTL marks.

### Unit and example tests (selected)

- **packages/census**
  - **`names.test.ts`**: the Requirement 3.6 examples ("Acme Corp, Inc." → `acme`, "ACME
    Technologies LLC" → `acme technologies`, "Acme Labs" → `acme labs`, "AT&T" → `att`,
    "Company" → `company`), non-string input, a name that is only suffixes, and agreement with
    `normalizeEmployer(name, WEIGHTS.companySuffixes)` imported read-only by relative path from
    `apps/web/lib/warn.ts` (as the contract test does with `census-schema.ts`) on a set of sample
    names, including the 3.6 examples and the seed-list `company` values (Requirement 3.7).
  - **`seeds.test.ts`**:
    - the fixture seeds give the expected boards and skips;
    - a bad header and a missing file are reported;
    - the quoted `"Volta Labs, Inc."` row parses;
    - `latestProbedAt` is the latest valid `probed_at`.
  - **`warn.test.ts`**:
    - the fixture slice converts correctly;
    - `city: null` becomes absent;
    - `meta.retrievedAt` is used as a fallback;
    - a missing file gives `warnAvailable: false`.
  - **`probes.test.ts`**:
    - calibration covers all 9 phrases;
    - a known Toronto posting is an Ontario_Posting;
    - "London" alone is not;
    - "Toronto, ON" with an existing-vacancy sentence counts as `withStatement`.
  - **`run.test.ts`** (with `memoryCensusFs` and a fake fetch):
    - the fixture run produces all four outputs;
    - boards are read in the sorted order, and each board's rows are appended before the next
      raw file is read (2.1, 11.9);
    - an existing raw file means no fetch (2.2);
    - meta files override seed values (2.4);
    - a malformed raw file is skipped (2.5);
    - a missing raw file is fetched, then written with its meta (2.6);
    - `--offline` records `missing-raw` and never builds a fetch stack (2.7);
    - each fetch failure kind is recorded (2.8);
    - zero dated postings exits 1 with targets untouched (6.6);
    - a forced validation failure leaves targets untouched (6.7);
    - temp files are written and renamed (6.8);
    - the hashes and `coreVersion` are present (12.1);
    - `WEIGHTS` deep-equals a snapshot taken before the run (5.8);
    - the stderr report lists the counts and paths (14.2).
  - **`fixture-summary.test.ts`**: runs the fixture pipeline, then imports the unchanged
    `parseCensusSummary` from `apps/web/lib/census-schema.ts` (by relative path, test only) and
    asserts a defined result with no dropped rows (6.9). It also checks:
    - the methodology contains "Applies to Ontario employers with 25+ employees.", the Ontario
      source URL, the WARN states, the corrections URL and the absent-company sentence (9.6,
      10.3, 12.2, 12.4, 13.3);
    - the license contains the CC BY 4.0 attribution line and the sources (12.3).
  - **`response-cache.test.ts`** (temp directory):
    - a TTL miss, and a hit within the TTL;
    - offline mode ignores the TTL;
    - the stored `retrievedAt` is recorded in the Retrieval_Log on a hit (15.9, 15.10, 15.11);
    - an unwritable directory falls back to memory;
    - the file format is read and written compatibly with the web app's cache files.
  - **`retrieval.test.ts`**: `withRetrievalTime` sets every time and does not mutate its input.
  - **`archive.test.ts`**:
    - the recorded CDX and HTML fixtures give the expected ids and titles (23.3);
    - a fake fetch sees exactly the expected CDX URLs, with 12 months and status 200 (23.1);
    - a CDX failure gives an empty history (23.9).
  - **`purity.test.ts`**: scans `src/pure/**` and the archive parsers for `node:fs`, `fetch(`,
    `Date.now`, `new Date()` with no arguments, `process.` and `Math.random` (24.2), following
    core's `purity-lint.test.ts`.
- **apps/mcp**
  - **`errors.test.ts`**: every `AdapterErrorKind` maps to its sentence, and an `OfflineMissError`
    cause maps to `offline-miss` (15.15).
  - **`tools.test.ts`** (Context with a fake fetch, a counting clock and fixture data):
    - `check_posting` reads the clock once (15.14);
    - an unlisted posting is reported as `notListed` (16.5);
    - a missing posting gives `posting-not-listed` (16.6);
    - `includeHistory` passes history to `score`, and an unavailable history is reported (16.9,
      23.9);
    - `company_report` resolves from seeds, then by token guesses with ≤ 3 per provider and ≤ 3
      boards, then gives `no-board-found` (17.3–17.6, 17.9);
    - `census_lookup` reports found, not found and unavailable (18.2–18.4);
    - the resource read reports both valid and invalid files (18.5, 18.6);
    - `layoff_notices` with no match states the coverage limits (19.5);
    - a handler that throws gives a Friendly_Error, and the next call succeeds (15.7).
  - **`stdio.test.ts`** (integration, 21.3):
    1. Build `dist/server.mjs` in `globalSetup`.
    2. Spawn the server with `StdioClientTransport`, `APPARITION_OFFLINE=1`, a temporary
       `APPARITION_CACHE_DIR` seeded from `test/fixtures/cache/`, and `APPARITION_DATA_DIR`
       pointing at `test/fixtures/data/`. The cache fixtures are recorded fixture responses
       stored under their URL hashes, each with a `retrievedAt`.
    3. List the tools and resources and check the names and schemas (15.1, 15.2).
    4. Call each of the four tools and read `census://summary`. The SDK client validates
       `structuredContent` against each output schema.
    5. Assert that every stdout frame is JSON-RPC (15.3).
    6. Assert that no network request was made. The child runs with
       `NODE_OPTIONS=--import ./test/no-network.mjs`, which replaces `globalThis.fetch` and
       `net.connect` with functions that throw and write to stderr. The test asserts that this
       stderr line never appears.
    7. Assert that an offline cache miss gives `offline-miss`.
  - **`config.test.ts`** (smoke):
    - `.kiro/settings/mcp.json` has `apparition` launching `node apps/mcp/dist/server.mjs`, with
      no `env` secrets (21.1);
    - `.env.example` lists the four variables (15.12).
- **Power** (`apps/mcp/test/power.test.ts`, smoke):
  - `plugin.json` has the required fields and keywords (22.1);
  - `mcp.json` launches `apparition-mcp` (22.2);
  - the steering and README contain the required instructions and the install command (22.3,
    22.4);
  - none of the Power files contains a Banned_Term outside the steering's fenced "words to avoid"
    block (22.5).
- **Repository**: `npm run typecheck` and `npm run lint` cover both new workspaces (24.1). A
  smoke test asserts that `.gitignore` lists `census/raw/` and `.cache/` (12.5) and that the root
  `package.json` has the `census` script (14.1). Requirement 24.5 (no change under
  `packages/core/` or `apps/web/`) is checked in review with `git diff --stat`. No test enforces
  it.

### Why some criteria have no property test

Wiring and side-effect criteria get example, integration or smoke tests instead of property
tests, because 100 iterations would find nothing that 1–3 examples miss. These are SDK
registration (15.1), stdout discipline (15.3), env defaults (15.8, 15.12), file writes and
renames (6.8), the fetch-on-missing flow (2.6), Power files (22.x) and docs (21.2). Network
behavior (backoff, rate limiting) is core's `createPoliteFetch`, already covered by core's tests,
so this feature tests only the layers it adds: the allowlist, the offline refusal, the Retrieval_Log
and the disk cache.
