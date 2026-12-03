import { describe, expect, it } from "vitest";
import {
  collapseWhitespace,
  decodeEntities,
  normalizeText,
  phraseMatch,
  phraseMatches,
  stripHtml,
  toUtcDate,
} from "../src/text.js";

describe("decodeEntities", () => {
  it("decodes named entities", () => {
    expect(decodeEntities("R&amp;D &lt;team&gt; &quot;hi&quot; &apos;x&apos;")).toBe(
      "R&D <team> \"hi\" 'x'",
    );
    expect(decodeEntities("caf&eacute; &mdash; &copy;")).toBe("café — ©");
    expect(decodeEntities("a&nbsp;b")).toBe("a\u00A0b");
  });

  it("decodes decimal and hexadecimal references", () => {
    expect(decodeEntities("&#65;&#x42;&#X63;")).toBe("ABc");
    expect(decodeEntities("&#128512;")).toBe("😀");
  });

  it("maps 0x80–0x9F through Windows-1252 and invalid code points to U+FFFD", () => {
    expect(decodeEntities("&#150;&#x93;")).toBe("–“");
    expect(decodeEntities("&#0;&#xD800;&#x110000;")).toBe("\uFFFD\uFFFD\uFFFD");
  });

  it("decodes one pass only", () => {
    expect(decodeEntities("&amp;lt;p&amp;gt;")).toBe("&lt;p&gt;");
  });

  it("leaves unknown names and references without ';' unchanged", () => {
    expect(decodeEntities("&bogus; &amp &#65")).toBe("&bogus; &amp &#65");
    expect(decodeEntities("AT&T")).toBe("AT&T");
  });

  it("returns '' for a non-string", () => {
    expect(decodeEntities(undefined as unknown as string)).toBe("");
  });
});

describe("stripHtml", () => {
  it("replaces block tags with a space so words cannot merge", () => {
    expect(stripHtml("<p>talent</p><p>pipeline</p>")).toBe(" talent  pipeline ");
    expect(stripHtml("one<br/>two<li>three</li>")).toBe("one two three ");
  });

  it("removes inline tags without a space", () => {
    expect(stripHtml("<b>T</b>alent <a href=\"x\">pool</a>")).toBe("Talent pool");
  });

  it("removes comments, declarations, processing instructions and raw-text content", () => {
    expect(stripHtml("<!DOCTYPE html>a<!-- hidden -->b<?xml x?>c")).toBe("abc");
    expect(stripHtml("x<script>var a = '<p>';</script>y<STYLE>p{}</STYLE>z")).toBe("xyz");
  });

  it("keeps a '<' that does not start a complete tag", () => {
    expect(stripHtml("a < b and 3<4")).toBe("a < b and 3<4");
    expect(stripHtml("x <b unclosed")).toBe("x <b unclosed");
  });

  it("does not decode entities", () => {
    expect(stripHtml("&lt;p&gt;")).toBe("&lt;p&gt;");
  });
});

describe("collapseWhitespace", () => {
  it("collapses every whitespace run to one space, trims, and keeps case", () => {
    expect(collapseWhitespace("  Data \t\n  Pipeline\u00A0\u2003Engineer  ")).toBe(
      "Data Pipeline Engineer",
    );
    expect(collapseWhitespace(" \n\t ")).toBe("");
  });
});

describe("normalizeText (Normalized_Text)", () => {
  it("decodes, strips tags, lower-cases, collapses and trims", () => {
    expect(normalizeText("  <p>Join our&nbsp;<b>Talent</b></p><p>Pipeline &amp; more</p> ")).toBe(
      "join our talent pipeline & more",
    );
  });

  it("strips tags that were entity-encoded once", () => {
    expect(normalizeText("&lt;p&gt;Hello&lt;/p&gt;World")).toBe("hello world");
  });
});

