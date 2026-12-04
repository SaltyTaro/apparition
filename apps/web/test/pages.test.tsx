// @vitest-environment jsdom
// Component tests for the home, check and census pages (task 9.7). Requirements 1.3–1.11, 2.2,
// 2.4, 5.3, 5.4, 6.6, 6.7, 7.7, 8.1, 8.2, 16.5, 24.9.
//
// Services are injected: the intake form gets a stub `fetch` for the Resolve_API, the check page
// sections render a view model built from a real `checkPosting` run over the recorded fixtures,
// and the census and stats views are built from in-memory data (validCensusSummary(), a copy of
// content/stats.json). The global fetch stays stubbed by test/setup.ts.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { formatPostingUrl, type LayoffNotice } from "@apparition/core";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CensusHeadline } from "../components/CensusHeadline";
import { CensusView } from "../components/census/CensusView";
import { CopyEmailButton, EMAIL_SELECTED } from "../components/CopyEmailButton";
import { EmployerReply } from "../components/EmployerReply";
import { EvidenceList } from "../components/EvidenceList";
import { ExampleChips, HOME_EXAMPLE_BOARDS } from "../components/ExampleChips";
import { IntakeForm } from "../components/IntakeForm";
import { MaskProvider } from "../components/MaskProvider";
import { StatPanel } from "../components/StatPanel";
import { Timeline } from "../components/Timeline";
import { AnnouncerProvider } from "../components/VerdictAnnouncer";
import { WhatYouCanDo } from "../components/WhatYouCanDo";
import { formatUtc } from "../lib/citations";
import {
  CENSUS_EMPTY,
  EMAIL_COPIED,
  NEEDS_BOARD_MESSAGE,
  NO_ARCHIVE_SIGHTINGS,
  NO_EVIDENCE_FOR_SIGNALS,
  NO_SUPPORTED_BOARD,
  PASTE_LINK_OR_COMPANY,
  UI_ERROR_MESSAGES,
  UNSUPPORTED_MESSAGE,
  UPSTREAM_ERROR_MESSAGE,
} from "../lib/messages";
import { parseStats } from "../lib/stats-schema";
import type { CheckResult } from "../lib/types";
import {
  buildCensusViewModel,
  buildCheckViewModel,
  buildHomeViewModel,
  ISSUES_URL,
  type CheckViewModel,
} from "../lib/view-models";
import { createLru } from "../lib/lru";
import { ROUTE_CACHE_TTL_MS } from "../server/caches";
import { checkPosting, type CheckOutcome } from "../server/check-service";
import { createFetchStack, createRetrievalLog, memoryResponseCache } from "../server/fetch-stack";
import { createFixtureFetch, loadFixtureIndex } from "../server/fixture-fetch";
import type { ServerDeps } from "../server/types";
import { CENSUS_GENERATED_AT, CENSUS_RETRIEVED_AT, validCensusSummary } from "./census-fixture";

// --- next/navigation stub --------------------------------------------------------------------

const nav = vi.hoisted(() => ({ push: vi.fn<(href: string) => void>() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: nav.push,
    replace: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(""),
}));

