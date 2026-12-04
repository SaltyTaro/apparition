// A small, dependency-free Markdown renderer for the copy in content/ui/*.md, plus
// `ContentSection`, which loads one of those files and renders it.
//
// Supported subset: ATX headings (`#`…`######`), paragraphs, unordered (`-`, `*`) and ordered
// (`1.`) lists whose items may wrap onto indented continuation lines, links `[text](href)`, bare
// `https://` URLs, `**bold**`, `*emphasis*` / `_emphasis_`, `` `code` `` and `\` escapes.
// Anything else is shown as plain text.
//
// Safety: the output is built from React elements only (no dangerouslySetInnerHTML), so React
// escapes every character of the source. A link is rendered only when its href is https:,
// mailto:, an internal path starting with a single "/" or a "#fragment"; any other href shows
// its text without a link. External links get rel="noopener noreferrer". Internal paths go
// through `MaskedLink`, so demo mask mode (`mask=1`) survives navigation.
//
// Server component: no hooks, no client state. Styles: `.prose` in styles/pages.css.

import type { ReactNode } from "react";
import { loadContent, type ContentName } from "../server/data";
import { MaskedLink } from "./MaskProvider";

// ---------------------------------------------------------------------------------------------
// Blocks

export type Block =
  | { kind: "heading"; level: number; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "list"; ordered: boolean; start: number; items: string[] };

const HEADING = /^(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/;
const BULLET = /^[ \t]{0,3}[-*+][ \t]+(.*)$/;
const ORDERED = /^[ \t]{0,3}(\d{1,9})[.)][ \t]+(.*)$/;
const CONTINUATION = /^[ \t]+\S/;

/** Splits Markdown source into blocks. Exported for tests. */
export function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; start: number; items: string[] } | undefined;

  const flushParagraph = (): void => {
    if (paragraph.length > 0) blocks.push({ kind: "paragraph", text: paragraph.join(" ") });
    paragraph = [];
  };
  const flushList = (): void => {
    if (list !== undefined) blocks.push({ kind: "list", ...list });
    list = undefined;
  };

  for (const line of lines) {
    if (line.trim() === "") {
      flushParagraph();
      flushList();
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading !== null) {
      flushParagraph();
      flushList();
      blocks.push({ kind: "heading", level: heading[1]?.length ?? 1, text: heading[2] ?? "" });
      continue;
    }
    const bullet = BULLET.exec(line);
    const ordered = bullet === null ? ORDERED.exec(line) : null;
    if (bullet !== null || ordered !== null) {
      flushParagraph();
      const isOrdered = ordered !== null;
      const text = (bullet !== null ? bullet[1] : ordered?.[2]) ?? "";
      if (list === undefined || list.ordered !== isOrdered) {
        flushList();
        list = { ordered: isOrdered, start: isOrdered ? Number(ordered?.[1] ?? 1) : 1, items: [] };
      }
      list.items.push(text);
      continue;
    }
    if (list !== undefined && CONTINUATION.test(line)) {
      const last = list.items.length - 1;
      list.items[last] = `${list.items[last] ?? ""} ${line.trim()}`;
      continue;
    }
    flushList();
    paragraph.push(line.trim());
  }
  flushParagraph();
  flushList();
  return blocks;
}

// ---------------------------------------------------------------------------------------------
// Links

export type SafeHref =
  | { kind: "internal"; href: string }
  | { kind: "fragment"; href: string }
  | { kind: "external"; href: string };

/**
 * The href if it is allowed: https:, mailto:, an internal path ("/…" but not "//…") or a
 * "#fragment". Anything else (javascript:, data:, http:, protocol-relative, control characters,
 * whitespace) gives `undefined`.
 */
export function safeHref(raw: string): SafeHref | undefined {
  const href = raw.trim();
  // Control characters are exactly what we reject.
  if (href.length === 0 || /[\s\u0000-\u001f\u007f\\]/.test(href)) return undefined;
  if (href.startsWith("#")) return { kind: "fragment", href };
  if (href.startsWith("/")) return href.startsWith("//") ? undefined : { kind: "internal", href };
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return undefined;
  }
  if (url.protocol === "https:" && url.hostname.length > 0) return { kind: "external", href: url.href };
  if (url.protocol === "mailto:" && url.pathname.length > 0) return { kind: "external", href };
  return undefined;
}

