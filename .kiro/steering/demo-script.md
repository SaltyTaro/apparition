---
inclusion: manual
---

# Demo video script (2:50 total, under the 3:00 limit)

UI work should favour this path: every beat below must work smoothly, live, with `?mask=1`
(company names masked as "Company A/B/…"; no third-party trademarks, no unlicensed music).
Full narration goes in `docs/DEMO_SCRIPT.md`.

| time | shown | judging criterion |
|---|---|---|
| 0:00–0:20 | The founder's true story of being ghosted by a posting, then the Ghost Census headline number | Impact, Presentation |
| 0:20–0:35 | What a ghost job is: about 1 in 5 postings, 67–86% of seekers have met one, Ontario's law | Impact |
| 0:35–1:35 | **Live demo:** paste a link → the card fades into a ghost → the lantern reveals the evidence → the timeline → a company board with names masked → "Show only the living" → the Ontario check | Design, Innovation |
| 1:35–2:05 | Ghost Census: our own dataset and its 3 headline numbers | Innovation, Impact |
| 2:05–2:35 | **How Kiro built it:** spec waves → PBT shrinking the date bug → the hook blocking "fake" → Kiro using our MCP server → the Crew alert | Tech Implementation |
| 2:35–2:50 | Who it helps, what's next, the URL | Presentation |

## What this means for UI work

- The check page must go from paste to a fading card in under ~3 seconds (cache warm).
- The fade, lantern and "Show only the living" toggle must read clearly at 1080p.
- `?mask=1` must cover every page in the demo path, including the census page.
- Prefer a polished demo path over extra features.
