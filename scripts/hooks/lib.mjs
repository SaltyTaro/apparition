// Shared helpers for Apparition's Kiro hook scripts. Node built-ins only.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/** Read all of stdin and parse it as JSON. Returns {} on empty or invalid input. */
export async function readHookInput() {
  if (process.stdin.isTTY) return {};
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * The repo root: walk up from the hook's cwd looking for `.kiro/`, else use the cwd itself.
 */
export function repoRoot(input) {
  const start = path.resolve(typeof input?.cwd === "string" && input.cwd ? input.cwd : process.cwd());
  let dir = start;
  for (;;) {
    if (existsSync(path.join(dir, ".kiro"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return start;
    dir = parent;
  }
}

/** The file path a write tool targets, relative to the repo root with forward slashes. */
export function targetPath(input, root) {
  const ti = input?.tool_input ?? {};
  const p = ti.path ?? ti.file_path ?? ti.filePath ?? ti.target_file;
  if (typeof p !== "string" || !p) return undefined;
  const abs = path.resolve(root, p);
  return path.relative(root, abs).split(path.sep).join("/");
}

/** Read and parse a package.json, or return undefined if it is missing or invalid. */
export function readPackageJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

/** Last `n` non-empty lines of a string. */
export function tail(text, n) {
  return String(text ?? "")
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .slice(-n)
    .join("\n");
}
