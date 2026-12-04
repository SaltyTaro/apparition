// EvidenceList: the Check_Page ledger, one candlelit row per signal (Requirements 5.1–5.5, 26.3).
//
//   <section class="check-section evidence">
//     <h2>Evidence</h2>
//     <ol class="evidence-list">
//       <li class="evidence-row" data-signal data-sign="positive|zero|negative">
//         <div class="evidence-row__head"><h3>label</h3><span class="evidence-row__points">+12</span></div>
//         <ul class="evidence-row__items"><li>text <q class="source-quote">quote</q> <SourceLink/></li></ul>
//         or <p class="evidence-row__empty">No evidence found for this signal</p>
//       </li>
//     </ol>
//   </section>
//
// Rows come from `CheckViewModel.evidence` in Signal_Order, zero-point signals included. Items are
// already filtered to Citable_Sources by the view model (omissions are logged there, server-side).
// Source_Quotes appear only inside `<q>` (JetBrains Mono via `.source-quote`).
// Server-compatible: no hooks, no "use client".

import type { EvidenceRowView } from "../lib/view-models";
import { SourceLink } from "./SourceLink";

export interface EvidenceListProps {
  rows: readonly EvidenceRowView[];
  /** Section heading. Default "Evidence". */
  title?: string;
}

function sign(points: number): "positive" | "zero" | "negative" {
  if (!Number.isFinite(points) || points === 0) return "zero";
  return points > 0 ? "positive" : "negative";
}

function pointsWord(points: number): string {
  return Math.abs(points) === 1 ? "point" : "points";
}

export function EvidenceList({ rows, title = "Evidence" }: EvidenceListProps) {
  return (
    <section className="check-section evidence" aria-labelledby="evidence-title">
      <h2 id="evidence-title" className="check-section__title">
        {title}
      </h2>
      <ol className="evidence-list">
        {rows.map((row) => (
          <li key={row.signalId} className="evidence-row" data-signal={row.signalId} data-sign={sign(row.points)}>
            <div className="evidence-row__head">
              <h3 className="evidence-row__label">{row.label}</h3>
              <span className="evidence-row__points">
                {row.pointsText}
                <span className="visually-hidden"> {pointsWord(row.points)}</span>
              </span>
            </div>
            {row.items.length > 0 ? (
              <ul className="evidence-row__items">
                {row.items.map((item, i) => (
                  <li key={`${row.signalId}-${i}`} className="evidence-item">
                    <p className="evidence-item__text">{item.text}</p>
                    {item.quote !== undefined ? (
                      <p className="evidence-item__quote">
                        <q className="source-quote">{item.quote}</q>
                      </p>
                    ) : null}
                    <p className="evidence-item__source">
                      <SourceLink source={item.source} />
                    </p>
                  </li>
                ))}
              </ul>
            ) : row.emptyText !== undefined ? (
              <p className="evidence-row__empty">{row.emptyText}</p>
            ) : null}
          </li>
        ))}
      </ol>
    </section>
  );
}

export default EvidenceList;
