// WhatYouCanDo: the warm, practical half of the Check_Page (Requirements 7.1, 7.2, 7.7, 7.8).
//
//   <section id="what-you-can-do" class="check-section next-steps">
//     <h2>What you can do</h2>
//     <div class="next-steps__apply">   content/ui/apply-with-eyes-open.md (## → h3)
//     <div class="recruiter-email">     label, read-only textarea, CopyEmailButton, mailto: (no recipient)
//     <div class="next-steps__watch">   content/ui/ghost-watch.md (## → h3)
//   </section>
//
// The Markdown sources are passed in (the page loads them with `loadContent`), so this component
// renders synchronously on the server and in jsdom tests. A missing file falls back to its heading
// only. The textarea shows exactly the text the button copies: "Subject: …", a blank line, the body.
// Server-compatible: no hooks; the button is the only client island.

import { CopyEmailButton } from "./CopyEmailButton";
import { Markdown } from "./Markdown";

export const APPLY_WITH_EYES_OPEN_TITLE = "Apply with eyes open";
export const WATCH_THIS_POSTING_TITLE = "Watch this posting";
export const RECRUITER_EMAIL_TEXTAREA_ID = "recruiter-email-text";

export interface WhatYouCanDoProps {
  email: { subject: string; body: string; mailto: string };
  /** content/ui/apply-with-eyes-open.md. */
  applyCopy?: string | undefined;
  /** content/ui/ghost-watch.md. */
  watchCopy?: string | undefined;
}

/** The text shown in the textarea and copied by the button. */
export function recruiterEmailText(email: { subject: string; body: string }): string {
  return `Subject: ${email.subject}\n\n${email.body}`;
}

function CopyBlock({ source, fallbackTitle, className }: { source?: string | undefined; fallbackTitle: string; className: string }) {
  if (source === undefined || source.trim() === "") {
    return (
      <div className={className}>
        <h3>{fallbackTitle}</h3>
      </div>
    );
  }
  return <Markdown source={source} headingOffset={1} className={className} />;
}

export function WhatYouCanDo({ email, applyCopy, watchCopy }: WhatYouCanDoProps) {
  const text = recruiterEmailText(email);
  return (
    <section id="what-you-can-do" className="check-section next-steps" aria-labelledby="next-steps-title">
      <h2 id="next-steps-title" className="check-section__title">
        What you can do
      </h2>

      <CopyBlock source={applyCopy} fallbackTitle={APPLY_WITH_EYES_OPEN_TITLE} className="next-steps__apply" />

      <div className="recruiter-email">
        <label className="recruiter-email__label" htmlFor={RECRUITER_EMAIL_TEXTAREA_ID}>
          A note to the recruiter, ready to copy
        </label>
        <textarea
          id={RECRUITER_EMAIL_TEXTAREA_ID}
          className="recruiter-email__text"
          readOnly
          value={text}
          rows={Math.min(16, Math.max(8, text.split("\n").length + 1))}
          spellCheck={false}
        />
        <div className="recruiter-email__actions">
          <CopyEmailButton text={text} targetId={RECRUITER_EMAIL_TEXTAREA_ID} />
          <a className="check-button check-button--quiet" href={email.mailto}>
            Open in your email app
          </a>
        </div>
      </div>

      <CopyBlock source={watchCopy} fallbackTitle={WATCH_THIS_POSTING_TITLE} className="next-steps__watch" />
    </section>
  );
}

export default WhatYouCanDo;
