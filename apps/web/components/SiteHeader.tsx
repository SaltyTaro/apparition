// The site header: the Apparition wordmark (Fraunces, with a small lantern-lit spectre) and the
// main navigation. Styles: `.site-header`, `.wordmark` in styles/shell.css.

import { MaskedLink } from "./MaskProvider";
import { SiteNav } from "./SiteNav";

/** A friendly spectre holding a lantern. Decorative; the glow is an SVG gradient, not a filter. */
function WordmarkMark() {
  return (
    <svg
      className="wordmark__mark"
      viewBox="0 0 40 40"
      width="36"
      height="36"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id="wordmark-lantern-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#f4b860" stopOpacity="0.55" />
          <stop offset="60%" stopColor="#c9772e" stopOpacity="0.18" />
          <stop offset="100%" stopColor="#c9772e" stopOpacity="0" />
        </radialGradient>
      </defs>
      {/* lantern light, behind the spectre's raised hand */}
      <circle cx="30" cy="24" r="10" fill="url(#wordmark-lantern-glow)" />
      {/* the spectre: a rounded hood and a scalloped hem */}
      <path
        d="M17 5c-6.1 0-10 4.6-10 10.6V34l3.4-2.6 3.3 2.6 3.3-2.6 3.3 2.6 3.4-2.6 3.3 2.6V15.6C27 9.6 23.1 5 17 5z"
        fill="#d7ffe9"
      />
      <ellipse cx="13.6" cy="16.5" rx="1.6" ry="2.2" fill="#0b0d12" />
      <ellipse cx="20.4" cy="16.5" rx="1.6" ry="2.2" fill="#0b0d12" />
      {/* the lantern: a handle, a little cage and its flame */}
      <path d="M28.6 19.5v-1.7a1.4 1.4 0 0 1 2.8 0v1.7" fill="none" stroke="#c3cad6" strokeWidth="1" />
      <rect x="27.4" y="19.5" width="5.2" height="7" rx="1.4" fill="#141822" stroke="#c3cad6" strokeWidth="1" />
      <path d="M30 21.2c1.1 1.2 1.3 2.2.9 3.1a1 1 0 0 1-1.8 0c-.4-.9-.2-1.9.9-3.1z" fill="#f4b860" />
    </svg>
  );
}

export function SiteHeader() {
  return (
    <header className="site-header">
      <div className="shell-inner site-header__inner">
        <MaskedLink href="/" className="wordmark">
          <WordmarkMark />
          <span className="wordmark__text">Apparition</span>
        </MaskedLink>
        <SiteNav />
      </div>
    </header>
  );
}
