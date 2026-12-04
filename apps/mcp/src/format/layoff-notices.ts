// The `layoff_notices` formatter (census-mcp design.md "tools/layoff-notices.ts", Data Models
// `LayoffNoticesOut`; Requirements 19.2–19.6, 20.1, 20.4).
//
// Pure: `(data, now) → { text, structuredContent }`. It runs the census Layoff_Matcher itself
// (pure), so `total`, order and `inWindow` always agree with `matchCompany` (Property 32).
import { WEIGHTS } from "@apparition/core";
import { isMatchableName, matchCompany, normalizeCompanyName, type NoticeIndex } from "@apparition/census";

import { MESSAGES, fillTemplate } from "../messages.js";
import { noticeLine, noticeOut, plural, statesText, type Formatted, type NoticeOut } from "./common.js";
import { span } from "./span.js";

/** Most notices one result lists (19.2). */
export const MAX_NOTICES = 50;

export interface LayoffNoticesData {
  /** The company name the caller gave. */
  company: string;
  /** The WARN notices grouped by normalized employer. */
  index: NoticeIndex;
  /** The WARN_States, in file order (19.6). */
  states: readonly string[];
  /** `false` when the WARN file is missing or unreadable. Default `true`. */
  available?: boolean;
}

export type LayoffNoticesOut = {
  company: string;
  normalizedName: string;
  matchable: boolean;
  reason?: "name-not-matchable";
  total: number;
  notices: NoticeOut[];
  states: string[];
  windowDays: number;
  explanation?: string;
};

export function formatLayoffNotices(data: LayoffNoticesData, now: number): Formatted<LayoffNoticesOut> {
  const normalizedName = normalizeCompanyName(data.company);
  const matchable = isMatchableName(normalizedName);
  const available = data.available !== false;
  const states = [...data.states];
  const windowDays = WEIGHTS.layoffs.windowDays;
  const company = span(data.company);
  const statesShown = states.length > 0 ? statesText(states) : "the listed states";

  const matches = matchable ? matchCompany(data.company, data.index) : [];
  const total = matches.length;
  const notices = [...matches].reverse().slice(0, MAX_NOTICES).map((m) => noticeOut(m, now));

  let explanation: string | undefined;
  if (!matchable) explanation = fillTemplate(MESSAGES.explanations.layoffsNotMatchable, { company });
  else if (!available) explanation = MESSAGES.explanations.layoffsUnavailable;
  else if (total === 0) explanation = fillTemplate(MESSAGES.explanations.layoffsNoneFound, { company, states: statesShown });

  const structuredContent: LayoffNoticesOut = {
    company: data.company,
    normalizedName,
    matchable,
    ...(!matchable ? { reason: "name-not-matchable" as const } : {}),
    total,
    notices,
    states,
    windowDays,
    ...(explanation !== undefined ? { explanation } : {}),
  };

  const lines: string[] = [];
  if (matchable) {
    lines.push(`Layoff notices for ${company}, matched on the normalized name ${span(normalizedName)}.`);
  }
  if (total > 0) {
    const shown = notices.length < total ? `, showing the newest ${notices.length}` : "";
    lines.push(`${plural(total, "notice")} found${shown}, newest first:`);
    lines.push(...notices.map((n) => noticeLine(n)));
  }
  if (explanation !== undefined) lines.push(explanation);
  lines.push(`States covered: ${statesShown}. The layoff window is the last ${windowDays} days.`);
  return { text: lines.join("\n"), structuredContent };
}
