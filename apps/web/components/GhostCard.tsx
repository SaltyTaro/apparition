"use client";

// GhostCard: one posting drawn as a ghost at its score, without ever dimming its text.
// design.md "Component: GhostCard"; the DOM and attribute contract is at the top of
// styles/ghost.css. Requirements 4.1, 4.4, 4.5, 12.6, 13.1, 13.4, 13.5, 14.6, 14.7, 14.12, 29.4.
//
//   <article class="ghost-card" data-size data-band data-lit [data-visible] [data-entrance]
//            style="--lit: 0..1" aria-labelledby=<title> aria-describedby=<whisper>>
//     <div class="ghost-art" aria-hidden="true" style=artStyleVars(…) [data-drift] [data-flicker]/>
//     <div class="ghost-plate">
//       <hN class="ghost-title"><a href>title</a></hN>
//       <p class="ghost-meta">locations · open for N days</p>
//       <p class="band-label">Haunted · 62</p>
//       <p class="whisper" data-lit>text <SourceLink/></p>
//     </div>
//   </article>
//
// Rules kept here:
//   - Only `.ghost-art` gets the ghost style, and only as custom properties. No element that holds
//     text gets inline opacity, filter or transform; the article's only inline style is `--lit`.
//   - The whisper is always rendered and always referenced by aria-describedby; the lantern only
//     flips `data-lit`, which CSS turns into a clip-path reveal and a glow.
//   - Renders the same markup on the server (renderToStaticMarkup) and on first client render.
//     Reduced-motion detection and the hero entrance happen in effects after mount.

import { createElement, useEffect, useId, useState, type CSSProperties } from "react";

import { scoreLabel } from "../lib/bands";
import { isCitable } from "../lib/citations";
import { artStyleVars, ghostStyle } from "../lib/ghost-style";
import { LIT_THRESHOLD } from "../lib/lantern";
import type { CardModel } from "../lib/types";
import { SourceLink } from "./SourceLink";

export type GhostCardSize = "grid" | "hero";

export interface GhostCardProps {
  card: CardModel;
  size: GhostCardSize;
  /**
   * Lantern intensity 0..1. Defaults to 1 for a hero card (the /check page has no lantern) and 0
   * for a grid card. Non-finite values count as 0; values outside 0..1 are clamped.
   */
  lit?: number | undefined;
  /**
   * Whether the card is on the current page and in the viewport. `false` pauses the art's
   * animation (Requirement 29.4). Omitted: no attribute, the art runs.
   */
  visible?: boolean | undefined;
  /**
   * Explicit reduced-motion setting (tests, or a page that already knows). When omitted, the card
   * reads `prefers-reduced-motion` with matchMedia after mount; CSS handles it before that.
   */
  reducedMotion?: boolean | undefined;
  /** Heading level of the title. Default 3 (cards sit under a page or section h2). */
  headingLevel?: 2 | 3 | 4 | undefined;
}

/** React's CSSProperties has no custom properties; this adds `--name` keys to it. */
type CssVarStyle = CSSProperties & { [name: `--${string}`]: string };

