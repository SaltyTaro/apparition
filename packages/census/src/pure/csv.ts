// RFC 4180 CSV printing and parsing for the Ghost Census (census-mcp Requirements 1.1, 11.4–11.8).
// Pure: no I/O, no clock, no randomness.

/** One parsed CSV row. */
export type CsvRow = readonly string[];

/** Characters that make a spreadsheet treat a cell as a formula (11.6). */
const FORMULA_LEADERS = new Set(["=", "+", "-", "@"]);

/** Characters that force a field to be quoted (11.5). */
const NEEDS_QUOTES = /[,"\r\n]/;

/**
 * Formula-guarded field text: a field starting with = + - @ gets a leading "'" (11.6).
 * `undefined` (an unknown value) becomes the empty string (11.4).
 */
export function csvField(value: string | undefined): string {
  if (value === undefined || value.length === 0) return "";
  return FORMULA_LEADERS.has(value[0] ?? "") ? `'${value}` : value;
}

/** Formula-guard a field, then quote it iff it contains , " CR or LF, doubling inner quotes. */
function encodeField(value: string | undefined): string {
  const text = csvField(value);
  return NEEDS_QUOTES.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/**
 * Rows → RFC 4180 text, LF line ends, trailing LF. undefined → empty field (11.4).
 * A field is quoted iff it contains , " CR or LF; inner quotes are doubled (11.5).
 * An empty list of rows prints as the empty string.
 */
export function printCsv(rows: readonly (readonly (string | undefined)[])[]): string {
  let out = "";
  for (const row of rows) {
    out += row.map(encodeField).join(",") + "\n";
  }
  return out;
}

export type CsvParseResult =
  | { ok: true; rows: string[][] }
  | { ok: false; error: string; line: number };

/**
 * RFC 4180 parse; accepts CRLF or LF (a lone CR also ends a record); never throws.
 * An unterminated quoted field gives { ok: false, line: <1-based line where the field started> } (11.8).
 *
 * Lenient on malformed-but-terminated input: a quote inside an unquoted field is kept as text,
 * and text after a closing quote is appended to the field. A final record without a trailing
 * line break is still returned; a trailing line break does not add an empty record.
 */
export function parseCsv(text: string): CsvParseResult {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  // True once the current field has any content or an opening quote.
  let fieldStarted = false;
  let inQuotes = false;
  let quoteStartLine = 0;
  let line = 1;
  // True once the current record has any content (a character or a delimiter).
  let recordStarted = false;

  const endRecord = (): void => {
    row.push(field);
    rows.push(row);
    row = [];
    field = "";
    fieldStarted = false;
    recordStarted = false;
  };

  const n = text.length;
  for (let i = 0; i < n; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === "\n" || (ch === "\r" && text[i + 1] !== "\n")) line++;
        field += ch;
      }
      continue;
    }

    if (ch === '"' && !fieldStarted) {
      inQuotes = true;
      fieldStarted = true;
      quoteStartLine = line;
      recordStarted = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
      fieldStarted = false;
      recordStarted = true;
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRecord();
      line++;
    } else {
      field += ch;
      fieldStarted = true;
      recordStarted = true;
    }
  }

  if (inQuotes) {
    return {
      ok: false,
      error: `unterminated quoted field starting on line ${quoteStartLine}`,
      line: quoteStartLine,
    };
  }
  if (recordStarted) endRecord();
  return { ok: true, rows };
}
