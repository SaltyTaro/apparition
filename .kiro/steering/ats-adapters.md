---
inclusion: fileMatch
fileMatchPattern: ["packages/core/src/adapters/**", "census/**", "packages/core/test/fixtures/**"]
---

# Job-board (ATS) adapter contracts

Verified against the live APIs on 3 Dec 2026. All three are public and unauthenticated.
Follow the polite-crawling rules in `tech.md` (1 request/second/host, User-Agent, `.cache/`).

## Shared rules

- **Normalize every date to UTC epoch milliseconds.** Parse offsets correctly; never drop them.
- **A missing field is "unknown" (`undefined`), never zero** or an empty-string date.
- Every normalized `Posting` keeps the `sourceUrl` (the API URL it came from) and the
  `retrievedAt` time, because every evidence item must cite both.
- Keep **trimmed real responses** as fixtures in `packages/core/test/fixtures/<provider>/`
  (a few jobs, long `content` fields shortened). Never hand-invent a response shape.
- Adapters do I/O only through an injected `fetch`.

## Greenhouse

`GET https://boards-api.greenhouse.io/v1/boards/{token}/jobs?content=true`

```
{ jobs: [ { id, internal_job_id, requisition_id, title, first_published, updated_at,
            location: { name }, absolute_url, content, company_name } ],
  meta: { total } }
```

- Dates are ISO strings **with an offset**, e.g. `2026-11-10T04:49:33-05:00`.
- **`first_published` is the age.** A recent `updated_at` on an old posting is "refresh" evidence.
- Postings that share an **`internal_job_id`** are the same requisition posted several times
  (the "clones" signal).
- `content` is HTML-escaped HTML. Decode entities, then strip tags, before text matching.
- Posting links to recognize: `boards.greenhouse.io/{t}/jobs/{id}`,
  `job-boards.greenhouse.io/{t}/jobs/{id}`, or a company site with `?gh_jid={id}`
  (the board token must then be found another way, e.g. from the page or the seed list).

## Lever

`GET https://api.lever.co/v0/postings/{company}?mode=json` (EU: `https://api.eu.lever.co/...`)

```
[ { id (uuid), text (title), createdAt (epoch ms), categories: { location, team, commitment,
    allLocations }, descriptionPlain, lists, additionalPlain, hostedUrl, salaryRange? } ]
```

- `createdAt` is already epoch milliseconds (a number), in UTC.
- No separate "updated" field: the refresh signal is unknown for Lever, not false.
- Posting link: `jobs.lever.co/{company}/{id}` (EU: `jobs.eu.lever.co/...`).
- If the global host returns 404 for a company, try the EU host.

## Ashby

`GET https://api.ashbyhq.com/posting-api/job-board/{org}?includeCompensation=true`

```
{ jobs: [ { id, title, publishedAt (ISO, Z), location, secondaryLocations?, isListed,
            descriptionPlain?, jobUrl, compensation? } ] }
```

- `publishedAt` is ISO in UTC (`Z`).
- Skip or flag postings with `isListed: false`; they are not public listings.
- `compensation` present with a range is a "signs of life" (pay range) input.
- Posting link: `jobs.ashbyhq.com/{org}/{id}`.
