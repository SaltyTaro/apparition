// stdio integration test (census-mcp design.md "stdio integration test"; Requirements 15.1–15.3,
// 15.11, 21.3, 24.4).
//
// Spawns the built bundle `dist/server.mjs` (rebuilt by test/global-setup.ts when stale) with
// `node --import ./test/no-network.mjs`, in Offline_Mode, over a temporary copy of the recorded
// Response_Cache in test/fixtures/cache/ and the small census data set in test/fixtures/data/.
// The SDK client parses every stdout line as JSON-RPC and reports anything else through
// `onerror`, so a clean run with no transport errors shows stdout carried only the protocol.
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const MCP_DIR = resolve(fileURLToPath(new URL("..", import.meta.url)));
const FIXTURES = join(MCP_DIR, "test/fixtures");

/** A posting in the recorded airbnb Greenhouse board (packages/core/test/fixtures/greenhouse). */
const CACHED_POSTING = "https://job-boards.greenhouse.io/airbnb/jobs/8357059";
/** A board with no recorded response: an Offline_Mode cache miss. */
const UNCACHED_POSTING = "https://job-boards.greenhouse.io/not-in-the-cache/jobs/123";

interface ToolCallResult {
  isError?: boolean;
  content: { type: string; text?: string }[];
  structuredContent?: Record<string, unknown>;
}

function errorKind(result: ToolCallResult): unknown {
  const error = result.structuredContent?.error as { kind?: unknown } | undefined;
  return error?.kind;
}

describe("apparition-mcp over stdio (offline, recorded fixtures)", () => {
  let cacheDir: string;
  let client: Client;
  let stderr = "";
  const transportErrors: Error[] = [];

  beforeAll(async () => {
    cacheDir = mkdtempSync(join(tmpdir(), "apparition-mcp-cache-"));
    cpSync(join(FIXTURES, "cache"), cacheDir, { recursive: true });

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ["--import", "./test/no-network.mjs", "dist/server.mjs"],
      cwd: MCP_DIR,
      env: {
        ...getDefaultEnvironment(),
        APPARITION_OFFLINE: "1",
        APPARITION_DATA_DIR: join(FIXTURES, "data"),
        APPARITION_CACHE_DIR: cacheDir,
      },
      stderr: "pipe",
    });
    transport.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    client = new Client({ name: "apparition-stdio-test", version: "0.0.0" });
    client.onerror = (err) => transportErrors.push(err);
    await client.connect(transport);
  }, 30_000);

  afterAll(async () => {
    await client?.close();
    if (cacheDir !== undefined) rmSync(cacheDir, { recursive: true, force: true });
  });

  it("lists the four tools and the census://summary resource", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["census_lookup", "check_posting", "company_report", "layoff_notices"]);
    const { resources } = await client.listResources();
    expect(resources.map((r) => r.uri)).toEqual(["census://summary"]);
  });

  it("check_posting scores a posting from the recorded board", async () => {
    const result = (await client.callTool({ name: "check_posting", arguments: { url: CACHED_POSTING } })) as ToolCallResult;
    expect(result.isError).not.toBe(true);
    expect(result.content[0]?.type).toBe("text");
    expect(result.structuredContent).toBeDefined();
  });

  it("company_report reads the recorded board", async () => {
    const result = (await client.callTool({
      name: "company_report",
      arguments: { provider: "greenhouse", board: "airbnb" },
    })) as ToolCallResult;
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toBeDefined();
  });

  it("census_lookup finds the company in the fixture data", async () => {
    const result = (await client.callTool({ name: "census_lookup", arguments: { company: "airbnb" } })) as ToolCallResult;
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toBeDefined();
  });

  it("layoff_notices matches the fixture WARN slice", async () => {
    const result = (await client.callTool({
      name: "layoff_notices",
      arguments: { company: "Activision Blizzard" },
    })) as ToolCallResult;
    expect(result.isError).not.toBe(true);
    expect(JSON.stringify(result.structuredContent)).toContain("Activision Blizzard");
  });

  it("reads census://summary as stored", async () => {
    const { contents } = await client.readResource({ uri: "census://summary" });
    const first = contents[0] as { text?: string; mimeType?: string };
    expect(first.mimeType).toBe("application/json");
    expect((JSON.parse(first.text ?? "") as { edition?: unknown }).edition).toBe("2026");
  });

  it("answers an Offline_Mode cache miss with offline-miss (15.11)", async () => {
    const result = (await client.callTool({ name: "check_posting", arguments: { url: UNCACHED_POSTING } })) as ToolCallResult;
    expect(result.isError).toBe(true);
    expect(errorKind(result)).toBe("offline-miss");
  });

  it("kept stdout JSON-RPC only and never tried the network (15.3, 24.4)", () => {
    expect(transportErrors).toEqual([]);
    expect(stderr).not.toContain("NETWORK ATTEMPT");
    expect(stderr).toContain("serving on stdio (offline)");
  });
});
