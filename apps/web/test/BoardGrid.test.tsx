// @vitest-environment jsdom
// Component tests for BoardGrid (task 9.4). Requirements 31.4, 11.10, 11.11, 11.12, 11.14, 14.5,
// 14.8, 28.4, 28.5, 29.1.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import fc from "fast-check";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BoardGrid, SEARCH_SETTLE_MS } from "../components/BoardGrid";
import { MaskProvider } from "../components/MaskProvider";
import { AnnouncerProvider } from "../components/VerdictAnnouncer";
import { PAGE_SIZE } from "../lib/board-view";
import { CLEAR_FILTERS, NO_MATCHING_POSTINGS } from "../lib/messages";
import type { Band } from "@apparition/core";
import type { BoardQuery, CardModel } from "../lib/types";
import { cardModelArb } from "./arbitraries";

// --- next/navigation stub --------------------------------------------------------------------

const PATHNAME = "/company/greenhouse/airbnb";
const nav = vi.hoisted(() => ({
  replace: vi.fn<(href: string, options?: { scroll?: boolean }) => void>(),
  search: "",
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: nav.replace,
    push: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => PATHNAME,
  useSearchParams: () => new URLSearchParams(nav.search),
}));

// --- IntersectionObserver stub: reports every observed element as intersecting -----------------

class StubIntersectionObserver {
  static instances: StubIntersectionObserver[] = [];
  readonly observed: Element[] = [];
  constructor(private readonly callback: IntersectionObserverCallback) {
    StubIntersectionObserver.instances.push(this);
  }
  observe(target: Element): void {
    this.observed.push(target);
    const entry = { target, isIntersecting: true } as unknown as IntersectionObserverEntry; // only the fields Lantern reads
    queueMicrotask(() => this.callback([entry], this as unknown as IntersectionObserver)); // stub shape
  }
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}

