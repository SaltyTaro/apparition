// apparition-mcp entry point (census-mcp design.md "server.ts"; Requirements 15.1–15.7, 18.5, 18.6).
//
// `createServer(ctx)` builds the low-level SDK `Server` with the four tools and the
// `census://summary` resource. Each tool guards its own arguments first (15.6); the dispatcher
// wraps every call in `try/catch`, so an unexpected throw is logged to stderr with its stack and
// answered with the `internal` Friendly_Error, and the server keeps serving (15.7).
//
// `main()` builds the one Context and connects the stdio transport. stdout carries only the
// JSON-RPC protocol; every log line goes to stderr (15.3). `main()` runs only when this module is
// the process entry point (the `dist/server.mjs` bundle), so tests can import `createServer`.
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  McpError,
  ReadResourceRequestSchema,
  type CallToolResult,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";

import packageJson from "../package.json" with { type: "json" };
import { createContext, defaultRepoRoot, readEnv, stderrLog, type Context } from "./context.js";
import { friendlyError, type ToolResult } from "./errors.js";
import { CENSUS_SUMMARY_RESOURCE, CENSUS_SUMMARY_URI, readCensusSummary } from "./resources/census-summary.js";
import { TOOL_NAMES, TOOL_SCHEMAS, type ToolName } from "./schemas.js";
import { censusLookup } from "./tools/census-lookup.js";
import { checkPosting } from "./tools/check-posting.js";
import { companyReport } from "./tools/company-report.js";
import { layoffNotices } from "./tools/layoff-notices.js";

export const SERVER_NAME = "apparition-mcp";
export const SERVER_VERSION: string = packageJson.version;

type ToolHandler = (args: unknown, ctx: Context) => Promise<ToolResult>;

/** The handler behind each tool name (15.4: thin wrappers over core and census). */
export const TOOL_HANDLERS: Readonly<Record<ToolName, ToolHandler>> = {
  check_posting: checkPosting,
  company_report: companyReport,
  census_lookup: censusLookup,
  layoff_notices: layoffNotices,
};

/** One-line tool descriptions shown to MCP clients. */
const TOOL_DESCRIPTIONS: Readonly<Record<ToolName, string>> = {
  check_posting:
    "Score one Greenhouse, Lever or Ashby job posting for ghost-job signals, with a source URL and UTC retrieval time for every evidence item.",
  company_report:
    "Summarize the ghost-job signals across a company's Greenhouse, Lever or Ashby job board, by company name or by provider and board token.",
  census_lookup: "Look up a company's rows in the Ghost Census 2026 dataset.",
  layoff_notices: "List the state WARN layoff notices that match a company name, newest first.",
};

function isToolName(name: string): name is ToolName {
  return (TOOL_NAMES as readonly string[]).includes(name);
}

/** The four tools with their input and output schemas, as returned by `ListTools` (15.2). */
export function listTools(): Tool[] {
  return TOOL_NAMES.map((name) => ({
    name,
    description: TOOL_DESCRIPTIONS[name],
    // The schemas are plain JSON Schema objects with `type: "object"` (see schemas.ts).
    inputSchema: TOOL_SCHEMAS[name].inputSchema as Tool["inputSchema"],
    outputSchema: TOOL_SCHEMAS[name].outputSchema as NonNullable<Tool["outputSchema"]>,
  }));
}

/** Runs one tool call. Never throws: unknown names and unexpected errors are Friendly_Errors. */
export async function callTool(name: string, args: unknown, ctx: Context): Promise<ToolResult> {
  if (!isToolName(name)) return friendlyError("unknown-tool");
  try {
    return await TOOL_HANDLERS[name](args, ctx);
  } catch (err: unknown) {
    const detail = err instanceof Error ? (err.stack ?? `${err.name}: ${err.message}`) : String(err);
    ctx.log(`${SERVER_NAME}: ${name} failed unexpectedly: ${detail}`);
    return friendlyError("internal");
  }
}

/** Builds the MCP server over `ctx` (15.1). */
export function createServer(ctx: Context): Server {
  const server = new Server(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { capabilities: { tools: {}, resources: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: listTools() }));

  server.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> => {
    const result = await callTool(request.params.name, request.params.arguments, ctx);
    return { ...result };
  });

  server.setRequestHandler(ListResourcesRequestSchema, () => ({ resources: [CENSUS_SUMMARY_RESOURCE] }));

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    if (request.params.uri !== CENSUS_SUMMARY_URI) {
      throw new McpError(ErrorCode.InvalidParams, `Apparition has no resource at that address. Try ${CENSUS_SUMMARY_URI}.`);
    }
    return readCensusSummary(ctx);
  });

  server.onerror = (err) => ctx.log(`${SERVER_NAME}: protocol error: ${err.stack ?? err.message}`);
  return server;
}

/** Builds the Context from the environment and connects the server to stdin/stdout. */
export async function main(): Promise<void> {
  const ctx = createContext(readEnv(process.env, defaultRepoRoot(import.meta.url)));
  const server = createServer(ctx);
  await server.connect(new StdioServerTransport());
  ctx.log(`${SERVER_NAME} ${SERVER_VERSION}: serving on stdio${ctx.config.offline ? " (offline)" : ""}`);
}

/** True when `moduleUrl` is the script Node was started with (follows the npm `bin` symlink). */
export function isEntryPoint(moduleUrl: string, argv1: string | undefined = process.argv[1]): boolean {
  if (argv1 === undefined || argv1 === "") return false;
  try {
    return pathToFileURL(realpathSync(argv1)).href === moduleUrl;
  } catch {
    return false;
  }
}

if (isEntryPoint(import.meta.url)) {
  main().catch((err: unknown) => {
    stderrLog(`${SERVER_NAME}: failed to start: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
    process.exit(1);
  });
}
