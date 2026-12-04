// The Home_Page example chips (Requirements 1.2, 24.9): exactly three posting links, one per
// provider, each built with `formatPostingUrl` from a recorded fixture board, so they always parse
// and work in Fixture_Mode. In Mask_Mode the view model has already turned the labels into
// "Company A posting", "Company B posting" and "Company C posting" on the server.
//
// Server-compatible: plain `next/link`s whose `href` (from the view model) already keeps `mask=1`.
// Styles: `.home-chips*` in styles/home.css (small tombstone-arch tags).

import Link from "next/link";
import type { ExampleBoard, ExampleChipView } from "../lib/view-models";

/**
 * Fixture_Mode's example boards (server/examples.ts; outside it, content/examples.json): the recorded
 * fixture boards (packages/core/test/fixtures/), in the order
 * Greenhouse, Lever, Ashby. The Greenhouse one is the demo path's first paste.
 */
export const HOME_EXAMPLE_BOARDS: readonly ExampleBoard[] = Object.freeze([
  { provider: "greenhouse", board: "airbnb", companyName: "Airbnb", postingId: "8357059" },
  { provider: "lever", board: "palantir", companyName: "Palantir", postingId: "ac978161-6f46-4f6b-ad9e-a258e642751c" },
  { provider: "ashby", board: "openai", companyName: "OpenAI", postingId: "240d459b-696d-43eb-8497-fab3e56ecd9b" },
]);

export interface ExampleChipsProps {
  chips: readonly ExampleChipView[];
  /** Visible lead-in before the chips. */
  label?: string;
}

export function ExampleChips({ chips, label = "Or try an example:" }: ExampleChipsProps) {
  if (chips.length === 0) return null;
  return (
    <div className="home-chips">
      <p className="home-chips__label" id="home-chips-label">
        {label}
      </p>
      <ul className="home-chips__list" aria-labelledby="home-chips-label">
        {chips.map((chip) => (
          <li key={`${chip.provider}-${chip.url}`} className="home-chips__item">
            <Link className="home-chip" href={chip.href} data-provider={chip.provider} prefetch={false}>
              <span className="home-chip__provider">{chip.providerLabel}</span>
              <span className="home-chip__label">{chip.label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default ExampleChips;
