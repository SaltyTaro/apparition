// CountingScene: the census empty-state illustration. A friendly spectre at a desk, counting job
// postings into a ledger by lantern-light. Self-made inline SVG, decorative only (`aria-hidden`);
// the empty-state text sits beside it on a solid plate.
//
// Motion: the lantern glow breathes and the spectre floats slowly (no flashing). Both stop under
// `prefers-reduced-motion: reduce` (styles/census.css). Only SVG shapes are animated, never text.

export function CountingScene() {
  return (
    <svg
      className="census-scene"
      viewBox="0 0 480 300"
      role="presentation"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id="census-scene-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#f4b860" stopOpacity="0.55" />
          <stop offset="45%" stopColor="#c9772e" stopOpacity="0.18" />
          <stop offset="100%" stopColor="#c9772e" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="census-scene-body" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#d7ffe9" stopOpacity="0.95" />
          <stop offset="75%" stopColor="#d7ffe9" stopOpacity="0.55" />
          <stop offset="100%" stopColor="#d7ffe9" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="census-scene-fog" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#9fb4d8" stopOpacity="0" />
          <stop offset="100%" stopColor="#9fb4d8" stopOpacity="0.18" />
        </linearGradient>
      </defs>

      {/* Moon through a window */}
      <rect x="330" y="28" width="104" height="120" rx="52" fill="#141822" stroke="#252b38" strokeWidth="3" />
      <circle cx="394" cy="70" r="20" fill="#9fb4d8" opacity="0.55" />
      <circle cx="402" cy="64" r="18" fill="#141822" />
      <line x1="382" y1="30" x2="382" y2="146" stroke="#252b38" strokeWidth="3" />
      <line x1="332" y1="92" x2="432" y2="92" stroke="#252b38" strokeWidth="3" />

      {/* Lantern glow */}
      <circle className="census-scene__glow" cx="118" cy="168" r="110" fill="url(#census-scene-glow)" />

      {/* The spectre */}
      <g className="census-scene__spectre">
        <path
          d="M232 222 C226 150 238 96 286 96 C334 96 346 150 340 222 L328 210 L316 224 L304 210 L292 224 L280 210 L268 224 L256 210 L244 224 Z"
          fill="url(#census-scene-body)"
        />
        {/* Kind eyes and a small smile */}
        <ellipse cx="272" cy="140" rx="5" ry="7" fill="#0b0d12" />
        <ellipse cx="300" cy="140" rx="5" ry="7" fill="#0b0d12" />
        <path d="M278 158 Q286 165 294 158" stroke="#0b0d12" strokeWidth="3" fill="none" strokeLinecap="round" />
        {/* Arm holding a quill over the ledger */}
        <path d="M244 176 C226 186 214 196 204 208" stroke="#d7ffe9" strokeOpacity="0.8" strokeWidth="10" strokeLinecap="round" fill="none" />
        <path d="M204 208 L190 186" stroke="#f3ede2" strokeWidth="3" strokeLinecap="round" />
      </g>

      {/* Desk */}
      <rect x="40" y="226" width="400" height="12" rx="4" fill="#252b38" />
      <rect x="64" y="238" width="10" height="50" fill="#141822" />
      <rect x="406" y="238" width="10" height="50" fill="#141822" />

      {/* Ledger with tally marks */}
      <g>
        <path d="M150 226 L156 202 L222 198 L228 222 Z" fill="#f3ede2" opacity="0.9" />
        <path d="M150 226 L228 222 L226 226 Z" fill="#a7b0be" />
        <g stroke="#0b0d12" strokeWidth="2" strokeLinecap="round" opacity="0.75">
          <line x1="166" y1="206" x2="166" y2="218" />
          <line x1="171" y1="206" x2="171" y2="218" />
          <line x1="176" y1="206" x2="176" y2="218" />
          <line x1="181" y1="206" x2="181" y2="218" />
          <line x1="162" y1="214" x2="185" y2="209" />
          <line x1="194" y1="205" x2="194" y2="217" />
          <line x1="199" y1="205" x2="199" y2="217" />
        </g>
      </g>

      {/* Lantern */}
      <g>
        <path d="M104 132 Q118 118 132 132" stroke="#a7b0be" strokeWidth="3" fill="none" />
        <rect x="100" y="136" width="36" height="8" rx="2" fill="#252b38" />
        <rect x="104" y="144" width="28" height="70" rx="6" fill="#f4b860" opacity="0.22" stroke="#a7b0be" strokeWidth="2" />
        <path className="census-scene__flame" d="M118 160 C110 176 112 190 118 194 C124 190 126 176 118 160 Z" fill="#f4b860" />
        <rect x="98" y="214" width="40" height="12" rx="3" fill="#252b38" />
      </g>

      {/* A small stack of postings still to count */}
      <g opacity="0.85">
        <rect x="350" y="206" width="62" height="8" rx="2" fill="#a7b0be" />
        <rect x="354" y="198" width="58" height="8" rx="2" fill="#c3cad6" />
        <rect x="348" y="190" width="60" height="8" rx="2" fill="#a7b0be" />
        <rect x="352" y="182" width="56" height="8" rx="2" fill="#c3cad6" />
        <rect x="350" y="214" width="64" height="12" rx="2" fill="#9fb4d8" opacity="0.7" />
      </g>

      {/* Low fog */}
      <rect x="0" y="220" width="480" height="80" fill="url(#census-scene-fog)" />
    </svg>
  );
}

export default CountingScene;
