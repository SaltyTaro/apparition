"use client";

// BoardGrid: the Company_Page grid of ghost cards with its sort, search, "Show only the living"
// switch and pagination (design.md "Component: Lantern and BoardGrid"; Requirements 11.1,
// 11.10–11.14, 14.5, 14.8, 28.4, 28.5, 29.1–29.4).
//
// - The server passes every counted posting's CardModel, already masked. Filtering, searching,
//   sorting and paging run here with `boardView`, so only the current page (≤ PAGE_SIZE = 60
//   cards) is ever in the DOM.
// - Local state is the source of truth, seeded from `initial` (the page's searchParams). Each change
//   is written to the URL with `router.replace` (`sort`, `q`, `living`, `page`, plus `mask=1` in
//   Mask_Mode). Typing in the search box waits 250 ms before writing the URL and announcing, so
//   a screen reader hears one result count and not one per keystroke.
// - Sort, search and switch changes announce "Showing X of Y postings, page P of N" through the
//   single Verdict_Announcer: X = postings matching the filters, Y = all postings on the board.
// - next/navigation use is limited to useRouter, usePathname and useSearchParams, so tests can
//   stub them.

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type MouseEvent,
} from "react";

import { boardView } from "../lib/board-view";
import { parseBoardQuery, parseMask, MAX_QUERY_LENGTH } from "../lib/intake";
import { withMask } from "../lib/mask";
import { CLEAR_FILTERS, NO_MATCHING_POSTINGS, resultsAnnouncement } from "../lib/messages";
import type { BoardQuery, CardModel, SortKey } from "../lib/types";
import { GhostCard } from "./GhostCard";
import { LANTERN_KEY_ATTR, Lantern, useReducedMotion } from "./Lantern";
import { LivingSwitch } from "./LivingSwitch";
import { useMasked } from "./MaskProvider";
import { useAnnounce } from "./VerdictAnnouncer";

export interface BoardGridProps {
  /** Every counted posting on the board, already masked (hrefs keep `mask=1`). */
  cards: readonly CardModel[];
  /** The grid state from the page's searchParams (`parseBoardQuery`). */
  initial: BoardQuery;
  /** Explicit reduced-motion setting; omitted: read `prefers-reduced-motion` after mount. */
  reducedMotion?: boolean | undefined;
  /** Visible heading of the grid section. Default "The postings". */
  heading?: string | undefined;
}

/** How long typing waits before the URL and the announcer catch up. */
export const SEARCH_SETTLE_MS = 250;

export const SORT_OPTIONS: readonly { value: SortKey; label: string }[] = [
  { value: "score", label: "Most ghost signals first" },
  { value: "age", label: "Open longest first" },
];

type Change = "now" | "typing" | "page";

/** Search text as the Board_View uses it: trimmed and capped at 100 characters. */
function normalizeSearch(raw: string): string {
  return parseBoardQuery({ q: raw }).q;
}

/** The grid URL for a query: `?sort=&q=&living=1&page=`, then `mask=1` in Mask_Mode. */
export function boardHref(pathname: string, query: BoardQuery, masked: boolean): string {
  const params = new URLSearchParams();
  params.set("sort", query.sort);
  if (query.q !== "") params.set("q", query.q);
  if (query.livingOnly) params.set("living", "1");
  params.set("page", String(query.page));
  return withMask(`${pathname}?${params.toString()}`, masked);
}

/** Page numbers to show: first, last and current ± 2, with `"gap"` where numbers are skipped. */
export function pageWindow(current: number, pageCount: number): (number | "gap")[] {
  const wanted = new Set<number>([1, pageCount]);
  for (let p = current - 2; p <= current + 2; p += 1) if (p >= 1 && p <= pageCount) wanted.add(p);
  const sorted = [...wanted].sort((a, b) => a - b);
  const out: (number | "gap")[] = [];
  let prev = 0;
  for (const p of sorted) {
    if (p - prev === 2) out.push(p - 1);
    else if (p - prev > 2) out.push("gap");
    out.push(p);
    prev = p;
  }
  return out;
}

