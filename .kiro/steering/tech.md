---
inclusion: always
---

# Tech stack and conventions

## Language and runtime

- **TypeScript, `strict: true`** everywhere. No `any` without a comment saying why.
- **Node 24.** ES modules.
- **npm workspaces** at the repo root (`packages/*`, `apps/*`). No pnpm or yarn.

## Packages

- **`packages/core`**: ATS adapters → normalized `Posting` → signals → score + evidence.
  - Scoring, signals and normalization are **pure functions with no I/O** (no `fetch`, no `fs`,
    no `Date.now()` inside them; pass "now" in as an argument).
  - **Adapters do I/O only through an injected `fetch`** (a parameter of type
    `typeof fetch`), so tests run against recorded fixtures without the network.
  - All dates are normalized to **UTC epoch milliseconds**. A missing field is `undefined`
    ("unknown"), never `0`.
- **`apps/web`**: Next.js **App Router**, `output: "standalone"`. API routes under
  `app/api/check`, `app/api/company`, `app/api/census`.
- **`apps/mcp`**: `apparition-mcp`, built on `@modelcontextprotocol/sdk` with the **stdio**
  transport. Tools: `check_posting`, `company_report`, `census_lookup`, `layoff_notices`.

## Testing

- **vitest** for unit tests, **fast-check** for property-based tests.
- Property tests live in files named `*.props.test.ts` and map 1:1 to the numbered correctness
  properties in the spec's `design.md`. Each test names its property in its title.
- Fixtures are trimmed real API responses in `packages/core/test/fixtures/`.

## Commands (run from the repo root)

| command | does |
|---|---|
| `npm test` | all unit tests |
| `npm run test:props` | the fast-check property tests only |
| `npm run typecheck` | `tsc --noEmit` across workspaces |
| `npm run lint` | eslint |

## Polite crawling

- At most **1 request per second per host**, enforced in code (a per-host limiter), not by hope.
- Send `User-Agent: Apparition/0.1 (+https://github.com/SaltyTaro/apparition)`.
- Cache every response under **`.cache/`** (gitignored), keyed by URL, and read the cache first.
- Back off on 429 and 5xx responses. Never retry in a tight loop.
- Only public, unauthenticated endpoints. No LinkedIn or Indeed.

## Security

- **No secrets in code**, fixtures, logs or commits. Read them from environment variables
  (`.env` is gitignored; document names in `.env.example`).
- Validate user-supplied URLs at the API boundary: allow only the supported job-board hosts,
  so the server can't be used to fetch arbitrary URLs.
- Optional AI text (Azure OpenAI) runs server-side, rate-limited, and never changes the score.
