## Where the evidence comes from

- **The employer's own job board.** We read the public, unauthenticated feed of the company's
  Greenhouse, Lever or Ashby board: titles, descriptions, locations, first-published and updated
  dates, requisition IDs and pay ranges. Each evidence item links to the feed and shows when we
  retrieved it.
- **State WARN layoff notices.** Public notices that US employers file before large layoffs, from
  California, Colorado, Illinois, New Jersey, New York and Washington, from January 2024 onwards.
  They were collected with Big Local News's open-source warn-scraper. Other states are not
  included yet. A notice counts only when its employer name matches the board's company name
  exactly (after removing punctuation and suffixes like "Inc").
- **Ontario's Employment Standards Act guidance.** The Government of Ontario's page on publicly
  advertised job postings, which we cite for the existing-vacancy disclosure:
  https://www.ontario.ca/document/your-guide-employment-standards-act-0/requirements-related-publicly-advertised-job
- **Internet Archive: not yet.** We don't read archived copies of job boards yet, so the
  "reposted" signal stays at zero for now. When we add it, each sighting will link to its
  archive capture.

We fetch politely: at most one request per second per host, with a named User-Agent and a local
cache. We don't read LinkedIn or Indeed.
