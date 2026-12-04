"use client";

// The Home_Page intake (Requirements 1.1, 1.3–1.11, 24.7, 27.3): one labelled input that takes a
// posting link or a company name, classified with `classifyIntake` on submit.
//
//   posting              → navigate to /check?url=<encoded input> (plus mask=1)
//   company-name         → GET /api/resolve?q= (plus mask=1, so masked names come back)
//                            1 board → navigate to its Company_Page
//                            2+      → a list of links with provider and posting count
//                            0       → "No supported board found" + Coverage_Statement
//                            non-200 or no response → the UiError message (or the fixed
//                            upstream-error message) and a retry button
//   unsupported-url      → the Unsupported_Message + Coverage_Statement, never a score
//   posting-needs-board  → how to find the job's boards.greenhouse.io link
//   empty                → "Paste a posting link or type a company name", tied to the input
//                            with aria-describedby (and aria-invalid)
//
// In Mask_Mode the Resolve_API masks `board` and `companyName`; link targets stay real, so the
// Company_Page token is read back from each board's unmasked `sourceUrl`.
//
// Without JavaScript the form still works for posting links: it is a GET form to /check with the
// input named `url` (and a hidden `mask=1` in Mask_Mode).
//
// Testing (task 9.7): pass `fetch` to inject a stub (defaults to globalThis.fetch, read at call
// time) and mock `next/navigation`'s useRouter. Styles: `.intake*` in styles/home.css.

import type { Provider } from "@apparition/core";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { classifyIntake, isProvider } from "../lib/intake";
import { withMask } from "../lib/mask";
import {
  NEEDS_BOARD_MESSAGE,
  NO_SUPPORTED_BOARD,
  PASTE_LINK_OR_COMPANY,
  PROVIDER_LABEL,
  SUMMONING,
  UI_ERROR_MESSAGES,
  UNSUPPORTED_MESSAGE,
  UPSTREAM_ERROR_MESSAGE,
} from "../lib/messages";
import type { UiErrorKind } from "../lib/types";
import { useMasked } from "./MaskProvider";

/** One board from the Resolve_API, as the form uses it. */
export interface IntakeBoard {
  provider: Provider;
  /** Display name (masked in Mask_Mode). */
  name: string;
  postingCount: number;
  /** `/company/<provider>/<board>` (plus mask=1). */
  href: string;
}

export type IntakeOutcome =
  | { kind: "idle" }
  | { kind: "empty" }
  | { kind: "unsupported" }
  | { kind: "needs-board" }
  | { kind: "searching"; q: string }
  | { kind: "navigating"; text: string }
  | { kind: "boards"; q: string; boards: IntakeBoard[] }
  | { kind: "none"; q: string }
  | { kind: "error"; q: string; message: string };

export interface IntakeFormProps {
  /** The Coverage_Statement, shown with the unsupported and no-board messages. */
  coverage: string;
  /** Fetch used for the Resolve_API; defaults to globalThis.fetch. */
  fetch?: typeof fetch;
  /** Visible label of the input. */
  label?: string;
}

const UI_ERROR_KINDS: ReadonlySet<string> = new Set(Object.keys(UI_ERROR_MESSAGES));

/** Path segment after `marker` in a provider API URL, decoded, or undefined. */
function segmentAfter(pathname: string, marker: string): string | undefined {
  const parts = pathname.split("/").filter((p) => p !== "");
  const at = parts.indexOf(marker);
  const raw = at === -1 ? undefined : parts[at + 1];
  if (raw === undefined || raw === "") return undefined;
  try {
    return decodeURIComponent(raw);
  } catch {
    return undefined;
  }
}

/**
 * The real Board_Token from a board's API `sourceUrl` (unmasked in Mask_Mode):
 * Greenhouse `/v1/boards/<token>/jobs`, Lever `/v0/postings/<token>`, Ashby
 * `/posting-api/job-board/<token>`. Undefined when the URL doesn't have that shape.
 */
