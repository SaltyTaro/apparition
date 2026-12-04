import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { memoryCensusFs, nodeCensusFs, tempPathFor } from "../src/io/census-fs.js";

describe("tempPathFor", () => {
  it("names the temp file .{basename}.tmp-{pid} in the target's directory", () => {
    expect(tempPathFor(join("census", "data", "postings.csv"), 42)).toBe(
      join("census", "data", ".postings.csv.tmp-42"),
    );
  });
});

describe("nodeCensusFs", () => {
  let dir: string;
  const fs = nodeCensusFs();

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "census-fs-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("returns undefined / false for missing files", async () => {
    const p = join(dir, "missing.json");
    expect(await fs.readText(p)).toBeUndefined();
    expect(await fs.readBytes(p)).toBeUndefined();
    expect(await fs.exists(p)).toBe(false);
    expect(await fs.readText(join(dir, "no-dir", "x.json"))).toBeUndefined();
  });

  it("writeAtomic replaces the target and leaves no temp file", async () => {
    const p = join(dir, "data", "census_summary.json");
    await fs.writeAtomic(p, "old");
    await fs.writeAtomic(p, "new ✓");
    expect(await fs.readText(p)).toBe("new ✓");
    expect(new TextDecoder().decode(await fs.readBytes(p))).toBe("new ✓");
    expect(await fs.exists(p)).toBe(true);
    expect(await readdir(join(dir, "data"))).toEqual(["census_summary.json"]);
  });

  it("openAppend streams to the temp file and replaces the target only on commit", async () => {
    const p = join(dir, "postings.csv");
    await writeFile(p, "previous");
    const w = await fs.openAppend(p);
    await w.append("a,b\r\n");
    await w.append("1,2\r\n");
    expect(await fs.readText(p)).toBe("previous");
    expect(await fs.readText(tempPathFor(p))).toBe("a,b\r\n1,2\r\n");
    await w.commit();
    expect(await fs.readText(p)).toBe("a,b\r\n1,2\r\n");
    expect(await readdir(dir)).toEqual(["postings.csv"]);
    await expect(w.append("x")).rejects.toThrow();
  });

  it("abort deletes the temp file and keeps the target", async () => {
    const p = join(dir, "postings.csv");
    await writeFile(p, "previous");
    const w = await fs.openAppend(p);
    await w.append("partial");
    await w.abort();
    await w.abort();
    expect(await fs.readText(p)).toBe("previous");
    expect(await readdir(dir)).toEqual(["postings.csv"]);
  });
});

describe("memoryCensusFs", () => {
  it("reads seeded files, writes atomically and snapshots in sorted order", async () => {
    const fs = memoryCensusFs({ "b/x.txt": "x", "./a.txt": "a" });
    expect(await fs.readText("a.txt")).toBe("a");
    expect(new TextDecoder().decode(await fs.readBytes("b/./x.txt"))).toBe("x");
    expect(await fs.exists("missing")).toBe(false);
    expect(await fs.readBytes("missing")).toBeUndefined();
    await fs.writeAtomic("c.txt", "c");
    expect(Object.keys(fs.snapshot())).toEqual(["a.txt", "b/x.txt", "c.txt"]);
  });

  it("shows appended text only after commit, and nothing after abort", async () => {
    const fs = memoryCensusFs({ "p.csv": "old" });
    const w = await fs.openAppend("p.csv");
    await w.append("1");
    await w.append("2");
    expect(fs.snapshot()["p.csv"]).toBe("old");
    await w.commit();
    expect(fs.snapshot()["p.csv"]).toBe("12");
    await expect(w.commit()).rejects.toThrow();

    const a = await fs.openAppend("q.csv");
    await a.append("z");
    await a.abort();
    expect(await fs.exists("q.csv")).toBe(false);
  });
});
