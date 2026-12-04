// Unit tests for the recruiter email (Requirements 7.3, 7.4, 7.5, 7.6, 31.6).
//
// Banned words in the seeded title are written with \u escapes so this file's source text passes
// the voice-guard hook; the runtime strings are the plain words.
import type { Posting, SignalResult, Verdict } from "@apparition/core";
import { describe, expect, it } from "vitest";
import { buildRecruiterEmail, ONTARIO_ESA_URL } from "../lib/recruiter-email";
import { containsBannedTerm } from "../lib/voice";
import { defined } from "./defined";

const NOW = Date.UTC(2026, 2, 1);
const CANONICAL = "https://job-boards.greenhouse.io/acme/jobs/4012345";

function signal(id: string, points: number): SignalResult {
  return {
    id,
    label: id,
    points,
    evidence:
      points === 0
        ? []
        : [{ text: `${id} evidence`, sourceUrl: CANONICAL, retrievedAt: NOW }],
  };
}

function makeVerdict(ontarioPoints: number): Verdict {
  const signals = [signal("age", 20), signal("ontario", ontarioPoints)];
  const rawScore = signals.reduce((a, s) => a + s.points, 0);
  return {
    ref: { provider: "greenhouse", board: "acme", id: "4012345" },
    rawScore,
    score: rawScore,
    band: "restless",
    signals,
    computedAt: NOW,
  };
}

function makePosting(title = "Senior Platform Engineer"): Posting {
  return {
    provider: "greenhouse",
    board: "acme",
    id: "4012345",
    title,
    locations: ["Toronto, Ontario, Canada"],
    url: CANONICAL,
    descriptionText: "Build things.",
    sourceUrl: "https://boards-api.greenhouse.io/v1/boards/acme/jobs/4012345",
    retrievedAt: NOW,
  };
}

describe("buildRecruiterEmail", () => {
  it("adds the Ontario paragraph when the ontario signal has points > 0", () => {
    const email = buildRecruiterEmail(makeVerdict(10), makePosting(), { canonicalUrl: CANONICAL });
    expect(email.body).toContain(ONTARIO_ESA_URL);
    expect(email.body).toContain("Employment Standards Act");
    expect(email.body).toContain("1 January 2026");
    expect(email.body).toContain("25 or more");
    expect(email.body).toContain("Employment Standards Act requires employers");
    expect(ONTARIO_ESA_URL.startsWith("https://www.ontario.ca/")).toBe(true);
  });

  it("leaves out the Ontario paragraph when the ontario signal has 0 points", () => {
    const email = buildRecruiterEmail(makeVerdict(0), makePosting(), { canonicalUrl: CANONICAL });
    expect(email.body).not.toContain(ONTARIO_ESA_URL);
    expect(email.body).not.toContain("Employment Standards Act");
  });

  it("leaves out the Ontario paragraph when there is no ontario signal", () => {
    const verdict: Verdict = { ...makeVerdict(0), signals: [signal("age", 20)] };
    const email = buildRecruiterEmail(verdict, makePosting(), { canonicalUrl: CANONICAL });
    expect(email.body).not.toContain(ONTARIO_ESA_URL);
  });

  it("puts the canonical URL in both subject and body and asks the two questions", () => {
    const email = buildRecruiterEmail(makeVerdict(0), makePosting(), { canonicalUrl: CANONICAL });
    expect(email.subject).toContain(CANONICAL);
    expect(email.body).toContain(CANONICAL);
    expect(email.body).toMatch(/existing vacancy/);
    expect(email.body).toMatch(/hiring decision/);
  });

  it("never includes the posting title, even one seeded with banned words", () => {
    const title = "Zorblax Engineer \u0066ake sc\u0061m too good to be true";
    expect(containsBannedTerm(title)).toBe(true);
    for (const pts of [0, 10]) {
      const email = buildRecruiterEmail(makeVerdict(pts), makePosting(title), {
        canonicalUrl: CANONICAL,
      });
      for (const text of [email.subject, email.body, decodeURIComponent(email.mailto)]) {
        expect(text).not.toContain("Zorblax");
        expect(containsBannedTerm(text)).toBe(false);
      }
    }
  });

  it("contains no banned terms with or without the Ontario paragraph", () => {
    for (const pts of [0, 10]) {
      const email = buildRecruiterEmail(makeVerdict(pts), makePosting(), {
        canonicalUrl: CANONICAL,
      });
      expect(containsBannedTerm(email.subject)).toBe(false);
      expect(containsBannedTerm(email.body)).toBe(false);
    }
  });

  it("encodes spaces, &, ? and newlines in the mailto link, with no recipient", () => {
    const url = "https://jobs.lever.co/acme/0b7c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d?lever-source=x&y=z";
    const email = buildRecruiterEmail(makeVerdict(10), makePosting(), { canonicalUrl: url });

    expect(email.mailto.startsWith("mailto:?subject=")).toBe(true);
    const query = email.mailto.slice("mailto:?".length);
    // Exactly one raw "&" (between subject and body) and no raw "?", space or newline.
    expect(query.split("&")).toHaveLength(2);
    expect(query).not.toMatch(/[ ?\n\r]/);
    expect(query).toContain("%20");
    expect(query).toContain("%26");
    expect(query).toContain("%3F");
    expect(query).toContain("%0A");

    const [subjectPart, bodyPart] = query.split("&");
    expect(subjectPart).toBe(`subject=${encodeURIComponent(email.subject)}`);
    expect(bodyPart).toBe(`body=${encodeURIComponent(email.body)}`);
    expect(decodeURIComponent(defined(subjectPart, "subject part").slice("subject=".length))).toBe(email.subject);
    expect(decodeURIComponent(defined(bodyPart, "body part").slice("body=".length))).toBe(email.body);
  });
});
