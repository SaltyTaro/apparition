// The signal registry (design.md, "signals/*.ts"): every Signal in Signal_Order.
// Pure_Module: no I/O, no clock, no randomness.

import type { Signal } from "../types.js";
import { ageSignal } from "./age.js";
import { aliveSignal } from "./alive.js";
import { clonesSignal } from "./clones.js";
import { evergreenSignal } from "./evergreen.js";
import { layoffsSignal } from "./layoffs.js";
import { ontarioSignal } from "./ontario.js";
import { refreshedSignal } from "./refreshed.js";
import { repostedSignal } from "./reposted.js";

/**
 * Every Signal, in Signal_Order: `age`, `refreshed`, `clones`, `evergreen`, `ontario`,
 * `reposted`, `layoffs`, `alive`. The Scorer evaluates them in this order and the Verdict's
 * `signals` array follows it (Requirement 21.1). Frozen, so no consumer can reorder or replace a
 * Signal and change every later score.
 */
export const SIGNALS: readonly Signal[] = Object.freeze([
  ageSignal,
  refreshedSignal,
  clonesSignal,
  evergreenSignal,
  ontarioSignal,
  repostedSignal,
  layoffsSignal,
  aliveSignal,
]);
