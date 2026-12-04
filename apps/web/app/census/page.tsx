// The Census_Page (Requirements 16.1–16.5, 16.7, 27.1): the Ghost Census 2026.
//
// Server shell: `loadCensusSummary()` (undefined ⇒ empty state), then `buildCensusViewModel`
// (masked here on the server when `mask=1`, appending new keys to the Mask_Registry so labels stay
// stable across pages), plus the methodology and caveats copy from content/ui/. The body is
// `CensusView`, which only renders the view model.
//
// Next 16: `searchParams` is a Promise. `generateMetadata` and the page share one load per request
// through React `cache`, so the masked `<title>` and `og:*` come from the same view model.

import type { Metadata } from "next";
import { cache } from "react";

import { CensusView } from "../../components/census/CensusView";
import { MaskProvider } from "../../components/MaskProvider";
import { parseMask } from "../../lib/intake";
import { buildCensusViewModel, type CensusViewModel } from "../../lib/view-models";
import { exampleMaskRegistry } from "../../server/examples";
import { loadCensusSummary, loadContent } from "../../server/data";
import { serverDeps } from "../../server/deps";
import { OG_IMAGE } from "../../lib/site";

type SearchParams = Record<string, string | string[] | undefined>;

interface CensusPageProps {
  searchParams: Promise<SearchParams>;
}

/** One census load per request, shared by generateMetadata and the page. */
const loadCensus = cache(async (masked: boolean): Promise<CensusViewModel> => {
  const deps = serverDeps();
  const summary = await loadCensusSummary();
  const registry = exampleMaskRegistry();
  const { view, newMaskKeys } = buildCensusViewModel(summary, {
    masked,
    registryOrder: registry.order(),
    log: (message) => deps.log.warn(message),
  });
  if (newMaskKeys.length > 0) registry.append(newMaskKeys);
  return view;
});

export async function generateMetadata(props: CensusPageProps): Promise<Metadata> {
  const masked = parseMask(await props.searchParams);
  const { meta } = await loadCensus(masked);
  return {
    title: { absolute: meta.title },
    description: meta.ogDescription,
    openGraph: { title: meta.ogTitle, description: meta.ogDescription, type: meta.ogType, images: [OG_IMAGE] },
  };
}

export default async function CensusPage(props: CensusPageProps) {
  const masked = parseMask(await props.searchParams);
  const [view, methodology, caveats] = await Promise.all([
    loadCensus(masked),
    loadContent("methodology"),
    loadContent("caveats"),
  ]);
  return (
    <MaskProvider masked={masked}>
      <CensusView view={view} content={{ methodology, caveats }} />
    </MaskProvider>
  );
}
