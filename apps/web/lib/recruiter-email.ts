// The recruiter email on the Check_Page (Requirements 7.2–7.6).
//
// A short, polite note a job seeker can send before applying. It asks two practical questions
// (is this an existing vacancy, and when is a hiring decision expected) and names the posting
// only by its canonical URL. It never includes the posting title, which is source-derived text
// that could carry anything.
//
// When the `ontario` signal has points > 0, it adds one paragraph describing the missing
// existing-vacancy statement and citing Ontario's Employment Standards Act rule, worded per
// `.kiro/steering/legal-signals.md`: it describes a missing statement, never a legal judgement.
//
// Pure: no I/O, no clock, no randomness.

import type { Posting, Verdict } from "@apparition/core";

/** Ontario's guide to the publicly advertised job posting rules (legal-signals.md). */
export const ONTARIO_ESA_URL =
  "https://www.ontario.ca/document/your-guide-employment-standards-act-0/requirements-related-publicly-advertised-job";

export interface RecruiterEmailOptions {
  /** The posting's canonical URL, `formatPostingUrl(verdict.ref)`. */
  readonly canonicalUrl: string;
}

export interface RecruiterEmail {
  readonly subject: string;
  readonly body: string;
  /** `mailto:` link with no recipient; subject and body encoded with `encodeURIComponent`. */
  readonly mailto: string;
}

/** True when the verdict's `ontario` signal gave points (Requirement 7.4, 7.5). */
function hasOntarioPoints(verdict: Verdict): boolean {
  return verdict.signals.some((s) => s.id === "ontario" && s.points > 0);
}

/**
 * Builds the recruiter email for one posting.
 *
 * @param verdict The posting's Verdict; only its `ontario` signal is read.
 * @param _posting The posting. Accepted for the documented signature; deliberately unused so the
 *   title (and any other source-derived text) can never reach the email (Requirement 7.6).
 * @param opts `canonicalUrl`, which appears in both subject and body (Requirement 7.3).
 */
export function buildRecruiterEmail(
  verdict: Verdict,
  _posting: Posting,
  opts: RecruiterEmailOptions,
): RecruiterEmail {
  const url = opts.canonicalUrl;
  const subject = `Question about the role posted at ${url}`;

  const paragraphs: string[] = [
    "Hello,",
    `I'm interested in the role posted at ${url} and would like to understand it a little better before I apply.`,
    [
      "Could you tell me:",
      "1. Is this posting for an existing vacancy that you plan to fill?",
      "2. When do you expect to make a hiring decision?",
    ].join("\n"),
  ];

  if (hasOntarioPoints(verdict)) {
    paragraphs.push(
      "I didn't find a statement in the posting about whether it is for an existing vacancy. " +
        "Since 1 January 2026, Ontario's Employment Standards Act requires employers with 25 or more " +
        "employees to say this in publicly advertised job postings " +
        `(${ONTARIO_ESA_URL}). I may have missed it, so a short note would help me a lot.`,
    );
  }

  paragraphs.push(
    "Thank you for your time. I look forward to hearing from you.",
    "Best regards,\n[Your name]",
  );

  const body = paragraphs.join("\n\n");
  const mailto = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

  return { subject, body, mailto };
}