function renderLink(target: SafeHref, children: ReactNode, key: string): ReactNode {
  if (target.kind === "internal") {
    return (
      <MaskedLink key={key} href={target.href}>
        {children}
      </MaskedLink>
    );
  }
  if (target.kind === "fragment") {
    return (
      <a key={key} href={target.href}>
        {children}
      </a>
    );
  }
  return (
    <a key={key} href={target.href} rel="noopener noreferrer">
      {children}
    </a>
  );
}

// ---------------------------------------------------------------------------------------------
// Inline

/** Trailing characters that end a sentence rather than a bare URL. */
const URL_TRAIL = /[.,;:!?'")\]]+$/;

/** Index of the closing `marker` at or after `from`, skipping escaped characters; -1 if none. */
function findClose(text: string, marker: string, from: number): number {
  for (let i = from; i < text.length; i++) {
    if (text[i] === "\\") {
      i++;
      continue;
    }
    if (text.startsWith(marker, i)) {
      // A single `*`/`_` must not match half of a `**`/`__`.
      if (marker.length === 1 && marker !== "`" && text[i + 1] === marker) {
        i++;
        continue;
      }
      return i;
    }
  }
  return -1;
}

/** Index of the ")" that closes a link destination starting at `from`, allowing balanced
 * parentheses inside it; -1 if none. */
function closingParen(text: string, from: number): number {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === "(") depth++;
    else if (c === ")") {
      if (depth === 0) return i;
      depth--;
    }
  }
  return -1;
}

/** Renders inline Markdown into React nodes. Exported for tests. */
export function renderInline(text: string, keyPrefix = "i"): ReactNode[] {
  const out: ReactNode[] = [];
  let buffer = "";
  let n = 0;
  const key = (): string => `${keyPrefix}.${n++}`;
  const flush = (): void => {
    if (buffer.length > 0) out.push(buffer);
    buffer = "";
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i] ?? "";
    const prev = i > 0 ? (text[i - 1] ?? "") : "";

    if (ch === "\\" && i + 1 < text.length && /[\\`*_[\]()#+\-.!<>]/.test(text[i + 1] ?? "")) {
      buffer += text[i + 1];
      i += 2;
      continue;
    }

    if (ch === "`") {
      const end = text.indexOf("`", i + 1);
      if (end > i + 1) {
        flush();
        out.push(<code key={key()}>{text.slice(i + 1, end)}</code>);
        i = end + 1;
        continue;
      }
    }

    if (text.startsWith("**", i) || text.startsWith("__", i)) {
      const marker = text.slice(i, i + 2);
      const end = findClose(text, marker, i + 2);
      if (end > i + 2) {
        flush();
        const k = key();
        out.push(<strong key={k}>{renderInline(text.slice(i + 2, end), k)}</strong>);
        i = end + 2;
        continue;
      }
    }

    // `_` only opens emphasis at a word start, so snake_case names stay intact.
    if ((ch === "*" || (ch === "_" && !/\w/.test(prev))) && /\S/.test(text[i + 1] ?? " ")) {
      const end = findClose(text, ch, i + 1);
      if (end > i + 1 && (ch === "*" || !/\w/.test(text[end + 1] ?? ""))) {
        flush();
        const k = key();
        out.push(<em key={k}>{renderInline(text.slice(i + 1, end), k)}</em>);
        i = end + 1;
        continue;
      }
    }

    if (ch === "[") {
      const close = findClose(text, "]", i + 1);
      if (close > i && text[close + 1] === "(") {
        const end = closingParen(text, close + 2);
        if (end > close + 1) {
          flush();
          const k = key();
          const label = renderInline(text.slice(i + 1, close), k);
          const target = safeHref(text.slice(close + 2, end));
          out.push(target === undefined ? <span key={k}>{label}</span> : renderLink(target, label, k));
          i = end + 1;
          continue;
        }
      }
    }

    if ((text.startsWith("https://", i) || text.startsWith("mailto:", i)) && !/\w/.test(prev)) {
      const match = /^\S+/.exec(text.slice(i));
      const whole = match?.[0] ?? "";
      const url = whole.replace(URL_TRAIL, "");
      const target = safeHref(url);
      if (target !== undefined) {
        flush();
        const label = url.startsWith("mailto:") ? url.slice("mailto:".length) : url;
        out.push(renderLink(target, <span className="prose__url">{label}</span>, key()));
        i += url.length;
        continue;
      }
    }

    buffer += ch;
    i++;
  }
  flush();
  return out;
}