/** Turns a record of custom properties into a `style` value React accepts. */
function cssVars(vars: Readonly<Record<`--${string}`, string>>): CssVarStyle {
  return { ...vars };
}

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/** `prefers-reduced-motion` on the client; `undefined` until known or when overridden. */
function useReducedMotionPreference(override: boolean | undefined): boolean | undefined {
  const [detected, setDetected] = useState<boolean | undefined>(undefined);

  useEffect(() => {
    if (override !== undefined) return;
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(REDUCED_MOTION_QUERY);
    const update = (): void => setDetected(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, [override]);

  return override ?? detected;
}

/** Waits two animation frames, so the browser paints the solid ghost before it fades. */
function afterTwoFrames(callback: () => void): () => void {
  if (typeof requestAnimationFrame !== "function") {
    const timer = setTimeout(callback, 32);
    return () => clearTimeout(timer);
  }
  let second = 0;
  const first = requestAnimationFrame(() => {
    second = requestAnimationFrame(callback);
  });
  return () => {
    cancelAnimationFrame(first);
    if (second !== 0) cancelAnimationFrame(second);
  };
}

/** Clamps a lantern intensity to 0..1; anything non-finite is 0. */
function clampLit(lit: number): number {
  return Number.isFinite(lit) ? Math.min(1, Math.max(0, lit)) : 0;
}

/** "open for 1 day", "open for 525 days", or "age unknown" when the age is missing. */
export function ageText(ageDays: number | undefined): string {
  if (ageDays === undefined || !Number.isFinite(ageDays) || ageDays < 0) return "age unknown";
  const days = Math.floor(ageDays);
  return `open for ${days} ${days === 1 ? "day" : "days"}`;
}

/** The mist meta line: the locations, then the age. */
export function metaText(card: Pick<CardModel, "locations" | "ageDays">): string {
  const places = (card.locations ?? []).map((l) => l.trim()).filter((l) => l !== "");
  return [...(places.length > 0 ? [places.join(", ")] : []), ageText(card.ageDays)].join(" · ");
}

export function GhostCard({
  card,
  size,
  lit,
  visible,
  reducedMotion: reducedMotionProp,
  headingLevel = 3,
}: GhostCardProps) {
  const id = useId();
  const titleId = `${id}-title`;
  const whisperId = `${id}-whisper`;

  const preference = useReducedMotionPreference(reducedMotionProp);
  const reducedMotion = preference ?? false;

  // Hero entrance (Requirements 4.4, 4.5): "pending" holds the art solid, then two frames after
  // mount it becomes "done" and CSS transitions it to its ghost style over 1.2 s. With reduced
  // motion it is "done" at once, so the final style applies with no transition.
  const isHero = size === "hero";
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    if (!isHero || entered) return;
    if (preference === true) {
      setEntered(true);
      return;
    }
    return afterTwoFrames(() => setEntered(true));
  }, [isHero, entered, preference]);
  const entrance = isHero ? (entered || preference === true ? "done" : "pending") : undefined;

  const intensity = clampLit(lit ?? (isHero ? 1 : 0));
  const isLit = intensity >= LIT_THRESHOLD ? "true" : "false";

  const vars = artStyleVars(ghostStyle(card.score, { reducedMotion }));
  const drifts = Number.parseFloat(vars["--drift"]) > 0;
  const flickers = vars["--flicker-delay"] !== "none";

  const { whisper } = card;
  const cited = isCitable({ sourceUrl: whisper.sourceUrl, retrievedAt: whisper.retrievedAt });

  const title = createElement(
    `h${headingLevel}`,
    { className: "ghost-title", id: titleId },
    <a href={card.href}>{card.title}</a>,
  );

  return (
    <article
      className="ghost-card"
      data-size={size}
      data-band={card.band}
      data-lit={isLit}
      data-visible={visible === undefined ? undefined : String(visible)}
      data-entrance={entrance}
      style={cssVars({ "--lit": String(intensity) })}
      aria-labelledby={titleId}
      aria-describedby={whisperId}
    >
      <div
        className="ghost-art"
        aria-hidden="true"
        style={cssVars({ ...vars })}
        data-drift={drifts ? "on" : undefined}
        data-flicker={flickers ? "on" : undefined}
      />
      <div className="ghost-plate">
        {title}
        <p className="ghost-meta">{metaText(card)}</p>
        <p className="band-label">{scoreLabel(card.band, card.score)}</p>
        <p className="whisper" id={whisperId} data-lit={isLit}>
          {whisper.text}
          {cited ? (
            <>
              {" "}
              <SourceLink url={whisper.sourceUrl} at={whisper.retrievedAt} displayUrl={whisper.displayUrl}
                title={whisper.titleText}
              />
            </>
          ) : null}
        </p>
      </div>
    </article>
  );
}

export default GhostCard;
