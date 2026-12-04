"use client";

// Lantern: the pointer and keyboard light over the Company_Page grid (design.md "Component:
// Lantern and BoardGrid"; Requirements 14.5, 14.8, 29.2, 29.3, 29.4). The DOM contract is at the
// top of styles/ghost.css:
//
//   <div class="lantern-field">                       wraps the grid; clips the light to it
//     <div class="lantern-overlay" aria-hidden="true" data-active="true|false"
//          style="--lx: <px>; --ly: <px>"/>          relative to the field's top-left corner
//     …cards, each wrapped in an element with data-lantern-key="<card key>"…
//   </div>
//
// How it works:
//   - One overlay element, moved only by `transform` (CSS reads --lx/--ly). Pointer events store the
//     latest point and schedule at most one requestAnimationFrame; the frame writes --lx/--ly and
//     computes `lanternIntensity` for the cards that are on the current page AND intersecting the
//     viewport (IntersectionObserver), so at most PAGE_SIZE rects are read per frame.
//   - React never renders the overlay's `style`, so writing --lx/--ly directly never fights React.
//   - Keyboard focus anywhere inside a card (focusin) lights that card at 1; the --candle-amber
//     ring comes from `.ghost-card:has(:focus-visible)` in ghost.css. Pointer leaving the field
//     clears the point and every pointer intensity, and keeps the focused card lit.
//   - Off-screen cards get `visible(key) === false`, which GhostCard turns into
//     `data-visible="false"` (paused art). Before the observer reports, `visible` is undefined.
//   - `disabled` (reduced motion) turns the pointer light off; focus lighting still works.
//     Touch pointers are ignored: on `hover: none` screens CSS simply shows every whisper.

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
} from "react";

import { lanternIntensity, type Point } from "../lib/lantern";

/** The attribute that marks a card wrapper inside the lantern field. Value: the card key. */
export const LANTERN_KEY_ATTR = "data-lantern-key";

export interface LanternRenderState {
  /** Lantern intensity 0..1 for a card on the current page (1 when it holds focus). */
  lit(key: string): number;
  /** Whether the card intersects the viewport; undefined until the observer has reported. */
  visible(key: string): boolean | undefined;
  /** The key of the card that holds keyboard focus, if any. */
  focusedKey: string | undefined;
}

export interface LanternProps {
  /** Keys of the cards rendered on the current page, in order. */
  keys: readonly string[];
  /**
   * Turns the pointer light off (reduced motion). Focus lighting stays. When omitted, the lantern
   * reads `prefers-reduced-motion` after mount.
   */
  disabled?: boolean | undefined;
  /** Extra class names for the field. */
  className?: string | undefined;
  /** Renders the cards; wrap each in an element with `data-lantern-key={card.key}`. */
  children: (state: LanternRenderState) => ReactNode;
}

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/**
 * `prefers-reduced-motion: reduce` on the client. Returns `override` when given; otherwise
 * `undefined` until mounted, then the live media-query value.
 */
