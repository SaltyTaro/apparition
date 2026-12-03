# Brief 02: spec `haunted-ui` (spec mode, design-first)

Create a feature spec named **`haunted-ui`** for `apps/web`: a Next.js (App Router, TypeScript)
site that uses `packages/core`. This is a **Costume Contest** entry, so the interface is judged
first. Its brief: *"a haunting, polished, unforgettable UI, where the spooky design improves how the
app works"*. Follow `haunted-design.md`, `product.md` (the voice rule) and `demo-script.md`.

## The core idea the design must carry

**Ghostliness is data.** Every posting card's opacity, blur, drift and flicker are driven by its
evidence score, so you can scan a company's board and *see* which postings are ghosts before reading
a word. The cursor (and keyboard focus) is a **lantern**: the board is dim, the lantern lights cards
near it, and lit cards show a one-line "whisper" of their strongest evidence. A **"Show only the
living"** switch hides postings in the haunted and likely-ghost bands. A ghost effect must never make
text unreadable: text keeps at least 4.5:1 contrast and the effect lives in the card's art layer. Every
state also has a text label and the numeric score, and `prefers-reduced-motion` stops all drift and flicker.

## Pages

1. **`/`: home.**
   - The question "Is this job posting a ghost?", and one input that accepts a posting URL (Greenhouse, Lever or Ashby) or a company name.
   - Example chips.
   - The Ghost Census headline numbers, read from `/api/census`, with a link.
   - A short "what a ghost job is" panel with sourced statistics. The numbers come from `content/stats.json`, each with its source URL.
   - A night-scene hero using `public/art/hero.webp`, a placeholder for now.
2. **`/check?url=…`: the séance (a single posting's verdict).**
   - The posting rendered as a ghost card at its intensity.
   - The band label and score.
   - **The evidence:** one row per signal, showing points, plain text, the quote if any, the source link and the time it was retrieved.
   - **A timeline:** first published, refreshed, archive sightings, now.
   - **What you can do:**
     - "apply with eyes open"
     - a copyable email asking the recruiter whether this is an existing vacancy, citing Ontario's rule where relevant
     - "watch this posting", which explains the Ghost Watch Crew app
   - **"Employer? Show this role is real"**: a mailto link in this version.
3. **`/company/[provider]/[board]`: the haunting (the whole board).**
   - Header stats: open postings, median age, % open over 90 days and over 365 days, clone groups, and a layoff-notice line if present.
   - A grid of ghost cards, with sort (score or age), search, the living-only switch, and pagination at 60 per page.
   - Clicking a card opens `/check`.
4. **`/census`: the Ghost Census 2026.**
   - Headline numbers.
   - An age histogram.
   - A breakdown by provider.
   - The most common evergreen phrases.
   - Ontario disclosure coverage.
   - A sortable company table.
   - The methodology, the caveats, and the dataset download (CSV, CC BY 4.0). Read it from `census/data/*.json`; if the data is absent, show a graceful empty state.
5. **`/about`:**
   - The signals and their weights, generated from the core config so they can never drift from the code.
   - The data sources, the voice rule, the limitations ("only Greenhouse, Lever and Ashby boards"), and how employers can reply.

## API routes (server-side, cached)

- `GET /api/check?url=` returns the `Verdict` plus the posting.
- `GET /api/company?provider=&board=` returns the board report.
- `GET /api/resolve?q=` takes a company name and returns the boards found across the providers.
- `GET /api/census` returns the census summary.
- Every route sends `Cache-Control: s-maxage=3600, stale-while-revalidate=86400` and has an in-memory LRU cache. Return friendly errors for unknown URLs and missing boards.

## Cross-cutting requirements

- **`?mask=1`** replaces company names and board tokens in every view with "Company A/B/…", the same letter for the same company, for the demo video.
- **Accessibility:** WCAG 2.2 AA, a keyboard lantern, visible focus, landmarks, an `aria-live` region announcing the verdict, and reduced motion.
- **Performance:** on a 900-posting board, scrolling and the lantern stay smooth (CSS transforms only, and only the visible page animates).
- **Fonts:** next/font with Fraunces, Inter and JetBrains Mono. No external trackers.
- **Tests:**
  - Component tests for the ghost-intensity mapping. It must be a property: a higher score never gives a less ghostly style.
  - The masking property: masked output never contains a real company name.
  - A Playwright smoke test of home → check → company.

## Correctness properties (fast-check)

1. **Intensity monotonicity:** `ghostStyle(score)` opacity is non-increasing and blur is non-decreasing in the score.
2. **Masking:** for any board, the masked render contains no `companyName` or board token, and the mapping stays consistent across a render.
3. **Labels:** every rendered card has a text label that matches the score's band.
