// Home_Page example chips from content/examples.json: `[{ "url": "...", "label": "Palantir" }]`.
// Pure validation: the server reads the file (server/examples.ts) and passes the parsed JSON in.
//
// An entry is kept only when `url` is a supported posting link that names its board and `label`
// is a non-empty string of at most 60 characters. Invalid entries are dropped and reported.

import { classifyIntake } from "./intake";
import type { ExampleBoard } from "./view-models";

const MAX_LABEL_LENGTH = 60;
const MAX_EXAMPLES = 6;

export interface ParsedExamples {
  examples: ExampleBoard[];
  /** How many entries were dropped as invalid (server log only). */
  dropped: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseExamples(raw: unknown): ParsedExamples {
  if (!Array.isArray(raw)) return { examples: [], dropped: 0 };
  const examples: ExampleBoard[] = [];
  let dropped = 0;
  for (const entry of raw.slice(0, MAX_EXAMPLES)) {
    const url = isRecord(entry) && typeof entry.url === "string" ? entry.url : undefined;
    const label = isRecord(entry) && typeof entry.label === "string" ? entry.label.trim() : "";
    const intake = classifyIntake(url);
    if (intake.kind !== "posting" || label === "" || label.length > MAX_LABEL_LENGTH) {
      dropped++;
      continue;
    }
    const { provider, board, id } = intake.ref;
    examples.push({ provider, board, companyName: label, postingId: id });
  }
  dropped += Math.max(0, raw.length - MAX_EXAMPLES);
  return { examples, dropped };
}
