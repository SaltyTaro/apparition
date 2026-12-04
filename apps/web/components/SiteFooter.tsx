// The site footer: the Coverage_Statement (Requirement 27.1), where the evidence comes from, the
// voice rule, the census licence and the source code. Styles: `.site-footer` in styles/shell.css.

import { WEIGHTS } from "@apparition/core";
import { MaskedLink } from "./MaskProvider";

const REPO_URL = "https://github.com/SaltyTaro/apparition";
const CC_BY_URL = "https://creativecommons.org/licenses/by/4.0/";

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="shell-inner site-footer__inner">
        <p className="site-footer__coverage">{WEIGHTS.coverageStatement}</p>
        <div className="site-footer__notes">
          <p>
            Every fact links to its source (the company&apos;s own job-board feed, the Internet
            Archive or a state layoff notice) with the time we read it, in UTC. The score is
            deterministic, so anyone can check it again.
          </p>
          <p>
            We describe signals and evidence, never intent. Employers can{" "}
            <MaskedLink href="/about#employer-reply">reply or correct the record</MaskedLink>.
          </p>
          <p>
            <MaskedLink href="/census">Ghost Census</MaskedLink> data is published under{" "}
            <a href={CC_BY_URL} rel="license noopener noreferrer">
              CC BY 4.0
            </a>
            . Source code on{" "}
            <a href={REPO_URL} rel="noopener noreferrer">
              GitHub
            </a>
            .
          </p>
        </div>
      </div>
    </footer>
  );
}
