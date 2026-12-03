# Brief 01: spec `core-engine` (create it in spec mode, requirements-first)

Create a feature spec named **`core-engine`** for `packages/core`, the pure TypeScript library that
turns a job posting into a ghost-likelihood verdict with evidence. Follow the steering (product.md
voice rule, tech.md, ats-adapters.md, legal-signals.md). The requirements use EARS. `design.md` must have a
**Correctness Properties** section; every property becomes a fast-check property test task. Tasks run in
waves, with a dependency graph.

## Scope

1. **Workspace setup:** root `package.json` with npm workspaces (`packages/*`, `apps/*`), TypeScript strict,
   vitest, fast-check, eslint. Scripts: `test`, `test:props` (property tests only, e.g. `*.prop.test.ts`),
   `typecheck`, `lint`.
2. **Types:**
   - `Provider` = `greenhouse | lever | ashby`.
   - `PostingRef` = `{provider, board, id}`.
   - Normalized `Posting` = `{provider, board, id, requisitionId?, title, locations: string[], url, firstPublishedAt: number|null, updatedAt: number|null, descriptionText, payRange: {min,max,currency}|null, isListed: boolean|null, sourceUrl, retrievedAt}`. Times are UTC epoch ms.
   - `Board` = `{provider, board, companyName|null, postings, sourceUrl, retrievedAt}`.
3. **`parsePostingUrl(url)`** handles:
   - Greenhouse: `boards.greenhouse.io/{t}/jobs/{id}`, `job-boards.greenhouse.io/{t}/jobs/{id}`, and any URL with `gh_jid={id}` (board unknown → `board: null`).
   - Lever: `jobs.lever.co/{c}/{uuid}` with an optional `/apply` suffix.
   - Ashby: `jobs.ashbyhq.com/{org}/{uuid}` with an optional `/application` suffix.
   - Anything else returns `null`. It must never throw.
4. **Adapters** (I/O only through an injected `fetch`):
   - `fetchBoard(provider, board, deps)` returns a `Board`.
   - Raw-to-`Posting` normalizers are **pure** and tested against recorded fixtures. Record trimmed real
     responses into `packages/core/test/fixtures/`. You may curl these read-only endpoints:
     - `https://boards-api.greenhouse.io/v1/boards/airbnb/jobs?content=true`
     - `https://api.lever.co/v0/postings/palantir?mode=json`
     - `https://api.ashbyhq.com/posting-api/job-board/openai?includeCompensation=true`
     Trim each to about 15 postings. Keep a few old ones and a few duplicated requisitions.
   - `candidateBoardTokens(companyName)` returns slug variants, for probing a company name across providers.
5. **Signals:** pure functions of `(posting, boardContext, external, now)`. Each returns
   `{id, label, points, evidence: EvidenceItem[]}`, where `EvidenceItem` = `{text, sourceUrl, retrievedAt, quote?}`.
   The first-draft weights live in one exported, documented config object:

   | id | rule | points |
   |---|---|---|
   | `age` | days since `firstPublishedAt`: 0 if under 30, rising linearly to 35 at 180, then to 40 at 365 or more | 0 to 40 |
   | `refreshed` | `updatedAt` within 7 days of `now` and `firstPublishedAt` more than 60 days ago | +10 |
   | `clones` | 3 or more postings on the board share the `requisitionId`, or the same title and identical description | +10 (+15 at 10 or more) |
   | `evergreen` | the description mentions talent community, pipeline, future opportunities, general application, always accepting, or no current opening | +15 |
   | `ontario` | the location is in Ontario (see legal-signals.md) and there is no existing-vacancy statement | +10 |
   | `reposted` | from `external.history` (Wayback summary; may be absent): the same title under 2 or more ids, or continuously listed for 6+ months | +15 |
   | `layoffs` | from `external.layoffs` (WARN notices; may be absent): a notice within 180 days | +10 |
   | `alive` (negative) | first published under 14 days ago (−10), an explicit existing-vacancy statement (−10), a pay range present (−5) | −25 to 0 |

   Unknown inputs (null dates, missing external data) add 0 points and produce no evidence. Never guess.
6. **`score(posting, board, external, now)`** returns a `Verdict`:
   - `score`: the sum, clamped to 0–100.
   - `band`: alive (0–24), restless (25–49), haunted (50–74), likely-ghost (75+).
   - `signals`, `computedAt`.
7. **`boardReport(board, external, now)`** returns per-board stats: number of postings, median age in days,
   % over 90 days, % over 365 days, clone groups, the distribution of bands, and every verdict.
8. **`describeVerdict(verdict)`** returns plain-English text in the voice rule. It never contains
   fake/scam/fraud/liar/lying.

## Correctness properties (each one becomes a fast-check `*.prop.test.ts`)

1. **Determinism:** the same inputs always give the same score and the same evidence order.
2. **Age monotonicity:** all else equal, an earlier `firstPublishedAt` never lowers the score.
3. **Accounting:** the signal points add up to the score before clamping. Every signal with nonzero points has at least one evidence item with an `https` `sourceUrl` and a `retrievedAt`.
4. **Bounds:** 0 ≤ score ≤ 100 for every input, including adversarial ones (empty strings, nulls, future dates, huge boards).
5. **Date normalization:** a Greenhouse offset ISO string, a Lever epoch ms and an Ashby Z ISO string for the same instant all normalize to the same epoch ms, for any timezone offset.
6. **Signs of life never hurt:** adding a pay range or a vacancy statement never raises the score.
7. **Voice:** `describeVerdict` never outputs a banned word, for any verdict.
8. **Clone grouping:** grouping by requisition gives the same result in any order of postings, and applying it twice changes nothing.
9. **URL parsing:** `parsePostingUrl` never throws on arbitrary strings. For generated valid posting URLs it round-trips `{provider, board, id}`.

## Out of scope for this spec

UI, MCP, the census crawler, Wayback and WARN fetching (only their *input types* are defined here),
and any network access in tests.
