// Unit tests for the signal catalogue (Requirements 17.1, 17.4, 31.6; design.md Q10).
import { WEIGHTS, type WeightsConfig } from "@apparition/core";
import { describe, expect, it } from "vitest";
import { signalCatalogue } from "../lib/signal-catalogue";
import { containsBannedTerm } from "../lib/voice";

const EXPECTED_IDS = [
  "age",
  "refreshed",
  "clones",
  "evergreen",
  "ontario",
  "reposted",
  "layoffs",
  "alive",
];

function collect(config: Readonly<Partial<WeightsConfig>>) {
  const logged: string[] = [];
  const rows = signalCatalogue(config, (id) => logged.push(id));
  return { rows, logged };
}

describe("signalCatalogue", () => {
  it("returns one row per score() signal in Signal_Order, each with a matching WEIGHTS key (Q10)", () => {
    const { rows, logged } = collect(WEIGHTS);
    expect(rows.map((r) => r.id)).toEqual(EXPECTED_IDS);
    for (const row of rows) {
      expect(Object.hasOwn(WEIGHTS, row.id)).toBe(true);
      expect(row.points).not.toBe("unknown");
      expect(row.label.length).toBeGreaterThan(0);
    }
    expect(logged).toEqual([]);
  });

  it("reads point values from the WEIGHTS section in field order", () => {
    const { rows } = collect(WEIGHTS);
    const sections = WEIGHTS as unknown as Record<string, Record<string, unknown>>;
    for (const row of rows) {
      const expected = Object.entries(sections[row.id] ?? {})
        .filter(([k, v]) => (k === "points" || k.endsWith("Points")) && typeof v === "number")
        .map(([key, points]) => ({ key, points }));
      expect(row.points).toEqual(expected);
    }
  });

  it("gives 'unknown' and logs the id when one section is removed (17.4)", () => {
    for (const removed of EXPECTED_IDS) {
      const config = Object.fromEntries(Object.entries(WEIGHTS).filter(([id]) => id !== removed));
      const { rows, logged } = collect(config as Partial<WeightsConfig>);
      expect(rows.map((r) => r.id)).toEqual(EXPECTED_IDS);
      for (const row of rows) {
        if (row.id === removed) expect(row.points).toBe("unknown");
        else expect(row.points).not.toBe("unknown");
      }
      expect(logged).toEqual([removed]);
    }
  });

  it("keeps the rows when the log function throws", () => {
    const rows = signalCatalogue({}, () => {
      throw new Error("log down");
    });
    expect(rows.map((r) => r.id)).toEqual(EXPECTED_IDS);
    expect(rows.every((r) => r.points === "unknown")).toBe(true);
  });

  it("has no banned term in any row label", () => {
    for (const row of collect(WEIGHTS).rows) {
      expect(containsBannedTerm(row.label)).toBe(false);
    }
  });
});
