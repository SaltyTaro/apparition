// Sanity checks for the shared generators in test/arbitraries.ts: each one produces values of the
// right shape and covers the cases the property tests rely on. Fixed seeds keep this fast and
// repeatable.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  BANDS,
  DAY,
  arbitraryBoard,
  arbitraryExternal,
  arbitraryNow,
  arbitraryPosting,
  arbitraryPostingRef,
  arbitraryScoringInput,
  arbitraryVerdict,
  boardSegment,
  invalidPayRange,
  lowerUuid,
  offsetDateTime,
  validPayRange,
} from "./arbitraries.js";
import { WEIGHTS } from "../src/weights.js";
import { phraseMatch } from "../src/text.js";
import type { PayRange } from "../src/types.js";

const sample = <T>(arb: fc.Arbitrary<T>, numRuns = 200): T[] => fc.sample(arb, { numRuns, seed: 42 });

const isValidPay = (p: PayRange): boolean =>
  Number.isFinite(p.min) && Number.isFinite(p.max) && p.min > 0 && p.min <= p.max && p.currency !== "";

describe("test/arbitraries.ts", () => {
  it("boardSegment satisfies the Board_Segment_Rule", () => {
    for (const s of sample(boardSegment)) {
      expect(s).toMatch(/^[A-Za-z0-9._-]{1,100}$/);
      expect(s === "." || s === "..").toBe(false);
    }
  });

  it("lowerUuid is a lower-case canonical UUID", () => {
    for (const s of sample(lowerUuid)) expect(s).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it("offsetDateTime with 3 fractional digits denotes its epochMs", () => {
    for (const s of sample(offsetDateTime({ fractionDigits: 3 }))) {
      expect(s.iso).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}(Z|[+-]\d\d:\d\d)$/);
      expect(Date.parse(s.iso)).toBe(s.epochMs);
    }
    const any = sample(offsetDateTime());
    expect(any.some((s) => !s.iso.includes("."))).toBe(true);
    expect(any.some((s) => /\.\d{4,9}/.test(s.iso))).toBe(true);
    expect(any.some((s) => s.iso.endsWith("Z"))).toBe(true);
    expect(any.some((s) => /[+-]\d\d:\d\d$/.test(s.iso))).toBe(true);
  });

  it("arbitraryPostingRef has provider-valid ids, with and without board", () => {
    const refs = sample(arbitraryPostingRef());
    expect(refs.some((r) => !("board" in r))).toBe(true);
    for (const r of sample(arbitraryPostingRef({ withBoard: true }))) {
      expect(typeof r.board).toBe("string");
      expect(r.id).toMatch(r.provider === "greenhouse" ? /^\d{1,20}$/ : /^[0-9a-f-]{36}$/);
    }
  });

  it("arbitraryNow covers non-finite values and both sides of the Ontario date", () => {
    const nows = sample(arbitraryNow(), 500);
    expect(nows.some((n) => !Number.isFinite(n))).toBe(true);
    expect(nows.some((n) => n < WEIGHTS.ontario.inForceFrom)).toBe(true);
    expect(nows.some((n) => n >= WEIGHTS.ontario.inForceFrom)).toBe(true);
    expect(sample(arbitraryNow({ finite: true })).every(Number.isFinite)).toBe(true);
  });

  it("arbitraryPosting covers absent, non-finite and future dates, empty strings and invalid pay", () => {
    const now = Date.UTC(2026, 5, 1);
    const postings = sample(arbitraryPosting({ now }), 500);
    expect(postings.some((p) => !("firstPublishedAt" in p))).toBe(true);
    expect(postings.some((p) => p.firstPublishedAt !== undefined && !Number.isFinite(p.firstPublishedAt))).toBe(true);
    expect(postings.some((p) => (p.firstPublishedAt ?? -Infinity) > now)).toBe(true);
    expect(postings.some((p) => p.descriptionText === "")).toBe(true);
    expect(postings.some((p) => p.payRange !== undefined && !isValidPay(p.payRange))).toBe(true);
    expect(postings.some((p) => p.payRange !== undefined && isValidPay(p.payRange))).toBe(true);
    // Absent optionals are absent, never own `undefined` properties.
    for (const p of postings) for (const v of Object.values(p)) expect(v).not.toBeUndefined();
  });

  it("biased postings are mostly old and often carry an evergreen phrase", () => {
    const now = Date.UTC(2026, 5, 1);
    const postings = sample(arbitraryPosting({ now, biased: true }));
    const old = postings.filter((p) => p.firstPublishedAt !== undefined && now - p.firstPublishedAt >= 30 * DAY);
    const evergreen = postings.filter((p) =>
      WEIGHTS.evergreen.phrases.some((ph) => phraseMatch(`${p.title} ${p.descriptionText}`, ph) !== null),
    );
    expect(old.length).toBeGreaterThan(postings.length / 2);
    expect(evergreen.length).toBeGreaterThan(postings.length / 2);
  });

  it("pay range generators agree with the Pay_Range constraints", () => {
    expect(sample(validPayRange).every(isValidPay)).toBe(true);
    expect(sample(invalidPayRange).some(isValidPay)).toBe(false);
  });

  it("arbitraryBoard keeps provider and token on every posting; large boards stay ≤ 5,000", () => {
    for (const b of sample(arbitraryBoard())) {
      for (const p of b.postings) expect([p.provider, p.board]).toEqual([b.provider, b.board]);
    }
    const large = sample(arbitraryBoard({ large: true }), 300);
    expect(large.every((b) => b.postings.length <= 5000)).toBe(true);
    expect(large.some((b) => b.postings.length > 20)).toBe(true);
  });

  it("biased boards often hold 3+ postings sharing a requisition id", () => {
    const boards = sample(arbitraryBoard({ biased: true }));
    const heavy = boards.filter((b) => {
      const counts = new Map<string, number>();
      for (const p of b.postings) if (p.requisitionId !== undefined) counts.set(p.requisitionId, (counts.get(p.requisitionId) ?? 0) + 1);
      return [...counts.values()].some((n) => n >= 3);
    });
    expect(heavy.length).toBeGreaterThan(boards.length / 4);
  });

  it("arbitraryExternal covers absent members; biased External_Data is populated", () => {
    const plain = sample(arbitraryExternal());
    expect(plain.some((e) => e.history === undefined)).toBe(true);
    expect(plain.some((e) => e.layoffs === undefined)).toBe(true);
    for (const e of sample(arbitraryExternal({ now: Date.UTC(2026, 5, 1), biased: true, title: "Recruiter" }))) {
      expect(e.history).toBeDefined();
      expect(e.layoffs?.length).toBeGreaterThan(0);
    }
  });

  it("arbitraryScoringInput is coherent", () => {
    for (const { posting, board, now } of sample(arbitraryScoringInput({ biased: true }), 100)) {
      expect([posting.provider, posting.board]).toEqual([board.provider, board.board]);
      expect(Number.isFinite(now)).toBe(true);
    }
  });

  it("arbitraryVerdict seeds banned words, non-finite numbers and unknown bands", () => {
    const verdicts = sample(arbitraryVerdict(), 300);
    const texts = verdicts.flatMap((v) => v.signals.flatMap((s) => [s.label, ...s.evidence.map((e) => e.text)]));
    expect(texts.some((t) => /fraud|scam|too good to be true/i.test(t))).toBe(true);
    expect(verdicts.some((v) => !Number.isFinite(v.score))).toBe(true);
    expect(verdicts.some((v) => !BANDS.includes(v.band))).toBe(true);
  });
});
