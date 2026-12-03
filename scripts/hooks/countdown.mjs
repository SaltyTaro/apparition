#!/usr/bin/env node
// SessionStart: print the time left until the Kiroween 2026 deadline. Stdout goes to the model.
import { readHookInput } from "./lib.mjs";

const DEADLINE = Date.parse("2026-12-04T22:00:00Z"); // Fri 4 Dec 2:00 PM PST = Sat 5 Dec 03:30 IST

await readHookInput();
const now = process.env.APPARITION_NOW ? Date.parse(process.env.APPARITION_NOW) : Date.now();
const left = DEADLINE - now;

if (left <= 0) {
  console.log(`Deadline 2026-12-04T22:00:00Z has passed (${Math.round(-left / 60000)} min ago).`);
} else {
  const h = Math.floor(left / 3_600_000);
  const m = Math.floor((left % 3_600_000) / 60_000);
  console.log(`Kiroween deadline: ${h} h ${m} min left (until 2026-12-04T22:00:00Z). Demo path first; see docs/PLAN.md §7 for the cut order.`);
}
process.exit(0);
