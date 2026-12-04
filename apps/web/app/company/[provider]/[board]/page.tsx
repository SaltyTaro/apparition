// The Company_Page: a whole board as a haunted grid (design.md "Pages", "Company board with the
// lantern"; Requirements 10.1–10.3, 10.6–10.9, 11.1, 11.13, 27.1).
//
// Server shell: `companyReport` → `buildCompanyViewModel` (masked here on the server when
// `mask=1`, so no real name reaches the client), then the header plate, the layoff line, the
// coverage statement and either the zero-postings message or the client `BoardGrid`.
//
// Errors are rendered as messages (not Next's notFound()), so the coverage statement still shows:
//   - bad-request: the message and a link home
//   - board-not-found: only "We couldn't find a public board with that name on <Provider>" and the
//     coverage statement (no cards, scores, band labels or stats)
//   - upstream-busy / upstream-error: the fixed Requirement 9 messages and a retry link
//
// Next 16: `params` and `searchParams` are Promises. `generateMetadata` and the page share one
// load per request through React `cache`.

import { WEIGHTS } from "@apparition/core";
import type { Provider } from "@apparition/core";
import type { Metadata } from "next";
import Link from "next/link";
import { cache } from "react";

import { BoardGrid } from "../../../../components/BoardGrid";
import { CompanyHeader } from "../../../../components/CompanyHeader";
import { MaskProvider } from "../../../../components/MaskProvider";
import { SourceLink } from "../../../../components/SourceLink";
import { isProvider, parseBoardQuery, parseMask } from "../../../../lib/intake";
import { withMask } from "../../../../lib/mask";
import { uiErrorMessage } from "../../../../lib/messages";
import type { UiErrorKind } from "../../../../lib/types";
import { buildCompanyViewModel, type CompanyViewModel } from "../../../../lib/view-models";
import { exampleMaskRegistry } from "../../../../server/examples";
import { companyReport } from "../../../../server/company-service";
import { serverDeps } from "../../../../server/deps";
import { OG_IMAGE } from "../../../../lib/site";

type RouteParams = { provider: string; board: string };
type SearchParams = Record<string, string | string[] | undefined>;

interface CompanyPageProps {
  params: Promise<RouteParams>;
  searchParams: Promise<SearchParams>;
}

type Loaded =
  | { ok: true; view: CompanyViewModel }
  | { ok: false; kind: UiErrorKind; message: string };

/** Path segments may arrive percent-encoded; a malformed escape is left as is (then rejected). */
function decodeSegment(segment: string): string {
  if (!segment.includes("%")) return segment;
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** One company load per request, shared by generateMetadata and the page. */
const loadCompany = cache(async (provider: string, board: string, masked: boolean): Promise<Loaded> => {
  const deps = serverDeps();
  const outcome = await companyReport(provider, board, deps);
  if (!outcome.ok) {
    const known: Provider | undefined = isProvider(provider) ? provider : undefined;
    // Fixed strings per kind, so an upstream body can never reach the page (Requirement 9.7).
    return { ok: false, kind: outcome.error.kind, message: uiErrorMessage(outcome.error.kind, known) };
  }
  const registry = exampleMaskRegistry();
  const { view, newMaskKeys } = buildCompanyViewModel(outcome.value, {
    masked,
    registryOrder: registry.order(),
    log: (message) => deps.log.warn(message),
  });
  if (newMaskKeys.length > 0) registry.append(newMaskKeys);
  return { ok: true, view };
});

async function resolve(props: CompanyPageProps) {
  const [{ provider, board }, searchParams] = await Promise.all([props.params, props.searchParams]);
  const masked = parseMask(searchParams);
  const p = decodeSegment(provider);
  const b = decodeSegment(board);
  const loaded = await loadCompany(p, b, masked);
  return { provider: p, board: b, searchParams, masked, loaded };
}

export async function generateMetadata(props: CompanyPageProps): Promise<Metadata> {
  const { loaded } = await resolve(props);
  if (!loaded.ok) {
    return { title: "Company board", openGraph: { title: "Company board · Apparition", type: "website", images: [OG_IMAGE] } };
  }
  const { meta } = loaded.view;
  return {
    title: { absolute: meta.title },
    description: meta.ogDescription,
    openGraph: { title: meta.ogTitle, description: meta.ogDescription, type: meta.ogType, images: [OG_IMAGE] },
  };
}

function Coverage({ text }: { text: string }) {
  return <p className="board-coverage">{text}</p>;
}

function CompanyError({
  loaded,
  href,
  masked,
  coverage,
}: {
  loaded: Extract<Loaded, { ok: false }>;
  href: string;
  masked: boolean;
  coverage: string;
}) {
  const retryable = loaded.kind === "upstream-busy" || loaded.kind === "upstream-error";
  return (
    <div className="shell-inner board-page">
      <section className="board-message" aria-labelledby="board-message-title">
        <h1 id="board-message-title" className="board-message__title">
          {loaded.message}
        </h1>
        {loaded.kind === "bad-request" ? (
          <p className="board-message__actions">
            <Link className="board-button board-button--primary" href={withMask("/", masked)}>
              Check a posting link
            </Link>
          </p>
        ) : null}
        {retryable ? (
          <p className="board-message__actions">
            <a className="board-button board-button--primary" href={withMask(href, masked)}>
              Try again
            </a>
          </p>
        ) : null}
        <Coverage text={coverage} />
      </section>
    </div>
  );
}

export default async function CompanyPage(props: CompanyPageProps) {
  const { provider, board, searchParams, masked, loaded } = await resolve(props);

  if (!loaded.ok) {
    const href = `/company/${encodeURIComponent(provider)}/${encodeURIComponent(board)}`;
    return <CompanyError loaded={loaded} href={href} masked={masked} coverage={WEIGHTS.coverageStatement} />;
  }

  const { view } = loaded;
  const initial = parseBoardQuery(searchParams);

  return (
    <div className="shell-inner board-page">
      <CompanyHeader view={view} />

      {view.emptyBoard ? (
        <section className="board-message board-message--empty" aria-labelledby="board-empty-title">
          <h2 id="board-empty-title" className="board-message__title">
            {view.emptyBoard.text}
          </h2>
          {view.emptyBoard.source ? (
            <p className="board-message__source">
              Checked: <SourceLink source={view.emptyBoard.source} />
            </p>
          ) : null}
        </section>
      ) : view.cards.length > 0 ? (
        <MaskProvider masked={masked}>
          <BoardGrid cards={view.cards} initial={initial} />
        </MaskProvider>
      ) : null}
    </div>
  );
}
