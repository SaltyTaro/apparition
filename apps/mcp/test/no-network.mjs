// Preloaded into the spawned MCP server by the stdio integration test
// (`node --import ./test/no-network.mjs dist/server.mjs`; census-mcp Requirement 24.4).
//
// Any attempt to reach the network writes one "NETWORK ATTEMPT" line to standard error and
// fails: the global `fetch` rejects, and outgoing TCP and TLS connections throw. The test fails
// if that marker appears. stdout is never written here, so the JSON-RPC stream stays clean.
import net from "node:net";
import tls from "node:tls";

const MARKER = "NETWORK ATTEMPT";

function report(what) {
  process.stderr.write(`${MARKER}: ${what}\n`);
  return new Error(`${MARKER}: ${what} (network is disabled in this test)`);
}

function describe(input) {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  if (input instanceof Request) return input.url;
  return String(input);
}

globalThis.fetch = (input) => Promise.reject(report(`fetch ${describe(input)}`));

const originalSocketConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function connect(...args) {
  // A connect to a local IPC path (a string or { path }) is not network access.
  const first = args[0];
  const isIpc = typeof first === "string" || (typeof first === "object" && first !== null && "path" in first && first.path !== undefined);
  if (isIpc) return originalSocketConnect.apply(this, args);
  throw report("net.Socket.connect");
};

tls.connect = () => {
  throw report("tls.connect");
};
