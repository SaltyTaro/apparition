// Feature: haunted-ui, Property 9: For all sequences of get/set operations and clock advances
// against createLru({ max, ttlMs, now }), the cache behaves like a reference model (an ordered list
// with TTL): size() ≤ max after every step; get(k) returns the last value set for k iff k was not
// evicted as least recently used and its TTL has not elapsed; otherwise undefined.

import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { createLru, type Lru } from "../lib/lru";

interface ModelEntry {
  key: string;
  value: number;
  expiresAt: number;
}

/** Reference model: an ordered list (oldest first) plus a manual clock. */
interface Model {
  max: number;
  ttlMs: number;
  clock: { t: number };
  list: ModelEntry[];
}

interface Real {
  lru: Lru<number>;
}

function checkSize(m: Model, r: Real): void {
  expect(r.lru.size()).toBeLessThanOrEqual(m.max);
  expect(r.lru.size()).toBe(m.list.length);
}

class SetCmd implements fc.Command<Model, Real> {
  constructor(
    readonly key: string,
    readonly value: number,
  ) {}
  check(): boolean {
    return true;
  }
  run(m: Model, r: Real): void {
    r.lru.set(this.key, this.value);
    m.list = m.list.filter((e) => e.key !== this.key);
    m.list.push({ key: this.key, value: this.value, expiresAt: m.clock.t + m.ttlMs });
    while (m.list.length > m.max) m.list.shift();
    checkSize(m, r);
  }
  toString(): string {
    return `set(${this.key}, ${this.value})`;
  }
}

class GetCmd implements fc.Command<Model, Real> {
  constructor(readonly key: string) {}
  check(): boolean {
    return true;
  }
  run(m: Model, r: Real): void {
    const actual = r.lru.get(this.key);
    const idx = m.list.findIndex((e) => e.key === this.key);
    let expected: number | undefined;
    if (idx !== -1) {
      const [entry] = m.list.splice(idx, 1);
      if (entry !== undefined && m.clock.t <= entry.expiresAt) {
        expected = entry.value;
        m.list.push(entry); // a hit refreshes recency
      }
      // an expired entry is dropped on access
    }
    expect(actual).toBe(expected);
    checkSize(m, r);
  }
  toString(): string {
    return `get(${this.key})`;
  }
}

class AdvanceClockCmd implements fc.Command<Model, Real> {
  constructor(readonly ms: number) {}
  check(): boolean {
    return true;
  }
  run(m: Model, r: Real): void {
    m.clock.t += this.ms;
    checkSize(m, r);
  }
  toString(): string {
    return `advance(${this.ms})`;
  }
}

const keyArb = fc.constantFrom("a", "b", "c", "d", "e", "f", "g", "h", "i", "j");

describe("lru", () => {
  it("Property 9: LRU bounds and freshness", () => {
    // **Validates: Requirements 22.6, 22.7**
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 8 }),
        fc.integer({ min: 0, max: 50 }),
        fc.commands(
          [
            fc.tuple(keyArb, fc.integer()).map(([k, v]) => new SetCmd(k, v)),
            keyArb.map((k) => new GetCmd(k)),
            // Small steps plus exact-TTL-sized jumps so the ttlMs boundary is exercised.
            fc.integer({ min: 0, max: 60 }).map((ms) => new AdvanceClockCmd(ms)),
          ],
          { maxCommands: 60 },
        ),
        (max, ttlMs, cmds) => {
          const clock = { t: 1_700_000_000_000 };
          const model: Model = { max, ttlMs, clock, list: [] };
          const real: Real = { lru: createLru<number>({ max, ttlMs, now: () => clock.t }) };
          fc.modelRun(() => ({ model, real }), cmds);
        },
      ),
      { numRuns: 200 },
    );
  });

  it("an entry exactly ttlMs old is still fresh; one ms later it is gone", () => {
    let t = 1000;
    const lru = createLru<string>({ max: 2, ttlMs: 10, now: () => t });
    lru.set("a", "x");
    t = 1010;
    expect(lru.get("a")).toBe("x");
    t = 1021;
    expect(lru.get("a")).toBeUndefined();
  });
});
