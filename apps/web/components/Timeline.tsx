// Timeline: the posting's life as a vertical candle-lit path (Requirements 6.1–6.7).
//
//   <section class="check-section timeline">
//     <h2>Timeline</h2>
//     <ol class="timeline-path">
//       <li class="timeline-stop" data-state="unknown" data-kind>   label: unknown   (no time, no plot)
//       <li class="timeline-stop" data-state="known" data-kind>     label, <time>, <SourceLink/>
//     </ol>
//     <p class="timeline-note">No archive sightings checked yet</p>
//   </section>
//
// Unknown entries (Requirement 6.6) are "stones" at the start of the path: they say "unknown"
// and carry no date, so nothing is plotted for them. Known events come from the Timeline_Builder
// already ordered by time. Server-compatible: no hooks, no "use client".

import type { TimelineView } from "../lib/view-models";
import { SourceLink } from "./SourceLink";

export interface TimelineProps {
  timeline: TimelineView;
  /** Section heading. Default "Timeline". */
  title?: string;
}

export function Timeline({ timeline, title = "Timeline" }: TimelineProps) {
  const { events, unknown, noHistoryText } = timeline;
  return (
    <section className="check-section timeline" aria-labelledby="timeline-title">
      <h2 id="timeline-title" className="check-section__title">
        {title}
      </h2>
      <ol className="timeline-path">
        {unknown.map((entry) => (
          <li key={`unknown-${entry.kind}`} className="timeline-stop" data-state="unknown" data-kind={entry.kind}>
            <span className="timeline-stop__marker" aria-hidden="true" />
            <div className="timeline-stop__plate">
              <p className="timeline-stop__label">{entry.label}</p>
              <p className="timeline-stop__time timeline-stop__time--unknown">{entry.text}</p>
            </div>
          </li>
        ))}
        {events.map((event, i) => (
          <li
            key={`${event.kind}-${event.at}-${i}`}
            className="timeline-stop"
            data-state="known"
            data-kind={event.kind}
          >
            <span className="timeline-stop__marker" aria-hidden="true" />
            <div className="timeline-stop__plate">
              <p className="timeline-stop__label">{event.label}</p>
              <p className="timeline-stop__time">
                <time dateTime={event.atIso}>{event.atText}</time>
              </p>
              <p className="timeline-stop__source">
                <SourceLink source={event.source} />
              </p>
            </div>
          </li>
        ))}
      </ol>
      {noHistoryText !== undefined ? <p className="timeline-note">{noHistoryText}</p> : null}
    </section>
  );
}

export default Timeline;
