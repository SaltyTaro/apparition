import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Requirements 12.5 and 14.1: raw crawl output and the HTTP cache stay out of git, `.kiro/`
// stays committed, and `npm run census` builds the package and runs the CLI.

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** Active (non-comment, non-blank) .gitignore patterns, trimmed. */
function gitignorePatterns(): string[] {
  return readFileSync(join(REPO_ROOT, ".gitignore"), "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
}

describe("repository smoke test", () => {
  it(".gitignore lists census/raw/ and .cache/", () => {
    const patterns = gitignorePatterns();
    expect(patterns).toContain("census/raw/");
    expect(patterns).toContain(".cache/");
  });

  it(".gitignore does not ignore .kiro or anything under it", () => {
    const kiroPatterns = gitignorePatterns().filter((p) => p.includes(".kiro"));
    // A negation (`!.kiro/...`) would be harmless, but nothing that ignores .kiro may appear.
    expect(kiroPatterns.filter((p) => !p.startsWith("!"))).toEqual([]);
  });

  it("root package.json has the census script", () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as {
      scripts?: Record<string, string>;
    };
    expect(pkg.scripts?.census).toBe(
      "npm run build --workspace @apparition/census && node --max-old-space-size=2048 packages/census/dist/cli.mjs",
    );
  });
});
