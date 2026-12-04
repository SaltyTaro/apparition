// The handler behind `GET /api/company?provider=&board=&mask=` (design.md "API Routes";
// Requirements 19.1–19.5, 29.5).
//
// `handleCompany` is the injectable handler; `app/api/company/route.ts` only wires it to the
// process-wide `serverDeps()`. Validation, fetching, caching and AdapterError → UiError mapping
// all live in `companyReport`, so this handler only reads the query string and shapes the body:
//
//   200 { board, report, layoffs, cards, coverage }
//   400 bad-request · 404 board-not-found · 503 upstream-busy · 502 upstream-error
//
// No posting description is sent (Requirement 29.5): the body carries compact `CardModel`s built
// from `postingsById` (whose descriptions `companyReport` already blanked) and never the
// Postings themselves. Evidence `quote`s inside the verdicts are short excerpts, not descriptions.

import { parseMask } from "../../lib/intake";
import { withMask } from "../../lib/mask";
import type { CardModel, CompanyResult } from "../../lib/types";
import { buildCardModel } from "../../lib/view-models";
import type { MaskRegistry } from "../caches";
import { companyReport, type CompanyServiceOptions } from "../company-service";
import { guard, respondError, respondOk } from "../http";
import type { ServerDeps } from "../types";

/** Overrides for tests: fresh caches, fixture notices and a private Mask_Registry. */
export interface HandleCompanyOptions extends CompanyServiceOptions {
  /** Defaults to the process-wide Mask_Registry. */
  registry?: MaskRegistry;
}

/** The 200 body before `coverage` is added by `respondOk`. */
export interface CompanyApiBody {
  board: CompanyResult["board"];
  report: CompanyResult["report"];
  layoffs: CompanyResult["layoffs"];
  /** One card per counted posting, in `report.verdicts` order; no descriptions. */
  cards: CardModel[];
}

/** The card list for the API body: one per verdict that has its posting. Pure. */
export function companyCards(result: CompanyResult, masked: boolean): CardModel[] {
  const cards: CardModel[] = [];
  for (const verdict of result.report.verdicts) {
    const posting = result.postingsById[verdict.ref.id];
    if (posting === undefined) continue;
    const card = buildCardModel(posting, verdict, verdict.computedAt);
    cards.push(masked ? { ...card, href: withMask(card.href, true) } : card);
  }
  return cards;
}

/** Handles one `/api/company` request. Never throws. */
export function handleCompany(
  request: Request,
  deps: ServerDeps,
  options: HandleCompanyOptions = {},
): Promise<Response> {
  return guard(async () => {
    const params = new URL(request.url).searchParams;
    const masked = parseMask(params);
    const { registry, cache, loadNotices } = options;
    const serviceOptions: CompanyServiceOptions = {
      ...(cache !== undefined ? { cache } : {}),
      ...(loadNotices !== undefined ? { loadNotices } : {}),
    };
    // Missing params are passed as undefined, which `parseCompanyParams` rejects → 400.
    const outcome = await companyReport(
      params.get("provider") ?? undefined,
      params.get("board") ?? undefined,
      deps,
      serviceOptions,
    );
    const common = { masked, log: deps.log, ...(registry !== undefined ? { registry } : {}) };

    // Company errors carry no board record (404 shows the coverage statement only).
    if (!outcome.ok) return respondError(outcome.error, common);

    const { board, report, layoffs } = outcome.value;
    const body: CompanyApiBody = { board, report, layoffs, cards: companyCards(outcome.value, masked) };
    return respondOk(body, { ...common, boards: [board] });
  }, deps.log);
}