export function boardTokenFromSourceUrl(provider: Provider, sourceUrl: unknown): string | undefined {
  if (typeof sourceUrl !== "string") return undefined;
  let url: URL;
  try {
    url = new URL(sourceUrl);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:") return undefined;
  const marker = provider === "greenhouse" ? "boards" : provider === "lever" ? "postings" : "job-board";
  return segmentAfter(url.pathname, marker);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The boards in a 200 Resolve_API body, or undefined when the body has no `boards` array. */
export function parseResolveBoards(body: unknown, masked: boolean): IntakeBoard[] | undefined {
  if (!isRecord(body) || !Array.isArray(body.boards)) return undefined;
  const out: IntakeBoard[] = [];
  for (const item of body.boards as unknown[]) {
    if (!isRecord(item) || !isProvider(item.provider)) continue;
    const provider = item.provider;
    const shown = typeof item.board === "string" && item.board !== "" ? item.board : undefined;
    // Unmasked, `board` is the real token. Masked, it reads "Company A", so use the source URL.
    const token = masked
      ? boardTokenFromSourceUrl(provider, item.sourceUrl)
      : (shown ?? boardTokenFromSourceUrl(provider, item.sourceUrl));
    if (token === undefined || token === "") continue;
    const count =
      typeof item.postingCount === "number" && Number.isFinite(item.postingCount) ? item.postingCount : 0;
    const companyName =
      typeof item.companyName === "string" && item.companyName.trim() !== "" ? item.companyName.trim() : undefined;
    out.push({
      provider,
      // In Mask_Mode never fall back to the real token for display.
      name: companyName ?? shown ?? (masked ? "This company" : token),
      postingCount: count,
      href: withMask(`/company/${provider}/${encodeURIComponent(token)}`, masked),
    });
  }
  return out;
}

/** The UiError message in an error body, or the fixed upstream-error message (Requirement 1.11). */
export function errorMessageFrom(body: unknown): string {
  if (isRecord(body) && isRecord(body.error)) {
    const { kind, message } = body.error;
    if (typeof kind === "string" && UI_ERROR_KINDS.has(kind)) {
      const trimmed = typeof message === "string" ? message.trim() : "";
      if (trimmed !== "" && trimmed.length <= 300) return trimmed;
      return UI_ERROR_MESSAGES[kind as UiErrorKind];
    }
  }
  return UPSTREAM_ERROR_MESSAGE;
}

function postingCountText(n: number): string {
  return `${n} open ${n === 1 ? "posting" : "postings"}`;
}

export function IntakeForm({
  coverage,
  fetch: injectedFetch,
  label = "Posting link or company name",
}: IntakeFormProps) {
  const router = useRouter();
  const masked = useMasked();
  const [value, setValue] = useState("");
  const [outcome, setOutcome] = useState<IntakeOutcome>({ kind: "idle" });
  const requestSeq = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const baseId = useId();
  const inputId = `${baseId}-input`;
  const hintId = `${baseId}-hint`;
  const emptyId = `${baseId}-empty`;

  useEffect(() => () => controller.current?.abort(), []);

  /** Starts a new outcome and makes any in-flight resolve stale. */
  const settle = useCallback((next: IntakeOutcome) => {
    requestSeq.current += 1;
    controller.current?.abort();
    setOutcome(next);
  }, []);

  const resolve = useCallback(
    async (q: string) => {
      controller.current?.abort();
      const ac = new AbortController();
      controller.current = ac;
      const seq = ++requestSeq.current;
      setOutcome({ kind: "searching", q });

      let next: IntakeOutcome;
      try {
        const doFetch = injectedFetch ?? globalThis.fetch;
        const res = await doFetch(withMask(`/api/resolve?q=${encodeURIComponent(q)}`, masked), {
          headers: { Accept: "application/json" },
          signal: ac.signal,
        });
        let body: unknown;
        try {
          body = await res.json();
        } catch {
          body = undefined;
        }
        if (res.status !== 200) {
          next = { kind: "error", q, message: errorMessageFrom(body) };
        } else {
          const boards = parseResolveBoards(body, masked);
          const only = boards?.length === 1 ? boards[0] : undefined;
          if (boards === undefined) next = { kind: "error", q, message: UPSTREAM_ERROR_MESSAGE };
          else if (boards.length === 0) next = { kind: "none", q };
          else if (only !== undefined) {
            next = { kind: "navigating", text: `Opening the ${PROVIDER_LABEL[only.provider]} board for ${only.name}…` };
            if (seq === requestSeq.current) router.push(only.href);
          } else next = { kind: "boards", q, boards };
        }
      } catch {
        if (seq !== requestSeq.current) return;
        next = { kind: "error", q, message: UPSTREAM_ERROR_MESSAGE };
      }
      if (seq === requestSeq.current) setOutcome(next);
    },
    [injectedFetch, masked, router],
  );

  const onSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const intake = classifyIntake(value);
      switch (intake.kind) {
        case "posting":
          settle({ kind: "navigating", text: SUMMONING });
          router.push(withMask(`/check?url=${encodeURIComponent(value.trim())}`, masked));
          return;
        case "company-name":
          void resolve(intake.q);
          return;
        case "unsupported-url":
          settle({ kind: "unsupported" });
          return;
        case "posting-needs-board":
          settle({ kind: "needs-board" });
          return;
        case "empty":
          settle({ kind: "empty" });
          inputRef.current?.focus();
          return;
      }
    },
    [value, masked, resolve, router, settle],
  );

  const isEmpty = outcome.kind === "empty";
  const busy = outcome.kind === "searching" || outcome.kind === "navigating";

  return (
    <div className="intake">
      <form
        className="intake__form"
        action="/check"
        method="get"
        noValidate
        onSubmit={onSubmit}
        role="search"
        aria-label="Check a job posting"
      >
        <label className="intake__label" htmlFor={inputId}>
          {label}
        </label>
        <div className="intake__row">
          <input
            ref={inputRef}
            id={inputId}
            className="intake__input"
            name="url"
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            maxLength={2048}
            placeholder="https://boards.greenhouse.io/…"
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              if (outcome.kind === "empty") setOutcome({ kind: "idle" });
            }}
            aria-describedby={isEmpty ? `${emptyId} ${hintId}` : hintId}
            aria-invalid={isEmpty ? true : undefined}
          />
          {masked ? <input type="hidden" name="mask" value="1" /> : null}
          <button className="intake__button" type="submit" aria-busy={busy ? true : undefined}>
            {outcome.kind === "searching" ? "Searching…" : "Check it"}
          </button>
        </div>
        {isEmpty ? (
          <p id={emptyId} className="intake__empty">
            {PASTE_LINK_OR_COMPANY}
          </p>
        ) : null}
        <p id={hintId} className="intake__hint">
          A Greenhouse, Lever or Ashby job link, or a company name as it appears on its careers page.
        </p>
      </form>

      <div className="intake__result" aria-live="polite" data-outcome={outcome.kind}>
        <IntakeResult outcome={outcome} coverage={coverage} onRetry={(q) => void resolve(q)} />
      </div>
    </div>
  );
}

