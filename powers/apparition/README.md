# Apparition Kiro Power

Ask your agent "is this job real?" and get an answer built from public records. Apparition reads
a company's own job board (Greenhouse, Lever or Ashby), the Ghost Census dataset and state layoff
notices, then gives a band and score with a source URL and UTC retrieval time for every fact.

The Power adds:

- the `apparition` MCP server (`apparition-mcp`, stdio) with the tools `check_posting`,
  `company_report`, `census_lookup` and `layoff_notices`, and the resource `census://summary`;
- steering that tells the agent to call those tools before answering, cite every source, use
  Apparition's wording and state what Apparition can and can't read.

## Build the MCP server

The Power launches the `apparition-mcp` command, so build it and put it on your `PATH` first.
From the repository root (Node 24):

```sh
npm install
npm run build --workspace apparition-mcp
npm link --workspace apparition-mcp
```

Check it with `command -v apparition-mcp`. If you'd rather not link, edit `mcp.json` to run
`node /absolute/path/to/apparition/apps/mcp/dist/server.mjs` instead.

## Install the Power

```sh
kiro-cli powers install ./powers/apparition
```

## Settings

Set these in the `env` block of `mcp.json` or in your shell. All are optional.

| Variable | Default | Meaning |
|---|---|---|
| `APPARITION_DATA_DIR` | `<repo>/census/data` | Where the Ghost Census dataset lives. |
| `APPARITION_CACHE_DIR` | `<repo>/.cache` | Where fetched job-board responses are cached. Shared with the web app. |
| `APPARITION_CACHE_TTL_HOURS` | `6` | How long a cached response is used before it is fetched again. |
| `APPARITION_OFFLINE` | unset | Set to `1` to answer only from the cache and make no network requests. |

The server fetches politely: at most one request per second per host, with an
`Apparition/0.1` User-Agent, and only from the supported job-board hosts.

## Example prompts

- "Is this job real? https://boards.greenhouse.io/acme/jobs/1234567"
- "How does Acme's job board look?"
- "Is Acme in the Ghost Census?"
- "Has Acme filed layoff notices?"

## Coverage

Apparition covers most startups and tech companies that use Greenhouse, Lever or Ashby, and can't
read other job boards yet. A company missing from the results may simply use a board Apparition
can't read.
