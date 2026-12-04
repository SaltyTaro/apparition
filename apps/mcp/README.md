# apparition-mcp

An MCP server for Apparition. It checks a job posting for ghost-job signals, summarizes a
company's job board, looks up the Ghost Census, and lists state WARN layoff notices. Every fact
in a result comes with a source URL and its retrieval time (UTC).

The server speaks MCP over **stdio**. Protocol messages go to standard output. Every log line
goes to standard error.

## Build and launch

Run these from the repository root:

```sh
npm install
npm run build --workspace apparition-mcp   # writes apps/mcp/dist/server.mjs
node apps/mcp/dist/server.mjs              # or: npm start --workspace apparition-mcp
```

The server waits for an MCP client on stdin. It is not meant to be used by hand.

### Register with Kiro

The workspace already registers the server in `.kiro/settings/mcp.json`:

```json
{
  "mcpServers": {
    "apparition": {
      "command": "node",
      "args": ["apps/mcp/dist/server.mjs"]
    }
  }
}
```

Other MCP clients take the same command and arguments. The file holds no secrets. The server
needs no API keys.

## Environment variables

All four are optional. Relative paths are resolved against the repository root. Blank values
count as unset. The names are also listed in `.env.example`.

| variable | default | meaning |
|---|---|---|
| `APPARITION_DATA_DIR` | `census/data/` | Directory with the Ghost Census files (`seeds.csv`, `companies.json`, `census-summary.json`, `warn_notices.json`). |
| `APPARITION_CACHE_DIR` | `.cache/` | Response cache directory. Every job-board response is stored here, keyed by URL. |
| `APPARITION_CACHE_TTL_HOURS` | `6` | A cache entry older than this many hours counts as a miss and is fetched again. A value that is not a positive number falls back to 6, with one warning on stderr. |
| `APPARITION_OFFLINE` | unset | Set to exactly `1` for offline mode: every request is answered from the cache whatever its age, and no network request is made. A board with no cache entry returns a friendly "not available offline" error. |

## Tools

Each tool declares an input schema and an output schema. A successful call returns a short text
summary plus `structuredContent` matching the output schema. A bad call returns a friendly error,
`{ "error": { "kind", "message", "expected"? } }`, where `expected` spells out the accepted
arguments. Invalid arguments never cause a network request.

### `check_posting`

Scores one posting from 0 to 100 and lists the signals behind the score, each with its evidence.

Arguments: `url` (string, 1 to 2,048 characters, a Greenhouse, Lever or Ashby posting link) and
optional `includeHistory` (boolean, also reads the posting's Internet Archive history).

```json
{ "name": "check_posting", "arguments": { "url": "https://boards.greenhouse.io/acme/jobs/123", "includeHistory": true } }
```

The result has the posting, the verdict (`score`, `band`, `bandLabel`, nonzero `signals` with
evidence), a plain-language description with citations, the board's source URL and
`retrievedAt`, matching layoff notices, the history status, and the coverage statement. Bands
are Alive (0–24), Restless (25–49), Haunted (50–74) and Likely ghost (75+). They describe the
evidence, not the people behind the posting.

A link from another job board returns "We can't read this board yet" instead of a score. A
Greenhouse `gh_jid` link on a company's own site returns a request for the
`boards.greenhouse.io` or `job-boards.greenhouse.io` link.

### `company_report`

Summarizes one company's board: posting count, median age, share open over 90 and 365 days,
band counts, clone groups, layoff notices and the ten highest-scoring postings with their
signals. Give exactly one form:

```json
{ "name": "company_report", "arguments": { "company": "Acme" } }
```

```json
{ "name": "company_report", "arguments": { "provider": "lever", "board": "acme" } }
```

`provider` is `greenhouse`, `lever` or `ashby`. `board` is the token from the job-board link
(letters, digits, `.`, `_`, `-`, up to 100 characters). `company` is 1 to 200 characters after
trimming. A company name is resolved through the census seed list first, then by guessing the
board token. `resolution` in the result says which one was used.

### `census_lookup`

Finds a company's rows in the latest Ghost Census, with each row's board source URL and
retrieval time.

```json
{ "name": "census_lookup", "arguments": { "company": "Acme" } }
```

When there is no match, `found` is `false` and `explanation` says so. That only means the
company was not in this census. It says nothing about the company's postings.

### `layoff_notices`

Lists state WARN layoff notices that match a company name, newest first (at most 50), each with
its source URL and retrieval time. `inWindow` marks notices from the last 180 days.

```json
{ "name": "layoff_notices", "arguments": { "company": "Acme" } }
```

A name that is too short or too common to attribute (fewer than 4 letters or digits, or a word
such as "labs" or "software" on its own) returns `matchable: false` with
`reason: "name-not-matchable"` rather than a list of unrelated notices.

## Resource: `census://summary`

The Ghost Census summary (`census-summary.json` from `APPARITION_DATA_DIR`), returned exactly as stored, as `application/json`.

```json
{ "method": "resources/read", "params": { "uri": "census://summary" } }
```

If the census data is missing or unreadable, the read fails with an MCP error that says so.

## How company names are matched

Company names are compared after the same normalization the web app uses: accents and
punctuation removed, lower-cased, and trailing legal suffixes such as Inc, LLC, Ltd or Corp
removed (the list is `WEIGHTS.companySuffixes` from `@apparition/core`). The last word is never
removed. Words such as Labs and Technologies are kept, so "Acme Labs" and "Acme" are different
names, while "Acme Corp, Inc." matches "Acme". A name match is a lead to check, not proof that a
notice and a posting belong to the same employer.

## Coverage limits

Apparition reads only Greenhouse, Lever and Ashby job boards. Every result that describes
postings carries the coverage statement from `WEIGHTS.coverageStatement`:

> Apparition covers most startups and tech companies that use Greenhouse, Lever or Ashby, and
> can't read other job boards yet.

A company that is missing from a result may simply use a board Apparition can't read. That is
not evidence about its postings either way. Layoff notices cover only the states in the census
WARN data.

## Polite fetching

- Requests go only to the Greenhouse, Lever and Ashby public API hosts and, for posting history,
  to `web.archive.org`. Only public, unauthenticated endpoints are used.
- One rate limiter per process allows at most 1 request per second per host.
- Every request sends `User-Agent: Apparition/0.1 (+https://github.com/SaltyTaro/apparition)`.
- Responses are cached under `APPARITION_CACHE_DIR` and the cache is read first. A cached
  answer reports `retrievedAt` as the time the response was first received.
- On 429 and 5xx responses the server backs off and returns a friendly "the job board is busy,
  try again in a few minutes" error. It does not retry in a loop.

## Development

```sh
npm test --workspace apparition-mcp
npm run test:props --workspace apparition-mcp
npm run typecheck --workspace apparition-mcp
```
