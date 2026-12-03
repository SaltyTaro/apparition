# Brief 00: project foundation (steering, hooks, agents)

Read `docs/PLAN.md` first. It is the product plan for **Apparition**, a Kiroween 2026 entry in the
Costume Contest category. Apparition shows whether a job posting is likely a *ghost job* (a posting
the company does not really intend to fill), using evidence from public records, with a source
link for every fact.

This brief sets up only the Kiro foundation. **Write no application code yet** (no packages/, no
apps/). Use Kiro's current file formats, and check them against your own documentation if unsure.

## 1. Steering (`.kiro/steering/`), using all four inclusion modes

| file | inclusion | content |
|---|---|---|
| `product.md` | always | Mission, audience (job seekers, mostly students, new grads and career switchers; also journalists, regulators and employers who want to show their roles are real), and the **voice rule: "evidence, not accusations"**. Never call a posting or employer fake, a scam, fraudulent or lying. Say "signals", "evidence", "likely ghost", "open for N days". Every claim about a posting or employer must cite its source (URL plus retrieval time). Tone: spooky but kind. Never mock job seekers or laid-off workers. Coverage honesty: only Greenhouse, Lever and Ashby boards. |
| `tech.md` | always | TypeScript strict, Node 24, npm workspaces. `packages/core`: pure scoring with no I/O; adapters do I/O only through an injected `fetch`. vitest + fast-check for tests. `apps/web`: Next.js App Router. `apps/mcp`: `@modelcontextprotocol/sdk`, stdio. Commands: `npm test`, `npm run test:props`, `npm run typecheck`, `npm run lint`. Polite crawling: at most 1 request per second per host, with User-Agent `Apparition/0.1 (+https://github.com/SaltyTaro/apparition)`; cache responses under `.cache/`. No secrets in code. |
| `structure.md` | always | The repo layout from PLAN.md §3, and where new things go. |
| `ats-adapters.md` | fileMatch: `packages/core/src/adapters/**`, `census/**`, `packages/core/test/fixtures/**` | The field contract for each provider, below. |
| `legal-signals.md` | auto (`name: legal-signals`, with a description about job-posting transparency laws) | The laws, below. |
| `haunted-design.md` | fileMatch: `apps/web/**` | The design system, below. |
| `demo-script.md` | manual | The video beats from PLAN.md §6, so UI work favours the demo path. |

Add a root `AGENTS.md`: a 10-line summary pointing to the steering files.

**Job-board API contracts** (verified against the live APIs on 3 Dec 2026):
- Greenhouse: `GET https://boards-api.greenhouse.io/v1/boards/{token}/jobs?content=true` returns
  `{jobs:[{id, internal_job_id, requisition_id, title, first_published, updated_at, location:{name}, absolute_url, content, company_name}], meta:{total}}`.
  - Dates are ISO strings with an offset, e.g. `2026-11-10T04:49:33-05:00`.
  - `first_published` is the age. A recent `updated_at` on an old posting is "refresh" evidence.
  - Postings that share an `internal_job_id` are the same requisition posted several times.
  - The posting link may be `boards.greenhouse.io/{t}/jobs/{id}`, `job-boards.greenhouse.io/{t}/jobs/{id}`, or a company site with `?gh_jid={id}`.
- Lever: `GET https://api.lever.co/v0/postings/{company}?mode=json` (EU: `api.eu.lever.co`) returns
  `[{id (uuid), text (title), createdAt (epoch ms), categories:{location, team, commitment, allLocations}, descriptionPlain, lists, additionalPlain, hostedUrl, salaryRange?}]`.
  - The posting link is `jobs.lever.co/{company}/{id}`.
- Ashby: `GET https://api.ashbyhq.com/posting-api/job-board/{org}?includeCompensation=true` returns
  `{jobs:[{id, title, publishedAt (ISO, Z), location, secondaryLocations?, isListed, descriptionPlain?, jobUrl, compensation?}]}`.
  - The posting link is `jobs.ashbyhq.com/{org}/{id}`.
- Normalize every date to UTC epoch milliseconds. A missing field is "unknown", never zero.
- Keep trimmed real responses as fixtures in `packages/core/test/fixtures/`.

**The laws** (`legal-signals.md`):
- **Ontario ESA, in force 1 Jan 2026.** It covers employers with 25 or more employees and publicly advertised postings.
  - The posting must say whether it is for an existing vacancy.
  - It must disclose AI use in screening or selection.
  - It must include expected pay or a pay range.
  - It may not require Canadian experience.
  - Interviewed applicants must be told whether a decision was made within 45 days of their last interview.
  - Source: https://www.ontario.ca/document/your-guide-employment-standards-act-0/requirements-related-publicly-advertised-job
