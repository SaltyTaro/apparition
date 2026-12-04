// @vitest-environment jsdom
// Component tests for GhostCard (task 8.4). Requirements 31.3, 13.4, 13.5, 14.6, 14.7.
import { render, waitFor } from "@testing-library/react";
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GhostCard, type GhostCardProps } from "../components/GhostCard";
import type { CardModel } from "../lib/types";
import { cardModelArb } from "./arbitraries";

const RETRIEVED_AT = Date.UTC(2025, 9, 31, 12, 0, 0);

function card(overrides: Partial<CardModel> = {}): CardModel {
  return {
    key: "greenhouse:airbnb:123",
    href: "/check?url=https%3A%2F%2Fboards.greenhouse.io%2Fairbnb%2Fjobs%2F123",
    title: "Staff Engineer",
    locations: ["Toronto", "Remote"],
    score: 62,
    band: "haunted",
    ageDays: 525,
    whisper: {
      text: "Open for 525 days.",
      sourceUrl: "https://boards-api.greenhouse.io/v1/boards/airbnb/jobs/123",
      retrievedAt: RETRIEVED_AT,
    },
    ...overrides,
  };
}

function renderCard(props: Partial<GhostCardProps> & { card?: CardModel } = {}) {
  const result = render(<GhostCard card={props.card ?? card()} size="grid" {...props} />);
  const article = result.container.querySelector("article.ghost-card");
  if (!(article instanceof HTMLElement)) throw new Error("no article.ghost-card rendered");
  return { ...result, article };
}

/** Every non-whitespace text node under `root`. */
function textNodes(root: Node): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const out: Text[] = [];
  for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) {
    if (n instanceof Text && n.data.trim() !== "") out.push(n);
  }
  return out;
}

/** True when the style attribute declares a real (non-custom) opacity, filter or transform. */
function hasVisualStyle(el: Element): boolean {
  const style = el.getAttribute("style") ?? "";
  return style
    .split(";")
    .map((d) => d.split(":")[0]?.trim().toLowerCase() ?? "")
    .some((prop) => prop === "opacity" || prop === "filter" || prop === "transform");
}

function art(article: HTMLElement): HTMLElement {
  const el = article.querySelector(".ghost-art");
  if (!(el instanceof HTMLElement)) throw new Error("no .ghost-art");
  return el;
}

function whisper(article: HTMLElement): HTMLElement {
  const el = article.querySelector(".whisper");
  if (!(el instanceof HTMLElement)) throw new Error("no .whisper");
  return el;
}

function mockMatchMedia(reduce: boolean): void {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => ({
      matches: reduce && query.includes("prefers-reduced-motion: reduce"),
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    })),
  });
}

beforeEach(() => mockMatchMedia(false));
afterEach(() => {
  Reflect.deleteProperty(window, "matchMedia");
});

const SAMPLE_CARDS: CardModel[] = [
  card(),
  card({ score: 0, band: "alive", locations: [], ageDays: undefined }),
  card({ score: 100, band: "likely-ghost", whisper: { text: "No source for this line." } }),
  ...fc.sample(cardModelArb(), { numRuns: 25, seed: 8_4 }),
];

describe("GhostCard: text layer stays solid", () => {
  it("marks the Art_Layer aria-hidden and gives it no text", () => {
    for (const size of ["grid", "hero"] as const) {
      const { article, unmount } = renderCard({ size });
      const layer = art(article);
      expect(layer.getAttribute("aria-hidden")).toBe("true");
      expect(layer.textContent).toBe("");
      unmount();
    }
  });

  it("puts every text node inside .ghost-plate", () => {
    for (const c of SAMPLE_CARDS) {
      for (const size of ["grid", "hero"] as const) {
        const { article, unmount } = renderCard({ card: c, size, lit: 1 });
        const nodes = textNodes(article);
        expect(nodes.length).toBeGreaterThan(0);
        for (const node of nodes) {
          expect(node.parentElement?.closest(".ghost-plate"), node.data).not.toBeNull();
        }
        unmount();
      }
    }
  });

  it("has no inline opacity, filter or transform on any element that contains text", () => {
    for (const c of SAMPLE_CARDS) {
      for (const lit of [0, 0.5, 1]) {
        const { article, unmount } = renderCard({ card: c, lit });
        const elements = [article, ...Array.from(article.querySelectorAll("*"))];
        for (const el of elements) {
          if (textNodes(el).length === 0) continue;
          expect(hasVisualStyle(el), `${el.tagName}.${el.className}`).toBe(false);
        }
        // The article's only inline style is the --lit custom property.
        expect(article.style.getPropertyValue("--lit")).toBe(String(lit));
        unmount();
      }
    }
  });

  it("styles the Art_Layer only through custom properties", () => {
    const { article } = renderCard({ card: card({ score: 100, band: "likely-ghost" }) });
    const layer = art(article);
    expect(hasVisualStyle(layer)).toBe(false);
    expect(layer.style.getPropertyValue("--art-opacity")).toBe("0.25");
    expect(layer.style.getPropertyValue("--art-blur")).toBe("8px");
  });
});

