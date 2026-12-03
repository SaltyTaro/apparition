#!/usr/bin/env node
// PermissionRequest (shell): auto-allow a read-only curl GET to the job-board APIs or the
// Wayback Machine. In every other case print nothing and exit 0, which defers to the normal prompt.
import { readHookInput } from "./lib.mjs";

const ALLOWED_HOSTS = new Set([
  "boards-api.greenhouse.io",
  "api.lever.co",
  "api.eu.lever.co",
  "api.ashbyhq.com",
  "web.archive.org",
]);

// Flags that send a body, upload, read config, or otherwise go beyond a plain GET.
const FORBIDDEN_LONG = new Set([
  "--data", "--data-raw", "--data-binary", "--data-urlencode", "--data-ascii", "--json",
  "--form", "--form-string", "--upload-file", "--config", "--url-query", "--post301",
  "--post302", "--post303", "--proxy", "--socks5", "--unix-socket", "--abstract-unix-socket",
  "--connect-to", "--resolve", "--cookie-jar", "--output-dir", "--create-dirs",
]);
const FORBIDDEN_SHORT = new Set(["d", "F", "T", "K", "x", "c"]);
const SHORT_WITH_ARG = new Set(["X", "H", "A", "e", "o", "m", "w", "u", "r", "y", "Y", "z", "b", "E", "D", "C", "U"]);

/** Split a simple command line into words. Returns undefined if it uses any shell syntax. */
function tokenize(cmd) {
  if (/[\n\r]/.test(cmd)) return undefined;
  const words = [];
  // A word is a run of unquoted, 'single-quoted' or "double-quoted" pieces.
  const re = /\s*((?:'[^']*'|"[^"]*"|[^\s'"]+)+)/gy;
  let m;
  let consumed = 0;
  while ((m = re.exec(cmd))) {
    consumed = re.lastIndex;
    let word = "";
    for (const piece of m[1].match(/'[^']*'|"[^"]*"|[^\s'"]+/g)) {
      if (piece.startsWith("'")) word += piece.slice(1, -1);
      else if (piece.startsWith('"')) {
        if (/[`$\\]/.test(piece)) return undefined; // expansions inside double quotes
        word += piece.slice(1, -1);
      } else {
        // Unquoted: reject chaining, pipes, redirects, substitution, escapes and most globs.
        // `?` stays allowed so unquoted query strings (…/postings/x?mode=json) work.
        if (/[;&|<>`$\\(){}*[\]~!#]/.test(piece)) return undefined;
        word += piece;
      }
    }
    words.push(word);
  }
  if (cmd.slice(consumed).trim()) return undefined; // unbalanced quotes
  return words;
}

function isAllowed(command) {
  if (typeof command !== "string") return false;
  const words = tokenize(command.trim());
  if (!words || words[0] !== "curl") return false;

  const urls = [];
  for (let i = 1; i < words.length; i++) {
    const w = words[i];
    if (w.startsWith("--")) {
      const [name, inline] = w.split("=", 2);
      if (FORBIDDEN_LONG.has(name)) return false;
      if (name === "--request") {
        const method = inline ?? words[++i];
        if (String(method).toUpperCase() !== "GET") return false;
      } else if (name === "--url") {
        urls.push(inline ?? words[++i]);
      } else if (["--header", "--user-agent", "--max-time", "--connect-timeout", "--retry", "--output", "--write-out", "--referer"].includes(name) && inline === undefined) {
        i++; // skip the flag's argument
      }
      continue;
    }
    if (w.startsWith("-") && w.length > 1) {
      // Bundled short flags, e.g. -sSL or -XPOST or -sX GET.
      for (let j = 1; j < w.length; j++) {
        const f = w[j];
        if (FORBIDDEN_SHORT.has(f)) return false;
        if (SHORT_WITH_ARG.has(f)) {
          const arg = j + 1 < w.length ? w.slice(j + 1) : words[++i];
          if (f === "X" && String(arg).toUpperCase() !== "GET") return false;
          break;
        }
      }
      continue;
    }
    urls.push(w);
  }

  if (urls.length === 0) return false;
  return urls.every((u) => {
    try {
      const url = new URL(u);
      return url.protocol === "https:" && !url.username && !url.password && !url.port && ALLOWED_HOSTS.has(url.hostname);
    } catch {
      return false;
    }
  });
}

const input = await readHookInput();
const command = input?.tool_input?.command;
if (isAllowed(command)) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { decision: { behavior: "allow" } } }));
}
process.exit(0);
