"use client";

// LivingSwitch: "Show only the living" (Requirements 11.7, 28.4). A `<button role="switch">` whose
// state is `aria-checked`, also shown as visible "On"/"Off" text so it never relies on colour.
//
// Space and Enter are handled on keydown (and their default action prevented), so the switch
// toggles exactly once per key press in every browser and in jsdom, where `fireEvent.keyDown`
// does not synthesize a click. A pointer click toggles through `onClick`; a click that a browser
// still synthesizes from the same key press (detail 0, right after the key) is ignored.

import { useId, useRef, type KeyboardEvent, type MouseEvent } from "react";

export const LIVING_SWITCH_LABEL = "Show only the living";
export const LIVING_SWITCH_HINT = "Hides postings in the Haunted and Likely ghost bands.";

/** A click this soon after a key toggle, with no pointer (detail 0), is that key's echo. */
const KEY_ECHO_MS = 500;

export interface LivingSwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** Visible label; default "Show only the living". */
  label?: string | undefined;
  /** Visible hint, referenced by aria-describedby. */
  hint?: string | undefined;
  /** Extra class names for the wrapper. */
  className?: string | undefined;
}

function isToggleKey(key: string): boolean {
  return key === "Enter" || key === " " || key === "Spacebar";
}

export function LivingSwitch({
  checked,
  onChange,
  label = LIVING_SWITCH_LABEL,
  hint = LIVING_SWITCH_HINT,
  className,
}: LivingSwitchProps) {
  const hintId = `${useId()}-hint`;
  const lastKeyToggle = useRef(Number.NEGATIVE_INFINITY);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (!isToggleKey(event.key)) return;
    event.preventDefault();
    if (event.repeat) return;
    lastKeyToggle.current = Date.now();
    onChange(!checked);
  };

  const onKeyUp = (event: KeyboardEvent<HTMLButtonElement>): void => {
    // Firefox fires a button's Space click on keyup; the keydown already toggled.
    if (event.key === " " || event.key === "Spacebar") event.preventDefault();
  };

  const onClick = (event: MouseEvent<HTMLButtonElement>): void => {
    if (event.detail === 0 && Date.now() - lastKeyToggle.current < KEY_ECHO_MS) return;
    onChange(!checked);
  };

  return (
    <div className={className ? `living-switch ${className}` : "living-switch"}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={hintId}
        className="living-switch__control"
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
        onClick={onClick}
      >
        <span className="living-switch__track" aria-hidden="true">
          <span className="living-switch__thumb" />
        </span>
        <span className="living-switch__label">{label}</span>
        <span className="living-switch__state" aria-hidden="true">
          {checked ? "On" : "Off"}
        </span>
      </button>
      <p id={hintId} className="living-switch__hint">
        {hint}
      </p>
    </div>
  );
}

export default LivingSwitch;
