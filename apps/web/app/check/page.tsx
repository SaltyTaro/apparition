// The Check_Page: one posting, drawn as a ghost at its evidence score, with every fact sourced
// (design.md "Pages"; Requirements 4.1–4.9, 5.1–5.5, 6.6, 6.7, 7.1, 7.2, 7.7, 7.8, 8.1, 8.2,
// 9.1–9.7, 26.3, 27.1, 27.3).
//
// Server shell: `checkPosting` → `buildCheckViewModel` (masked here on the server when `mask=1`,
// so no real name reaches the client), then:
//   the hero GhostCard · the verdict plate (Score_Label, canonical URL, prose ending in the coverage statement, links)
//   · EvidenceList · Timeline · WhatYouCanDo · EmployerReply · the announcer message.
// Failures render CheckError with the fixed Requirement 9 messages and the Coverage_Statement.
//
// Next 16: `searchParams` is a Promise. `generateMetadata` and the page share one load per request
// through React `cache`. `CONTACT_EMAIL` is read here, on the server only.

import { WEIGHTS } from "@apparition/core";
import type { Provider } from "@apparition/core";
import type { Metadata } from "next";
import Link from "next/link";
import { cache } from "react";

import { CheckError, type CheckErrorView } from "../../components/CheckError";
import { EmployerReply } from "../../components/EmployerReply";
import { EvidenceList } from "../../components/EvidenceList";
import { GhostCard } from "../../components/GhostCard";
import { MaskProvider } from "../../components/MaskProvider";
import { Timeline } from "../../components/Timeline";
import { Announce } from "../../components/VerdictAnnouncer";
import { WhatYouCanDo } from "../../components/WhatYouCanDo";
import { classifyIntake, parseCheckQuery } from "../../lib/intake";
import { buildMask, collectMaskEntities, maskText, withMask } from "../../lib/mask";
import { PASTE_POSTING_LINK, uiErrorMessage } from "../../lib/messages";
import type { BoardMeta } from "../../lib/types";
import {
  SEE_WHOLE_BOARD,
  buildCheckViewModel,
  citeSource,
  type CheckViewModel,
} from "../../lib/view-models";
import { exampleMaskRegistry } from "../../server/examples";
import { checkPosting, type CheckError as ServiceCheckError } from "../../server/check-service";
import { loadContent } from "../../server/data";
import { serverDeps } from "../../server/deps";
import { OG_IMAGE } from "../../lib/site";

type SearchParams = Record<string, string | string[] | undefined>;

interface CheckPageProps {
  searchParams: Promise<SearchParams>;
}

type Loaded = { ok: true; view: CheckViewModel } | { ok: false; error: CheckErrorView };

/** The provider named by the link, for the board-not-found message. */
function providerOf(url: string | undefined): Provider | undefined {
  const intake = classifyIntake(url);
  return intake.kind === "posting" || intake.kind === "posting-needs-board" ? intake.ref.provider : undefined;
}

/** The posting-not-listed board block: a cited board record and a Company_Page link, masked. */
function boardBlock(board: BoardMeta, masked: boolean, log: (m: string) => void): CheckErrorView["board"] {
  const href = withMask(`/company/${board.provider}/${encodeURIComponent(board.board)}`, masked);
  let source = citeSource(board.sourceUrl, board.retrievedAt);
  if (source !== undefined && masked) {
    const registry = exampleMaskRegistry();
    const mask = buildMask(collectMaskEntities({ boards: [board] }), registry.order(), { warn: log });
    const known = new Set(registry.order().map((k) => k.toLowerCase()));
    const fresh = mask.keys.filter((k) => !known.has(k));
    if (fresh.length > 0) registry.append(fresh);
    source = {
      ...source,
      displayUrl: maskText(mask, source.displayUrl),
      ...(source.titleText !== undefined ? { titleText: maskText(mask, source.titleText) } : {}),
    };
  }
  return { source, href, label: SEE_WHOLE_BOARD };
}

/** Fixed messages per kind, so no upstream body can reach the page (Requirement 9.7). */
function errorView(error: ServiceCheckError, url: string | undefined, masked: boolean, log: (m: string) => void): CheckErrorView {
  const message =
    error.kind === "bad-request" && error.message === PASTE_POSTING_LINK
      ? PASTE_POSTING_LINK
      : uiErrorMessage(error.kind, providerOf(url));
  const view: CheckErrorView = { kind: error.kind, message };
  if (error.kind === "posting-not-listed" && error.board !== undefined) {
    view.board = boardBlock(error.board, masked, log);
  }
  return view;
}

