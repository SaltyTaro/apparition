// Seed-list parsing and validation for the Ghost Census (design.md "seeds.ts", Requirement 1).
//
// Pure: no I/O, no clock. The caller reads `census/data/seeds.csv` and passes its text in.

import type { Provider } from "@apparition/core";
import { parseCsv } from "./csv.js";
import { parseIsoTimestamp } from "./time.js";

/** The exact header row the Seeds_File must have (Requirement 1.2). */
export const SEEDS_HEADER = "company,source,provider,token,open_postings,probed_at,api_url";

/** Why a Seed_Row was skipped, named after the first rule it fails (Requirements 1.3–1.8). */
export type SkipReason = "unsupported-provider" | "invalid-token" | "invalid-api-url" | "invalid-probed-at" | "duplicate";

/** One data row of the Seeds_File, fields as written (missing fields read as ""). */
export interface SeedRow {
  /** 1-based data-row number, header excluded. */
  row: number;
  company: string;
  source: string;
  provider: string;
  token: string;
  /** Informational only; never read for counts (Requirement 1.11). */
  openPostings: string;
  probedAt: string;
  apiUrl: string;
}

/** A validated seed: one board the census will read. */
export interface CensusBoard {
  provider: Provider;
  /** The seed token, as written in seeds.csv. */
  token: string;
  /** The seed `company`, trimmed; may be empty. */
  company: string;
  /** 1-based data-row number in the seeds file. */
  seedRow: number;
  /** The seed `api_url`. */
  sourceUrl: string;
  /** The seed `probed_at` as UTC Epoch_Ms. */
  retrievedAt: number;
}

export type SeedsResult =
  | { ok: true; boards: CensusBoard[]; skipped: { row: number; reason: SkipReason }[]; latestProbedAt?: number }
  | { ok: false; error: "bad-header" | "csv-error"; message: string };

const FIELD_COUNT = 7;

const TOKEN_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/** The API hosts each provider's `api_url` may name (Requirement 1.5). */
const API_HOSTS: Readonly<Record<Provider, readonly string[]>> = {
  greenhouse: ["boards-api.greenhouse.io"],
  lever: ["api.lever.co", "api.eu.lever.co"],
  ashby: ["api.ashbyhq.com"],
};

function isProvider(value: string): value is Provider {
  return value === "greenhouse" || value === "lever" || value === "ashby";
}

/** Rule 3: an `https:` URL with no userinfo or port, on the provider's API host. */
function isValidApiUrl(provider: Provider, text: string): boolean {
  // Check the authority as written too, so an explicit default port (":443") is rejected.
  const authority = /^https:\/\/([^/?#]*)/i.exec(text);
  if (authority === null) return false;
  const rawAuthority = authority[1] ?? "";
  if (rawAuthority.includes("@") || rawAuthority.includes(":")) return false;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "" || url.port !== "") return false;
  return API_HOSTS[provider].includes(url.hostname);
}

function toSeedRow(fields: readonly string[], row: number): SeedRow {
  const at = (i: number): string => fields[i] ?? "";
  return {
    row,
    company: at(0),
    source: at(1),
    provider: at(2),
    token: at(3),
    openPostings: at(4),
    probedAt: at(5),
    apiUrl: at(6),
  };
}

/**
 * Parses and validates the Seeds_File text. Never throws.
 *
 * Each data row is checked against the rules in order (provider, token, api_url, probed_at,
 * duplicate) and either becomes a {@link CensusBoard} or is recorded in `skipped` with the reason
 * of the first rule it fails. A row with other than 7 fields fails the provider rule. The
 * duplicate key is `provider + "\u0000" + lower(token)`; the first row in file order wins.
 * Rows with the same `company` on different boards are all kept. `boards` are in file order.
 * `latestProbedAt` is the latest `probed_at` among the boards (absent when there are none).
 */
export function parseSeeds(text: string): SeedsResult {
  const parsed = parseCsv(text.startsWith("\uFEFF") ? text.slice(1) : text);
  if (!parsed.ok) {
    return { ok: false, error: "csv-error", message: `line ${parsed.line}: ${parsed.error}` };
  }
  const [header, ...dataRows] = parsed.rows;
  const headerText = header === undefined ? "" : header.join(",");
  if (header === undefined || header.length !== FIELD_COUNT || headerText !== SEEDS_HEADER) {
    return {
      ok: false,
      error: "bad-header",
      message: header === undefined ? `empty file; expected header "${SEEDS_HEADER}"` : `header "${headerText}" differs from "${SEEDS_HEADER}"`,
    };
  }

  const boards: CensusBoard[] = [];
  const skipped: { row: number; reason: SkipReason }[] = [];
  const seen = new Set<string>();
  let latestProbedAt: number | undefined;

  dataRows.forEach((fields, index) => {
    const seed = toSeedRow(fields, index + 1);
    const skip = (reason: SkipReason): void => {
      skipped.push({ row: seed.row, reason });
    };
    const provider = seed.provider;
    if (fields.length !== FIELD_COUNT || !isProvider(provider)) return skip("unsupported-provider");
    if (!TOKEN_RE.test(seed.token)) return skip("invalid-token");
    if (!isValidApiUrl(provider, seed.apiUrl)) return skip("invalid-api-url");
    const probedAt = parseIsoTimestamp(seed.probedAt);
    if (probedAt === undefined) return skip("invalid-probed-at");
    const key = `${provider}\u0000${seed.token.toLowerCase()}`;
    if (seen.has(key)) return skip("duplicate");
    seen.add(key);
    boards.push({
      provider,
      token: seed.token,
      company: seed.company.trim(),
      seedRow: seed.row,
      sourceUrl: seed.apiUrl,
      retrievedAt: probedAt,
    });
    if (latestProbedAt === undefined || probedAt > latestProbedAt) latestProbedAt = probedAt;
  });

  return latestProbedAt === undefined ? { ok: true, boards, skipped } : { ok: true, boards, skipped, latestProbedAt };
}
