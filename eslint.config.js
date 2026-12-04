// Root ESLint flat config for every workspace (packages/*, apps/*) and the repo scripts.
//
// Using `any`: `@typescript-eslint/no-explicit-any` is an error. When `any` is truly needed,
// disable the rule for that one line and give the reason after ` -- ` (tech.md, Req 1.9):
//
//   // eslint-disable-next-line @typescript-eslint/no-explicit-any -- third-party callback is untyped
//   const handler: any = lib.callback;
//
// A disable of `no-explicit-any` without a ` -- reason` is itself an error
// (`apparition/any-needs-reason`), and unused disable directives are errors too.
//
// Pure_Module files in packages/core (Req 22), the Census_Core files in packages/census
// (src/pure/**, src/archive/{cdx,html,history}.ts) and apps/web/lib get extra bans: no fs/http/https/net imports,
// no global `fetch`, no `process.env`, no `Date.now()`, `new Date()`, `Date()`,
// `performance.now()` or `Math.random()`. "Now" is always passed in as an argument.
import tseslint from "typescript-eslint";

/** Lint rules local to this repo. */
const apparitionPlugin = {
  meta: { name: "apparition" },
  rules: {
    "any-needs-reason": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Require a ` -- reason` on every eslint-disable comment that turns off no-explicit-any",
        },
        schema: [],
        messages: {
          missing:
            "Explain why `any` is needed: add ` -- <reason>` to this eslint-disable comment.",
        },
      },
      create(context) {
        return {
          Program() {
            for (const comment of context.sourceCode.getAllComments()) {
              const text = comment.value.trim();
              if (!/^eslint-disable(-next-line|-line)?\b/.test(text)) continue;
              const [directive, ...reason] = text.split(/\s--\s/);
              if (!directive.includes("no-explicit-any")) continue;
              if (reason.join(" -- ").trim().length > 0) continue;
              context.report({ loc: comment.loc, messageId: "missing" });
            }
          },
        };
      },
    },
  },
};

/** Pure_Module files (requirements.md glossary; tasks.md task 1.3). */
const PURE_MODULE_FILES = [
  "src/text.ts",
  "src/parse-url.ts",
  "src/tokens.ts",
  "src/weights.ts",
  "src/adapters/shared.ts",
  "src/adapters/greenhouse.ts",
  "src/adapters/lever.ts",
  "src/adapters/ashby.ts",
  "src/signals/**/*.ts",
  "src/score.ts",
  "src/report.ts",
  "src/describe.ts",
].map((file) => `packages/core/${file}`);

/** Census_Core files in packages/census are pure too (census-mcp Req 24.2). */
const CENSUS_PURE_FILES = [
  "src/pure/**/*.ts",
  "src/archive/cdx.ts",
  "src/archive/html.ts",
  "src/archive/history.ts",
].map((file) => `packages/census/${file}`);

/** Web_App lib/ is pure too: no I/O and no clock (haunted-ui design.md, Req 23.4). */
const WEB_PURE_FILES = ["apps/web/lib/**/*.ts"];

const BANNED_MODULES = ["node:fs", "fs", "node:http", "node:https", "node:net"];
const PURITY = "Pure_Module (Req 22): no I/O, environment, clock or randomness here.";

/** Node.js globals for the plain-JS scripts (no extra `globals` dependency). */
const NODE_GLOBALS = Object.fromEntries(
  [
    "process", "console", "Buffer", "URL", "URLSearchParams", "fetch", "Request", "Response",
    "Headers", "AbortController", "AbortSignal", "TextEncoder", "TextDecoder", "structuredClone",
    "setTimeout", "clearTimeout", "setInterval", "clearInterval", "setImmediate",
    "clearImmediate", "queueMicrotask", "performance", "globalThis",
  ].map((name) => [name, "readonly"]),
);

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/build/**",
      "**/.next/**",
      "**/coverage/**",
      "**/next-env.d.ts",
      ".cache/**",
      "census/raw/**",
    ],
  },
  {
    linterOptions: { reportUnusedDisableDirectives: "error" },
  },
  ...tseslint.configs.strict,
  {
    plugins: { apparition: apparitionPlugin },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "apparition/any-needs-reason": "error",
    },
  },
  {
    files: ["**/*.js", "**/*.mjs", "**/*.cjs"],
    languageOptions: { globals: NODE_GLOBALS },
    rules: { "no-undef": "error" },
  },
  {
    // apparition-mcp speaks MCP over stdout, so a stray console.log would corrupt the protocol
    // stream. Logs go to stderr only (census-mcp Req 15.3).
    files: ["apps/mcp/src/**/*.ts"],
    rules: { "no-console": ["error", { allow: ["error"] }] },
  },
  {
    files: [...PURE_MODULE_FILES, ...CENSUS_PURE_FILES, ...WEB_PURE_FILES],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: BANNED_MODULES.map((name) => ({ name, message: PURITY })),
          patterns: [
            {
              group: BANNED_MODULES.map((name) => `${name}/*`),
              message: PURITY,
            },
          ],
        },
      ],
      "no-restricted-globals": ["error", { name: "fetch", message: PURITY }],
      "no-restricted-properties": [
        "error",
        { object: "process", property: "env", message: PURITY },
        { object: "globalThis", property: "fetch", message: PURITY },
        { object: "globalThis", property: "process", message: PURITY },
        { object: "Date", property: "now", message: PURITY },
        { object: "performance", property: "now", message: PURITY },
        { object: "Math", property: "random", message: PURITY },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "NewExpression[callee.name='Date'][arguments.length=0]",
          message: `${PURITY} Pass "now" in instead of calling new Date().`,
        },
        {
          selector: "CallExpression[callee.name='Date']",
          message: `${PURITY} Date() reads the clock.`,
        },
        {
          selector: `ImportExpression[source.value=/^(node:)?(fs|http|https|net)(\\/|$)/]`,
          message: PURITY,
        },
        {
          selector: `CallExpression[callee.name='require'][arguments.0.value=/^(node:)?(fs|http|https|net)(\\/|$)/]`,
          message: PURITY,
        },
      ],
    },
  },
);