describe("phraseMatch (Phrase_Match, Requirements 16.1, 17.1)", () => {
  it("matches 'talent pipeline' but not inside 'data pipeline'", () => {
    expect(phraseMatch("join our talent pipeline today", "talent pipeline")).toEqual({
      index: 9,
      length: 15,
    });
    expect(phraseMatch("build a data pipeline in python", "talent pipeline")).toBeNull();
  });

  it("is case-insensitive", () => {
    expect(phraseMatch("Join our TALENT Pipeline", "talent pipeline")).toEqual({
      index: 9,
      length: 15,
    });
  });

  it("does not match 'US' inside 'USB' or 'BUS'", () => {
    expect(phraseMatch("USB firmware engineer", "US")).toBeNull();
    expect(phraseMatch("bus driver", "US")).toBeNull();
    expect(phraseMatch("Remote, US", "US")).toEqual({ index: 8, length: 2 });
    expect(phraseMatch("(US)", "US")).toEqual({ index: 1, length: 2 });
  });

  it("requires letter/digit boundaries on both sides, including digits and combining marks", () => {
    expect(phraseMatch("talent pipelines", "talent pipeline")).toBeNull();
    expect(phraseMatch("2talent pipeline", "talent pipeline")).toBeNull();
    expect(phraseMatch("talent pipeline-ready", "talent pipeline")).toEqual({
      index: 0,
      length: 15,
    });
    // Decomposed "café": the combining acute accent counts as a letter.
    expect(phraseMatch("cafe\u0301 staff", "cafe")).toBeNull();
  });

  it("treats any whitespace run as one space, and length spans the haystack text", () => {
    const hay = "our talent \n\t  pipeline";
    expect(phraseMatch(hay, "talent pipeline")).toEqual({ index: 4, length: 19 });
    expect(phraseMatch("our talent pipeline", "  talent    pipeline ")).toEqual({
      index: 4,
      length: 15,
    });
  });

  it("matches location markers from Requirement 17.1", () => {
    expect(phraseMatch("London, ON, Canada", "London, ON")).toEqual({ index: 0, length: 10 });
    expect(phraseMatch("Toronto, Ontario", "Ontario")).toEqual({ index: 9, length: 7 });
    expect(phraseMatch("Remote - U.S.", "U.S.")).toEqual({ index: 9, length: 4 });
  });

  it("escapes RegExp syntax in the phrase", () => {
    expect(phraseMatch("Remote USxS", "U.S.")).toBeNull();
    expect(phraseMatch("c++ (senior)", "c++")).toEqual({ index: 0, length: 3 });
  });

  it("returns null for an empty or whitespace-only phrase and for non-strings", () => {
    expect(phraseMatch("anything", "")).toBeNull();
    expect(phraseMatch("anything", "   ")).toBeNull();
    expect(phraseMatch(undefined as unknown as string, "x")).toBeNull();
    expect(phraseMatch("x", 5 as unknown as string)).toBeNull();
  });
});

describe("phraseMatches", () => {
  it("returns every non-overlapping match left to right", () => {
    expect(phraseMatches("US and us, not USB; US", "us")).toEqual([
      { index: 0, length: 2 },
      { index: 7, length: 2 },
      { index: 20, length: 2 },
    ]);
    expect(phraseMatches("nothing here", "talent pipeline")).toEqual([]);
  });
});

describe("toUtcDate (UTC_Date)", () => {
  it("formats epoch milliseconds as YYYY-MM-DD in UTC", () => {
    expect(toUtcDate(0)).toBe("1970-01-01");
    expect(toUtcDate(Date.UTC(2026, 0, 1))).toBe("2026-01-01");
    expect(toUtcDate(Date.UTC(2025, 11, 31, 23, 59, 59, 999))).toBe("2025-12-31");
    expect(toUtcDate(Date.UTC(2024, 1, 29, 12))).toBe("2024-02-29");
  });

  it("formats dates before 1970 and with fractional milliseconds", () => {
    expect(toUtcDate(-1)).toBe("1969-12-31");
    expect(toUtcDate(Date.UTC(2026, 5, 15) + 0.75)).toBe("2026-06-15");
  });

  it("uses ISO expanded years outside 0000–9999", () => {
    expect(toUtcDate(8.64e15)).toBe("+275760-09-13");
    expect(toUtcDate(-8.64e15)).toBe("-271821-04-20");
  });

  it("returns '' for bad input", () => {
    expect(toUtcDate(Number.NaN)).toBe("");
    expect(toUtcDate(Number.POSITIVE_INFINITY)).toBe("");
    expect(toUtcDate(8.64e15 + 1)).toBe("");
    expect(toUtcDate("2026-01-01" as unknown as number)).toBe("");
    expect(toUtcDate(undefined as unknown as number)).toBe("");
  });
});
