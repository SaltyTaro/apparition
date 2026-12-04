## How the Ghost Census counts

The Ghost Census reads the public job-board feeds of companies that use **Greenhouse**,
**Lever** or **Ashby**. The board list comes from a seed file (`census/data/seeds.csv`) built
from a hand-curated list and Y Combinator company directories.

We fetch politely: at most one request per second per host, with a named User-Agent, and a local
cache that we read first.

- **Age** is measured from the first-published date in the employer's own feed to the time we
  retrieved it. A posting with no published date counts as "unknown", never as zero days.
- **Open over 90 days** and **open over 365 days** are shares of postings with a known age.
- **In clone groups** is the share of postings that share a requisition ID, or the same title
  and description, with other postings on the same board.
- **Evergreen phrases** counts postings whose text uses talent-pool wording such as "talent
  community" or "future opportunities".
- **Ontario disclosure** counts postings with an Ontario location and checks whether they include
  an existing-vacancy statement.

## How one posting is scored

Each signal adds or removes a fixed number of points. The total is kept between 0 and 100.

- **Age:** 0 points under 30 days, rising to 35 points at 180 days and 40 points at 365 days or more.
- **Refreshed:** +10 when a posting open more than 60 days was updated in the last 7 days.
- **Copies on the board:** +10 for 3 to 9 postings sharing a requisition ID or the same title and
  description, +15 for 10 or more.
- **Evergreen wording:** +15 for talent-pool phrases.
- **Ontario disclosure:** +10 for an Ontario posting with no existing-vacancy statement, from
  1 January 2026.
- **Reposted:** +15 when archive records show a repost or 183+ days of continuous listing (no
  archive source yet, so this stays at 0).
- **Layoffs:** +10 for a matched state layoff notice in the last 180 days.
- **Signs of life:** −10 if open under 14 days, −10 for an existing-vacancy statement, −5 for a
  pay range.

Bands: **Alive** 0–24, **Restless** 25–49, **Haunted** 50–74, **Likely ghost** 75–100.

Every company row and every signal links to the record we read and the time we read it, so
anyone can re-check the numbers. The dataset is published under CC BY 4.0.
