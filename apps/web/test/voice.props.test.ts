// Feature: haunted-ui, Property 11: For all Verdicts and Postings (including titles, quotes and
// company names seeded with banned words), the UI-authored strings — strongestEvidence(verdict).text,
// the recruiter email subject and body, header stat lines, error messages, empty states and
// VerdictAnnouncer text — contain no Banned_Terms, except inside content the UI renders explicitly
// as a source quote (<q> from EvidenceItem.quote) or as the posting's own title. The whisper text
// is always one of the verdict's EvidenceItem.text values or the fixed fallback, never a quote,
// title or company name.
//
// **Validates: Requirements 7.6, 14.9, 14.10, 14.11, 26.1, 26.2, 26.3**
//
// Scope notes:
// - The announcer embeds the first sentence of core's `describeVerdict(verdict).prose`. Core builds
//   prose only from its own templates plus numbers, dates and Weights_Config entries (core
//   Property 7), never from labels, quotes, titles or company names, so it is treated as
//   UI-authored here and checked like the rest of the announcer.
// - The recruiter email names the posting by its canonical URL (Requirement 7.3), which contains
//   the board token. The URL is a link, not authored prose, so the email is checked with every
//   occurrence of that URL removed.

import { boardReport, describeVerdict } from "@apparition/core";
import type { Verdict } from "@apparition/core";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  ALL_MESSAGES,
  boardNotFoundMessage,
  cloneGroupsLine,
  layoffLine,
  medianAgeLine,
  over365DaysLine,
  over90DaysLine,
  postingCountLine,
  resultsAnnouncement,
  uiErrorMessage,
  verdictAnnouncement,
} from "../lib/messages";
import type { CheckResult, CompanyResult, UiErrorKind } from "../lib/types";
import { buildCheckViewModel, buildCompanyViewModel } from "../lib/view-models";
import { containsBannedTerm } from "../lib/voice";
import { NO_SIGNALS_WHISPER, strongestEvidence } from "../lib/whisper";
import {
  boardReportInputArb,
  externalArb,
  nonFinite,
  postingArb,
  providerArb,
  realisticMs,
  seededCompanyNameArb,
  validSourceUrlArb,
  verdictArb,
} from "./arbitraries";

const RUNS = { numRuns: 150 };

const UI_ERROR_KINDS: readonly UiErrorKind[] = [
  "bad-request",
  "unsupported-url",
  "needs-board",
  "board-not-found",
  "posting-not-listed",
  "upstream-busy",
  "upstream-error",
  "data-unavailable",
  "rate-limited",
];

/** Asserts `s` has no Banned_Term, naming where it came from on failure. */
function expectClean(where: string, s: string): void {
  expect(containsBannedTerm(s), `${where} contains a Banned_Term: ${JSON.stringify(s)}`).toBe(false);
}

/** Any verdict: coherent, or adversarial numbers with invalid sources mixed in. */
const anyVerdictArb: fc.Arbitrary<Verdict> = fc.oneof(
  verdictArb(),
  verdictArb({ invalidSources: true }),
  verdictArb({ adversarial: true, invalidSources: true }),
);

function evidenceTexts(verdict: Pick<Verdict, "signals">): Set<string> {
  return new Set(verdict.signals.flatMap((s) => s.evidence.map((e) => e.text)));
}

/** Numbers for stat-line templates: counts, fractions, non-finite and absent. */
const statNumberArb: fc.Arbitrary<number | undefined> = fc.oneof(
  fc.nat({ max: 5000 }),
  fc.double({ min: 0, max: 100, noNaN: true }),
  fc.double({ noNaN: true }),
  nonFinite,
  fc.constant(undefined),
);