export function useReducedMotion(override?: boolean): boolean | undefined {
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

/** Two decimals: enough for a smooth glow, and fewer re-renders while the pointer creeps. */
function quantize(value: number): number {
  return Math.round(value * 100) / 100;
}

function sameIntensities(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): boolean {
  if (a.size !== b.size) return false;
  for (const [key, value] of a) if (b.get(key) !== value) return false;
  return true;
}

/** The card key of the wrapper holding `node`, if it is inside `field`. */
function keyOf(field: HTMLElement | null, node: EventTarget | null): string | undefined {
  if (field === null || !(node instanceof Element) || !field.contains(node)) return undefined;
  const wrapper = node.closest(`[${LANTERN_KEY_ATTR}]`);
  if (wrapper === null || !field.contains(wrapper)) return undefined;
  return wrapper.getAttribute(LANTERN_KEY_ATTR) ?? undefined;
}

const NO_INTENSITIES: ReadonlyMap<string, number> = new Map();
const NO_VISIBILITY: ReadonlyMap<string, boolean> = new Map();

export function Lantern({ keys, disabled: disabledProp, className, children }: LanternProps) {
  const disabled = useReducedMotion(disabledProp) ?? false;

  const fieldRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  /** Latest pointer position in viewport (client) coordinates; undefined when outside. */
  const pointRef = useRef<Point | undefined>(undefined);
  const frameRef = useRef(0);
  /** Card wrappers on the current page, by key. */
  const elementsRef = useRef<Map<string, Element>>(new Map());
  /** Mirror of `visibility` for the frame callback; null when IntersectionObserver is missing. */
  const visibilityRef = useRef<ReadonlyMap<string, boolean> | null>(NO_VISIBILITY);

  const [intensities, setIntensities] = useState<ReadonlyMap<string, number>>(NO_INTENSITIES);
  const [visibility, setVisibility] = useState<ReadonlyMap<string, boolean>>(NO_VISIBILITY);
  const [focusedKey, setFocusedKey] = useState<string | undefined>(undefined);
  const [active, setActive] = useState(false);

  const frame = useCallback((): void => {
    frameRef.current = 0;
    const point = pointRef.current;
    const field = fieldRef.current;
    const overlay = overlayRef.current;

    if (field !== null && overlay !== null) {
      if (point !== undefined) {
        const origin = field.getBoundingClientRect();
        overlay.style.setProperty("--lx", `${Math.round(point.x - origin.left)}px`);
        overlay.style.setProperty("--ly", `${Math.round(point.y - origin.top)}px`);
      } else {
        overlay.style.removeProperty("--lx");
        overlay.style.removeProperty("--ly");
      }
    }

    const next = new Map<string, number>();
    if (point !== undefined) {
      const seen = visibilityRef.current;
      for (const [key, element] of elementsRef.current) {
        // Only cards that intersect the viewport (all of them if there is no observer).
        if (seen !== null && seen.get(key) !== true) continue;
        const value = quantize(lanternIntensity(element.getBoundingClientRect(), point));
        if (value > 0) next.set(key, value);
      }
    }
    setIntensities((prev) => (sameIntensities(prev, next) ? prev : next));
  }, []);

  /** At most one frame in flight; later pointer events just update `pointRef`. */
  const schedule = useCallback((): void => {
    if (frameRef.current !== 0) return;
    if (typeof requestAnimationFrame !== "function") {
      frame();
      return;
    }
    frameRef.current = requestAnimationFrame(frame);
  }, [frame]);

  useEffect(
    () => () => {
      if (frameRef.current !== 0 && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(frameRef.current);
      }
      frameRef.current = 0;
    },
    [],
  );

  // Track the current page's card wrappers and whether each intersects the viewport.
  const keySignature = keys.join("\n");
  useEffect(() => {
    const field = fieldRef.current;
    const elements = new Map<string, Element>();
    if (field !== null) {
      for (const element of field.querySelectorAll(`[${LANTERN_KEY_ATTR}]`)) {
        const key = element.getAttribute(LANTERN_KEY_ATTR);
        if (key !== null) elements.set(key, element);
      }
    }
    elementsRef.current = elements;

    if (typeof IntersectionObserver !== "function") {
      visibilityRef.current = null;
      setVisibility(NO_VISIBILITY);
      schedule();
      return;
    }

    visibilityRef.current = NO_VISIBILITY;
    setVisibility(NO_VISIBILITY);
    const observer = new IntersectionObserver((entries) => {
      const current = visibilityRef.current ?? NO_VISIBILITY;
      let next: Map<string, boolean> | undefined;
      for (const entry of entries) {
        const key = entry.target.getAttribute(LANTERN_KEY_ATTR);
        if (key === null || !elements.has(key)) continue;
        if (current.get(key) === entry.isIntersecting && next === undefined) continue;
        next ??= new Map(current);
        next.set(key, entry.isIntersecting);
      }
      if (next === undefined) return;
      visibilityRef.current = next;
      setVisibility(next);
      if (pointRef.current !== undefined) schedule();
    });
    for (const element of elements.values()) observer.observe(element);
    if (pointRef.current !== undefined) schedule();
    return () => observer.disconnect();
    // keySignature stands for `keys`: re-scan only when the set of rendered cards changes.
  }, [keySignature, schedule]);

  // Scrolling or resizing moves cards under a still pointer.
  useEffect(() => {
    if (disabled || typeof window === "undefined") return;
    const onMove = (): void => {
      if (pointRef.current !== undefined) schedule();
    };
    window.addEventListener("scroll", onMove, { passive: true });
    window.addEventListener("resize", onMove, { passive: true });
    return () => {
      window.removeEventListener("scroll", onMove);
      window.removeEventListener("resize", onMove);
    };
  }, [disabled, schedule]);

  // Reduced motion switched on: put the light out (focus lighting is unaffected).
  useEffect(() => {
    if (!disabled) return;
    pointRef.current = undefined;
    setActive(false);
    schedule();
  }, [disabled, schedule]);

  const onPointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>): void => {
      if (disabled || event.pointerType === "touch") return;
      pointRef.current = { x: event.clientX, y: event.clientY };
      setActive(true);
      schedule();
    },
    [disabled, schedule],
  );

  const onPointerLeave = useCallback((): void => {
    if (pointRef.current === undefined) return;
    pointRef.current = undefined;
    setActive(false);
    schedule();
  }, [schedule]);

  const onFocus = useCallback((event: FocusEvent<HTMLDivElement>): void => {
    setFocusedKey(keyOf(fieldRef.current, event.target));
  }, []);

  const onBlur = useCallback((event: FocusEvent<HTMLDivElement>): void => {
    // Moving to another card: its focus event sets the new key. Leaving the cards: clear it.
    setFocusedKey(keyOf(fieldRef.current, event.relatedTarget));
  }, []);

  const state = useMemo<LanternRenderState>(
    () => ({
      lit: (key) => (key === focusedKey ? 1 : (intensities.get(key) ?? 0)),
      visible: (key) => visibility.get(key),
      focusedKey,
    }),
    [focusedKey, intensities, visibility],
  );

  return (
    <div
      ref={fieldRef}
      className={className ? `lantern-field ${className}` : "lantern-field"}
      data-lantern={disabled ? "off" : "on"}
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
      onFocus={onFocus}
      onBlur={onBlur}
    >
      <div
        ref={overlayRef}
        className="lantern-overlay"
        aria-hidden="true"
        data-active={active && !disabled ? "true" : "false"}
      />
      {children(state)}
    </div>
  );
}

export default Lantern;
