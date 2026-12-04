// JSON encoding for the Property 2 preservation snapshot (verdict-specifics). The snapshot stores
// the scoring inputs as well as the outputs, so a later change to the generators in
// arbitraries.ts cannot shift which inputs are compared. Non-finite numbers and -0 are encoded
// as `{ "$n": "NaN" | "Infinity" | "-Infinity" | "-0" }`.

import type { Verdict } from "../../src/types.js";
import type { ScoringInput } from "../arbitraries.js";

/** The parts of a Verdict that the fix must not change (bugfix.md 3.7). */
export interface SignalSummary {
  id: string;
  points: number;
  evidence: { sourceUrl: string; retrievedAt: number; quote?: string }[];
}

export interface VerdictSummary {
  score: number;
  rawScore: number;
  band: string;
  signals: SignalSummary[];
}

export interface SnapshotEntry {
  input: ScoringInput;
  expected: VerdictSummary;
}

export function summarize(v: Verdict): VerdictSummary {
  return {
    score: v.score,
    rawScore: v.rawScore,
    band: v.band,
    signals: v.signals.map((s) => ({
      id: s.id,
      points: s.points,
      evidence: s.evidence.map((e) => {
        const item: SignalSummary["evidence"][number] = { sourceUrl: e.sourceUrl, retrievedAt: e.retrievedAt };
        if (e.quote !== undefined) item.quote = e.quote;
        return item;
      }),
    })),
  };
}

function replacer(_key: string, value: unknown): unknown {
  if (typeof value === "number") {
    if (Number.isNaN(value)) return { $n: "NaN" };
    if (value === Infinity) return { $n: "Infinity" };
    if (value === -Infinity) return { $n: "-Infinity" };
    if (Object.is(value, -0)) return { $n: "-0" };
  }
  return value;
}

function reviver(_key: string, value: unknown): unknown {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const keys = Object.keys(value);
    if (keys.length === 1 && keys[0] === "$n") {
      const n = (value as { $n: unknown }).$n;
      if (n === "NaN") return NaN;
      if (n === "Infinity") return Infinity;
      if (n === "-Infinity") return -Infinity;
      if (n === "-0") return -0;
    }
  }
  return value;
}

export function encodeSnapshot(entries: SnapshotEntry[]): string {
  return `${JSON.stringify(entries, replacer)}\n`;
}

export function decodeSnapshot(json: string): SnapshotEntry[] {
  return JSON.parse(json, reviver) as SnapshotEntry[];
}
