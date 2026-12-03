---
inclusion: always
---

# Product: Apparition

## Mission

Apparition shows whether a job posting is likely a **ghost job**: a posting the company does not
really intend to fill. It does this with evidence from public records (the company's own
job-board feed, the Internet Archive, state layoff notices) and a source link for every fact.
The scoring is deterministic, so anyone can re-check it.

## Audience

- **Job seekers first**: mostly students, new grads and career switchers, who lose the most time
  to postings that never turn into a hire.
- **Journalists and regulators** who want numbers about ghost postings (the Ghost Census).
- **Employers** who want to show that their roles are real. A clean, sourced record helps them too.

## Voice rule: "evidence, not accusations"

- **Never** call a posting or an employer fake, a scam, fraudulent, or lying. Do not imply it
  either ("too good to be true", "they're tricking you").
- Say **"signals"**, **"evidence"**, **"likely ghost"**, **"open for N days"**,
  **"no existing-vacancy statement found"**. Describe what the record shows, not intent.
- **Every claim about a posting or employer cites its source**: a URL plus the retrieval time
  (UTC). A claim without a source does not ship.
- Score bands are named Alive (0–24), Restless (25–49), Haunted (50–74), Likely ghost (75+).
  They describe the evidence, never the people behind the posting.
- Where possible, give employers a way to reply or correct the record.

## Tone

Spooky but kind. The Halloween theme is a costume worn lightly. It never mocks job seekers,
laid-off workers, or anyone looking for work. No gore. When the news is bad ("this posting has
been open 525 days"), pair it with something useful (what to check, who to ask).

## Coverage honesty

Apparition reads only **Greenhouse, Lever and Ashby** job boards. Say so wherever results appear
("covers most startups and tech companies that use Greenhouse, Lever or Ashby"). Never imply a
company has no ghost postings just because we can't read its board. Unsupported links get a
clear "we can't read this board yet" message, not a score.

## Out of scope

No LinkedIn or Indeed scraping (their terms forbid it), no user accounts, nothing paid.
