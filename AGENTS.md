# AGENTS.md: Apparition
Apparition shows whether a job posting is likely a ghost job, with a sourced evidence item for every fact. Plan: `docs/PLAN.md`. Steering in `.kiro/steering/` is the source of truth:
- `product.md` (always): mission, audience, voice rule "evidence, not accusations"; never say fake/scam/fraud/lying.
- `tech.md` (always): TypeScript strict, Node 24, npm workspaces, pure `packages/core`, vitest + fast-check, polite crawling.
- `structure.md` (always): repo layout and where new things go.
- `ats-adapters.md` (adapters, census, fixtures): Greenhouse, Lever and Ashby field contracts.
- `legal-signals.md` (auto): Ontario ESA disclosure rules; NJ/CA pending bills are context only.
- `haunted-design.md` (`apps/web/**`): ghostliness encodes the score; 4.5:1 contrast; reduced motion; `?mask=1`.
- `demo-script.md` (manual): the video beats; favour the demo path.
Commands: `npm test`, `npm run test:props`, `npm run typecheck`, `npm run lint`. Hooks: `.kiro/hooks/` (scripts in `scripts/hooks/`). Agents: `.kiro/agents/`.
