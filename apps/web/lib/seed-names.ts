// Company display names from the census seed list (census/data/seeds.csv), for boards whose feed
// has no company name (Lever and Ashby). Pure: the server reads the file (server/data.ts) and
// passes the text in.
//
// Columns used: `company`, `provider`, `token`. Rows with an unknown provider, an empty token or
// an empty name are skipped. Keys are `<provider>:<token lowercased>`; the first row wins.

import type { Provider } from "@apparition/core";

const PROVIDERS: ReadonlySet<string> = new Set(["greenhouse", "lever", "ashby"]);

/** Upper bound on a display name, so a malformed seed row can't flood a heading. */
const MAX_NAME_LENGTH = 120;

export type SeedNames = ReadonlyMap<string, string>;

export function seedNameKey(provider: Provider, token: string): string {
  return `${provider}:${token.trim().toLowerCase()}`;
}

/** Splits CSV text into rows of fields (RFC 4180 quoting: "a, b" and "" for a quote). */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += c;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += c;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** The seed list's names keyed by `seedNameKey`. Returns an empty map without the needed columns. */
export function parseSeedNames(csv: string): SeedNames {
  const names = new Map<string, string>();
  const [header, ...rows] = parseCsvRows(csv);
  if (header === undefined) return names;
  const cols = header.map((h) => h.trim().toLowerCase());
  const iCompany = cols.indexOf("company");
  const iProvider = cols.indexOf("provider");
  const iToken = cols.indexOf("token");
  if (iCompany < 0 || iProvider < 0 || iToken < 0) return names;
  for (const r of rows) {
    const provider = r[iProvider]?.trim().toLowerCase() ?? "";
    const token = r[iToken]?.trim() ?? "";
    const company = r[iCompany]?.trim() ?? "";
    if (!PROVIDERS.has(provider) || token === "" || company === "" || company.length > MAX_NAME_LENGTH) continue;
    const key = seedNameKey(provider as Provider, token);
    if (!names.has(key)) names.set(key, company);
  }
  return names;
}
