// Friendly_Errors for apparition-mcp (census-mcp design.md "Tool result envelope" and
// "errors.ts: AdapterError mapping"; Requirements 15.6, 15.7, 15.11, 15.15, 20.1).
//
// A Friendly_Error is a Tool_Result with `isError: true`, a text item equal to `error.message`,
// and `structuredContent` `{ error: { kind, message, expected? } }`. Messages come from
// content/mcp/messages.json; they carry no stack, file path or internal error name. Values from
// a source or from the caller are wrapped in Source_Spans.
//
// Pure: no I/O, no clock.
import { AdapterError, type AdapterErrorKind } from "@apparition/core";
import { OfflineMissError } from "@apparition/census/io";

import { span } from "./format/span.js";
import { MESSAGES, fillTemplate, type FriendlyErrorKind } from "./messages.js";

export type { FriendlyErrorKind } from "./messages.js";

/** The result of one MCP tool call. */
export interface ToolResult {
  content: [{ type: "text"; text: string }];
  structuredContent: Record<string, unknown>;
  isError?: true;
}

/** The `structuredContent` of every Friendly_Error. */
export interface FriendlyErrorContent {
  error: { kind: FriendlyErrorKind; message: string; expected?: string };
}

/** The arguments each Friendly_Error kind needs. Kinds not listed take none. */
export interface FriendlyErrorParams {
  /** The accepted argument forms, spelled out (Authored_Text, not caller input). */
  "invalid-arguments": { expected: string };
  /** The board's source URL and its retrieval time (Epoch_Ms, UTC). */
  "posting-not-listed": { sourceUrl: string; retrievedAt: number };
  /** The company name the caller gave. */
  "no-board-found": { company: string };
}

type ParamsFor<K extends FriendlyErrorKind> = K extends keyof FriendlyErrorParams ? [FriendlyErrorParams[K]] : [];

/** Epoch_Ms as `YYYY-MM-DDTHH:MM:SSZ`. */
function isoUtcSeconds(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** The template values for `kind`, with source values wrapped in spans. */
function templateValues(kind: FriendlyErrorKind, params: unknown): Record<string, string> {
  switch (kind) {
    case "invalid-arguments":
      return { expected: (params as FriendlyErrorParams["invalid-arguments"]).expected };
    case "posting-not-listed": {
      const p = params as FriendlyErrorParams["posting-not-listed"];
      return { sourceUrl: span(p.sourceUrl), retrievedAt: isoUtcSeconds(p.retrievedAt) };
    }
    case "no-board-found":
      return { company: span((params as FriendlyErrorParams["no-board-found"]).company) };
    default:
      return {};
  }
}

/** A Friendly_Error Tool_Result of `kind`. */
export function friendlyError<K extends FriendlyErrorKind>(kind: K, ...args: ParamsFor<K>): ToolResult {
  const params: unknown = args[0];
  const message = fillTemplate(MESSAGES.errors[kind], templateValues(kind, params));
  const error: FriendlyErrorContent["error"] = { kind, message };
  if (kind === "invalid-arguments") error.expected = (params as FriendlyErrorParams["invalid-arguments"]).expected;
  return {
    content: [{ type: "text", text: message }],
    structuredContent: { error },
    isError: true,
  };
}

/** How deep `isOfflineMiss` follows `cause` links before giving up. */
const MAX_CAUSE_DEPTH = 5;

/** True when `err`, or an error in its `cause` chain, is an Offline_Mode cache miss. */
export function isOfflineMiss(err: unknown): boolean {
  let e: unknown = err;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH && e instanceof Error; depth++) {
    if (e instanceof OfflineMissError || e.name === "OfflineMissError") return true;
    e = e.cause;
  }
  return false;
}

/** The Friendly_Error kind for an AdapterError (Requirements 15.11, 15.15). */
export function adapterErrorKind(err: AdapterError): FriendlyErrorKind {
  const kind: AdapterErrorKind = err.kind;
  switch (kind) {
    case "not-found":
      return "board-not-found";
    case "rate-limited":
    case "server-error":
      return "board-busy";
    case "network":
      return isOfflineMiss(err.cause) ? "offline-miss" : "board-unreachable";
    case "malformed":
    case "http-error":
      return "board-unreadable";
    case "invalid-board":
    case "unsupported-provider":
      return "unsupported-board";
    default: {
      const unreachable: never = kind;
      return unreachable;
    }
  }
}

/**
 * The Friendly_Error for a failed board request. An `AdapterError` maps by kind; anything else
 * (a bug, not a board failure) gives the `internal` error. The caller logs the detail to stderr.
 */
export function adapterErrorResult(err: unknown): ToolResult {
  if (err instanceof AdapterError) return friendlyError(adapterErrorKind(err));
  if (isOfflineMiss(err)) return friendlyError("offline-miss");
  return friendlyError("internal");
}