/** One check per request, shared by generateMetadata and the page. */
const loadCheck = cache(async (url: string | undefined, masked: boolean): Promise<Loaded> => {
  const deps = serverDeps();
  const log = (message: string): void => deps.log.warn(message);
  const outcome = await checkPosting(url, deps);
  if (!outcome.ok) return { ok: false, error: errorView(outcome.error, url, masked, log) };

  const registry = exampleMaskRegistry();
  const contactEmail = process.env.CONTACT_EMAIL;
  const { view, newMaskKeys } = buildCheckViewModel(outcome.value, {
    masked,
    registryOrder: registry.order(),
    log,
    ...(contactEmail !== undefined ? { contactEmail } : {}),
  });
  if (newMaskKeys.length > 0) registry.append(newMaskKeys);
  return { ok: true, view };
});

async function resolve(props: CheckPageProps) {
  const searchParams = await props.searchParams;
  const { url, masked } = parseCheckQuery(searchParams);
  const loaded = await loadCheck(url, masked);
  return { url, masked, loaded };
}

export async function generateMetadata(props: CheckPageProps): Promise<Metadata> {
  const { loaded } = await resolve(props);
  if (!loaded.ok) {
    return { title: "Check a posting", openGraph: { title: "Check a posting · Apparition", type: "website", images: [OG_IMAGE] } };
  }
  const { meta } = loaded.view;
  return {
    title: { absolute: meta.title },
    description: meta.ogDescription,
    openGraph: { title: meta.ogTitle, description: meta.ogDescription, type: meta.ogType, images: [OG_IMAGE] },
  };
}

export default async function CheckPage(props: CheckPageProps) {
  const { url, masked, loaded } = await resolve(props);

  if (!loaded.ok) {
    const retryHref = url !== undefined ? withMask(`/check?url=${encodeURIComponent(url)}`, masked) : undefined;
    return (
      <div className="shell-inner check-page">
        <CheckError error={loaded.error} coverage={WEIGHTS.coverageStatement} masked={masked} retryHref={retryHref} />
      </div>
    );
  }

  const { view } = loaded;
  const [applyCopy, watchCopy, replyCopy] = await Promise.all([
    loadContent("apply-with-eyes-open"),
    loadContent("ghost-watch"),
    loadContent("employer-reply"),
  ]);
  const [lead, ...rest] = view.prose;

  return (
    <MaskProvider masked={masked}>
      <div className="shell-inner check-page" data-band={view.band}>
        <Announce message={view.announcer} />

        <section className="check-hero" aria-labelledby="check-title">
          <p className="check-hero__kicker">
            <span className="check-hero__provider">{view.board.providerLabel}</span> posting
          </p>
          <h1 id="check-title" className="check-hero__title">
            What the record shows
          </h1>

          <GhostCard card={view.card} size="hero" headingLevel={2} />

          <div className="check-verdict">
            <p className="check-score" data-band={view.band}>
              <span className="check-score__band">{view.bandLabel}</span>
              <span className="check-score__sep"> · </span>
              <span className="check-score__num">{view.score}</span>
            </p>
            <p className="check-verdict__url">{view.canonicalUrlText}</p>

            {view.prose.length > 0 ? (
              <div className="check-prose">
                {lead !== undefined ? <p className="check-prose__lead">{lead}</p> : null}
                {rest.length > 0 ? <p className="check-prose__rest">{rest.join(" ")}</p> : null}
              </div>
            ) : null}

            <p className="check-verdict__actions">
              <a className="check-button check-button--primary" href="#what-you-can-do">
                What you can do
              </a>
              <Link className="check-button check-button--quiet" href={view.board.href}>
                {view.board.label}
              </Link>
            </p>
          </div>
        </section>

        <EvidenceList rows={view.evidence} />
        <Timeline timeline={view.timeline} />
        <WhatYouCanDo email={view.recruiterEmail} applyCopy={applyCopy} watchCopy={watchCopy} />
        <EmployerReply reply={view.employerReply} copy={replyCopy} />
      </div>
    </MaskProvider>
  );
}
