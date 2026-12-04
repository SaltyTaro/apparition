// Test helpers that replace non-null assertions (`!`): they fail loudly with a named message
// instead of letting an `undefined` slip through the type system.

/** Returns `value`, or throws naming `what` when it is undefined. */
export function defined<T>(value: T | undefined, what = "value"): T {
  if (value === undefined) throw new Error(`expected ${what} to be defined`);
  return value;
}

/** `items[index]`, or throws when the index is out of range. */
export function at<T>(items: readonly T[], index: number): T {
  return defined(items[index], `item ${index} of ${items.length}`);
}