describe("GhostCard: whisper and lantern", () => {
  it.each([0, 1])("references the whisper with aria-describedby at lit %s", (lit) => {
    const { article } = renderCard({ lit });
    const id = article.getAttribute("aria-describedby");
    expect(id).toBeTruthy();
    const target = document.getElementById(id ?? "");
    expect(target).toBe(whisper(article));
    expect(target?.textContent).toContain("Open for 525 days.");
    // The citation is in the whisper at every intensity.
    expect(target?.querySelector("a.source-link")?.getAttribute("href")).toBe(
      "https://boards-api.greenhouse.io/v1/boards/airbnb/jobs/123",
    );
  });

  it("labels the article with its title", () => {
    const { article } = renderCard();
    const title = document.getElementById(article.getAttribute("aria-labelledby") ?? "");
    expect(title?.tagName).toBe("H3");
    expect(title?.textContent).toBe("Staff Engineer");
    expect(article.querySelector(".band-label")?.textContent).toBe("Haunted · 62");
  });

  it.each([
    [0.49, "false"],
    [0.5, "true"],
  ])("sets data-lit at lit %s to %s", (lit, expected) => {
    const { article } = renderCard({ lit });
    expect(article.getAttribute("data-lit")).toBe(expected);
    expect(whisper(article).getAttribute("data-lit")).toBe(expected);
  });

  it("defaults lit to 0 on a grid card and 1 on a hero card", () => {
    expect(renderCard({ size: "grid" }).article.getAttribute("data-lit")).toBe("false");
    expect(renderCard({ size: "hero" }).article.getAttribute("data-lit")).toBe("true");
  });
});

describe("GhostCard: sizes and motion", () => {
  it("renders a grid card with no entrance attribute", () => {
    const { article } = renderCard({ size: "grid" });
    expect(article.getAttribute("data-size")).toBe("grid");
    expect(article.hasAttribute("data-entrance")).toBe(false);
  });

  it("mounts a hero card pending, then finishes the entrance after paint", async () => {
    const { article } = renderCard({ size: "hero", reducedMotion: false });
    expect(article.getAttribute("data-size")).toBe("hero");
    expect(article.getAttribute("data-entrance")).toBe("pending");
    await waitFor(() => expect(article.getAttribute("data-entrance")).toBe("done"));
  });

  it("drifts and flickers a high-score card when motion is allowed", () => {
    const { article } = renderCard({
      card: card({ score: 100, band: "likely-ghost" }),
      reducedMotion: false,
    });
    expect(art(article).getAttribute("data-drift")).toBe("on");
    expect(art(article).getAttribute("data-flicker")).toBe("on");
  });

  it("with reducedMotion, skips the entrance and turns off drift and flicker", () => {
    const { article } = renderCard({
      card: card({ score: 100, band: "likely-ghost" }),
      size: "hero",
      reducedMotion: true,
    });
    expect(article.getAttribute("data-entrance")).toBe("done");
    const layer = art(article);
    expect(layer.hasAttribute("data-drift")).toBe(false);
    expect(layer.hasAttribute("data-flicker")).toBe(false);
    expect(layer.style.getPropertyValue("--drift")).toBe("0px");
    expect(layer.style.getPropertyValue("--flicker-delay")).toBe("none");
    // Static opacity and blur remain.
    expect(layer.style.getPropertyValue("--art-opacity")).toBe("0.25");
  });

  it("reads prefers-reduced-motion from matchMedia when no prop is given", () => {
    mockMatchMedia(true);
    const { article } = renderCard({
      card: card({ score: 100, band: "likely-ghost" }),
      size: "hero",
    });
    expect(window.matchMedia).toHaveBeenCalledWith("(prefers-reduced-motion: reduce)");
    expect(article.getAttribute("data-entrance")).toBe("done");
    expect(art(article).hasAttribute("data-drift")).toBe(false);
    expect(art(article).hasAttribute("data-flicker")).toBe(false);
  });

  it("sets data-visible only when given", () => {
    expect(renderCard().article.hasAttribute("data-visible")).toBe(false);
    expect(renderCard({ visible: false }).article.getAttribute("data-visible")).toBe("false");
  });
});
