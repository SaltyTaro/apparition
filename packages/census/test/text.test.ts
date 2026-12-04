import { WEIGHTS } from "@apparition/core";
import { describe, expect, it } from "vitest";

import { createAccumulator } from "../src/pure/aggregate.js";
import {
  CENSUS_TEXT,
  CORRECTIONS_URL,
  fill,
  renderDataLicense,
  renderMethodology,
  renderSourceNote,
} from "../src/pure/text.js";
import { containsBannedTerm } from "../src/pure/voice.js";
import type { WarnRead } from "../src/pure/warn.js";

const NOW = Date.UTC(2026, 11, 3, 19, 3, 0);
const BEFORE_ONTARIO = Date.UTC(2025, 11, 31, 12, 0, 0);
const WARN: WarnRead = { notices: [], dropped: 2, states: ["CA", "NY", "bad", "WA"], available: true };
const NO_WARN: WarnRead = { notices: [], dropped: 0, states: [], available: false };
const ONTARIO_SENTENCE = "Applies to Ontario employers with 25+ employees.";

function allTemplates(): string[] {
  const d = CENSUS_TEXT.dataLicense;
  return [
    CENSUS_TEXT.sourceNote,
    ...Object.values(CENSUS_TEXT.methodology),
    CENSUS_TEXT.statesUnknown,
    ...d.header,
    d.warnSource,
    d.warnSourceUnavailable,
    ...d.afterSources,
    ...d.closing,
  ];
}

describe("fill", () => {
  it("replaces every placeholder and ignores unused values", () => {
    expect(fill("{a} and {b}, {a}", { a: 1, b: "two", c: "unused" })).toBe("1 and two, 1");
  });

  it("throws on a missing value or a non-finite number", () => {
    expect(() => fill("{missing}", {})).toThrow(/missing/);
    expect(() => fill("{n}", { n: Number.NaN })).toThrow(/finite/);
  });
});

describe("census Authored_Text", () => {
  const agg = createAccumulator(NOW).result();

  it("templates contain no Banned_Term (13.1)", () => {
    for (const t of allTemplates()) expect(containsBannedTerm(t), t).toBe(false);
  });

  it("sourceNote names the snapshot time in UTC, the three providers and the coverage statement (6.5)", () => {
    const note = renderSourceNote(NOW);
    expect(note).toContain("2026-12-03T19:03:00.000Z (UTC)");
    for (const p of ["Greenhouse", "Lever", "Ashby"]) expect(note).toContain(p);
    expect(note).toContain(WEIGHTS.coverageStatement);
  });

  it("methodology states the rules, caveats, Ontario wording and corrections URL", () => {
    const text = renderMethodology(agg, WARN, NOW).join("\n");
    expect(text).toContain(ONTARIO_SENTENCE);
    expect(text).toContain(WEIGHTS.ontario.sourceUrl);
    expect(text).toContain("since 2026-01-01");
    expect(text).toContain("for CA, NY and WA only");
    expect(text).not.toContain("bad");
    expect(text).toContain('"Acme Labs" and "Acme" are different employers');
    expect(text).toContain("different legal name");
    expect(text).toContain("2 notice records were left out");
    expect(text).toContain("0–30, 31–60, 61–90, 91–180, 181–365 and over 365 days");
    expect(text).toContain("more than 730, 1,095 and 1,825 days");
    expect(text).toContain(WEIGHTS.coverageStatement);
    expect(text).toContain("may still have postings that Apparition can't read");
    expect(text).toContain("Alive (0–24), Restless (25–49), Haunted (50–74) and Likely ghost (75–100)");
    expect(text).toContain(CORRECTIONS_URL);
    expect(text).not.toMatch(/[{}]/);
    expect(containsBannedTerm(text)).toBe(false);
  });

  it("the suffix examples in the layoff paragraph are in WEIGHTS.companySuffixes", () => {
    for (const s of ["inc", "llc", "ltd", "corp", "gmbh"]) expect(WEIGHTS.companySuffixes).toContain(s);
    for (const kept of ["labs", "technologies"]) expect(WEIGHTS.companySuffixes).not.toContain(kept);
  });

  it("uses the before-in-force Ontario text and the no-WARN text when they apply", () => {
    const text = renderMethodology(createAccumulator(BEFORE_ONTARIO).result(), NO_WARN, BEFORE_ONTARIO).join("\n");
    expect(text).toContain("The Ontario counts are 0");
    expect(text).toContain(ONTARIO_SENTENCE);
    expect(text).toContain(WEIGHTS.ontario.sourceUrl);
    expect(text).toContain("No layoff notice file was available");
    expect(text).toContain("different legal name");
  });

  it("DATA_LICENSE states the license, attribution, sources, snapshot, caveats and corrections (12.3, 12.4)", () => {
    const md = renderDataLicense(agg, WARN, NOW);
    expect(md).toContain("CC BY 4.0");
    expect(md).toContain('"Apparition Ghost Census 2026"');
    expect(md).toContain("warn-scraper by Big Local News");
    for (const p of ["Greenhouse", "Lever", "Ashby"]) expect(md).toContain(p);
    expect(md).toContain("Snapshot taken at 2026-12-03T19:03:00.000Z (UTC).");
    expect(md).toContain(WEIGHTS.coverageStatement);
    expect(md).toContain(ONTARIO_SENTENCE);
    expect(md).toContain(CORRECTIONS_URL);
    expect(md.endsWith("\n")).toBe(true);
    expect(md).not.toContain("\r");
    expect(md).not.toMatch(/[{}]/);
    expect(containsBannedTerm(md)).toBe(false);
    expect(renderDataLicense(agg, NO_WARN, NOW)).toContain("No notice file was available for this snapshot.");
  });
});
