"use client";

// CopyEmailButton: copies the recruiter email and announces "Email copied" through the single
// Verdict_Announcer (Requirement 7.7).
//
// Copy path: `navigator.clipboard.writeText(text)` when available. If that is missing or rejects
// (an insecure context, a denied permission, jsdom), the button selects the read-only textarea
// named by `targetId` and tries `document.execCommand("copy")`. When that also fails, the email is
// left selected and the announcer says so, so the reader can copy it by hand.
//
// The visible label flips to "Copied" for a moment after a successful copy; the announcer carries
// the message for screen readers.

import { useEffect, useRef, useState } from "react";

import { EMAIL_COPIED } from "../lib/messages";
import { useAnnounce } from "./VerdictAnnouncer";

/** Announced when neither clipboard path worked and the text is left selected. */
export const EMAIL_SELECTED = "Email selected; press Ctrl+C or Cmd+C to copy it";

const COPIED_LABEL_MS = 2000;

export interface CopyEmailButtonProps {
  /** The exact text to copy (the textarea's value). */
  text: string;
  /** The id of the read-only textarea holding `text`, used by the fallback. */
  targetId: string;
  /** Button label. Default "Copy email". */
  label?: string;
  className?: string;
}

/** Selects the textarea and tries the legacy copy command. True when the browser says it copied. */
function copyBySelection(targetId: string): boolean {
  const el = document.getElementById(targetId);
  if (!(el instanceof HTMLTextAreaElement)) return false;
  el.focus();
  el.select();
  try {
    return typeof document.execCommand === "function" && document.execCommand("copy");
  } catch {
    return false;
  }
}

export function CopyEmailButton({ text, targetId, label = "Copy email", className }: CopyEmailButtonProps) {
  const announce = useAnnounce();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(
    () => () => {
      if (timer.current !== undefined) clearTimeout(timer.current);
    },
    [],
  );

  const done = (): void => {
    setCopied(true);
    announce(EMAIL_COPIED);
    if (timer.current !== undefined) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = undefined;
      setCopied(false);
    }, COPIED_LABEL_MS);
  };

  const onClick = async (): Promise<void> => {
    const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
    if (clipboard !== undefined && typeof clipboard.writeText === "function") {
      try {
        await clipboard.writeText(text);
        done();
        return;
      } catch {
        // Fall through to the selection fallback.
      }
    }
    if (copyBySelection(targetId)) {
      done();
      return;
    }
    announce(EMAIL_SELECTED);
  };

  return (
    <button
      type="button"
      className={className ?? "check-button check-button--primary"}
      aria-controls={targetId}
      data-copied={copied ? "true" : "false"}
      onClick={() => {
        void onClick();
      }}
    >
      {copied ? "Copied" : label}
    </button>
  );
}

export default CopyEmailButton;
