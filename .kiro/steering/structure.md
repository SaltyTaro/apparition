---
inclusion: always
---

# Repository structure

```
.kiro/
  specs/            feature specs (core-engine, haunted-ui, census-mcp) + bugfix spec (date-normalization)
  hooks/            v1 JSON hook definitions; their scripts live in scripts/hooks/
  steering/         these files
  agents/           skeptic, census-taker, ghostwriter
  settings/mcp.json MCP servers used while building
AGENTS.md           short pointer to the steering files
packages/core       ATS adapters → normalized Posting → signals → score + evidence (pure, PBT-tested)
  src/adapters/       greenhouse.ts, lever.ts, ashby.ts (I/O only via injected fetch)
  src/signals/        one file per signal (age, refreshed, clones, evergreen, reposted, ...)
  src/score.ts        combines signals, clamps 0–100, builds the evidence list
  test/               vitest unit tests, *.props.test.ts property tests
  test/fixtures/      trimmed real API responses
apps/web            Next.js haunted UI + /api/check /api/company /api/census
apps/mcp            apparition-mcp (stdio)
powers/apparition   plugin.json, mcp.json, steering/ (the installable Kiro Power)
census/             crawler, seed list, output dataset (CSV/JSON; CC BY 4.0)
  data/               committed dataset
  raw/                raw crawl output (gitignored)
content/            user-facing copy (if extracted from components)
scripts/hooks/      Node-only hook scripts (*.mjs) and their test
docs/               PLAN, BUILD_LOG (written by a hook), SUBMISSION, DEMO_SCRIPT, KIRO_WRITEUP, briefs/
.cache/             HTTP response cache (gitignored)
```

## Where new things go

- A new job-board provider → `packages/core/src/adapters/<provider>.ts`, plus fixtures in
  `packages/core/test/fixtures/<provider>/` and an entry in `.kiro/steering/ats-adapters.md`.
- A new signal → `packages/core/src/signals/<name>.ts`, registered in `score.ts`, with a unit
  test and, if it has an invariant, a property in the spec's `design.md`.
- Anything that touches the network or disk → an adapter or the census crawler, never the
  scoring code.
- UI pages and components → `apps/web/app/**` and `apps/web/components/**`. Shared design
  tokens → `apps/web/styles/`.
- User-facing copy longer than a label → `content/` (checked by the voice-guard hook).
- MCP tools → `apps/mcp/src/tools/<tool>.ts`, thin wrappers over `packages/core`.
- Crawler code and seed lists → `census/`. Output dataset → `census/data/`.
- Docs and write-ups → `docs/`. Never put secrets anywhere in the repo.
- `.kiro/` is always committed. Never gitignore it or anything under it.
