/*! Open Historia — the coding agents the game can use as providers © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Every harness the local server can run, one definition each, as T3 Code's
// provider-core defines its providers (defineProviderClient: a driver kind,
// a label, how it signs in; MIT). Nothing else is ever started: a request
// names a harness by its id, and the program, its arguments and how it is
// spoken to come from here (docs/adr/0009-coding-agents-answer-as-providers.md).
//
//   id        what the game stores on a Connection
//   label     what the player reads
//   driver    "claude" | "codex" | "opencode" | "acp" (drivers/)
//   commands  program names looked for on PATH, in order
//   args      the ACP agent's own arguments that start its ACP mode
//   signIn    { args } for a terminal that runs the program's sign-in,
//             "acp" for the agent's own sign-in over ACP (a browser opens),
//             "terminal" for the program itself in a terminal
//
// The ACP agents' arguments are the ones the ACP registry
// (cdn.agentclientprotocol.com/registry/v1/latest/registry.json, read
// 2026-12-01) starts them with; Antigravity's are T3 Code's.

export const defineHarness = (definition) => Object.freeze({
  args: [],
  signIn: "terminal",
  versionArgs: ["--version"],
  ...definition,
  commands: Object.freeze([...(definition.commands ?? [])]),
});

export const HARNESSES = Object.freeze([
  defineHarness({ id: "claude", label: "Claude Code", driver: "claude", commands: ["claude"], signIn: { args: ["auth", "login"] }, site: "https://code.claude.com/docs" }),
  defineHarness({ id: "codex", label: "Codex", driver: "codex", commands: ["codex"], signIn: { args: ["login"] }, site: "https://developers.openai.com/codex/cli" }),
  defineHarness({ id: "opencode", label: "OpenCode", driver: "opencode", commands: ["opencode"], signIn: { args: ["auth", "login"] }, site: "https://opencode.ai/docs" }),
  defineHarness({ id: "gemini", label: "Gemini CLI", driver: "acp", commands: ["gemini"], args: ["--acp"], signIn: "acp", site: "https://github.com/google-gemini/gemini-cli" }),
  defineHarness({ id: "antigravity", label: "Antigravity", driver: "acp", commands: ["agy"], args: ["acp"], signIn: "acp", versionArgs: [], site: "https://antigravity.google/docs/getting-started" }),
  defineHarness({ id: "cursor", label: "Cursor CLI", driver: "acp", commands: ["cursor-agent"], args: ["acp"], signIn: "acp", site: "https://cursor.com/cli" }),
  defineHarness({ id: "copilot", label: "GitHub Copilot CLI", driver: "acp", commands: ["copilot"], args: ["--acp"], signIn: "acp", site: "https://github.com/github/copilot-cli" }),
  defineHarness({ id: "qwen", label: "Qwen Code", driver: "acp", commands: ["qwen"], args: ["--acp"], signIn: "acp", site: "https://github.com/QwenLM/qwen-code" }),
  defineHarness({ id: "amp", label: "Amp", driver: "acp", commands: ["amp-acp"], signIn: "acp", versionArgs: [], site: "https://ampcode.com" }),
  defineHarness({ id: "goose", label: "goose", driver: "acp", commands: ["goose"], args: ["acp"], signIn: "acp", site: "https://block.github.io/goose" }),
  defineHarness({ id: "kiro", label: "Kiro CLI", driver: "acp", commands: ["kiro-cli"], args: ["acp"], signIn: "acp", site: "https://kiro.dev/cli" }),
  defineHarness({ id: "kimi", label: "Kimi CLI", driver: "acp", commands: ["kimi"], args: ["acp"], signIn: "acp", site: "https://github.com/MoonshotAI/kimi-cli" }),
  defineHarness({ id: "kilo", label: "Kilo", driver: "acp", commands: ["kilo"], args: ["acp"], signIn: "acp", site: "https://kilo.ai" }),
  defineHarness({ id: "cline", label: "Cline", driver: "acp", commands: ["cline"], args: ["--acp"], signIn: "acp", site: "https://cline.bot" }),
  defineHarness({ id: "droid", label: "Factory Droid", driver: "acp", commands: ["droid"], args: ["exec", "--output-format", "acp-daemon"], signIn: "acp", site: "https://factory.ai" }),
  defineHarness({ id: "devin", label: "Devin", driver: "acp", commands: ["devin"], args: ["acp"], signIn: "acp", site: "https://devin.ai" }),
  defineHarness({ id: "vibe", label: "Mistral Vibe", driver: "acp", commands: ["vibe-acp"], signIn: "acp", versionArgs: [], site: "https://mistral.ai" }),
  defineHarness({ id: "auggie", label: "Auggie CLI", driver: "acp", commands: ["auggie"], args: ["--acp"], signIn: "acp", site: "https://www.augmentcode.com" }),
]);

// The player's own ACP agent: its program and arguments are read from a file
// in the game's data folder (customCommand.js), never from a request.
export const CUSTOM_HARNESS_ID = "custom";

export const harnessById = (id) => HARNESSES.find((harness) => harness.id === id) ?? null;

export const isKnownHarnessId = (id) => id === CUSTOM_HARNESS_ID || HARNESSES.some((harness) => harness.id === id);

// A model id as a harness names it: letters, digits and . _ : / @ [ ] + -,
// never starting with "-" (it would read as a flag).
export const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/@[\]+-]{0,159}$/;
export const EFFORT_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;

export const validModel = (model) => model === "" || MODEL_PATTERN.test(String(model));
export const validEffort = (effort) => effort === "" || EFFORT_PATTERN.test(String(effort));
