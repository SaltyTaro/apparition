import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { ESLint, type Linter } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

// Requirement 22.3: the root eslint config reports an error for every banned import or call in
// a Pure_Module file. Snippets are linted in memory at a path under packages/core; the files do
// not need to exist on disk.

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const corePath = (file: string): string => join(REPO_ROOT, "packages/core", file);

const PURE_PATH = corePath("src/score.ts");
const EXEMPT_PATHS = [corePath("src/adapters/index.ts"), corePath("src/polite-fetch.ts")];

/** Each snippet must produce exactly one error, from `rule`, when placed in a Pure_Module. */
const BANNED: { name: string; code: string; rule: string }[] = [
  { name: "import node:fs", code: `import * as m from "node:fs";\nexport { m };`, rule: "no-restricted-imports" },
  { name: "import fs", code: `import * as m from "fs";\nexport { m };`, rule: "no-restricted-imports" },
  { name: "import node:http", code: `import * as m from "node:http";\nexport { m };`, rule: "no-restricted-imports" },
  { name: "import node:https", code: `import * as m from "node:https";\nexport { m };`, rule: "no-restricted-imports" },
  { name: "import node:net", code: `import * as m from "node:net";\nexport { m };`, rule: "no-restricted-imports" },
  { name: "global fetch", code: `export const r = fetch("https://example.com");`, rule: "no-restricted-globals" },
  { name: "process.env", code: `export const v = process.env.HOME;`, rule: "no-restricted-properties" },
  { name: "Date.now", code: `export const t = Date.now();`, rule: "no-restricted-properties" },
  { name: "new Date()", code: `export const d = new Date();`, rule: "no-restricted-syntax" },
  { name: "performance.now", code: `export const p = performance.now();`, rule: "no-restricted-properties" },
  { name: "Math.random", code: `export const n = Math.random();`, rule: "no-restricted-properties" },
];

const PURITY_RULES = new Set(BANNED.map((b) => b.rule));

let eslint: ESLint;

async function lint(code: string, filePath: string): Promise<Linter.LintMessage[]> {
  const [result] = await eslint.lintText(code, { filePath, warnIgnored: true });
  if (result === undefined) throw new Error(`eslint returned no result for ${filePath}`);
  return result.messages;
}

beforeAll(() => {
  eslint = new ESLint({ cwd: REPO_ROOT });
});

describe("purity lint rules (Requirement 22.3)", () => {
  it.each(BANNED)("reports an error for $name in a Pure_Module", async ({ code, rule }) => {
    const messages = await lint(code, PURE_PATH);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ ruleId: rule, severity: 2 });
  });

  it("allows pure code: an injected fetch parameter, typeof fetch and new Date(arg)", async () => {
    const code = [
      "export type FetchLike = typeof fetch;",
      "export async function get(fetch: FetchLike, url: string): Promise<Response> {",
      "  return fetch(url);",
      "}",
      "export const iso = (ms: number): string => new Date(ms).toISOString();",
    ].join("\n");
    expect(await lint(code, PURE_PATH)).toEqual([]);
  });

  it.each(EXEMPT_PATHS)("does not apply the purity bans to %s", async (filePath) => {
    const messages = await Promise.all(BANNED.map(({ code }) => lint(code, filePath)));
    const purityErrors = messages.flat().filter((m) => m.ruleId !== null && PURITY_RULES.has(m.ruleId));
    expect(purityErrors).toEqual([]);
  });
});