// ---------------------------------------------------------------------------------------------
// Components

export interface MarkdownProps {
  /** The Markdown source. */
  source: string;
  /** Added to every heading level (clamped to h1–h6), e.g. 1 turns `##` into <h3>. Default 0. */
  headingOffset?: number;
  /** Extra class names after `prose`. */
  className?: string;
  /** Optional id for the first heading, when the source starts with one (a section label). */
  firstHeadingId?: string;
}

function clampLevel(level: number): 1 | 2 | 3 | 4 | 5 | 6 {
  const l = Math.min(6, Math.max(1, Math.round(level)));
  return l as 1 | 2 | 3 | 4 | 5 | 6;
}

/** Renders Markdown source as React elements inside `<div class="prose">`. */
export function Markdown({ source, headingOffset = 0, className, firstHeadingId }: MarkdownProps) {
  const offset = Number.isFinite(headingOffset) ? headingOffset : 0;
  const blocks = parseBlocks(source);
  return (
    <div className={className === undefined ? "prose" : `prose ${className}`}>
      {blocks.map((block, b) => {
        const k = `b${b}`;
        switch (block.kind) {
          case "heading": {
            const Tag = `h${clampLevel(block.level + offset)}` as const;
            return (
              <Tag key={k} id={b === 0 ? firstHeadingId : undefined}>
                {renderInline(block.text, k)}
              </Tag>
            );
          }
          case "paragraph":
            return <p key={k}>{renderInline(block.text, k)}</p>;
          case "list": {
            const items = block.items.map((item, j) => (
              <li key={`${k}.${j}`}>{renderInline(item, `${k}.${j}`)}</li>
            ));
            return block.ordered ? (
              <ol key={k} start={block.start === 1 ? undefined : block.start}>
                {items}
              </ol>
            ) : (
              <ul key={k}>{items}</ul>
            );
          }
        }
      })}
    </div>
  );
}

export interface ContentSectionProps {
  /** Which content/ui/<name>.md file to show. */
  name: ContentName;
  /**
   * Optional section heading, rendered as <h2> above the copy. When set, the copy's headings are
   * shifted down one level (unless `headingOffset` says otherwise).
   */
  title?: string;
  /** Optional id for the <section> (an anchor target, e.g. "employer-reply"). */
  id?: string;
  /** Heading shift for the copy; defaults to 1 with a `title`, else 0. */
  headingOffset?: number;
  /** Extra class names on the <section>. */
  className?: string;
  /** Rendered after the copy, inside the section (e.g. a reply link). */
  children?: ReactNode;
  /**
   * When the file is missing, render the section anyway with this <h2> and `children`, so an
   * anchor (`id`) and its actions keep working. Without it, a missing file renders nothing.
   */
  fallbackTitle?: string;
}

/**
 * Loads content/ui/<name>.md and renders it in a <section>. Renders nothing when the file is
 * missing or unreadable (loadContent logs unexpected read errors), unless `fallbackTitle` is set.
 */
export async function ContentSection({
  name,
  title,
  id,
  headingOffset,
  className,
  children,
  fallbackTitle,
}: ContentSectionProps) {
  const source = await loadContent(name);
  const sectionClass = className === undefined ? "content-section" : `content-section ${className}`;
  if (source === undefined || source.trim() === "") {
    if (fallbackTitle === undefined) return null;
    const fallbackId = `${id ?? `content-${name}`}-title`;
    return (
      <section id={id} className={sectionClass} aria-labelledby={fallbackId} data-content={name}>
        <h2 id={fallbackId}>{fallbackTitle}</h2>
        {children}
      </section>
    );
  }
  // The section is labelled by `title`, or else by the copy's own first heading.
  const startsWithHeading = parseBlocks(source)[0]?.kind === "heading";
  const titleId =
    title !== undefined || startsWithHeading ? `${id ?? `content-${name}`}-title` : undefined;
  return (
    <section
      id={id}
      className={sectionClass}
      aria-labelledby={titleId}
      data-content={name}
    >
      {title !== undefined ? <h2 id={titleId}>{title}</h2> : null}
      <Markdown
        source={source}
        headingOffset={headingOffset ?? (title !== undefined ? 1 : 0)}
        firstHeadingId={title === undefined ? titleId : undefined}
      />
      {children}
    </section>
  );
}
