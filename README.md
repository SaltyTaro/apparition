# Apparition

**Is this job posting a ghost?** Paste a job link and Apparition reads the posting's public
record: how long it has been open, whether it was quietly refreshed, how many copies share its
board, what its own text says, and public layoff notices. It turns that record into a score made
of **signals**, each with a source link and the time it was retrieved.

**Live app:** https://apparition.agreeablewave-13882ced.eastus.azurecontainerapps.io (no login)
· Built with [Kiro](https://kiro.dev) for Kiroween 2026 (Costume Contest)

> Evidence, not accusations. Apparition never calls a posting fake or an employer dishonest. It
> shows the record, links every fact to its source, and leaves the judgement to you.

## What it does

- **Check a posting** (`/check`): paste a Greenhouse, Lever or Ashby job link and get a 0–100
  score built from transparent signals:

  | Signal | What it adds |
  |---|---|
  | Posting age | Up to +40 |
  | Quiet refresh | +10 |
  | Copies of one opening on the board | +10 or +15 |
  | Talent-pool wording | +15 |
  | Missing Ontario existing-vacancy statement | +10 |
  | State layoff (WARN) notices | +10 |
  | Signs of life (fresh date, vacancy statement, pay range) | Lowers the score |

  Every signal shows its evidence, its source and a UTC retrieval time. The check page also
  drafts a polite recruiter email asking whether the role is an existing vacancy.
- **Haunted boards** (`/company/<provider>/<board>`): a company's whole board as ghost cards.
  Opacity, blur, drift and flicker come from each posting's score, so the haunting *is* the
  data.
  - Your cursor is a lantern: it lights cards and reveals their strongest evidence, and
    keyboard focus does the same.
  - "Show only the living" hides the ghosts.
- **The Ghost Census** (`/census`): the same engine run across 30,815 open postings on 487
  company job boards. 40.3% had been open more than 90 days and 13% more than a year. The data
  is in [`census/data/`](census/data) under CC BY 4.0.
- **Mask mode:** `?mask=1` on any page replaces company names with "Company A, B, C…" for
  demos.
- **Accessible by design:** every ghost has a text label and score ("Haunted · 61"), text keeps
  at least 4.5:1 contrast at every ghost intensity, and `prefers-reduced-motion` stops all drift
  and flicker.

Score bands: **Alive** 0–24 · **Restless** 25–49 · **Haunted** 50–74 · **Likely ghost** 75–100.
Coverage: most startups and tech companies that use Greenhouse, Lever or Ashby.

## How it's built

| Path | What it is |
|---|---|
| `packages/core` | Pure TypeScript scoring core: job-board adapters, date normalization, signals, scorer and verdict text. No I/O in the scoring code. |
| `apps/web` | Next.js (App Router, standalone) haunted UI, with four API routes (`/api/check`, `/api/company`, `/api/resolve`, `/api/census`). |
| `packages/census` | The Ghost Census pipeline (`npm run census`), deterministic for a given snapshot. |
| `apps/mcp` | An MCP server (stdio) with `check_posting`, `company_report`, `census_lookup` and `layoff_notices`, plus a `census://summary` resource. Registered for Kiro in `.kiro/settings/mcp.json`; see `apps/mcp/README.md`. |
| `powers/apparition` | A Kiro Power that installs the MCP server with steering for answering "is this job real?". Build and link the server first (see `powers/apparition/README.md`), then run `kiro-cli powers install ./powers/apparition`. |
| `.kiro/` | Everything Kiro used to build this: specs, steering, hooks, custom agents. |

**Built spec-first with Kiro.** Each feature is a Kiro spec in `.kiro/specs/`:
- `core-engine`
- `haunted-ui`
- `census-mcp`
- a bugfix spec, `verdict-specifics`

Each spec has EARS requirements, a design with numbered correctness properties, and tasks in
dependency waves. The correctness properties are [fast-check](https://fast-check.dev)
property-based tests (`*.props.test.ts`): all of them for `core-engine`, `haunted-ui` and
`verdict-specifics`, and 24 of 32 for `census-mcp`, whose archive-history reader is deferred. `docs/BUILD_LOG.md` is written by a Kiro hook as tasks
finish.

## Run it locally

Requires Node 24.

```bash
npm ci
npm test                 # unit and component tests
npm run test:props       # property-based tests
npm run typecheck && npm run lint
npm run build -w apps/web
npm run dev -w apps/web  # http://localhost:3000
```

- `APPARITION_FIXTURES=1` serves recorded job-board responses instead of the network (used by
  the Playwright smoke test: `npm run e2e -w apps/web`).
- `npm run census` rebuilds the census from cached board responses.

**Docker:** `docker build -t apparition-web . && docker run -p 3000:3000 apparition-web`

## Data sources

All public, with no authentication:
- the Greenhouse, Lever and Ashby job-board APIs;
- state WARN layoff notices;
- the statistics on the home page, each linked to its source.

Requests are polite (one per second per host, a named User-Agent, cached), and only those
hosts are allowed.

## License

Code: [MIT](LICENSE). Census data: CC BY 4.0 (see `census/data/DATA_LICENSE.md`).