beforeEach(() => {
  nav.push.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const COVERAGE = "Covers most startups and tech companies that use Greenhouse, Lever or Ashby.";
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const quiet = { log: () => {} };

// --- Resolve_API stub ------------------------------------------------------------------------

type Reply = { status: number; body: unknown };

function stubFetch(...replies: Reply[]) {
  const urls: string[] = [];
  let i = 0;
  const fn = vi.fn<typeof fetch>(async (input) => {
    urls.push(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const reply = replies[Math.min(i, replies.length - 1)];
    i += 1;
    if (reply === undefined) throw new Error("no reply configured");
    return new Response(JSON.stringify(reply.body), {
      status: reply.status,
      headers: { "Content-Type": "application/json" },
    });
  });
  return { fn, urls };
}

const AIRBNB_BOARD = {
  provider: "greenhouse",
  board: "airbnb",
  companyName: "Airbnb",
  postingCount: 12,
  sourceUrl: "https://boards-api.greenhouse.io/v1/boards/airbnb/jobs?content=true",
  retrievedAt: Date.UTC(2026, 11, 4),
};
const AIRBNB_LEVER = {
  provider: "lever",
  board: "airbnb",
  postingCount: 1,
  sourceUrl: "https://api.lever.co/v0/postings/airbnb?mode=json",
  retrievedAt: Date.UTC(2026, 11, 4),
};

function renderIntake(fetchImpl?: typeof fetch, masked = false) {
  return render(
    <MaskProvider masked={masked}>
      <IntakeForm coverage={COVERAGE} {...(fetchImpl ? { fetch: fetchImpl } : {})} />
    </MaskProvider>,
  );
}

function submit(value: string): void {
  fireEvent.change(screen.getByLabelText("Posting link or company name"), { target: { value } });
  fireEvent.submit(screen.getByRole("search"));
}

function result(): HTMLElement {
  const el = document.querySelector<HTMLElement>(".intake__result");
  if (el === null) throw new Error("no intake result region");
  return el;
}

// --- Home_Page -------------------------------------------------------------------------------

describe("Home_Page: IntakeForm outcomes", () => {
  it("navigates a posting link to /check, keeping mask=1", () => {
    const url = "https://boards.greenhouse.io/airbnb/jobs/8357059";
    renderIntake(undefined, true);
    submit(url);
    expect(nav.push).toHaveBeenCalledWith(`/check?url=${encodeURIComponent(url)}&mask=1`);
    expect(result().dataset.outcome).toBe("navigating");
  });

  it("an empty submit shows the message through aria-describedby", () => {
    renderIntake();
    submit("   ");
    const input = screen.getByLabelText("Posting link or company name");
    const message = screen.getByText(PASTE_LINK_OR_COMPANY);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")?.split(" ")).toContain(message.id);
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("an unsupported URL shows the Unsupported_Message and coverage, never a score", () => {
    renderIntake();
    submit("https://www.example.com/jobs/1");
    const region = result();
    expect(region.dataset.outcome).toBe("unsupported");
    expect(within(region).getByText(UNSUPPORTED_MESSAGE)).toBeTruthy();
    expect(within(region).getByText(COVERAGE)).toBeTruthy();
    expect(region.textContent).not.toMatch(/Alive|Restless|Haunted|Likely ghost/);
  });

  it("a gh_jid link on a company's own site asks for the board link", () => {
    renderIntake();
    submit("https://careers.example.com/positions?gh_jid=8357059");
    expect(result().dataset.outcome).toBe("needs-board");
    expect(within(result()).getByText(NEEDS_BOARD_MESSAGE)).toBeTruthy();
  });

  it("a company name with one board navigates to its Company_Page (masked request and link)", async () => {
    const { fn, urls } = stubFetch({ status: 200, body: { boards: [{ ...AIRBNB_BOARD, board: "Company A", companyName: "Company A" }] } });
    renderIntake(fn, true);
    submit("Airbnb");
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/company/greenhouse/airbnb?mask=1"));
    expect(urls).toEqual(["/api/resolve?q=Airbnb&mask=1"]);
    expect(result().textContent).toContain("Company A");
    expect(result().textContent).not.toMatch(/airbnb/i);
  });

  it("a company name with several boards lists them with provider and posting count", async () => {
    const { fn } = stubFetch({ status: 200, body: { boards: [AIRBNB_BOARD, AIRBNB_LEVER] } });
    renderIntake(fn);
    submit("Airbnb");
    await waitFor(() => expect(result().dataset.outcome).toBe("boards"));
    const links = within(result()).getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/company/greenhouse/airbnb", "/company/lever/airbnb"]);
    expect(links[0]?.textContent).toContain("Greenhouse · 12 open postings");
    expect(links[1]?.textContent).toContain("Lever · 1 open posting");
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("a company name with no boards says so, with coverage", async () => {
    const { fn } = stubFetch({ status: 200, body: { boards: [] } });
    renderIntake(fn);
    submit("Nobody Corp");
    await waitFor(() => expect(result().dataset.outcome).toBe("none"));
    expect(within(result()).getByText(NO_SUPPORTED_BOARD)).toBeTruthy();
    expect(within(result()).getByText(COVERAGE)).toBeTruthy();
  });

  it("a non-200 shows the UiError message and the retry button runs the search again", async () => {
    const { fn, urls } = stubFetch(
      { status: 429, body: { error: { kind: "rate-limited", message: "" } } },
      { status: 200, body: { boards: [AIRBNB_BOARD] } },
    );
    renderIntake(fn);
    submit("Airbnb");
    await waitFor(() => expect(result().dataset.outcome).toBe("error"));
    expect(within(result()).getByText(UI_ERROR_MESSAGES["rate-limited"])).toBeTruthy();

    fireEvent.click(within(result()).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/company/greenhouse/airbnb"));
    expect(urls).toEqual(["/api/resolve?q=Airbnb", "/api/resolve?q=Airbnb"]);
  });

  it("a non-JSON error body or a network failure shows the fixed upstream-error message", async () => {
    const fn = vi.fn<typeof fetch>(async () => {
      throw new TypeError("network down");
    });
    renderIntake(fn);
    submit("Airbnb");
    await waitFor(() => expect(result().dataset.outcome).toBe("error"));
    expect(within(result()).getByText(UPSTREAM_ERROR_MESSAGE)).toBeTruthy();
    expect(within(result()).getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});

describe("Home_Page: example chips", () => {
  it("shows one chip per provider, each linking to /check", () => {
    const { view } = buildHomeViewModel({ examples: HOME_EXAMPLE_BOARDS }, { masked: false, registryOrder: [] });
    render(<ExampleChips chips={view.examples} />);
    const links = screen.getAllByRole("link");
    expect(links.map((a) => a.dataset.provider)).toEqual(["greenhouse", "lever", "ashby"]);
    const greenhouseUrl = formatPostingUrl({ provider: "greenhouse", board: "airbnb", id: "8357059" }) ?? "";
    expect(links[0]?.getAttribute("href")).toBe(`/check?url=${encodeURIComponent(greenhouseUrl)}`);
    expect(links[0]?.textContent).toContain("Airbnb posting");
  });

  it("labels the chips Company A/B/C posting in Mask_Mode and keeps mask=1", () => {
    const { view } = buildHomeViewModel({ examples: HOME_EXAMPLE_BOARDS }, { masked: true, registryOrder: [], ...quiet });
    render(<ExampleChips chips={view.examples} />);
    const links = screen.getAllByRole("link");
    const labels = links.map((a) => a.querySelector(".home-chip__label")?.textContent);
    expect([...labels].sort()).toEqual(["Company A posting", "Company B posting", "Company C posting"]);
    // With an empty Mask_Registry, unseen keys are labelled in key order (design.md, buildMask):
    // ashby:openai, greenhouse:airbnb, lever:palantir.
    expect(labels).toEqual(["Company B posting", "Company C posting", "Company A posting"]);
    for (const a of links) {
      expect(a.getAttribute("href")).toMatch(/&mask=1$/);
      expect(a.textContent).not.toMatch(/airbnb|palantir|openai/i);
    }
  });
});

function statsJson(): Record<string, unknown> {
  return JSON.parse(readFileSync(path.join(REPO_ROOT, "content/stats.json"), "utf8")) as Record<string, unknown>;
}

describe("Home_Page: StatPanel", () => {
  it("with checkedAt, shows every entry's numbers with a SourceLink", () => {
    const json = statsJson();
    const file = parseStats(json, () => {});
    expect(file).toBeDefined();
    const { view } = buildHomeViewModel({ examples: [], ...(file ? { stats: file } : {}) }, { masked: false, registryOrder: [] });
    expect(view.stats.kind).toBe("available");
    render(<StatPanel view={view.stats} copy={<p>What a ghost job is.</p>} />);
    const entries = document.querySelectorAll<HTMLElement>(".stat-panel__entry");
    expect(entries.length).toBe((json.stats as unknown[]).length);
    for (const entry of entries) {
      expect(entry.querySelector(".stat-panel__headline")?.textContent).not.toBe("");
      const link = entry.querySelector("a.source-link");
      expect(link?.getAttribute("href")).toMatch(/^https:\/\//);
      expect(link?.querySelector("time")?.getAttribute("dateTime")).toMatch(/Z$/);
    }
  });

  it("without checkedAt, shows only the copy and no statistic numbers", () => {
    const json = statsJson();
    delete json.checkedAt;
    const file = parseStats(json, () => {});
    expect(file).toBeUndefined();
    const { view } = buildHomeViewModel({ examples: [], ...(file ? { stats: file } : {}) }, { masked: false, registryOrder: [] });
    expect(view.stats).toEqual({ kind: "copy-only" });
    const { container } = render(<StatPanel view={view.stats} copy={<p>What a ghost job is.</p>} />);
    expect(screen.getByText("What a ghost job is.")).toBeTruthy();
    expect(container.querySelector(".stat-panel__entry")).toBeNull();
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).not.toMatch(/\d/);
  });
});

describe("Home_Page: CensusHeadline", () => {
  it("with a summary, shows the headline numbers with SourceLinks and a link to /census", () => {
    const { view } = buildHomeViewModel(
      { examples: [], census: validCensusSummary() },
      { masked: true, registryOrder: [], ...quiet },
    );
    render(<CensusHeadline view={view.census} />);
    const items = document.querySelectorAll<HTMLElement>(".census-headline__number");
    expect([...items].map((li) => li.dataset.id)).toEqual(["over-90", "over-365", "clone-groups", "ontario"]);
    expect(items[0]?.textContent).toContain("25% of postings open over 90 days");
    for (const li of items) {
      expect(li.querySelector("a.source-link time")?.textContent).toBe(formatUtc(CENSUS_GENERATED_AT));
    }
    expect(screen.getByRole("link", { name: "See the Ghost Census 2026" }).getAttribute("href")).toBe("/census?mask=1");
  });

  it("without a summary, shows the empty state with no numbers and no link", () => {
    const { view } = buildHomeViewModel({ examples: [] }, { masked: false, registryOrder: [] });
    const { container } = render(<CensusHeadline view={view.census} />);
    expect(screen.getByText(CENSUS_EMPTY)).toBeTruthy();
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).not.toMatch(/%/);
  });
});

// --- Check_Page ------------------------------------------------------------------------------

const T0 = Date.UTC(2026, 11, 4, 12, 0, 0);
const POSTINGS = [
  "https://boards.greenhouse.io/airbnb/jobs/8357059",
  "https://jobs.lever.co/palantir/ac978161-6f46-4f6b-ad9e-a258e642751c",
  "https://jobs.ashbyhq.com/openai/240d459b-696d-43eb-8497-fab3e56ecd9b",
];
const INDEX = loadFixtureIndex();

/** A real CheckResult: checkPosting over the recorded fixtures, with a fixed clock. */
async function fixtureCheck(url: string): Promise<CheckResult> {
  const now = (): number => T0;
  const retrievals = createRetrievalLog();
  const deps: ServerDeps = {
    fetch: createFetchStack({
      baseFetch: createFixtureFetch(INDEX),
      now,
      sleep: async () => {},
      cache: memoryResponseCache({ now, retrievals }),
      retrievals,
    }),
    now,
    retrievals,
    log: { warn: () => {}, error: () => {} },
  };
  const outcome = await checkPosting(url, deps, {
    cache: createLru<CheckOutcome>({ max: 10, ttlMs: ROUTE_CACHE_TTL_MS, now }),
    loadNotices: async (): Promise<readonly LayoffNotice[]> => [],
  });
  if (!outcome.ok) throw new Error(`fixture check failed: ${outcome.error.kind}`);
  return outcome.value;
}

async function checkView(
  url: string,
  contactEmail?: string,
  edit: (r: CheckResult) => CheckResult = (r) => r,
): Promise<CheckViewModel> {
  const res = edit(await fixtureCheck(url));
  return buildCheckViewModel(res, {
    masked: false,
    registryOrder: [],
    ...quiet,
    ...(contactEmail !== undefined ? { contactEmail } : {}),
  }).view;
}

describe("Check_Page: EvidenceList", () => {
  it("leads with found signals and groups the zero-point, no-evidence ones in one row (A4)", async () => {
    const view = await checkView(POSTINGS[0] as string);
    render(<EvidenceList rows={view.evidence} />);
    const isZero = (r: (typeof view.evidence)[number]) => !Number.isFinite(r.points) || r.points === 0;
    const own = [
      ...view.evidence.filter((r) => !isZero(r)),
      ...view.evidence.filter((r) => isZero(r) && r.items.length > 0),
    ];
    const grouped = view.evidence.filter((r) => isZero(r) && r.items.length === 0);
    expect(grouped.length).toBeGreaterThan(0);

    const rows = document.querySelectorAll<HTMLElement>(".evidence-row:not(.evidence-row--none)");
    expect(rows.length).toBe(own.length);
    own.forEach((row, i) => {
      const li = rows[i] as HTMLElement;
      expect(li.dataset.signal).toBe(row.signalId);
      expect(li.querySelector(".evidence-row__points")?.textContent).toContain(row.pointsText);
      expect(li.querySelectorAll(".evidence-item").length).toBe(row.items.length);
      expect(li.querySelectorAll("a.source-link").length).toBe(row.items.length);
    });

    const none = document.querySelectorAll<HTMLElement>(".evidence-row--none");
    expect(none.length).toBe(1);
    const group = none[0] as HTMLElement;
    expect(group.textContent).toContain(NO_EVIDENCE_FOR_SIGNALS);
    expect([...group.querySelectorAll(".evidence-row__none-label")].map((e) => e.textContent)).toEqual(
      grouped.map((r) => r.label),
    );
    expect(group.querySelector("a")).toBeNull();
    expect(document.querySelector(".evidence-list > li:last-child")).toBe(group);
  });

  it("puts every Source_Quote inside <q class=source-quote>", async () => {
    const views = await Promise.all(POSTINGS.map((u) => checkView(u)));
    const rows = views.flatMap((v) => v.evidence);
    const quotes = rows.flatMap((r) => r.items.flatMap((it) => (it.quote === undefined ? [] : [it.quote])));
    expect(quotes.length).toBeGreaterThan(0);
    // One list per posting: each verdict has one row per signal id, so ids repeat across postings.
    for (const v of views) render(<EvidenceList rows={v.evidence} />);
    const rendered = [...document.querySelectorAll("q")];
    expect(rendered.map((q) => q.textContent)).toEqual(quotes);
    for (const q of rendered) expect(q.classList.contains("source-quote")).toBe(true);
  });
});

describe("Check_Page: Timeline", () => {
  it("shows unknown entries without a date and the archive message", async () => {
    // The fixture as if the board had left out the posting's update time.
    const view = await checkView(POSTINGS[0] as string, undefined, (r) => {
      const posting = { ...r.posting };
      delete posting.updatedAt;
      return { ...r, posting };
    });
    expect(view.timeline.unknown.map((u) => u.kind)).toContain("refreshed");
    render(<Timeline timeline={view.timeline} />);
    expect(screen.getByText(NO_ARCHIVE_SIGHTINGS)).toBeTruthy();
    const unknown = document.querySelectorAll<HTMLElement>('.timeline-stop[data-state="unknown"]');
    expect(unknown.length).toBe(view.timeline.unknown.length);
    expect(unknown.length).toBeGreaterThan(0);
    for (const li of unknown) {
      expect(li.querySelector(".timeline-stop__time")?.textContent).toBe("unknown");
      expect(li.querySelector("time")).toBeNull();
      expect(li.querySelector("a")).toBeNull();
    }
    const known = document.querySelectorAll<HTMLElement>('.timeline-stop[data-state="known"]');
    expect(known.length).toBe(view.timeline.events.length);
    for (const li of known) expect(li.querySelector("a.source-link")).not.toBeNull();
  });

  it("shows no archive message once history was checked", () => {
    render(<Timeline timeline={{ events: [], unknown: [], historyChecked: true }} />);
    expect(screen.queryByText(NO_ARCHIVE_SIGHTINGS)).toBeNull();
  });
});

describe("Check_Page: WhatYouCanDo and the copy button", () => {
  function renderSteps(view: CheckViewModel): void {
    render(
      <AnnouncerProvider>
        <WhatYouCanDo email={view.recruiterEmail} />
      </AnnouncerProvider>,
    );
  }

  it("copies the textarea text and announces Email copied", async () => {
    const view = await checkView(POSTINGS[0] as string);
    const writeText = vi.fn<(t: string) => Promise<void>>(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    renderSteps(view);
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    expect(textarea.readOnly).toBe(true);
    const mailto = screen.getByRole("link", { name: "Open in your email app" }).getAttribute("href") ?? "";
    expect(mailto.startsWith("mailto:?")).toBe(true);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy email" }));
    });
    expect(writeText).toHaveBeenCalledWith(textarea.value);
    await waitFor(() => expect(screen.getByTestId("verdict-announcer").textContent).toBe(EMAIL_COPIED));
    expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();
  });

  it("without a clipboard, selects the text and announces how to copy it", async () => {
    vi.stubGlobal("navigator", { ...navigator, clipboard: undefined });
    const exec = vi.fn(() => false);
    Object.defineProperty(document, "execCommand", { value: exec, configurable: true, writable: true });
    render(
      <AnnouncerProvider>
        <textarea id="t" readOnly value="Subject: hi" />
        <CopyEmailButton text="Subject: hi" targetId="t" />
      </AnnouncerProvider>,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy email" }));
    });
    expect(exec).toHaveBeenCalledWith("copy");
    await waitFor(() => expect(screen.getByTestId("verdict-announcer").textContent).toBe(EMAIL_SELECTED));
    expect(document.activeElement?.id).toBe("t");
  });
});

describe("Check_Page: EmployerReply", () => {
  it("links to a mailto: CONTACT_EMAIL with the canonical URL in the subject", async () => {
    const view = await checkView(POSTINGS[0] as string, "hello@apparition.example");
    render(<EmployerReply reply={view.employerReply} />);
    const link = screen.getByRole("link", { name: view.employerReply.label });
    const href = link.getAttribute("href") ?? "";
    expect(href.startsWith("mailto:hello@apparition.example?subject=")).toBe(true);
    expect(decodeURIComponent(href)).toContain(view.canonicalUrlText);
    expect(decodeURIComponent(href)).toContain("/airbnb/jobs/8357059");
    expect(link.dataset.kind).toBe("email");
  });

  it("links to the GitHub issues page without CONTACT_EMAIL", async () => {
    const view = await checkView(POSTINGS[0] as string);
    render(<EmployerReply reply={view.employerReply} copy={"## Are you the employer?\n\nTell us."} />);
    const link = screen.getByRole("link", { name: view.employerReply.label });
    expect(link.getAttribute("href")).toBe(ISSUES_URL);
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.getByRole("heading", { level: 2, name: "Are you the employer?" })).toBeTruthy();
  });
});

// --- Census_Page -----------------------------------------------------------------------------

function renderCensus(node: ReactNode) {
  return render(<>{node}</>);
}

// The CSV and license copy only appear with a summary, so the empty state must not leak them.
describe("Census_Page: CensusView", () => {
  it("without a summary, shows the empty state and methodology with no CSV link", () => {
    const { view } = buildCensusViewModel(undefined, { masked: false, registryOrder: [] });
    const { container } = renderCensus(
      <CensusView view={view} content={{ methodology: "## Methodology\n\nWe count politely." }} />,
    );
    expect(screen.getByRole("heading", { name: CENSUS_EMPTY })).toBeTruthy();
    expect(screen.getByText("We count politely.")).toBeTruthy();
    expect(screen.getByText(view.coverage)).toBeTruthy();
    expect(container.querySelector('a[href*="/api/census"]')).toBeNull();
    expect(container.querySelector("a[download]")).toBeNull();
    expect(container.textContent).not.toContain("CC BY 4.0");
  });

  it("with a summary, shows the headline numbers, the CSV link, generatedAt in UTC and cited company rows", () => {
    const { view } = buildCensusViewModel(validCensusSummary(), { masked: false, registryOrder: [] });
    expect(view.kind).toBe("available");
    const { container } = renderCensus(<CensusView view={view} />);

    expect(container.textContent).toContain("25% of postings open over 90 days");
    expect(container.textContent).toContain("5% of postings open over 365 days");
    expect(container.textContent).toContain("10% of postings in clone groups");

    const csv = container.querySelector<HTMLAnchorElement>("a[download]");
    expect(csv?.getAttribute("href")).toBe("/api/census?format=csv");
    expect(csv?.textContent).toContain("CC BY 4.0");

    const generated = container.querySelector<HTMLTimeElement>("time.census-meta__time");
    expect(generated?.getAttribute("dateTime")).toBe(new Date(CENSUS_GENERATED_AT).toISOString());
    expect(generated?.textContent).toBe(formatUtc(CENSUS_GENERATED_AT));
    expect(generated?.textContent).toMatch(/UTC$/);

    const summary = validCensusSummary();
    for (const row of summary.companyRows) {
      const link = container.querySelector<HTMLAnchorElement>(`a.source-link[href="${row.boardSourceUrl}"]`);
      expect(link, row.board).not.toBeNull();
      expect(link?.querySelector("time")?.textContent).toBe(formatUtc(CENSUS_RETRIEVED_AT));
    }
    expect(screen.getByRole("link", { name: "Acme" }).getAttribute("href")).toBe("/company/greenhouse/acme");
  });

  it("in Mask_Mode, leaves the evergreen phrases unmasked even when a company name matches a word", () => {
    const summary = validCensusSummary();
    summary.evergreenPhrases = [{ phrase: "general application", postings: 5 }, ...summary.evergreenPhrases];
    summary.companyRows = [
      ...summary.companyRows,
      {
        provider: "greenhouse",
        board: "general",
        companyName: "General",
        postings: 5,
        boardSourceUrl: "https://boards-api.greenhouse.io/v1/boards/general/jobs?content=true",
        retrievedAt: CENSUS_RETRIEVED_AT,
      },
    ];
    const { view } = buildCensusViewModel(summary, { masked: true, registryOrder: [] });
    if (view.kind !== "available") throw new Error("expected an available census view");

    expect(view.evergreenPhrases.map((p) => p.phrase)).toEqual([
      "general application",
      "always accepting applications",
      "talent pool",
    ]);
    // The company itself is still masked.
    const companies = view.companyRows.map((r) => r.company);
    expect(companies).not.toContain("General");
    expect(companies).not.toContain("Acme");
  });
});
