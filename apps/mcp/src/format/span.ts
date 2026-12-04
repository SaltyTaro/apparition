// Source_Spans (census-mcp design.md "format/* and Source_Spans"; Requirement 20.1).
//
// Every value copied from a source or echoed from the caller (titles, company names, board
// tokens, locations, quotes, notice employer names, URLs) is shown inside ⟦ ⟧ so it can be told
// apart from Authored_Text. `span` replaces any delimiter inside the value first, so spans never
// nest and `stripSpans` removes them unambiguously.
//
// Pure: no I/O.

export const SPAN_OPEN = "⟦";
export const SPAN_CLOSE = "⟧";

const DELIMITERS = /[⟦⟧]/g;
const SPANS = /⟦[^⟦⟧]*⟧/g;

/** `value` wrapped in a Source_Span, with any `⟦` or `⟧` inside it replaced by `[` or `]`. */
export function span(value: string): string {
  const inner = String(value).replace(DELIMITERS, (d) => (d === SPAN_OPEN ? "[" : "]"));
  return `${SPAN_OPEN}${inner}${SPAN_CLOSE}`;
}

/** `text` with every `⟦…⟧` Source_Span removed: the Authored_Text that is left. */
export function stripSpans(text: string): string {
  return text.replace(SPANS, "");
}
