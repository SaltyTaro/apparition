// The signal catalogue for the About_Page (design.md Q10, Assumption A10; requirements 17.1,
// 17.4).
//
// Pure: no I/O, no clock. Core exports `WEIGHTS` but no signal list, so the ids and labels come
// from core `score()` run on a fixed synthetic posting at a fixed `now` (a Verdict always holds
// one result per signal, in Signal_Order). Each id is assumed to equal its `WeightsConfig` key;
// an id with no section gets "unknown" point values and is reported through `log`.

import { score, WEIGHTS, type Board, type Posting, type WeightsConfig } from "@apparition/core";

/** One point value of a signal: a `WEIGHTS` field named `points` or ending in `Points`. */
export interface SignalPointValue {
  /** The `WEIGHTS` field name, e.g. `"points"`, `"midPoints"`, `"freshPoints"`. */
  readonly key: string;
  /** The signed integer points (negative for signs of life). */
  readonly points: number;
}

/** One About_Page row: a signal in Signal_Order with its label and point values. */
export interface SignalCatalogueRow {
  /** The stable signal id from the Verdict, e.g. `"age"`. */
  readonly id: string;
  /** The signal's label from the Verdict, e.g. `"Posting age"`. */
  readonly label: string;
  /**
   * The point fields of `config[id]`, in the section's field order, or `"unknown"` when the
   * config has no usable section for this id (Requirement 17.4).
   */
  readonly points: readonly SignalPointValue[] | "unknown";
}

/** Fixed scoring time for the synthetic posting: 2026-06-01T00:00:00Z. Never the clock. */
const CATALOGUE_NOW = Date.UTC(2026, 5, 1, 0, 0, 0);

/** A fixed synthetic posting. Its content is irrelevant; only the Verdict's ids and labels are read. */
const SYNTHETIC_POSTING: Posting = {
  provider: "greenhouse",
  board: "example",
  id: "1",
  title: "Example role",
  locations: [],
  url: "https://boards.greenhouse.io/example/jobs/1",
  firstPublishedAt: Date.UTC(2026, 4, 1, 0, 0, 0),
  updatedAt: Date.UTC(2026, 4, 1, 0, 0, 0),
  descriptionText: "",
  sourceUrl: "https://boards-api.greenhouse.io/v1/boards/example/jobs?content=true",
  retrievedAt: CATALOGUE_NOW,
};

/** The board holding only the synthetic posting. */
const SYNTHETIC_BOARD: Board = {
  provider: "greenhouse",
  board: "example",
  postings: [SYNTHETIC_POSTING],
  skippedCount: 0,
  sourceUrl: "https://boards-api.greenhouse.io/v1/boards/example/jobs?content=true",
  retrievedAt: CATALOGUE_NOW,
};

/** True for a `WEIGHTS` field that holds a point value rather than a threshold or phrase list. */
function isPointKey(key: string): boolean {
  return key === "points" || key.endsWith("Points");
}

/** The point fields of one config section, or `undefined` when the section is missing or has none. */
function pointValues(section: unknown): SignalPointValue[] | undefined {
  if (typeof section !== "object" || section === null || Array.isArray(section)) return undefined;
  const values: SignalPointValue[] = [];
  for (const [key, value] of Object.entries(section)) {
    if (isPointKey(key) && typeof value === "number" && Number.isFinite(value)) {
      values.push({ key, points: value });
    }
  }
  return values.length > 0 ? values : undefined;
}

/**
 * One row per signal id in Signal_Order, with its label and the point values of `config[id]`
 * (Requirement 17.1). The ids and labels come from `score()` with the exported `WEIGHTS`, so a
 * partial `config` cannot break scoring. When `config` has no section with point values for an
 * id, the row's `points` is `"unknown"` and `log` is called with the id (Requirement 17.4); a
 * throwing `log` does not change the rows.
 */
export function signalCatalogue(
  config: Readonly<Partial<WeightsConfig>>,
  log: (signalId: string) => void,
): SignalCatalogueRow[] {
  const verdict = score(SYNTHETIC_POSTING, SYNTHETIC_BOARD, {}, CATALOGUE_NOW, WEIGHTS);
  // Signal ids are plain strings in core's types, so index the config as a string-keyed record.
  const sections = config as Readonly<Record<string, unknown>>;
  return verdict.signals.map((signal) => {
    const points = Object.hasOwn(sections, signal.id) ? pointValues(sections[signal.id]) : undefined;
    if (points === undefined) {
      try {
        log(signal.id);
      } catch {
        // A failed log write must not drop or alter the row.
      }
      return { id: signal.id, label: signal.label, points: "unknown" };
    }
    return { id: signal.id, label: signal.label, points };
  });
}