describe("Property 11: Voice in UI-authored text", () => {
  it("Property 11: Voice in UI-authored text — whisper is an evidence text or the fallback, and has no Banned_Terms", () => {
    fc.assert(
      fc.property(anyVerdictArb, (verdict) => {
        const whisper = strongestEvidence(verdict);
        const allowed = evidenceTexts(verdict);
        expect(whisper.text === NO_SIGNALS_WHISPER || allowed.has(whisper.text)).toBe(true);
        expectClean("whisper", whisper.text);
      }),
      RUNS,
    );
  });

  it("Property 11: Voice in UI-authored text — static messages and message templates", () => {
    for (const m of ALL_MESSAGES) expectClean("ALL_MESSAGES entry", m);
    fc.assert(
      fc.property(
        providerArb,
        fc.constantFrom(...UI_ERROR_KINDS),
        fc.boolean(),
        statNumberArb,
        fc.tuple(fc.nat(), fc.nat(), fc.integer(), fc.integer()),
        fc.tuple(fc.nat({ max: 1000 }), fc.nat({ max: 3650 })),
        (provider, kind, withProvider, n, [shown, total, page, pages], [count, windowDays]) => {
          expectClean("boardNotFoundMessage", boardNotFoundMessage(provider));
          expectClean("uiErrorMessage", uiErrorMessage(kind, withProvider ? provider : undefined));
          expectClean("resultsAnnouncement", resultsAnnouncement(shown, total, page, pages));
          expectClean("postingCountLine", postingCountLine(n));
          expectClean("medianAgeLine", medianAgeLine(n));
          expectClean("over90DaysLine", over90DaysLine(n));
          expectClean("over365DaysLine", over365DaysLine(n));
          expectClean("cloneGroupsLine", cloneGroupsLine(n));
          expectClean("layoffLine", layoffLine(count, windowDays));
        },
      ),
      RUNS,
    );
  });

  it("Property 11: Voice in UI-authored text — Check_Page announcer, recruiter email, whisper and empty states", () => {
    const inputArb = fc.record({
      verdict: anyVerdictArb,
      posting: postingArb(),
      external: externalArb(),
      companyName: fc.option(seededCompanyNameArb, { nil: undefined }),
      sourceUrl: validSourceUrlArb,
      retrievedAt: realisticMs,
      masked: fc.boolean(),
    });
    fc.assert(
      fc.property(inputArb, ({ verdict, posting, external, companyName, sourceUrl, retrievedAt, masked }) => {
        const board: CheckResult["board"] = { provider: posting.provider, board: posting.board, sourceUrl, retrievedAt };
        if (companyName !== undefined) board.companyName = companyName;
        const result: CheckResult = { posting, verdict, description: describeVerdict(verdict), board, external };
        const { view } = buildCheckViewModel(result, { masked, registryOrder: [], log: () => {} });

        // Announcer (core prose is template-only; see the scope note above).
        expectClean("announcer", view.announcer);
        for (const sentence of result.description.prose) {
          expectClean("announcer template", verdictAnnouncement(view.scoreLabel, sentence));
        }

        // Recruiter email, with the canonical URL (a link) removed.
        const url = view.canonicalUrlText;
        expect(url.length).toBeGreaterThan(0);
        const strip = (s: string) => s.split(url).join(" ");
        expectClean("recruiter email subject", strip(view.recruiterEmail.subject));
        expectClean("recruiter email body", strip(view.recruiterEmail.body));
        // The title is source text and must never reach the email (Requirement 7.6).
        const title = posting.title.trim();
        if (title.length >= 3 && containsBannedTerm(title)) {
          expect(view.recruiterEmail.body.includes(title)).toBe(false);
          expect(view.recruiterEmail.subject.includes(title)).toBe(false);
        }

        // Whisper on the hero card.
        const allowed = evidenceTexts(verdict);
        const whisper = view.card.whisper.text;
        // Under mask=1 the whisper is the masked copy of an evidence text (a board token such as
        // "iT" also masks the word "it"), so membership is checked on unmasked views only, as in
        // the Company_Page test below.
        if (!masked) expect(whisper === NO_SIGNALS_WHISPER || allowed.has(whisper)).toBe(true);
        expectClean("check whisper", whisper);

        // Empty states and fixed labels on the page.
        for (const row of view.evidence) if (row.emptyText !== undefined) expectClean("evidence empty state", row.emptyText);
        if (view.timeline.noHistoryText !== undefined) expectClean("timeline empty state", view.timeline.noHistoryText);
        expectClean("employer reply label", view.employerReply.label);
        expectClean("board link label", view.board.label);
      }),
      RUNS,
    );
  });

  it("Property 11: Voice in UI-authored text — Company_Page header stat lines, layoff line, whispers and empty state", () => {
    const inputArb = fc.record({ input: boardReportInputArb({ invalidSources: true }), masked: fc.boolean() });
    fc.assert(
      fc.property(inputArb, ({ input: { board, external, now }, masked }) => {
        const report = boardReport(board, external, now);
        const meta: CompanyResult["board"] = {
          provider: board.provider,
          board: board.board,
          sourceUrl: board.sourceUrl,
          retrievedAt: board.retrievedAt,
        };
        if (board.companyName !== undefined) meta.companyName = board.companyName;
        const postingsById = Object.fromEntries(board.postings.map((p) => [p.id, p]));
        const result: CompanyResult = { board: meta, report, postingsById, layoffs: external.layoffs ?? [] };
        const { view } = buildCompanyViewModel(result, { masked, registryOrder: [], log: () => {} });

        for (const stat of view.stats) {
          expectClean(`header stat ${stat.id}`, stat.text);
          expectClean(`header stat ${stat.id} label`, `${stat.figure} ${stat.label}`);
        }
        if (view.layoffs !== undefined) {
          expectClean("layoff line", view.layoffs.text);
          for (const n of view.layoffs.notices) expectClean("layoff notice", n.text);
        }
        if (view.emptyBoard !== undefined) expectClean("empty board", view.emptyBoard.text);

        const byKey = new Map(report.verdicts.map((v) => [`${v.ref.provider}:${v.ref.board ?? ""}:${v.ref.id}`, v]));
        for (const card of view.cards) {
          expectClean("card whisper", card.whisper.text);
          if (!masked) {
            const verdict = byKey.get(card.key);
            expect(verdict).toBeDefined();
            if (verdict === undefined) continue;
            const allowed = evidenceTexts(verdict);
            expect(card.whisper.text === NO_SIGNALS_WHISPER || allowed.has(card.whisper.text)).toBe(true);
          }
        }
      }),
      RUNS,
    );
  });
});
