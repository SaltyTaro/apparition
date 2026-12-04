// Unit tests for the evidence-text builders and readers (verdict-specifics). Builder wording is
// pinned by hand: the six unchanged templates must match the text the Signals wrote before the fix.
import { describe, expect, it } from "vitest";
import {
  ALIVE_PAY_TEXT,
  ALIVE_VACANCY_TEXT,
  aliveFreshText,
  ageText,
  clonesText,
  displayDate,
  evergreenText,
  layoffText,
  parseUtcDate,
  readAge,
  readAlive,
  readClones,
  readLayoff,
  readOntarioMarker,
  readRefreshed,
  readRepostCapture,
  readRepostSpan,
  refreshedText,
  repostCaptureText,
  repostSpanText,
} from "../src/evidence-text.js";
import { WEIGHTS } from "../src/weights.js";

/** Banned_Terms from the glossary. */
const BANNED =
  /\b(fake|scam|fraud|illegal|unlawful|violat|non-compliant|trick)|\b(liar|lying|lie|lies)\b|too good to be true/i;

describe("evidence-text builders", () => {
  it("write the pinned wording", () => {
    expect(ageText("742")).toBe("This posting has been open for 742 days since it was first published.");
    expect(ageText("742", "2024-11-12")).toBe("This posting has been open for 742 days since it was first published on 2024-11-12.");
    expect(refreshedText("2026-05-30", "2025-01-03")).toBe(
      "The board lists an update on 2026-05-30 for a posting first published on 2025-01-03, so the recent date does not reflect how long it has been open.",
    );
    expect(clonesText("6", "requisition")).toBe(
      "This posting is one of 6 postings on this board that share the same requisition ID, so each copy may not be a separate opening.",
    );
    expect(clonesText("4", "content")).toBe(
      "This posting is one of 4 postings on this board that share the same title and description, so each copy may not be a separate opening.",
    );
    expect(evergreenText("talent community")).toBe(
      'The posting uses the phrase "talent community", wording often used for a pool of future candidates rather than one open role.',
    );
    expect(repostCaptureText("2025-02-01", "3")).toBe(
      "The Internet Archive captured this title on 2025-02-01 under a separate posting ID, one of 3 posting IDs seen with the same title, so the role may have been posted more than once.",
    );
    expect(repostSpanText("2024-08-15", "2026-02-01", "535")).toBe(
      "Internet Archive records show this posting listed from 2024-08-15 to 2026-02-01, 535 days without a break.",
    );
    expect(layoffText("2026-03-01")).toBe("A WARN layoff notice dated 2026-03-01 was matched to this employer.");
    expect(layoffText("2026-03-01", "120", "CA")).toBe(
      "A WARN layoff notice from CA dated 2026-03-01 was matched to this employer. It lists 120 affected workers.",
    );
    expect(aliveFreshText("3", "14")).toBe("This posting has been open for 3 days, under 14 days since it was first published.");
    expect(ALIVE_VACANCY_TEXT).toBe("The posting states that it is for an existing vacancy.");
    expect(ALIVE_PAY_TEXT).toBe("The posting lists a pay range.");
  });
});

describe("evidence-text readers", () => {
  it("reject near-misses", () => {
    expect(readAge("This posting has been open for  742 days since it was first published.")).toBeUndefined();
    expect(readAge("This posting has been open for 0742 days since it was first published.")).toBeUndefined();
    expect(readAge("This posting has been open for -3 days since it was first published.")).toBeUndefined();
    expect(readAge("This posting has been open for 742 days since it was first published")).toBeUndefined();
    expect(readAge("This posting has been open for 742 days since it was first published on 2025-02-30.")).toEqual({ days: "742" });
    expect(readAge("This posting has been open for 400 days since it was first published on +275760-09-13.")).toBeUndefined();
    expect(readRefreshed(refreshedText("2025-02-30", "2025-01-03"))).toBeUndefined();
    expect(readRefreshed(refreshedText("+275760-09-13", "2025-01-03"))).toBeUndefined();
    expect(readClones(clonesText("06", "content"))).toBeUndefined();
    expect(readRepostCapture(repostCaptureText("+275760-09-13", "2"))).toEqual({ count: "2" });
    expect(readRepostSpan(repostSpanText("2024-01-01", "+275760-09-13", "9"))).toEqual({ days: "9" });
    expect(readLayoff(layoffText("2026-03-01", undefined, "ZZ"), WEIGHTS.ontario.usStateCodes)).toEqual({
      date: { y: 2026, m: 3, d: 1 },
    });
    expect(readLayoff(layoffText("+275760-09-13"), WEIGHTS.ontario.usStateCodes)).toBeUndefined();
    expect(readAlive("The posting lists a pay range. ")).toBeUndefined();
  });

  it("return undefined for non-strings", () => {
    for (const value of [undefined, null, 742, {}, [], Symbol("x")]) {
      expect(readAge(value)).toBeUndefined();
      expect(readRefreshed(value)).toBeUndefined();
      expect(readClones(value)).toBeUndefined();
      expect(readRepostCapture(value)).toBeUndefined();
      expect(readRepostSpan(value)).toBeUndefined();
      expect(readLayoff(value, WEIGHTS.ontario.usStateCodes)).toBeUndefined();
      expect(readAlive(value)).toBeUndefined();
      expect(readOntarioMarker(value, WEIGHTS.ontario.markersOntario)).toBeUndefined();
    }
  });

  it("pick the earliest, then longest, Ontario marker and never return the quote", () => {
    const markers = WEIGHTS.ontario.markersOntario;
    expect(readOntarioMarker("Toronto, ON, Canada", markers)).toBe("Toronto");
    expect(readOntarioMarker("Remote - ON, Canada", markers)).toBe("ON, Canada");
    expect(readOntarioMarker("London, ON", markers)).toBe("London, ON");
    expect(readOntarioMarker("Waterloo, Ontario", markers)).toBe("Waterloo");
    expect(readOntarioMarker("London, UK", markers)).toBeUndefined();
  });

  it("parse and display dates", () => {
    expect(parseUtcDate("2024-11-12")).toEqual({ y: 2024, m: 11, d: 12 });
    expect(parseUtcDate("2024-02-29")).toEqual({ y: 2024, m: 2, d: 29 });
    expect(parseUtcDate("2025-02-29")).toBeUndefined();
    expect(parseUtcDate("2025-13-01")).toBeUndefined();
    expect(parseUtcDate("2025-00-01")).toBeUndefined();
    expect(displayDate({ y: 2024, m: 11, d: 12 })).toBe("12 Nov 2024");
    expect(displayDate({ y: 2026, m: 3, d: 1 })).toBe("1 Mar 2026");
    expect(displayDate({ y: 5, m: 1, d: 9 })).toBe("9 Jan 0005");
  });
});

describe("Weights_Config literals the Describer may quote (Property 7 premise)", () => {
  it("hold no Banned_Term", () => {
    for (const entry of [...WEIGHTS.evergreen.phrases, ...WEIGHTS.ontario.markersOntario, ...WEIGHTS.ontario.usStateCodes]) {
      expect(entry).not.toMatch(BANNED);
    }
  });
});
