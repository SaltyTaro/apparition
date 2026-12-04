// The Home_Page (design.md "Pages"; Requirements 1.1–1.11, 2.1–2.6, 24.9, 27.3): the demo's first
// frame. The question, the intake, three example chips, the night-scene hero, the Ghost Census
// headline (or its empty state) and the cited statistics beside "what a ghost job is".
//
// Server component: `loadStats()` and `loadCensusSummary()`, then `buildHomeViewModel` (masked on
// the server when `mask=1`, with new entity keys appended to the Mask_Registry), so chip labels,
// alt text, `<title>` and `og:*` are masked before anything reaches the client. The census file
// is re-read per request until it is valid, so the headline appears once
// census/data/census-summary.json is published.
//
// Next 16: `searchParams` is a Promise. `generateMetadata` and the page share one load per request
// through React `cache`. Styles: styles/home.css.

import type { Metadata } from "next";
import { cache } from "react";

import { CensusHeadline } from "../components/CensusHeadline";
import { ExampleChips, HOME_EXAMPLE_BOARDS } from "../components/ExampleChips";
import { IntakeForm } from "../components/IntakeForm";
import { ContentSection } from "../components/Markdown";
import { MaskProvider } from "../components/MaskProvider";
import { StatPanel } from "../components/StatPanel";
import { parseMask } from "../lib/intake";
import { buildHomeViewModel, type HomeViewModel } from "../lib/view-models";
import { maskRegistry } from "../server/caches";
import { loadCensusSummary, loadStats } from "../server/data";
import { serverDeps } from "../server/deps";

type SearchParams = Record<string, string | string[] | undefined>;

interface HomePageProps {
  searchParams: Promise<SearchParams>;
}

/** One home load per request, shared by generateMetadata and the page. */
const loadHome = cache(async (masked: boolean): Promise<HomeViewModel> => {
  const deps = serverDeps();
  const log = (message: string) => deps.log.warn(message);
  const [stats, census] = await Promise.all([loadStats({ log }), loadCensusSummary({ log })]);
  const registry = maskRegistry();
  const { view, newMaskKeys } = buildHomeViewModel(
    {
      examples: HOME_EXAMPLE_BOARDS,
      ...(stats.ok ? { stats: stats.value } : {}),
      ...(census !== undefined ? { census } : {}),
    },
    { masked, registryOrder: registry.order(), log },
  );
  if (newMaskKeys.length > 0) registry.append(newMaskKeys);
  return view;
});

export async function generateMetadata({ searchParams }: HomePageProps): Promise<Metadata> {
  const view = await loadHome(parseMask(await searchParams));
  const { meta } = view;
  return {
    title: { absolute: meta.title },
    description: meta.ogDescription,
    openGraph: {
      title: meta.ogTitle,
      description: meta.ogDescription,
      type: meta.ogType,
      images: [{ url: view.hero.src, width: 1536, height: 1024, alt: view.hero.alt }],
    },
  };
}

export default async function HomePage({ searchParams }: HomePageProps) {
  const masked = parseMask(await searchParams);
  const view = await loadHome(masked);

  return (
    <MaskProvider masked={masked}>
      <div className="shell-inner home">
        <section className="home-hero" aria-labelledby="home-title">
          <div className="home-hero__copy">
            <p className="home-hero__kicker">Evidence from public job-board records</p>
            <h1 id="home-title" className="home-hero__title">
              {view.heading}
            </h1>
            <p className="home-hero__lead">
              Paste a job link and we&rsquo;ll read its public record: how long it has been open,
              whether it was quietly refreshed, how many copies share its board. Every signal comes
              with a source and the time we checked it.
            </p>

            <div className="home-plate">
              <IntakeForm coverage={view.coverage} />
              <ExampleChips chips={view.examples} />
            </div>
            <p className="home-hero__coverage">{view.coverage}</p>
          </div>

          <figure className="home-hero__art">
            <img
              className="home-hero__img"
              src={view.hero.src}
              srcSet="/art/hero-768.webp 768w, /art/hero.webp 1536w"
              sizes="(min-width: 64rem) 50vw, 100vw"
              width={1536}
              height={1024}
              alt={view.hero.alt}
              fetchPriority="high"
              decoding="async"
            />
          </figure>
        </section>

        <CensusHeadline view={view.census} className="home-census" titleId="home-census-title" />

        <StatPanel
          view={view.stats}
          copy={<ContentSection name="what-a-ghost-job-is" className="home-explainer" />}
        />
      </div>
    </MaskProvider>
  );
}
