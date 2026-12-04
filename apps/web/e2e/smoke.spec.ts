// End-to-end smoke test of the demo path (haunted-ui task 11.2; Requirements 33.1–33.7, 4.8,
// 28.1, 30.2). Runs against the built standalone server in Fixture_Mode (playwright.config.ts).
//
// Every request that leaves the Web_App origin is aborted and recorded; each test fails if any
// were attempted (Requirement 33.1). Fonts are self-hosted by next/font, so none should go out.

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// A posting on the recorded Airbnb board that has evidence (open since 2025-03-30: the age and
// refreshed signals cite the board feed). The home example chip's posting, 8357059, scores 0
// with no evidence items, so it can't show "an evidence row with a Source_Link" (33.2).
const FIXTURE_POSTING_URL = "https://job-boards.greenhouse.io/airbnb/jobs/6757302";
const FIXTURE_BOARD = "airbnb";
const FIXTURE_COMPANY = "Airbnb";
const CHECK_PATH = `/check?url=${encodeURIComponent(FIXTURE_POSTING_URL)}`;

let offOrigin: string[] = [];

test.beforeEach(async ({ context, baseURL }) => {
  offOrigin = [];
  const origin = new URL(baseURL ?? "http://127.0.0.1:3100").origin;
  await context.route("**/*", async (route) => {
    const url = route.request().url();
    let requestOrigin: string | undefined;
    try {
      requestOrigin = new URL(url).origin;
    } catch {
      requestOrigin = undefined;
    }
    if (requestOrigin === origin) {
      await route.continue();
    } else {
      offOrigin.push(url);
      await route.abort("blockedbyclient");
    }
  });
});

test.afterEach(() => {
  expect(offOrigin, "requests outside the Web_App origin").toEqual([]);
});

/** Runs axe-core and fails on any serious or critical violation (Requirement 33.6). */
async function expectNoSeriousA11yViolations(page: Page, name: string): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  const serious = results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.slice(0, 5).map((n) => n.target.join(" ")),
    }));
  expect(serious, `axe serious/critical violations on ${name}`).toEqual([]);
}

/** Home → paste the posting → /check → "See the whole board" → Company_Page → living switch. */
async function walkDemoPath(page: Page, masked: boolean, axe: boolean): Promise<void> {
  const suffix = masked ? "?mask=1" : "";

  // Home_Page (Requirement 33.2).
  await page.goto(`/${suffix}`);
  if (axe) await expectNoSeriousA11yViolations(page, "home");
  await page.getByLabel("Posting link or company name").fill(FIXTURE_POSTING_URL);
  await page.getByRole("button", { name: "Check it" }).click();

  // Check_Page: a Ghost_Card with a Score_Label and an evidence row with a Source_Link.
  await page.waitForURL(/\/check\?/);
  const hero = page.locator('.ghost-card[data-size="hero"]');
  await expect(hero).toBeVisible();
  await expect(hero.locator(".band-label")).toHaveText(/^(Alive|Restless|Haunted|Likely ghost) · \d+$/);
  const evidenceRows = page.locator(".evidence-row");
  expect(await evidenceRows.count()).toBeGreaterThan(0);
  await expect(page.locator(".evidence-row .source-link").first()).toBeVisible();
  if (masked) await expectMasked(page, "check");
  if (axe) await expectNoSeriousA11yViolations(page, "check");

  // Company_Page (Requirement 33.3).
  await page.getByRole("link", { name: "See the whole board" }).click();
  await page.waitForURL(new RegExp(`/company/greenhouse/${FIXTURE_BOARD}`));
  const gridCards = page.locator('.board-grid .ghost-card[data-size="grid"]');
  await expect(gridCards.first()).toBeVisible();
  expect(await gridCards.count()).toBeGreaterThan(0);
  if (masked) await expectMasked(page, "company");
  if (axe) await expectNoSeriousA11yViolations(page, "company");

  const living = page.getByRole("switch", { name: "Show only the living" });
  const ghostlyLabels = page.locator(".board-grid .band-label").filter({ hasText: /^(Haunted|Likely ghost) · / });
  // The recorded board has Haunted postings, so the switch has something to hide.
  expect(await ghostlyLabels.count()).toBeGreaterThan(0);
  await living.click();
  await expect(living).toHaveAttribute("aria-checked", "true");
  await expect(ghostlyLabels).toHaveCount(0);
  await expect(gridCards.first()).toBeVisible();
  if (masked) await expectMasked(page, "company (living only)");
}

