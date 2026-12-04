// Public entry point of @apparition/core: ATS adapters → normalized Posting → signals → score
// + evidence. Apps (web, mcp) and the census import from here, not from internal files.

// Domain types and the adapter error.
export type {
  AdapterErrorDetails,
  AdapterErrorKind,
  Band,
  Board,
  BoardReport,
  CloneGroup,
  EvidenceItem,
  ExternalData,
  HistoryCapture,
  HistorySummary,
  LayoffNotice,
  PayRange,
  Posting,
  PostingRef,
  Provider,
  Signal,
  SignalResult,
  Verdict,
} from "./types.js";
export { AdapterError } from "./types.js";

// Scoring configuration.
export type {
  AgeWeights,
  AliveWeights,
  ClonesWeights,
  EvergreenWeights,
  LayoffsWeights,
  OntarioWeights,
  RefreshedWeights,
  RepostedWeights,
  WeightsConfig,
} from "./weights.js";
export { WEIGHTS } from "./weights.js";

// Posting URLs and board-token guesses.
export { formatPostingUrl, parsePostingUrl } from "./parse-url.js";
export { candidateBoardTokens } from "./tokens.js";

// Polite fetching (per-host limit, User-Agent, cache, backoff).
export type { PoliteFetchDeps, ResponseCache, ResponseCacheEntry } from "./polite-fetch.js";
export { createPoliteFetch } from "./polite-fetch.js";

// Adapters and normalizers.
export type { AdapterDeps } from "./adapters/index.js";
export { fetchBoard } from "./adapters/index.js";
export { normalizeGreenhouse } from "./adapters/greenhouse.js";
export { normalizeLever } from "./adapters/lever.js";
export { normalizeAshby } from "./adapters/ashby.js";

// Signals, score, board report and the plain-language verdict.
export { groupClones } from "./signals/clones.js";
export { SIGNALS } from "./signals/index.js";
export { score } from "./score.js";
export { boardReport } from "./report.js";
export type { Citation, VerdictDescription } from "./describe.js";
export { describeVerdict } from "./describe.js";