- Apply the Ontario signal only when the posting's location is in Ontario: Toronto, Ottawa, Mississauga, Waterloo, Kitchener, Hamilton, London ON, Markham, Vaughan, Brampton, "ON, Canada" or "Ontario". Word it as a "missing disclosure required since 1 Jan 2026", never as "illegal".
- Pending, for context only, with **no signal** attached:
  - New Jersey S2136: existing-vacancy statement; remove filled postings within 2 weeks.
  - California AB 1251: existing-vacancy statement.
  - US federal: no law. See CRS report IF12977 (https://www.everycrsreport.com/reports/IF12977.html).

**Design system** (`haunted-design.md`):
- **The spookiness carries information.** A posting's "ghostliness" (opacity, blur, drift, flicker) scales with its evidence score.
- The cursor is a lantern that lights up the evidence; keyboard focus acts as the lantern too.
- A "show only the living" filter hides the ghosts.
- **Every visual state also has a text label and the score.** Text contrast is at least 4.5:1 even on ghost cards: the effect applies to the card's background art, never to the readability of its text.
- `prefers-reduced-motion` turns off drift and flicker.
- Palette: night ink `#0b0d12`, candle amber `#f4b860`, ectoplasm `#d7ffe9`, muted slate for text on dark. No gore.
- Type: a display serif (Fraunces), body Inter, evidence in JetBrains Mono.
- Add a `?mask=1` mode that replaces company names with "Company A/B/…", for the demo video (third-party trademarks aren't allowed in it).

## 2. Hooks (`.kiro/hooks/*.json`, current v1 JSON format), with scripts in `scripts/hooks/*.mjs`

The scripts use Node only, with no dependencies. Each one reads the hook's JSON from stdin and must **exit 0 gracefully when the
thing it checks does not exist yet**, since there is no app code yet.

1. **voice-guard** (`PreToolUse`, matching write tools): if the content being written to `apps/web/**`
   or `content/**` contains user-facing text matching `fake|scam|fraud|liar|lying` (case-insensitive,
   whole word), **exit 2** with a message quoting the voice rule. Exempt tests, `.kiro/**`, `docs/**`
   and the guard script itself.
2. **props-on-change** (`PostToolUse`, matching write tools): when the written file is under
   `packages/core/src/`, run `npm run -s test:props --workspace packages/core` (timeout 120 s, only if
   that script exists) and print a short pass/fail summary.
3. **allow-readonly-fetch** (`PermissionRequest`, matching shell): auto-allow a `curl` GET (no `-X`
   other than GET, no `-d/--data`, no upload flags) whose host is one of `boards-api.greenhouse.io`,
   `api.lever.co`, `api.eu.lever.co`, `api.ashbyhq.com` or `web.archive.org`. Otherwise defer (print nothing).
4. **build-log** (`PostTaskExec`): append one line to `docs/BUILD_LOG.md`, holding the UTC time, spec name,
   task name and success. Create the file with a header if it is missing.
5. **countdown** (`SessionStart`): print the time left until the deadline `2026-12-04T22:00:00Z`.
6. **stop-check** (`Stop`): if a root `package.json` with a `typecheck` script exists, run it
   (timeout 120 s) and print the result.

Write a small test, `scripts/hooks/hooks.test.mjs` (run with `node --test`), that feeds each script
sample stdin JSON. It must prove the voice guard blocks "this posting is fake" in
`apps/web/x.tsx` and allows it in `docs/x.md`, and that allow-readonly-fetch allows
`curl -s https://api.lever.co/v0/postings/x?mode=json` and defers on `curl -X POST ...`. Run it.

## 3. Custom agents (`.kiro/agents/`)

- `skeptic`: a **read-only** reviewer (read and search tools only). It checks that every user-facing claim
  about a posting or employer traces to an evidence item with a source URL, and that the voice rule holds.
  Its output is a list of findings (file, line, claim, missing evidence). It loads the steering through `resources`.
- `census-taker`: shell, read and write tools. It runs the Ghost Census crawler politely (per tech.md)
  and summarizes the results.
- `ghostwriter`: interface text and docs in the Apparition voice. Use the markdown agent format,
  with the config in front matter and the prompt as the body.

Validate the agents with the kiro-cli agent tooling if available. When done, print a short list of the
files you created.
