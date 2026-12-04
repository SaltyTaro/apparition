# Brief 05: haunted-polish (Kiro default mode, after a screenshot review)

The `haunted-ui` spec is complete and every test passes. A screenshot review of the live pages
(desktop 1440 wide and mobile 390 wide) found the issues below. Fix them in `apps/web` (and
`content/ui/` where noted). Keep every rule in `haunted-design.md`: ghost effects only on the
art layer, text contrast ≥ 4.5:1, every state labelled with its band and score, reduced motion
stops drift and flicker. Update the tests and properties that the changes touch, and keep all
11 web properties passing.

## A. The check page hero (the demo's key moment)

1. **The spectre is hidden behind the plate on wide screens.** At ≥ 52rem the hero card is a
   two-column grid, but the spectre renders at the column boundary, mostly under the solid
   plate, and the left art window is an empty dark blur. The spectre must float centred in the
   left column, fully visible, at a size that fills the window (it looks right on mobile).
2. **Give the art window a scene.** Use the night-office art (`public/art/hero.webp`) as the art
   layer's backdrop (cover, darkened, slightly desaturated) so the spectre hovers in a moonlit
   room. The backdrop belongs to the art layer, so it fades and blurs with the score like the
   spectre. Keep the plate solid. On mobile keep the current arch layout, with the same backdrop.
3. **The coverage statement appears three times on one screen.** `describeVerdict` prose
   already ends with it. Remove the separate `.check-coverage` line under the verdict buttons;
   the prose and the footer are enough.
4. **Evidence list: lead with what was found.** Rows for signals with non-zero points come first
   (in Signal_Order), as now. Then group all zero-point, no-evidence signals in one compact row:
   "No evidence found for these signals: Recently refreshed · Copies on the board · …". A
   zero-point signal that does have evidence (for example a capped rule) keeps its own row.

## B. Citations (`SourceLink`), everywhere

5. Citations wrap badly: the visible text is the full URL, and the time often lands on its own
   line after an orphaned comma (", retrieved 2026-12-04 17:31 UTC").
   - Visible link text: the host only, without `www.` (for example `api.lever.co`, `ontario.ca`).
     The full URL stays in `href` and in a `title` attribute.
   - Then a middle dot and the time: `api.lever.co · 4 Dec 2026, 17:31 UTC`, with the time in
     `<time dateTime="<ISO>">`. The time and the dot never wrap apart (`white-space: nowrap` on
     the pair); no leading comma anywhere.
   - Masking still applies to visible text.
   - Update `formatUtc`, its tests and Property 10 if the display format changes (it must still
     read as UTC).

## C. Company page

6. **Show the company's name, not its board token.** The page title reads "palantir" because
   Lever and Ashby feeds have no company name. Use, in order: the board's `companyName`, then the
   name for that `provider` + board in the census (`census/data/companies.json` if it exists,
   else the `company` column of `census/data/seeds.csv`), then the token. Load it in `server/`
   (no I/O in `lib/`), and add the display name to the mask entity so mask mode hides it.
7. **Header stats are cramped and repeat the same long citation five times.** Show them as a
   compact grid of tiles (big number, short label; auto-fit, two columns on mobile). Each tile
   keeps a short citation in the new `SourceLink` format (Property 10 still holds). They must fit
   above the fold on desktop and take at most one screen on mobile.
8. **Grid cards leave a tall empty area under the plate** (reserved for the whisper). Don't
   reserve the whisper's height when it's hidden: reveal it by expanding the plate (still with
   `clip-path`, never text opacity), or overlay it at the bottom of the art window. Rows of
   cards must stay aligned.

## D. Home page

9. **The "What a ghost job is" column ends halfway down** while the six stats run on. Put the
   explainer at full width (about 65ch), then the stats as a grid of cards: three columns on wide
   screens, two on tablets, one on mobile.
10. **Example chips:** read them from a new `content/examples.json`
    (`[{ "url": "...", "label": "Palantir" }]`, validated in `lib/`, loaded in `server/`).
    In fixture mode (`APPARITION_FIXTURES=1`) keep using the fixture postings so e2e stays
    offline. Labels use the company name ("Palantir posting"). In mask mode, register the example
    boards first so the chips read "Company A / B / C posting" in order. Start the file with
    these three long-lived postings (the operator may change them later):
    - `https://jobs.lever.co/palantir/5168e8fd-fec1-4fea-b7a1-81bdaea65850` (Palantir)
    - `https://job-boards.greenhouse.io/datadog/jobs/1497543` (Datadog)
    - `https://jobs.ashbyhq.com/linear/d3bc1ced-3ce4-4086-a050-555055dbb1ff` (Linear)
11. **The footer lists "the Internet Archive" as a source.** We don't read it yet. Remove it from
    the footer's source list.

## E. Copy

12. The recruiter email's Ontario paragraph says the ESA "asks" employers to state whether a
    posting is for an existing vacancy. The law requires it: say "requires", still describing
    the missing statement and never judging the employer (`legal-signals.md`).
13. Move the hint sentences written into `components/CheckError.tsx` into `lib/messages.ts`
    (short ones) or `content/ui/` (long ones).

## F. Masking (Property 2)

14. The masking task added a precondition to Property 2 in `design.md` ("different boards have
    different names") instead of fixing the masker. Real data breaks that precondition (`aleph` is
    on both Ashby and Lever). Fix the masker: entities that share any real name (compared
    case-insensitively) merge into one label, so a real name always maps to exactly one label.
    Remove the precondition and keep the property strong: no real name in visible text, one real
    name → one label, and entities that share no name get different labels.

## G. Metadata

15. Set `metadataBase` from a `SITE_URL` environment variable (default
    `http://localhost:3000`), add `SITE_URL` to `.env.example`, and give the pages an Open Graph
    image (1200×630) made from the hero art with the headline "Is this job posting a ghost?".

## Checks before finishing

Run `npm test`, `npm run test:props`, `npm run typecheck`, `npm run lint`,
`npm run build -w apps/web` and `npm run e2e -w apps/web`, one at a time; all must pass.
