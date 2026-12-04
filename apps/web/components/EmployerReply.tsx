// EmployerReply: how an employer corrects the record (Requirements 8.1, 8.2).
//
// The link is `CheckViewModel.employerReply`: a `mailto:` to CONTACT_EMAIL with the canonical URL
// in the subject when the server has one, otherwise the project's GitHub issues page. The copy
// comes from content/ui/employer-reply.md (its "##" heading becomes the section's h2); without it
// the section still shows a heading and the link.
// Server-compatible: no hooks, no "use client".

import type { CheckViewModel } from "../lib/view-models";
import { Markdown, parseBlocks } from "./Markdown";

export interface EmployerReplyProps {
  reply: CheckViewModel["employerReply"];
  /** content/ui/employer-reply.md. */
  copy?: string | undefined;
}

export function EmployerReply({ reply, copy }: EmployerReplyProps) {
  const source = copy !== undefined && copy.trim() !== "" ? copy : undefined;
  const ownHeading = source !== undefined && parseBlocks(source)[0]?.kind === "heading";
  return (
    <section id="employer-reply" className="check-section employer-reply" aria-labelledby="employer-reply-title">
      {ownHeading ? null : (
        <h2 id="employer-reply-title" className="check-section__title">
          {reply.label}
        </h2>
      )}
      {source !== undefined ? (
        <Markdown
          source={source}
          headingOffset={ownHeading ? 0 : 1}
          firstHeadingId={ownHeading ? "employer-reply-title" : undefined}
          className="employer-reply__copy"
        />
      ) : null}
      <p className="employer-reply__actions">
        <a
          className="check-button check-button--primary"
          href={reply.href}
          data-kind={reply.kind}
          {...(reply.kind === "issues" ? { rel: "noopener noreferrer" } : {})}
        >
          {reply.label}
        </a>
      </p>
    </section>
  );
}

export default EmployerReply;
