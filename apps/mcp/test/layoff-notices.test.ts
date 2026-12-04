// Unit tests for src/tools/layoff-notices.ts: the guard → clock → DataStore → formatter wrapper
// (Requirements 19.1–19.6). The DataStore is a fake that serves a WARN file built in memory.
import { describe, expect, it } from "vitest";
import type { Context } from "../src/context.js";
import { parseNoticesText, type DataStore, type NoticeData } from "../src/data.js";
import { layoffNotices } from "../src/tools/layoff-notices.js";

const NOW = Date.UTC(2026, 10, 1);

const WARN = JSON.stringify({
  meta: { states: ["CA", "NY"], retrievedAt: "2026-10-30T12:00:00Z" },
  notices: [
    { company: "Globex Corporation", noticeDate: "2024-01-10", state: "CA", sourceUrl: "https://example.org/ca/1" },
    { company: "Globex Corp.", noticeDate: "2026-09-15", state: "NY", employees: 40, sourceUrl: "https://example.org/ny/2" },
    { company: "Initech", noticeDate: "2026-08-01", state: "CA", sourceUrl: "https://example.org/ca/3" },
  ],
});

/** A Context whose only working parts are `clock` and `data.notices`; the tool uses no others. */
function fakeContext(notices: NoticeData): { ctx: Context; clockReads: () => number } {
  let reads = 0;
  const data: DataStore = {
    seeds: () => Promise.resolve([]),
    companies: () => Promise.resolve(undefined),
    summary: () => Promise.resolve(undefined),
    notices: () => Promise.resolve(notices),
  };
  const ctx = {
    clock: () => {
      reads += 1;
      return NOW;
    },
    data,
    log: () => undefined,
  } as unknown as Context; // The tool never touches fetch, retrievals, history or config.
  return { ctx, clockReads: () => reads };
}

describe("layoffNotices", () => {
  it("lists the company's notices newest first with total, inWindow and states", async () => {
    const { ctx, clockReads } = fakeContext(parseNoticesText(WARN));
    const result = await layoffNotices({ company: "  Globex  " }, ctx);
    expect(result.isError).toBeUndefined();
    expect(clockReads()).toBe(1);
    const out = result.structuredContent as {
      company: string;
      matchable: boolean;
      total: number;
      states: string[];
      notices: { noticeDate: string; inWindow: boolean; sourceUrl: string }[];
    };
    expect(out.company).toBe("Globex");
    expect(out.matchable).toBe(true);
    expect(out.total).toBe(2);
    expect(out.states).toEqual(["CA", "NY"]);
    expect(out.notices.map((n) => [n.noticeDate, n.inWindow])).toEqual([
      ["2026-09-15", true],
      ["2024-01-10", false],
    ]);
    expect(result.content[0].text).toContain("https://example.org/ny/2");
  });

  it("explains a no-match result and names the states covered", async () => {
    const { ctx } = fakeContext(parseNoticesText(WARN));
    const result = await layoffNotices({ company: "Umbrella" }, ctx);
    const out = result.structuredContent as { total: number; explanation?: string };
    expect(out.total).toBe(0);
    expect(out.explanation).toBeDefined();
    expect(result.content[0].text).toContain("States covered");
  });

  it("explains a missing WARN file", async () => {
    const { ctx } = fakeContext(parseNoticesText(undefined));
    const result = await layoffNotices({ company: "Globex" }, ctx);
    const out = result.structuredContent as { total: number; explanation?: string };
    expect(out.total).toBe(0);
    expect(out.explanation).toBeDefined();
    expect(result.isError).toBeUndefined();
  });

  it("rejects invalid arguments without reading the clock or the data", async () => {
    let dataReads = 0;
    const { ctx, clockReads } = fakeContext(parseNoticesText(WARN));
    ctx.data.notices = () => {
      dataReads += 1;
      return Promise.resolve(parseNoticesText(WARN));
    };
    for (const args of [undefined, {}, { company: "   " }, { company: "x".repeat(201) }, { company: "A", extra: 1 }]) {
      const result = await layoffNotices(args, ctx);
      expect(result.isError).toBe(true);
      expect((result.structuredContent as { error: { kind: string } }).error.kind).toBe("invalid-arguments");
    }
    expect(clockReads()).toBe(0);
    expect(dataReads).toBe(0);
  });
});