/** The fixture company name and board token are absent from visible text and the title (33.4). */
async function expectMasked(page: Page, name: string): Promise<void> {
  const visible = await page.locator("body").innerText();
  const title = await page.title();
  for (const real of [FIXTURE_COMPANY, FIXTURE_BOARD]) {
    const re = new RegExp(`(^|[^a-z0-9])${real}([^a-z0-9]|$)`, "i");
    const lines = visible.split("\n").filter((line) => re.test(line));
    expect(lines, `"${real}" in visible text on ${name}`).toEqual([]);
    expect(re.test(title), `"${real}" in <title> on ${name}: ${title}`).toBe(false);
  }
}

// External review: /census scrolled sideways on phones. Every visited page must fit a 390 px
// viewport: document.documentElement.scrollWidth may not exceed the viewport width.
const PHONE_WIDTH = 390;
const PHONE_PATHS = [
  "/",
  "/about",
  "/census",
  "/census?mask=1",
  CHECK_PATH,
  `/check?url=${encodeURIComponent("https://job-boards.greenhouse.io/okta/jobs/7936541")}`,
  `/company/greenhouse/${FIXTURE_BOARD}`,
  "/company/greenhouse/brex",
];

test.describe("390 px phone viewport", () => {
  test.use({ viewport: { width: PHONE_WIDTH, height: 844 } });

  for (const path of PHONE_PATHS) {
    test(`no horizontal scroll on ${path}`, async ({ page }) => {
      await page.goto(path);
      await expect(page.locator("main")).toBeVisible();
      const { scrollWidth, viewport } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        viewport: window.innerWidth,
      }));
      expect(viewport).toBe(PHONE_WIDTH);
      expect(scrollWidth, `document scrollWidth on ${path}`).toBeLessThanOrEqual(viewport);
    });
  }
});

test("demo path: home → check → company → only the living", async ({ page }) => {
  await walkDemoPath(page, false, true);

  // The remaining visited pages (Requirement 33.6).
  await page.goto("/census");
  await expect(page.locator("main")).toBeVisible();
  await expectNoSeriousA11yViolations(page, "census");
  await page.goto("/about");
  await expect(page.locator("main")).toBeVisible();
  await expectNoSeriousA11yViolations(page, "about");
});

test("demo path with ?mask=1 shows no fixture company name or board token", async ({ page }) => {
  await walkDemoPath(page, true, false);
});

test("reduced motion: no ghost art has a running animation", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const path of [CHECK_PATH, `/company/greenhouse/${FIXTURE_BOARD}`]) {
    await page.goto(path);
    await expect(page.locator(".ghost-art").first()).toBeAttached();
    // Give the hero entrance its two frames, so a transition would have started by now.
    await page.waitForTimeout(300);
    const running = await page.evaluate(() =>
      Array.from(document.querySelectorAll(".ghost-art")).flatMap((el) =>
        el
          .getAnimations({ subtree: true })
          .filter((a) => a.playState === "running")
          .map((a) => {
            const css = a as Animation & { animationName?: string; transitionProperty?: string };
            return css.animationName ?? css.transitionProperty ?? a.constructor.name;
          }),
      ),
    );
    expect(running, `running .ghost-art animations on ${path}`).toEqual([]);
  }
});

test("warm Check_Page shows the Ghost_Card within 3 s", async ({ page }) => {
  // Warm the caches (Requirements 4.8, 33.7).
  await page.goto(CHECK_PATH);
  await expect(page.locator('.ghost-card[data-size="hero"]')).toBeVisible();

  const start = Date.now();
  await page.goto(CHECK_PATH, { waitUntil: "commit" });
  await expect(page.locator('.ghost-card[data-size="hero"]')).toBeVisible({ timeout: 3_000 });
  expect(Date.now() - start).toBeLessThan(3_000);
});
