// The Home_Page example boards (design brief 05, D10), and the Mask_Registry seeded with them.
//
// - Fixture_Mode (`APPARITION_FIXTURES=1`): the recorded fixture boards (HOME_EXAMPLE_BOARDS), so
//   e2e stays offline.
// - Otherwise: content/examples.json, validated by `parseExamples` (lib/examples.ts). A missing or
//   invalid file falls back to the fixture boards.
//
// `exampleMaskRegistry()` registers the example boards before anything else asks for a label, so
// in Mask_Mode the chips read "Company A / B / C posting" in order. Pages use it in place of
// `maskRegistry()`. Read once per process (synchronously: a small file, read on first use).

import { readFileSync } from "node:fs";
import path from "node:path";

import { HOME_EXAMPLE_BOARDS } from "../components/ExampleChips";
import { parseExamples } from "../lib/examples";
import { maskKey } from "../lib/mask";
import type { ExampleBoard } from "../lib/view-models";
import { maskRegistry, type MaskRegistry } from "./caches";
import { repoRoot } from "./data";
import { FIXTURES_ENV, isFixtureMode } from "./deps";

const STATE_KEY = Symbol.for("apparition.web.examples");

type Holder = typeof globalThis & { [STATE_KEY]?: { boards: readonly ExampleBoard[]; seeded: boolean } };

function readExamples(log: (m: string) => void): readonly ExampleBoard[] {
  if (isFixtureMode(process.env[FIXTURES_ENV])) return HOME_EXAMPLE_BOARDS;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path.join(repoRoot(), "content", "examples.json"), "utf8")) as unknown;
  } catch {
    log("examples: content/examples.json is missing or not valid JSON; using the fixture boards");
    return HOME_EXAMPLE_BOARDS;
  }
  const { examples, dropped } = parseExamples(raw);
  if (dropped > 0) log(`examples: dropped ${dropped} invalid entries from content/examples.json`);
  return examples.length > 0 ? Object.freeze(examples) : HOME_EXAMPLE_BOARDS;
}

function state(): { boards: readonly ExampleBoard[]; seeded: boolean } {
  const g = globalThis as Holder;
  g[STATE_KEY] ??= { boards: readExamples((m) => console.warn(m)), seeded: false };
  return g[STATE_KEY];
}

/** The example boards for the Home_Page chips. */
export function homeExamples(): readonly ExampleBoard[] {
  return state().boards;
}

/** The process-wide Mask_Registry, with the example boards registered first. */
export function exampleMaskRegistry(): MaskRegistry {
  const s = state();
  const registry = maskRegistry();
  if (!s.seeded) {
    registry.append(s.boards.map((b) => maskKey(b.provider, b.board)));
    s.seeded = true;
  }
  return registry;
}
