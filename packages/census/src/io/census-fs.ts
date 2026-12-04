// File access for the census pipeline (census-mcp design.md, "census-fs.ts").
//
// Every output is written to a temporary file `.{basename}.tmp-{pid}` in the target's own
// directory and then renamed over the target (Requirement 6.8), so a crash never leaves a
// half-written output behind. Reads return one file at a time and never preload a directory:
// the real run reads ~487 raw board files, the largest about 41 MB. The append writer streams
// each chunk to its temp file on disk instead of buffering the whole Postings_File in memory,
// which lets the pipeline append each board's rows before it reads the next raw file
// (Requirement 11.9).

import { mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import { basename, dirname, join, normalize } from "node:path";

/** A writer that builds a file in a temporary location and replaces the target on commit. */
export interface AppendWriter {
  /** Appends `text` (UTF-8) to the temporary file. Rejects after `commit` or `abort`. */
  append(text: string): Promise<void>;
  /** Renames the temporary file over the target. */
  commit(): Promise<void>;
  /** Deletes the temporary file and leaves the target unchanged. Safe to call more than once. */
  abort(): Promise<void>;
}

export interface CensusFs {
  /** The file's UTF-8 text, or `undefined` when the file does not exist. */
  readText(path: string): Promise<string | undefined>;
  /** The file's bytes, or `undefined` when the file does not exist. */
  readBytes(path: string): Promise<Uint8Array | undefined>;
  exists(path: string): Promise<boolean>;
  /** Writes `text` to a temp file in the same directory, then renames it over `path` (6.8). */
  writeAtomic(path: string, text: string): Promise<void>;
  /** Starts an append writer whose temp file replaces `path` on `commit()` (6.8, 11.9). */
  openAppend(path: string): Promise<AppendWriter>;
}

/** `.{basename}.tmp-{pid}` in the target's directory. */
export function tempPathFor(path: string, pid: number = process.pid): string {
  return join(dirname(path), `.${basename(path)}.tmp-${pid}`);
}

function isNotFound(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    ((error as { code?: unknown }).code === "ENOENT" ||
      (error as { code?: unknown }).code === "ENOTDIR")
  );
}

function closedError(path: string): Error {
  return new Error(`append writer for ${path} is already committed or aborted`);
}

/** The real file system. Paths are used as given (relative paths resolve against the cwd). */
export function nodeCensusFs(): CensusFs {
  return {
    async readText(path) {
      try {
        return await readFile(path, "utf8");
      } catch (error) {
        if (isNotFound(error)) return undefined;
        throw error;
      }
    },

    async readBytes(path) {
      try {
        const buf = await readFile(path);
        return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
      } catch (error) {
        if (isNotFound(error)) return undefined;
        throw error;
      }
    },

    async exists(path) {
      try {
        await stat(path);
        return true;
      } catch (error) {
        if (isNotFound(error)) return false;
        throw error;
      }
    },

    async writeAtomic(path, text) {
      await mkdir(dirname(path), { recursive: true });
      const tmp = tempPathFor(path);
      try {
        await writeFile(tmp, text, "utf8");
        await rename(tmp, path);
      } catch (error) {
        await rm(tmp, { force: true });
        throw error;
      }
    },

    async openAppend(path) {
      await mkdir(dirname(path), { recursive: true });
      const tmp = tempPathFor(path);
      // "w" truncates a temp file left behind by an earlier crashed run with the same pid.
      let handle: FileHandle | undefined = await open(tmp, "w");
      let done = false;

      const closeHandle = async (): Promise<void> => {
        const h = handle;
        handle = undefined;
        if (h !== undefined) await h.close();
      };

      return {
        async append(text) {
          if (done || handle === undefined) throw closedError(path);
          // Written straight to disk; nothing accumulates in memory between calls.
          await handle.write(text, null, "utf8");
        },
        async commit() {
          if (done) throw closedError(path);
          done = true;
          try {
            await closeHandle();
            await rename(tmp, path);
          } catch (error) {
            await rm(tmp, { force: true });
            throw error;
          }
        },
        async abort() {
          // After commit the temp file is already gone, so this is a no-op then.
          done = true;
          try {
            await closeHandle();
          } finally {
            await rm(tmp, { force: true });
          }
        },
      };
    },
  };
}

/**
 * An in-memory CensusFs for the determinism and pipeline tests. `files` maps paths to UTF-8
 * text. Paths are normalized with `path.normalize`, so `a/./b` and `a/b` are the same file.
 * `snapshot()` returns every file, keyed by normalized path in sorted order. An append writer
 * shows nothing in the snapshot until `commit()`.
 */
export function memoryCensusFs(
  files: Record<string, string> = {},
): CensusFs & { snapshot(): Record<string, string> } {
  const store = new Map<string, string>();
  for (const [path, text] of Object.entries(files)) store.set(normalize(path), text);

  return {
    async readText(path) {
      return store.get(normalize(path));
    },

    async readBytes(path) {
      const text = store.get(normalize(path));
      return text === undefined ? undefined : new TextEncoder().encode(text);
    },

    async exists(path) {
      return store.has(normalize(path));
    },

    async writeAtomic(path, text) {
      store.set(normalize(path), text);
    },

    async openAppend(path) {
      const key = normalize(path);
      let chunks: string[] = [];
      let done = false;
      return {
        async append(text) {
          if (done) throw closedError(path);
          chunks.push(text);
        },
        async commit() {
          if (done) throw closedError(path);
          done = true;
          store.set(key, chunks.join(""));
          chunks = [];
        },
        async abort() {
          done = true;
          chunks = [];
        },
      };
    },

    snapshot() {
      const out: Record<string, string> = {};
      for (const key of [...store.keys()].sort()) out[key] = store.get(key) as string;
      return out;
    },
  };
}