function IntakeResult({
  outcome,
  coverage,
  onRetry,
}: {
  outcome: IntakeOutcome;
  coverage: string;
  onRetry: (q: string) => void;
}) {
  switch (outcome.kind) {
    case "idle":
    case "empty":
      return null;
    case "searching":
      return <p className="intake__status">Searching the Greenhouse, Lever and Ashby boards…</p>;
    case "navigating":
      return <p className="intake__status">{outcome.text}</p>;
    case "unsupported":
      return (
        <div className="intake__message">
          <p className="intake__message-title">{UNSUPPORTED_MESSAGE}</p>
          <p className="intake__coverage">{coverage}</p>
        </div>
      );
    case "needs-board":
      return (
        <div className="intake__message">
          <p className="intake__message-title">{NEEDS_BOARD_MESSAGE}</p>
          <p className="intake__detail">
            This link is a job on the company&rsquo;s own site. Its Greenhouse copy lives at an address
            starting with <span className="intake__mono">boards.greenhouse.io/</span> or{" "}
            <span className="intake__mono">job-boards.greenhouse.io/</span>; the &ldquo;Apply&rdquo;
            page often shows it. Paste that link here.
          </p>
        </div>
      );
    case "none":
      return (
        <div className="intake__message">
          <p className="intake__message-title">{NO_SUPPORTED_BOARD}</p>
          <p className="intake__coverage">{coverage}</p>
        </div>
      );
    case "boards":
      return (
        <div className="intake__message">
          <p className="intake__message-title">
            We found {outcome.boards.length} boards with that name. Pick one to open:
          </p>
          <ul className="intake__boards">
            {outcome.boards.map((b) => (
              <li key={b.href} className="intake__board">
                <Link className="intake__board-link" href={b.href} prefetch={false}>
                  <span className="intake__board-name">{b.name}</span>
                  <span className="intake__board-meta">
                    {PROVIDER_LABEL[b.provider]} · {postingCountText(b.postingCount)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      );
    case "error":
      return (
        <div className="intake__message" data-error="true">
          <p className="intake__message-title">{outcome.message}</p>
          <button type="button" className="intake__retry" onClick={() => onRetry(outcome.q)}>
            Try again
          </button>
        </div>
      );
  }
}

export default IntakeForm;
