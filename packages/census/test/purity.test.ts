import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Requirement 24.2: Census_Core files (src/pure/** and the archive parsers) do no I/O and read
// no ambient state. Core's purity-lint.test.ts checks the eslint bans with in-memory snippets;
// this test scans the real source files for the same banned imports and calls, so a violation
// fails `npm test` even if the lint config drifts. Comments are stripped first, so prose that
// mentions `Date.now` does not trip the scan.

const PACKAGE_ROOT = fileURLToPath(new URL("../", import.meta.url));
const PURE_DIR = join(PACKAGE_ROOT, "src/pure");
/** Archive parsers are pure too. They may not exist yet; include each one when present. */
const ARCHIVE_PARSERS = ["cdx.ts", "html.ts", "history.ts"].map((f) => join(PACKAGE_ROOT, "src/archive", f));

function listTs(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return listTs(path);
    return /\.(?:ts|tsx|mts|cts)$/.test(entry.name) ? [path] : [];
  });
}

const FILES = [...listTs(PURE_DIR), ...ARCHIVE_PARSERS.filter((f) => existsSync(f))].sort();

/**
 * Removes line and block comments, keeping string and template literal contents (import
 * specifiers live in strings). Newlines inside comments are kept so line numbers stay right.
 */
function stripComments(src: string): string {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const next = src[i + 1];
    if (c === "/" && next === "/") {
      while (i < src.length && src[i] !== "\n") i++;
    } else if (c === "/" && next === "*") {
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) {
        if (src[i] === "\n") out += "\n";
        i++;
      }
      i += 2;
    } else if (c === '"' || c === "'" || c === "`") {
      const quote = c;
      out += src[i++];
      while (i < src.length && src[i] !== quote) {
        if (src[i] === "\\") out += src[i++];
        if (i < src.length) out += src[i++];
      }
      if (i < src.length) out += src[i++];
    } else {
      out += src[i++];
    }
  }
  return out;
}

const BANNED: { name: string; pattern: RegExp }[] = [
  {
    name: "fs/net/http import",
    pattern: /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)["'](?:node:)?(?:fs|fs\/promises|net|http|https)["']/,
  },
  { name: "global fetch(", pattern: /(?<![.\w$])fetch\s*\(/ },
  { name: "Date.now", pattern: /\bDate\s*\.\s*now\b/ },
  { name: "argument-less new Date()", pattern: /\bnew\s+Date\s*(?:\(\s*\)|(?![\s(]))/ },
  { name: "process.", pattern: /(?<![.\w$])process\s*\./ },
  { name: "Math.random", pattern: /\bMath\s*\.\s*random\b/ },
];

/** Returns "line N: name" for every banned use in `src`, after stripping comments. */
function violations(src: string): string[] {
  const found: string[] = [];
  stripComments(src)
    .split("\n")
    .forEach((line, index) => {
      for (const { name, pattern } of BANNED) {
        if (pattern.test(line)) found.push(`line ${index + 1}: ${name}`);
      }
    });
  return found;
}

describe("Census_Core purity scan (Requirement 24.2)", () => {
  it("finds the pure modules to scan", () => {
    expect(FILES.length).toBeGreaterThan(0);
  });

  it.each(FILES.map((f) => [relative(PACKAGE_ROOT, f), f]))("%s has no banned imports or calls", (_name, file) => {
    expect(violations(readFileSync(file, "utf8"))).toEqual([]);
  });

  it.each([
    ['import { readFileSync } from "node:fs";', "fs/net/http import"],
    ["import * as fs from 'fs';", "fs/net/http import"],
    ['import "node:net";', "fs/net/http import"],
    ['const h = await import("http");', "fs/net/http import"],
    ['const r = fetch("https://example.com");', "global fetch("],
    ["const t = Date.now();", "Date.now"],
    ["const d = new Date();", "argument-less new Date()"],
    ["const d = new Date;", "argument-less new Date()"],
    ["const v = process.env.HOME;", "process."],
    ["const n = Math.random();", "Math.random"],
  ])("the scan catches %s", (code, name) => {
    expect(violations(code)).toEqual([`line 1: ${name}`]);
  });

  it("allows pure code and ignores comments", () => {
    const code = [
      "// Date.now() and fetch( are fine in a comment",
      "/* new Date() and process.env too */",
      "export const iso = (ms: number): string => new Date(ms).toISOString();",
      "export const get = (deps: { fetch: typeof fetch }, url: string) => deps.fetch(url);",
      'export const s = "https://example.com/a//b";',
    ].join("\n");
    expect(violations(code)).toEqual([]);
  });
});
