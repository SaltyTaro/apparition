// Unit tests for src/server.ts and src/resources/census-summary.ts (Requirements 15.1, 15.2, 15.7,
// 18.5, 18.6). A real SDK Client talks to createServer(ctx) over an in-memory transport pair; the
// Context is a fake with no network and no files.
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpError } from "@modelcontextprotocol/sdk/types.js";

import type { Context } from "../src/context.js";
import type { CensusSummaryFile, DataStore } from "../src/data.js";
import { MESSAGES } from "../src/messages.js";
import { TOOL_NAMES } from "../src/schemas.js";
import { createServer, SERVER_NAME, SERVER_VERSION } from "../src/server.js";
import packageJson from "../package.json" with { type: "json" };

const NOW = Date.UTC(2026, 2, 1, 12, 0, 0);
const SUMMARY_TEXT = '{\n  "edition": "2026",\n  "generatedAt": 1771576200000\n}\n';

interface Fake {
  ctx: Context;
  logs: string[];
}

function fakeContext(data: Partial<DataStore>): Fake {
  const logs: string[] = [];
  const store: DataStore = {
    seeds: () => Promise.resolve([]),
    companies: () => Promise.resolve([]),
    summary: () => Promise.resolve(undefined),
    notices: () => Promise.reject(new Error("notices are not used here")),
    ...data,
  };
  return {
    logs,
    ctx: {
      clock: () => NOW,
      fetch: () => Promise.reject(new Error("server tests must not fetch")),
      retrievals: { get: () => undefined, record: () => undefined },
      log: (line) => logs.push(line),
      data: store,
      config: { dataDir: "/data", cacheDir: "/cache", ttlMs: 1, offline: true, repoRoot: "/" },
    },
  };
}

const clients: Client[] = [];

async function connect(ctx: Context): Promise<Client> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer(ctx).connect(serverSide);
  const client = new Client({ name: "server-test", version: "0.0.0" });
  await client.connect(clientSide);
  clients.push(client);
  return client;
}

afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
});

describe("createServer", () => {
  it("identifies as apparition-mcp with the package version (15.1)", async () => {
    const client = await connect(fakeContext({}).ctx);
    expect(client.getServerVersion()).toEqual({ name: SERVER_NAME, version: packageJson.version });
    expect(SERVER_VERSION).toBe(packageJson.version);
  });

  it("lists the four tools, each with an input and an output schema (15.1, 15.2)", async () => {
    const client = await connect(fakeContext({}).ctx);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual([...TOOL_NAMES]);
    for (const tool of tools) {
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.outputSchema?.type).toBe("object");
    }
  });

  it("answers an unknown tool with the unknown-tool Friendly_Error", async () => {
    const client = await connect(fakeContext({}).ctx);
    const result = await client.callTool({ name: "summon_ghost", arguments: {} });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toEqual({
      error: { kind: "unknown-tool", message: MESSAGES.errors["unknown-tool"] },
    });
  });

  it("turns an unexpected throw into the internal Friendly_Error, logs it, and keeps serving (15.7)", async () => {
    let calls = 0;
    const fake = fakeContext({
      companies: () => {
        calls += 1;
        return calls === 1 ? Promise.reject(new Error("boom")) : Promise.resolve([]);
      },
    });
    const client = await connect(fake.ctx);

    const failed = await client.callTool({ name: "census_lookup", arguments: { company: "Acme" } });
    expect(failed.isError).toBe(true);
    expect(failed.structuredContent).toEqual({ error: { kind: "internal", message: MESSAGES.errors.internal } });
    expect(JSON.stringify(failed)).not.toContain("boom");
    expect(fake.logs.some((line) => line.includes("census_lookup") && line.includes("Error: boom"))).toBe(true);

    const next = await client.callTool({ name: "census_lookup", arguments: { company: "Acme" } });
    expect(next.isError).toBeUndefined();
    expect(next.structuredContent).toMatchObject({ found: false });
  });
});

describe("census://summary", () => {
  it("is listed as application/json", async () => {
    const client = await connect(fakeContext({}).ctx);
    const { resources } = await client.listResources();
    expect(resources).toEqual([expect.objectContaining({ uri: "census://summary", mimeType: "application/json" })]);
  });

  it("returns the stored text unchanged for the 2026 edition (18.5)", async () => {
    const summary: CensusSummaryFile = { text: SUMMARY_TEXT, value: { edition: "2026" }, generatedAt: 1771576200000 };
    const client = await connect(fakeContext({ summary: () => Promise.resolve(summary) }).ctx);
    const result = await client.readResource({ uri: "census://summary" });
    expect(result.contents).toEqual([{ uri: "census://summary", mimeType: "application/json", text: SUMMARY_TEXT }]);
  });

  it("is an McpError with the census-unavailable message when the data is missing or invalid (18.6)", async () => {
    const other: CensusSummaryFile = { text: '{"edition":"2025"}', value: { edition: "2025" } };
    for (const summary of [undefined, other]) {
      const client = await connect(fakeContext({ summary: () => Promise.resolve(summary) }).ctx);
      const read = client.readResource({ uri: "census://summary" });
      await expect(read).rejects.toBeInstanceOf(McpError);
      await expect(read).rejects.toThrow(MESSAGES.errors["census-unavailable"]);
    }
  });
});
