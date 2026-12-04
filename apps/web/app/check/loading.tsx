// The Check_Page loading state (Requirement 4.7): "Summoning the record…" while the verdict loads.
//
// No live region here: the page has one Verdict_Announcer (Requirement 28.6), which announces the
// verdict once it arrives. `aria-busy` tells assistive technology the region is still filling.
// The candle is decoration; its flame only flickers when motion is allowed (styles/check.css).

import { SUMMONING } from "../../lib/messages";

export default function CheckLoading() {
  return (
    <div className="shell-inner check-page">
      <section className="check-loading" aria-busy="true" aria-labelledby="check-loading-title">
        <span className="check-loading__candle" aria-hidden="true">
          <span className="check-loading__flame" />
        </span>
        <h1 id="check-loading-title" className="check-loading__text">
          {SUMMONING}
        </h1>
      </section>
    </div>
  );
}