/** A plain left click (no modifier keys), which the grid handles without a navigation. */
function isPlainClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return (
    event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
  );
}

interface BoardCardProps {
  card: CardModel;
  lit: number;
  visible: boolean | undefined;
  reducedMotion: boolean | undefined;
}

/** One card in its list item; memoized so a lantern frame re-renders only the cards it changed. */
const BoardCard = memo(function BoardCard({ card, lit, visible, reducedMotion }: BoardCardProps) {
  const wrapper = { [LANTERN_KEY_ATTR]: card.key };
  return (
    <li className="board-cards__item" {...wrapper}>
      <GhostCard card={card} size="grid" lit={lit} visible={visible} reducedMotion={reducedMotion} />
    </li>
  );
});

export function BoardGrid({ cards, initial, reducedMotion: reducedMotionProp, heading }: BoardGridProps) {
  const router = useRouter();
  const pathname = usePathname() ?? "";
  const searchParams = useSearchParams();
  const maskedContext = useMasked();
  const masked = maskedContext || parseMask(searchParams);
  const announce = useAnnounce();
  const reducedMotion = useReducedMotion(reducedMotionProp);

  const ids = useId();
  const headingId = `${ids}-heading`;
  const sortId = `${ids}-sort`;
  const searchId = `${ids}-search`;
  const countId = `${ids}-count`;

  const [query, setQuery] = useState<BoardQuery>(() => ({
    ...initial,
    q: normalizeSearch(initial.q),
  }));
  const [searchText, setSearchText] = useState(initial.q);

  const view = useMemo(() => boardView(cards, query), [cards, query]);
  const keys = useMemo(() => view.items.map((c) => c.key), [view]);

  const change = useRef<Change | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const focusSearchNext = useRef(false);

  useEffect(
    () => () => {
      if (timer.current !== undefined) clearTimeout(timer.current);
    },
    [],
  );

  // Write each change to the URL; announce sort, search and switch changes (not page turns).
  useEffect(() => {
    const kind = change.current;
    if (kind === null) return;
    change.current = null;

    const href = boardHref(pathname, { ...query, page: view.page }, masked);
    const message =
      kind === "page" ? undefined : resultsAnnouncement(view.total, cards.length, view.page, view.pageCount);
    const run = (): void => {
      timer.current = undefined;
      router.replace(href, { scroll: false });
      if (message !== undefined) announce(message);
    };

    if (timer.current !== undefined) clearTimeout(timer.current);
    if (kind === "typing") timer.current = setTimeout(run, SEARCH_SETTLE_MS);
    else run();

    if (kind === "page") {
      const target = headingRef.current;
      target?.focus({ preventScroll: true });
      if (target !== null && typeof target.scrollIntoView === "function") {
        target.scrollIntoView({ block: "start", behavior: reducedMotion === false ? "smooth" : "auto" });
      }
    }
    if (focusSearchNext.current) {
      focusSearchNext.current = false;
      searchRef.current?.focus();
    }
  }, [query, view, cards.length, pathname, masked, router, announce, reducedMotion]);

  const update = useCallback((next: Partial<BoardQuery>, kind: Change): void => {
    change.current = kind;
    setQuery((prev) => ({ ...prev, ...next }));
  }, []);

  const onSort = (event: ChangeEvent<HTMLSelectElement>): void => {
    const sort: SortKey = event.target.value === "age" ? "age" : "score";
    if (sort !== query.sort) update({ sort, page: 1 }, "now");
  };

  const onSearch = (event: ChangeEvent<HTMLInputElement>): void => {
    const raw = event.target.value;
    setSearchText(raw);
    const q = normalizeSearch(raw);
    if (q !== query.q) update({ q, page: 1 }, "typing");
  };

  const onSearchSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
  };

  const onLiving = (livingOnly: boolean): void => {
    update({ livingOnly, page: 1 }, "now");
  };

  const onClear = (): void => {
    setSearchText("");
    focusSearchNext.current = true;
    update({ q: "", livingOnly: false, page: 1 }, "now");
  };

  const goToPage = (page: number) => (event: MouseEvent<HTMLAnchorElement>) => {
    if (!isPlainClick(event)) return;
    event.preventDefault();
    if (page !== view.page) update({ page }, "page");
  };

  const hrefFor = (page: number): string => boardHref(pathname, { ...query, page }, masked);
  const countText = resultsAnnouncement(view.total, cards.length, view.page, view.pageCount);
  const filteredEmpty = view.total === 0;

  return (
    <section className="board-grid" aria-labelledby={headingId}>
      <div className="board-grid__head">
        <h2 id={headingId} ref={headingRef} tabIndex={-1} className="board-grid__heading">
          {heading ?? "The postings"}
        </h2>
        <p id={countId} className="board-grid__count">
          {countText}
        </p>
      </div>

      <div className="board-controls">
        <div className="board-control board-control--sort">
          <label htmlFor={sortId} className="board-control__label">
            Sort
          </label>
          <select
            id={sortId}
            className="board-control__field board-control__select"
            value={query.sort}
            onChange={onSort}
          >
            {SORT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>

        <form
          role="search"
          aria-label="Search this board"
          className="board-control board-control--search"
          onSubmit={onSearchSubmit}
        >
          <label htmlFor={searchId} className="board-control__label">
            Search titles and locations
          </label>
          <input
            id={searchId}
            ref={searchRef}
            type="search"
            className="board-control__field board-control__input"
            value={searchText}
            maxLength={MAX_QUERY_LENGTH}
            autoComplete="off"
            spellCheck={false}
            placeholder="e.g. engineer, Toronto"
            aria-controls={countId}
            onChange={onSearch}
          />
        </form>

        <LivingSwitch className="board-control board-control--living" checked={query.livingOnly} onChange={onLiving} />
      </div>

      {filteredEmpty ? (
        <div className="board-empty-filter">
          <p className="board-empty-filter__text">{NO_MATCHING_POSTINGS}</p>
          <button type="button" className="board-button board-button--primary" onClick={onClear}>
            {CLEAR_FILTERS}
          </button>
        </div>
      ) : (
        <Lantern keys={keys} disabled={reducedMotion} className="board-grid__field">
          {(lantern) => (
            <ul className="board-cards" aria-labelledby={headingId}>
              {view.items.map((card) => (
                <BoardCard
                  key={card.key}
                  card={card}
                  lit={lantern.lit(card.key)}
                  visible={lantern.visible(card.key)}
                  reducedMotion={reducedMotion}
                />
              ))}
            </ul>
          )}
        </Lantern>
      )}

      {view.pageCount > 1 ? (
        <nav aria-label="Pages" className="board-pages">
          <ul className="board-pages__list">
            <li>
              {view.page > 1 ? (
                <a className="board-pages__link board-pages__step" href={hrefFor(view.page - 1)} onClick={goToPage(view.page - 1)}>
                  <span aria-hidden="true">←</span> Previous
                </a>
              ) : (
                <span className="board-pages__link board-pages__step" aria-disabled="true">
                  <span aria-hidden="true">←</span> Previous
                </span>
              )}
            </li>
            {pageWindow(view.page, view.pageCount).map((p, i) =>
              p === "gap" ? (
                <li key={`gap-${i}`} className="board-pages__gap" aria-hidden="true">
                  …
                </li>
              ) : (
                <li key={p}>
                  <a
                    className="board-pages__link"
                    href={hrefFor(p)}
                    aria-label={`Page ${p}`}
                    aria-current={p === view.page ? "page" : undefined}
                    onClick={goToPage(p)}
                  >
                    {p}
                  </a>
                </li>
              ),
            )}
            <li>
              {view.page < view.pageCount ? (
                <a className="board-pages__link board-pages__step" href={hrefFor(view.page + 1)} onClick={goToPage(view.page + 1)}>
                  Next <span aria-hidden="true">→</span>
                </a>
              ) : (
                <span className="board-pages__link board-pages__step" aria-disabled="true">
                  Next <span aria-hidden="true">→</span>
                </span>
              )}
            </li>
          </ul>
        </nav>
      ) : null}
    </section>
  );
}

export default BoardGrid;