beforeEach(() => {
  nav.replace.mockReset();
  nav.search = "";
  StubIntersectionObserver.instances = [];
  vi.stubGlobal("IntersectionObserver", StubIntersectionObserver);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// --- cards -----------------------------------------------------------------------------------

const BAND_FOR: readonly [number, Band][] = [
  [75, "likely-ghost"],
  [50, "haunted"],
  [25, "restless"],
  [0, "alive"],
];

function bandOf(score: number): Band {
  return BAND_FOR.find(([min]) => score >= min)?.[1] ?? "alive";
}

function card(i: number, overrides: Partial<CardModel> = {}): CardModel {
  const id = String(1000 + i);
  const score = overrides.score ?? (i * 37) % 101;
  return {
    key: `greenhouse:airbnb:${id}`,
    href: `/check?url=${encodeURIComponent(`https://boards.greenhouse.io/airbnb/jobs/${id}`)}`,
    title: `Engineer ${i}`,
    locations: [i % 2 === 0 ? "Toronto" : "Remote"],
    score,
    band: bandOf(score),
    ageDays: 30 + i,
    whisper: {
      text: `Open for ${30 + i} days.`,
      sourceUrl: `https://boards-api.greenhouse.io/v1/boards/airbnb/jobs/${id}`,
      retrievedAt: Date.UTC(2025, 9, 31, 12, 0, 0),
    },
    ...overrides,
  };
}

function cards(n: number): CardModel[] {
  return Array.from({ length: n }, (_, i) => card(i));
}

const INITIAL: BoardQuery = { sort: "score", q: "", livingOnly: false, page: 1 };

function renderGrid(
  list: readonly CardModel[],
  initial: Partial<BoardQuery> = {},
  wrap: (node: ReactNode) => ReactNode = (n) => n,
) {
  return render(
    <AnnouncerProvider>
      {wrap(<BoardGrid cards={list} initial={{ ...INITIAL, ...initial }} reducedMotion={true} />)}
    </AnnouncerProvider>,
  );
}

function renderedCards(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>("article.ghost-card"));
}

function announcer(): HTMLElement {
  return screen.getByTestId("verdict-announcer");
}

function lastHref(): URL {
  const call = nav.replace.mock.calls.at(-1);
  if (call === undefined) throw new Error("router.replace was not called");
  return new URL(call[0], "https://apparition.test");
}

// --- tests -----------------------------------------------------------------------------------

describe("BoardGrid: Living_Switch", () => {
  it.each([
    ["Space", " "],
    ["Enter", "Enter"],
  ])("toggles aria-checked and writes living=1 to the URL with %s", (_name, key) => {
    renderGrid(cards(10));
    const toggle = screen.getByRole("switch", { name: /Show only the living/ });
    expect(toggle.getAttribute("aria-checked")).toBe("false");

    fireEvent.keyDown(toggle, { key });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(nav.replace).toHaveBeenCalledTimes(1);
    const url = lastHref();
    expect(url.pathname).toBe(PATHNAME);
    expect(url.searchParams.get("living")).toBe("1");
    expect(url.searchParams.get("page")).toBe("1");
    expect(nav.replace.mock.calls[0]?.[1]).toEqual({ scroll: false });
    // Only Alive and Restless cards remain.
    for (const article of renderedCards()) {
      expect(["alive", "restless"]).toContain(article.getAttribute("data-band"));
    }

    fireEvent.keyDown(toggle, { key });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(lastHref().searchParams.has("living")).toBe(false);
  });
});

describe("BoardGrid: lantern focus", () => {
  it("lights a focused card and reveals its whisper with no extra key press", async () => {
    renderGrid(cards(5));
    const [first, second] = renderedCards();
    if (first === undefined || second === undefined) throw new Error("expected cards");
    expect(first.getAttribute("data-lit")).toBe("false");

    const link = within(first).getAllByRole("link")[0];
    if (link === undefined) throw new Error("no link in card");
    act(() => link.focus());

    await waitFor(() => expect(first.getAttribute("data-lit")).toBe("true"));
    expect(first.querySelector(".whisper")?.getAttribute("data-lit")).toBe("true");
    expect(first.style.getPropertyValue("--lit")).toBe("1");
    expect(second.getAttribute("data-lit")).toBe("false");
    // The whisper is always in the accessible description.
    const described = document.getElementById(first.getAttribute("aria-describedby") ?? "");
    expect(described?.textContent).toContain("Open for");
  });

  it("observes only the cards on the current page", async () => {
    renderGrid(cards(130));
    await waitFor(() => expect(StubIntersectionObserver.instances.length).toBeGreaterThan(0));
    const observer = StubIntersectionObserver.instances.at(-1);
    expect(observer?.observed.length).toBe(PAGE_SIZE);
  });
});

describe("BoardGrid: pagination", () => {
  it("marks the current page with aria-current and turns pages without announcing", async () => {
    renderGrid(cards(130));
    const pages = screen.getByRole("navigation", { name: "Pages" });
    const page1 = within(pages).getByRole("link", { name: "Page 1" });
    const page2 = within(pages).getByRole("link", { name: "Page 2" });
    expect(page1.getAttribute("aria-current")).toBe("page");
    expect(page2.hasAttribute("aria-current")).toBe(false);
    expect(within(pages).getByRole("link", { name: "Page 3" })).toBeTruthy();

    fireEvent.click(page2);
    const now = within(pages);
    expect(now.getByRole("link", { name: "Page 2" }).getAttribute("aria-current")).toBe("page");
    expect(now.getByRole("link", { name: "Page 1" }).hasAttribute("aria-current")).toBe(false);
    expect(lastHref().searchParams.get("page")).toBe("2");
    expect(screen.getByText("Showing 130 of 130 postings, page 2 of 3")).toBeTruthy();

    // Page turns move focus to the heading and do not write to the announcer.
    expect(document.activeElement?.tagName).toBe("H2");
    await new Promise((r) => setTimeout(r, 100));
    expect(announcer().textContent).toBe("");
  });

  it("renders at most 60 cards for a 900-card board", () => {
    const big = fc.sample(cardModelArb(), { numRuns: 900, seed: 9_4 });
    const unique = [...new Map(big.map((c) => [c.key, c])).values()];
    renderGrid(unique);
    expect(renderedCards().length).toBe(Math.min(PAGE_SIZE, unique.length));
    expect(renderedCards().length).toBeLessThanOrEqual(PAGE_SIZE);

    renderGrid(cards(900));
    // Two grids are mounted now; the second is the 900-card one.
    const grids = document.querySelectorAll("section.board-grid");
    const second = grids[1];
    if (second === undefined) throw new Error("second grid missing");
    expect(second.querySelectorAll("article.ghost-card").length).toBe(PAGE_SIZE);
    expect(within(second as HTMLElement).getByText("Showing 900 of 900 postings, page 1 of 15")).toBeTruthy();
  });
});

describe("BoardGrid: announcer", () => {
  it("announces the result count after a switch change", async () => {
    const list = cards(10);
    renderGrid(list);
    const living = list.filter((c) => c.band === "alive" || c.band === "restless").length;
    fireEvent.click(screen.getByRole("switch"));
    await waitFor(() =>
      expect(announcer().textContent).toBe(`Showing ${living} of 10 postings, page 1 of 1`),
    );
  });

  it("announces once after typing settles, then writes q to the URL", async () => {
    renderGrid(cards(10));
    const search = screen.getByRole("searchbox", { name: "Search titles and locations" });
    fireEvent.change(search, { target: { value: "Tor" } });
    fireEvent.change(search, { target: { value: "Toronto" } });
    expect(nav.replace).not.toHaveBeenCalled();

    await waitFor(() => expect(nav.replace).toHaveBeenCalledTimes(1), {
      timeout: SEARCH_SETTLE_MS * 4,
    });
    expect(lastHref().searchParams.get("q")).toBe("Toronto");
    await waitFor(() =>
      expect(announcer().textContent).toBe("Showing 5 of 10 postings, page 1 of 1"),
    );
    expect(renderedCards().length).toBe(5);
  });

  it("announces a sort change", async () => {
    renderGrid(cards(10));
    fireEvent.change(screen.getByRole("combobox", { name: "Sort" }), { target: { value: "age" } });
    expect(lastHref().searchParams.get("sort")).toBe("age");
    await waitFor(() =>
      expect(announcer().textContent).toBe("Showing 10 of 10 postings, page 1 of 1"),
    );
    const first = renderedCards()[0];
    expect(first?.querySelector(".ghost-title")?.textContent).toBe("Engineer 9");
  });
});

describe("BoardGrid: empty filter", () => {
  it("shows the no-match message and a clear control that resets search and switch", async () => {
    // Only Haunted / Likely ghost cards, and a living-only filter: nothing matches.
    const list = [card(1, { score: 80 }), card(2, { score: 60 })];
    renderGrid(list, { livingOnly: true, q: "Engineer" });
    expect(screen.getByText(NO_MATCHING_POSTINGS)).toBeTruthy();
    expect(renderedCards().length).toBe(0);

    fireEvent.click(screen.getByRole("button", { name: CLEAR_FILTERS }));
    expect(screen.queryByText(NO_MATCHING_POSTINGS)).toBeNull();
    expect(renderedCards().length).toBe(2);
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("false");
    const search = screen.getByRole("searchbox");
    expect((search as HTMLInputElement).value).toBe("");
    expect(document.activeElement).toBe(search);
    const url = lastHref();
    expect(url.searchParams.has("q")).toBe(false);
    expect(url.searchParams.has("living")).toBe(false);
    await waitFor(() =>
      expect(announcer().textContent).toBe("Showing 2 of 2 postings, page 1 of 1"),
    );
  });
});

describe("BoardGrid: mask mode", () => {
  it("keeps mask=1 in every URL it writes (MaskProvider)", () => {
    renderGrid(cards(130), {}, (n) => <MaskProvider masked={true}>{n}</MaskProvider>);
    const pages = screen.getByRole("navigation", { name: "Pages" });
    for (const link of within(pages).getAllByRole("link")) {
      expect(new URL(link.getAttribute("href") ?? "", "https://x.test").searchParams.get("mask")).toBe("1");
    }
    fireEvent.keyDown(screen.getByRole("switch"), { key: "Enter" });
    expect(lastHref().searchParams.get("mask")).toBe("1");
    fireEvent.click(within(pages).getByRole("link", { name: "Page 2" }));
    expect(lastHref().searchParams.get("mask")).toBe("1");
  });

  it("keeps mask=1 when it is only in the current URL", () => {
    nav.search = "mask=1";
    renderGrid(cards(10));
    fireEvent.click(screen.getByRole("switch"));
    expect(lastHref().searchParams.get("mask")).toBe("1");
    expect(lastHref().searchParams.get("living")).toBe("1");
  });

  it("leaves mask out when mask mode is off", () => {
    renderGrid(cards(10));
    fireEvent.click(screen.getByRole("switch"));
    expect(lastHref().searchParams.has("mask")).toBe(false);
  });
});
