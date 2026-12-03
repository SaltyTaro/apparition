#!/usr/bin/env node
// PreToolUse (write tools): block accusatory words in user-facing text.
// Exit 2 blocks the write and sends stderr to the model. Exit 0 allows it.
import { readHookInput, repoRoot, targetPath } from "./lib.mjs";

const BANNED = /\b(fake|scam|fraud|liar|lying)\b/gi;
const VOICE_RULE =
  'Voice rule (product.md): "evidence, not accusations". Never call a posting or employer fake, ' +
  'a scam, fraudulent or lying. Say "signals", "evidence", "likely ghost", "open for N days", ' +
  "and cite a source URL plus retrieval time for every claim.";

const GUARDED = [/^apps\/web\//, /^content\//];
const EXEMPT = [
  /^\.kiro\//,
  /^docs\//,
  /^scripts\/hooks\/voice-guard\.mjs$/,
  /(^|\/)(__tests__|tests?)\//,
  /\.(test|spec|props\.test)\.[cm]?[jt]sx?$/,
];

/** Every string a write tool might be writing (fs_write, fs_append, str_replace and variants). */
function writtenText(toolInput = {}) {
  const keys = ["text", "content", "contents", "file_text", "newStr", "new_str", "new_string", "insert_text"];
  const parts = [];
  for (const k of keys) if (typeof toolInput[k] === "string") parts.push(toolInput[k]);
  if (Array.isArray(toolInput.edits)) {
    for (const e of toolInput.edits) parts.push(...writtenText(e).split("\0"));
  }
  return parts.join("\0");
}

const input = await readHookInput();
const root = repoRoot(input);
const rel = targetPath(input, root);

if (!rel || !GUARDED.some((r) => r.test(rel)) || EXEMPT.some((r) => r.test(rel))) process.exit(0);

const text = writtenText(input.tool_input);
const hits = [];
text.split(/\r?\n|\0/).forEach((line, i) => {
  if (line.match(BANNED)) hits.push(`  line ${i + 1}: ${line.trim().slice(0, 160)}`);
});

if (hits.length === 0) process.exit(0);

process.stderr.write(
  `voice-guard blocked a write to ${rel}: it contains accusatory wording.\n${hits.join("\n")}\n\n${VOICE_RULE}\n`,
);
process.exit(2);
