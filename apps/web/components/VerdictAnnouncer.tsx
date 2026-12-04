"use client";

// The single Verdict_Announcer: one `role="status"` `aria-live="polite"` region per page.
// The check page (verdict), the copy button ("Email copied") and the board grid ("Showing X of Y
// postings, page P of N") all announce through it, so screen readers never hear two regions
// compete. Requirements 28.6, 4.6, 7.7, 11.11.
//
// The region needs the `.visually-hidden` class from `styles/components.css`, which the root
// layout (task 8.6) imports.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

export type AnnounceFn = (message: string) => void;

const AnnounceContext = createContext<AnnounceFn | null>(null);

// Delay between clearing the region and writing the new text. Screen readers only announce a
// change, so repeating the same message needs an empty frame first.
const REANNOUNCE_DELAY_MS = 50;

export function AnnouncerProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(
    () => () => {
      if (timer.current !== undefined) clearTimeout(timer.current);
    },
    [],
  );

  const announce = useCallback<AnnounceFn>((next) => {
    const text = next.trim();
    if (timer.current !== undefined) clearTimeout(timer.current);
    setMessage("");
    if (text === "") return;
    timer.current = setTimeout(() => {
      timer.current = undefined;
      setMessage(text);
    }, REANNOUNCE_DELAY_MS);
  }, []);

  return (
    <AnnounceContext.Provider value={announce}>
      {children}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="visually-hidden"
        data-testid="verdict-announcer"
      >
        {message}
      </div>
    </AnnounceContext.Provider>
  );
}

/** Returns `announce(message)`. Outside an `AnnouncerProvider` it is a no-op (never throws). */
export function useAnnounce(): AnnounceFn {
  return useContext(AnnounceContext) ?? noop;
}

function noop(): void {}

/**
 * Drop-in for server-rendered pages: announces `message` after mount and whenever it changes.
 * Renders nothing itself; the text goes to the provider's single live region.
 */
export function Announce({ message }: { message: string }) {
  const announce = useAnnounce();
  useEffect(() => {
    announce(message);
  }, [announce, message]);
  return null;
}
