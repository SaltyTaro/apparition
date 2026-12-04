# Apparition Ghost Census 2026: data license

The Apparition Ghost Census 2026 dataset (census-summary.json, companies.json and postings.csv in `census/data/`) is licensed under the Creative Commons Attribution 4.0 International license (CC BY 4.0): https://creativecommons.org/licenses/by/4.0/

## Attribution

Please credit "Apparition Ghost Census 2026" and link to https://github.com/SaltyTaro/apparition.

## Sources

- Greenhouse public job board API: https://boards-api.greenhouse.io
- Lever public postings API: https://api.lever.co
- Ashby public job board API: https://api.ashbyhq.com
- State WARN layoff notices for CA, CO, IL, NJ, NY and WA, collected with warn-scraper by Big Local News: https://github.com/biglocalnews/warn-scraper

Each company row carries its board's source URL and retrieval time, and each layoff notice carries its own source URL and retrieval time.

## Snapshot

Snapshot taken at 2026-12-03T18:58:09.000Z (UTC).

## Coverage

Apparition covers most startups and tech companies that use Greenhouse, Lever or Ashby, and can't read other job boards yet.

## How the numbers are made, and their limits

- This snapshot counts 30,815 open postings on 487 public job boards read through the Greenhouse, Lever and Ashby APIs at 2026-12-03T18:58:09.000Z (UTC). 30,814 of those postings have a known first-published date.
- A posting's age is the time from the first-published date in its board feed to the snapshot time, in days. A posting with no first-published date, or with one after the snapshot, has no known age and is left out of the age figures. Postings a board marks as unlisted are not counted.
- Percentages are rounded to one decimal place, with halves rounded away from zero. A percentage of zero postings is left out rather than shown as 0.
- The age histogram uses six buckets: 0–30, 31–60, 61–90, 91–180, 181–365 and over 365 days. The long-age counts are postings open for more than 730, 1,095 and 1,825 days.
- A clone group is two or more postings on the same board that share a requisition ID, or that have the same title and the same description. The share of postings in clone groups counts each posting once, even when it is in both kinds of group.
- The Ontario counts cover postings whose location is in Ontario, using the same location rules as the Apparition web app. A posting is counted as missing a disclosure when no statement was found saying whether it is for an existing vacancy, which Ontario has required in publicly advertised job postings since 2026-01-01. This describes what the posting text shows, not the employer's intent. Applies to Ontario employers with 25+ employees. Apparition can't see an employer's headcount, so some of these employers may not be covered by the rule. Source: https://www.ontario.ca/document/your-guide-employment-standards-act-0/requirements-related-publicly-advertised-job
- Layoff notices come from state WARN filings for CA, CO, IL, NJ, NY and WA only, collected with warn-scraper by Big Local News. A notice is matched to a company only when the two names are exactly equal after normalization. Both names are lower-cased, accents and punctuation are removed, and trailing legal suffixes (such as Inc, LLC, Ltd, Corp and GmbH) are dropped, using the same legal-suffix list as the Apparition web app. Other words such as "Labs" or "Technologies" are kept, so "Acme Labs" and "Acme" are different employers. Names shorter than 4 characters, and generic words such as "Labs" or "Data" on their own, are never matched. Matching can miss notices filed under a different legal name, and notices from other states are not covered. Only notices dated in the 180 days up to the snapshot count toward companies still posting after a layoff notice.
- Apparition covers most startups and tech companies that use Greenhouse, Lever or Ashby, and can't read other job boards yet.
- A company that is absent from the census, or whose postings score low, may still have postings that Apparition can't read.
- Scores describe signals in public records, not anyone's intent. The bands are Alive (0–24), Restless (25–49), Haunted (50–74) and Likely ghost (75–100), and they describe the evidence, never the people behind a posting. A high score is a reason to ask the recruiter a question before you spend an evening on an application.
- Employers can reply or correct the record at https://github.com/SaltyTaro/apparition/issues.

The ghosts here are a figure of speech: the bands describe evidence, never the people behind a posting.

## Corrections

Employers can reply or correct the record at https://github.com/SaltyTaro/apparition/issues.
