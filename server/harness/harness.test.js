/*! Open Historia — coding agents as providers: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// docs/adr/0009-coding-agents-answer-as-providers.md. Each driver is run
// against a stand-in of its protocol (fixtures/), started as a real child
// process, so starting, streaming, cancelling, ending the process and
// removing its folder are all the real thing. No coding agent is run here.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";

import { claudeArgs, claudeFailure, claudeModels, claudeSignedIn, createClaudeDriver, initializeRequest, userMessage } from "./drivers/claude.js";
import { CODEX_APP_SERVER_ARGS, codexFailure, codexThreadStartParams, codexTurnStartParams, createCodexDriver, declineCodexRequest } from "./drivers/codex.js";
import { ACP_NO_TOOLS_LINE, acpInitializeParams, acpPromptText, acpSessionChoices, createAcpDriver, readSessionUpdate } from "./drivers/acp.js";
import { OPENCODE_PERMISSIONS, opencodeFailure, opencodeModels, opencodeServeArgs, splitOpencodeModel } from "./drivers/opencode.js";
import { CUSTOM_HARNESS_ID, HARNESSES, harnessById, isKnownHarnessId, validEffort, validModel } from "./registry.js";
import { createHarnessService } from "./service.js";
import { HARNESS_HEADER, harnessRequestRefusal, installHarnessRoutes } from "./routes.js";
import { escapeWindowsShellArg, findExecutable, readNpmShim, spawnPlan } from "./spawnCommand.js";
import { readCustomCommand } from "./customCommand.js";
import { WORKDIR_PREFIX, makeWorkdir, removeWorkdir, sweepWorkdirs } from "./workdir.js";
import { windowsSignInScript } from "./terminal.js";
import { HarnessError } from "./errors.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => path.join(here, "fixtures", name);

// Starts the stand-in named by `executable` under this Node, as a driver
// starts a program, and remembers every process and folder it made.
const harnessKit = () => {
  const started = [];
  const dirs = [];
  return {
    started,
    dirs,
    startProcess: (executable, args, { cwd, env }) => {
      const child = spawn(process.execPath, [executable, ...args], { cwd, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
      started.push({ executable, args, cwd, child });
      return child;
    },
    makeWorkdir: () => {
      const dir = makeWorkdir();
      dirs.push(dir);
      return dir;
    },
  };
};
const exited = (child) => new Promise((resolve) => {
  if (child.exitCode !== null || child.signalCode !== null) resolve();
  else child.on("exit", () => resolve());
});
const gone = (dir) => !fs.existsSync(dir);
const until = async (check, ms = 3000) => {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return true;
};

// --- what each program is started with ---------------------------------------

test("Claude Code is started locked down: no tools, no MCP, no settings files, no hooks, nothing asked, nothing kept", () => {
  assert.deepEqual(claudeArgs({ model: "opus", effort: "high" }), [
    "-p",
    "--input-format", "stream-json",
    "--output-format", "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--tools", "",
    "--strict-mcp-config",
    "--setting-sources", "",
    "--settings", "{\"disableAllHooks\":true}",
    "--permission-mode", "dontAsk",
    "--permission-prompts", "none",
    "--no-session-persistence",
    "--disable-slash-commands",
    "--model", "opus",
    "--effort", "high",
  ]);
  assert.equal(claudeArgs().includes("--model"), false, "no model: Claude Code's default");
  // The system prompt goes in the initialize request, the prompt as the one message: never on the command line.
  assert.deepEqual(initializeRequest("r1", "SYSTEM"), { type: "control_request", request_id: "r1", request: { subtype: "initialize", systemPrompt: ["SYSTEM"] } });
  assert.deepEqual(userMessage("PROMPT").message.content, [{ type: "text", text: "PROMPT" }]);
  assert.equal(claudeArgs({ model: "opus" }).some((arg) => arg.includes("SYSTEM")), false);
});

test("Codex runs as an app-server; each call is an ephemeral, read-only thread that never approves anything", () => {
  assert.deepEqual(CODEX_APP_SERVER_ARGS, ["app-server", "-c", "thread_unload_delay_secs=0"]);
  assert.deepEqual(codexThreadStartParams({ cwd: "/tmp/x", model: "gpt-6", effort: "low", system: "SYSTEM", mcpServers: ["docs", "bad name"] }), {
    cwd: "/tmp/x",
    model: "gpt-6",
    ephemeral: true,
    sandbox: "read-only",
    approvalPolicy: "never",
    baseInstructions: "SYSTEM",
    config: {
      "features.connectors": false,
      "features.plugins": false,
      "features.apps": false,
      "features.hooks": false,
      "features.codex_hooks": false,
      "mcp_servers.docs.enabled": false,
      model_reasoning_effort: "low",
    },
  });
  assert.deepEqual(codexTurnStartParams({ threadId: "t1", prompt: "P", effort: "high" }), { threadId: "t1", input: [{ type: "text", text: "P" }], effort: "high" });
  for (const method of ["item/commandExecution/requestApproval", "item/fileChange/requestApproval"]) assert.deepEqual(declineCodexRequest(method), { decision: "cancel" });
  assert.deepEqual(declineCodexRequest("execCommandApproval"), { decision: "abort" });
  assert.deepEqual(declineCodexRequest("item/permissions/requestApproval"), { permissions: {}, scope: "turn" });
  assert.throws(() => declineCodexRequest("something/new"), /Method not found/);
});

test("OpenCode serves on loopback only, and its sessions deny everything but reading their empty folder", () => {
  assert.deepEqual(opencodeServeArgs(4321), ["serve", "--hostname=127.0.0.1", "--port=4321"]);
  assert.deepEqual(OPENCODE_PERMISSIONS, [{ permission: "*", pattern: "*", action: "deny" }, { permission: "read", pattern: "*", action: "allow" }]);
  assert.deepEqual(splitOpencodeModel("openrouter/anthropic/claude"), { providerID: "openrouter", modelID: "anthropic/claude" });
  assert.equal(splitOpencodeModel("plain"), null);
});

test("every ACP agent offers the client nothing: no files, no terminal; the game's system prompt goes first in the one turn", () => {
  const params = acpInitializeParams({ clientVersion: "7" });
  assert.equal(params.protocolVersion, 2);
  assert.deepEqual(params.clientCapabilities, { fs: { readTextFile: false, writeTextFile: false }, terminal: false });
  assert.deepEqual(acpPromptText("SYSTEM", "PROMPT"), `${ACP_NO_TOOLS_LINE}\n\nSYSTEM\n\nPROMPT`);
});

test("the registry starts each agent with its own ACP arguments, and only those", () => {
  const byId = Object.fromEntries(HARNESSES.map((harness) => [harness.id, { commands: harness.commands, driver: harness.driver, args: harness.args }]));
  assert.deepEqual(byId, {
    claude: { commands: ["claude"], driver: "claude", args: [] },
    codex: { commands: ["codex"], driver: "codex", args: [] },
    opencode: { commands: ["opencode"], driver: "opencode", args: [] },
    gemini: { commands: ["gemini"], driver: "acp", args: ["--acp"] },
    antigravity: { commands: ["agy"], driver: "acp", args: ["acp"] },
    cursor: { commands: ["cursor-agent"], driver: "acp", args: ["acp"] },
    copilot: { commands: ["copilot"], driver: "acp", args: ["--acp"] },
    qwen: { commands: ["qwen"], driver: "acp", args: ["--acp"] },
    amp: { commands: ["amp-acp"], driver: "acp", args: [] },
    goose: { commands: ["goose"], driver: "acp", args: ["acp"] },
    kiro: { commands: ["kiro-cli"], driver: "acp", args: ["acp"] },
    kimi: { commands: ["kimi"], driver: "acp", args: ["acp"] },
    kilo: { commands: ["kilo"], driver: "acp", args: ["acp"] },
    cline: { commands: ["cline"], driver: "acp", args: ["--acp"] },
    droid: { commands: ["droid"], driver: "acp", args: ["exec", "--output-format", "acp-daemon"] },
    devin: { commands: ["devin"], driver: "acp", args: ["acp"] },
    vibe: { commands: ["vibe-acp"], driver: "acp", args: [] },
    auggie: { commands: ["auggie"], driver: "acp", args: ["--acp"] },
  });
  assert.equal(isKnownHarnessId(CUSTOM_HARNESS_ID), true);
  assert.equal(isKnownHarnessId("cmd"), false);
  assert.equal(harnessById("powershell"), null);
});

test("a model or an effort that could be read as a flag or a command is refused", () => {
  for (const good of ["", "opus", "claude-sonnet-5", "openrouter/anthropic/claude-3.5", "gpt-6[1m]", "qwen3:32b"]) assert.equal(validModel(good), true, good);
  for (const bad of ["--dangerously-skip-permissions", "-x", "opus; rm -rf /", "a b", "x".repeat(200), "$(whoami)", "a&b", "a|b"]) assert.equal(validModel(bad), false, bad);
  for (const good of ["", "low", "xhigh", "max"]) assert.equal(validEffort(good), true, good);
  for (const bad of ["--x", "HIGH", "high now", "a;b"]) assert.equal(validEffort(bad), false, bad);
});

// --- reading answers -----------------------------------------------------------

test("Claude's initialize answer says whether it is signed in and which models it offers", () => {
  assert.equal(claudeSignedIn({ subscriptionType: "Claude Pro" }), true);
  assert.equal(claudeSignedIn({ apiKeySource: "ANTHROPIC_API_KEY" }), true);
  assert.equal(claudeSignedIn({ apiProvider: "bedrock" }), true);
  assert.equal(claudeSignedIn({ apiProvider: "firstParty", tokenSource: "none" }), false);
  assert.equal(claudeSignedIn({}), false);
  assert.deepEqual(claudeModels([
    { value: "default", displayName: "Default", supportsEffort: true, supportedEffortLevels: ["low", "high"] },
    { value: "haiku", displayName: "Haiku" },
  ]), [
    { id: "", label: "Default", isDefault: true, efforts: ["low", "high"] },
    { id: "haiku", label: "Haiku", isDefault: false, efforts: [] },
  ]);
});

test("a failure is classed by the protocol's own fields, never by its words", () => {
  assert.equal(claudeFailure({ api_error_status: 401, errors: ["whatever it says"] }).kind, "signedOut");
  assert.equal(claudeFailure({ api_error_status: 429 }).kind, "rateLimited");
  assert.equal(claudeFailure({ api_error_status: 529 }).kind, "busy");
  assert.equal(claudeFailure({ errors: ["rate limit usage limit signed out"] }).kind, "failed", "the words decide nothing");
  const limited = claudeFailure({ errors: ["x"] }, { status: "rejected", resetsAt: 1900000000 });
  assert.equal(limited.kind, "usageLimit");
  assert.equal(limited.resetsAt, new Date(1900000000 * 1000).toISOString());
  assert.equal(codexFailure({ message: "m", codexErrorInfo: "usageLimitExceeded" }).kind, "usageLimit");
  assert.equal(codexFailure({ message: "m", codexErrorInfo: { responseTooManyFailedAttempts: { httpStatusCode: 429 } } }).kind, "rateLimited");
  assert.equal(codexFailure({ message: "m", codexErrorInfo: "unauthorized" }).kind, "signedOut");
  assert.equal(codexFailure({ message: "unauthorized usage limit" }).kind, "failed");
  assert.equal(opencodeFailure({ name: "ProviderAuthError", data: { message: "m" } }).kind, "signedOut");
  assert.equal(opencodeFailure({ name: "ContextOverflowError", data: { message: "m" } }).kind, "tooBig");
  assert.equal(opencodeFailure({ name: "APIError", data: { message: "m", statusCode: 429 } }).kind, "rateLimited");
});

test("ACP session updates and choices are read as the protocol shapes them", () => {
  assert.deepEqual(readSessionUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Hi" } }), { text: "Hi" });
  assert.deepEqual(readSessionUpdate({ sessionUpdate: "agent_message", content: [{ type: "text", text: "A" }, { type: "image" }, { type: "text", text: "B" }] }), { whole: "AB" });
  assert.deepEqual(readSessionUpdate({ sessionUpdate: "tool_call", toolCallId: "1" }), { tool: true });
  assert.deepEqual(readSessionUpdate({ sessionUpdate: "state_update", state: "idle" }), { idle: { stopReason: "end_turn", error: null } });
  const legacy = acpSessionChoices({ models: { currentModelId: "b", availableModels: [{ modelId: "a", name: "A" }, { modelId: "b", name: "B" }] } });
  assert.deepEqual(legacy.models.map((model) => [model.id, model.isDefault]), [["a", false], ["b", true]]);
  assert.equal(legacy.modelOptionId, "");
});

test("OpenCode lists only the models of the providers it is signed in to", () => {
  const models = opencodeModels({
    connected: ["anthropic"],
    default: { anthropic: "sonnet" },
    all: [
      { id: "anthropic", name: "Anthropic", models: { sonnet: { id: "sonnet", name: "Sonnet", variants: { high: {}, low: {} } } } },
      { id: "openai", name: "OpenAI", models: { gpt: { id: "gpt", name: "GPT" } } },
    ],
  });
  assert.deepEqual(models, [{ id: "anthropic/sonnet", label: "Sonnet (Anthropic)", isDefault: true, efforts: ["high", "low"] }]);
});

// --- the Claude driver against its stand-in ---------------------------------------

test("Claude: a call streams its answer, carries the system prompt in initialize, runs in an empty folder that is removed after", async () => {
  const kit = harnessKit();
  const driver = createClaudeDriver({ ...kit, env: { ...process.env, FAKE_MODE: "answer" }, keepSpare: false });
  const deltas = [];
  const result = await driver.run({ executable: fixture("fakeClaude.mjs"), model: "opus", effort: "high", system: "SYSTEM", prompt: "PROMPT", onEvent: (event) => { if (event.type === "content.delta") deltas.push(event.delta); } });
  const answer = JSON.parse(result.text);
  assert.equal(answer.system, "SYSTEM");
  assert.equal(answer.prompt, "PROMPT");
  assert.ok(deltas.length > 3, "the answer arrived in pieces");
  assert.equal(deltas.join(""), result.text);
  assert.equal(path.basename(answer.cwd).startsWith(WORKDIR_PREFIX), true);
  assert.deepEqual(kit.started[0].args, claudeArgs({ model: "opus", effort: "high" }));
  await exited(kit.started[0].child);
  assert.ok(await until(() => gone(answer.cwd)), "its folder is removed");
  driver.shutdown();
});

test("Claude: each call is a conversation of its own; a warm spare is a fresh process for the next call", async () => {
  const kit = harnessKit();
  const driver = createClaudeDriver({ ...kit, env: { ...process.env, FAKE_MODE: "answer" }, idleMs: 60000 });
  const first = JSON.parse((await driver.run({ executable: fixture("fakeClaude.mjs"), system: "FIRST SYSTEM", prompt: "one" })).text);
  const second = JSON.parse((await driver.run({ executable: fixture("fakeClaude.mjs"), system: "SECOND SYSTEM", prompt: "two" })).text);
  assert.equal(first.system, "FIRST SYSTEM");
  assert.equal(second.system, "SECOND SYSTEM", "the second call's own system prompt, not the first's");
  assert.notEqual(first.cwd, second.cwd);
  assert.equal(kit.started.length, 3, "two calls and the spare started ahead for a third");
  driver.shutdown();
  await Promise.all(kit.started.map(({ child }) => exited(child)));
});

test("Claude: Cancel interrupts the turn and ends the process", async () => {
  const kit = harnessKit();
  const driver = createClaudeDriver({ ...kit, env: { ...process.env, FAKE_MODE: "slow" }, keepSpare: false });
  const controller = new AbortController();
  const running = driver.run({ executable: fixture("fakeClaude.mjs"), prompt: "x", signal: controller.signal, onEvent: (event) => { if (event.type === "content.delta") controller.abort(); } });
  await assert.rejects(running, (error) => error.kind === "interrupted");
  await exited(kit.started[0].child);
  assert.ok(await until(() => kit.dirs.every(gone)));
});

test("Claude: a used-up plan is told as Spent with its reset; a signed-out account is told as such; probing spends nothing", async () => {
  const limitKit = harnessKit();
  const limited = createClaudeDriver({ ...limitKit, env: { ...process.env, FAKE_MODE: "limit" }, keepSpare: false });
  await assert.rejects(limited.run({ executable: fixture("fakeClaude.mjs"), prompt: "x" }), (error) => error.kind === "usageLimit" && /hit your limit/.test(error.message) && Boolean(error.resetsAt));
  const outKit = harnessKit();
  const signedOut = createClaudeDriver({ ...outKit, env: { ...process.env, FAKE_MODE: "signedOut" }, keepSpare: false });
  await assert.rejects(signedOut.run({ executable: fixture("fakeClaude.mjs"), prompt: "x" }), (error) => error.kind === "signedOut");
  const probe = await signedOut.probe({ executable: fixture("fakeClaude.mjs") });
  assert.equal(probe.auth, "signedOut");
  const ready = await createClaudeDriver({ ...harnessKit(), env: { ...process.env, FAKE_MODE: "answer" } }).probe({ executable: fixture("fakeClaude.mjs") });
  assert.deepEqual({ auth: ready.auth, account: ready.account, version: ready.version, models: ready.models.map((model) => model.id) }, { auth: "signedIn", account: "Claude Pro", version: "9.9.9", models: ["", "opus"] });
  assert.deepEqual(ready.models[1].efforts, ["low", "medium", "high"], "only the efforts Claude Code names");
});

test("Claude: a program that is not there fails as not installed", async () => {
  const driver = createClaudeDriver({ keepSpare: false });
  await assert.rejects(driver.run({ executable: path.join(os.tmpdir(), "no-such-claude-here.exe"), prompt: "x" }), (error) => ["notInstalled", "failed"].includes(error.kind));
});

// --- the Codex driver against its stand-in ----------------------------------------

test("Codex: one app-server serves every call, each in a thread of its own with the game's system prompt as base instructions", async () => {
  const kit = harnessKit();
  const driver = createCodexDriver({ ...kit, env: { ...process.env, FAKE_MODE: "answer" }, idleMs: 60000 });
  const deltas = [];
  const one = await driver.run({ executable: fixture("fakeCodex.mjs"), model: "gpt-6", effort: "low", system: "SYSTEM", prompt: "PROMPT", onEvent: (event) => { if (event.type === "content.delta") deltas.push(event.delta); } });
  const two = await driver.run({ executable: fixture("fakeCodex.mjs"), system: "OTHER", prompt: "AGAIN" });
  const first = JSON.parse(one.text);
  const second = JSON.parse(two.text);
  assert.equal(kit.started.length, 1, "the app-server is reused");
  assert.deepEqual(kit.started[0].args, CODEX_APP_SERVER_ARGS);
  assert.equal(first.threadStart.baseInstructions, "SYSTEM");
  assert.equal(first.threadStart.ephemeral, true);
  assert.equal(first.threadStart.sandbox, "read-only");
  assert.equal(first.threadStart.approvalPolicy, "never");
  assert.equal(first.turn.effort, "low");
  assert.equal(first.prompt, "PROMPT");
  assert.equal(second.threadStart.baseInstructions, "OTHER", "a new thread: nothing of the first call");
  assert.notEqual(first.threadStart.cwd, second.threadStart.cwd);
  assert.equal(deltas.join(""), one.text);
  assert.ok(await until(() => gone(first.threadStart.cwd) && gone(second.threadStart.cwd)), "each thread's folder is removed");
  const probe = await driver.probe({ executable: fixture("fakeCodex.mjs") });
  assert.deepEqual({ auth: probe.auth, account: probe.account, models: probe.models.map((model) => [model.id, model.efforts]) }, { auth: "signedIn", account: "ChatGPT (plus)", models: [["gpt-6", ["low", "high"]]] });
  driver.shutdown();
  await exited(kit.started[0].child);
});

test("Codex: a command it asks to run is refused, and a cancel interrupts the turn", async () => {
  const kit = harnessKit();
  const driver = createCodexDriver({ ...kit, env: { ...process.env, FAKE_MODE: "approval" } });
  const answer = JSON.parse((await driver.run({ executable: fixture("fakeCodex.mjs"), prompt: "x" })).text);
  assert.deepEqual(answer.decision, { decision: "cancel" });
  driver.shutdown();
  const slowKit = harnessKit();
  const slow = createCodexDriver({ ...slowKit, env: { ...process.env, FAKE_MODE: "slow" } });
  const controller = new AbortController();
  await assert.rejects(slow.run({ executable: fixture("fakeCodex.mjs"), prompt: "x", signal: controller.signal, onEvent: (event) => { if (event.type === "content.delta") controller.abort(); } }), (error) => error.kind === "interrupted");
  const limitKit = harnessKit();
  const limited = createCodexDriver({ ...limitKit, env: { ...process.env, FAKE_MODE: "limit" } });
  await assert.rejects(limited.run({ executable: fixture("fakeCodex.mjs"), prompt: "x" }), (error) => error.kind === "usageLimit");
  slow.shutdown();
  limited.shutdown();
  await Promise.all([...kit.started, ...slowKit.started, ...limitKit.started].map(({ child }) => exited(child)));
});

// --- the ACP driver against its stand-in ------------------------------------------

for (const v2 of [false, true]) {
  test(`ACP ${v2 ? "v2" : "v1"}: a session per call, no MCP server, the model and effort set by its config options, the answer streamed`, async () => {
    const kit = harnessKit();
    const driver = createAcpDriver({ ...kit, env: { ...process.env, FAKE_MODE: "answer", FAKE_ACP_V2: v2 ? "1" : "0" } });
    const agent = { label: "Fake agent", args: ["acp"] };
    const deltas = [];
    const result = await driver.run({ executable: fixture("fakeAcp.mjs"), agent, model: "m-deep", effort: "high", system: "SYSTEM", prompt: "PROMPT", onEvent: (event) => { if (event.type === "content.delta") deltas.push(event.delta); } });
    const answer = JSON.parse(result.text);
    assert.equal(answer.prompt, acpPromptText("SYSTEM", "PROMPT"));
    assert.equal(answer.model, "m-deep", "a model from a grouped choice");
    assert.equal(answer.effort, "high");
    assert.deepEqual(answer.mcpServers, []);
    assert.equal(deltas.join(""), result.text);
    assert.deepEqual(kit.started[0].args, ["acp"]);
    assert.ok(await until(() => gone(answer.cwd)));
    const probe = await driver.probe({ executable: fixture("fakeAcp.mjs"), agent });
    assert.equal(probe.auth, "signedIn");
    assert.equal(probe.version, v2 ? "2.0.0" : "1.0.0");
    assert.deepEqual(probe.models.map((model) => [model.id, model.isDefault]), [["m-fast", true], ["m-deep", false]]);
    assert.equal(kit.started.length, 1, "one agent process serves the calls and the probe");
    driver.shutdown();
    await exited(kit.started[0].child);
  });
}

test("ACP: a permission asked for is refused; a tool call cancels the turn and fails the call; Cancel cancels", async () => {
  const agent = { label: "Fake agent", args: [] };
  const permissionKit = harnessKit();
  const permission = createAcpDriver({ ...permissionKit, env: { ...process.env, FAKE_MODE: "permission" } });
  await assert.rejects(permission.run({ executable: fixture("fakeAcp.mjs"), agent, prompt: "x" }), (error) => /permission/.test(error.message));
  const toolKit = harnessKit();
  const tool = createAcpDriver({ ...toolKit, env: { ...process.env, FAKE_MODE: "tool" } });
  await assert.rejects(tool.run({ executable: fixture("fakeAcp.mjs"), agent, prompt: "x" }), (error) => error.kind === "failed" && /tool/.test(error.message));
  const slowKit = harnessKit();
  const slow = createAcpDriver({ ...slowKit, env: { ...process.env, FAKE_MODE: "slow" } });
  const controller = new AbortController();
  await assert.rejects(slow.run({ executable: fixture("fakeAcp.mjs"), agent, prompt: "x", signal: controller.signal, onEvent: (event) => { if (event.type === "content.delta") controller.abort(); } }), (error) => error.kind === "interrupted");
  const outKit = harnessKit();
  const out = createAcpDriver({ ...outKit, env: { ...process.env, FAKE_MODE: "signedOut" } });
  await assert.rejects(out.run({ executable: fixture("fakeAcp.mjs"), agent, prompt: "x" }), (error) => error.kind === "signedOut");
  assert.equal((await out.probe({ executable: fixture("fakeAcp.mjs"), agent })).auth, "signedOut");
  for (const driver of [permission, tool, slow, out]) driver.shutdown();
  await Promise.all([...permissionKit.started, ...toolKit.started, ...slowKit.started, ...outKit.started].map(({ child }) => exited(child)));
  assert.ok(await until(() => [...permissionKit.dirs, ...toolKit.dirs, ...slowKit.dirs, ...outKit.dirs].every(gone)), "every folder is removed");
});

// --- the service --------------------------------------------------------------------

const fakeDriver = (behaviour) => ({
  calls: [],
  async probe() { return { auth: "signedIn", models: [{ id: "m", label: "M" }] }; },
  async run(request) { this.calls.push(request); return behaviour(request); },
  shutdown() {},
});

test("the service starts only a registry's program, found on PATH, with nothing from the request but the model, effort and texts", async () => {
  const driver = fakeDriver(async () => ({ text: "ok" }));
  const service = createHarnessService({
    dataDir: os.tmpdir(),
    findExecutable: (name) => (name === "claude" ? "/bin/claude" : null),
    readVersion: async () => "1.2.3",
    drivers: { claude: driver, codex: driver, opencode: driver, acp: driver },
  });
  const result = await service.run({ harness: "claude", model: "opus", effort: "high", system: "S", prompt: "P", command: "calc.exe", args: ["/c", "evil"], executable: "C:/evil.exe" });
  assert.equal(result.text, "ok");
  const [call] = driver.calls;
  assert.equal(call.executable, "/bin/claude", "the program is the one found for the registry's name");
  assert.deepEqual([call.model, call.effort, call.system, call.prompt], ["opus", "high", "S", "P"]);
  assert.equal("command" in call || "args" in call, false);
  await assert.rejects(service.run({ harness: "calc", prompt: "x" }), (error) => error.kind === "notInstalled" && /no such coding agent/.test(error.message));
  await assert.rejects(service.run({ harness: "claude", model: "--dangerously-skip-permissions", prompt: "x" }), /model name/);
  await assert.rejects(service.run({ harness: "claude", effort: "high; calc", prompt: "x" }), /effort/);
  await assert.rejects(service.run({ harness: "codex", prompt: "x" }), (error) => error.kind === "notInstalled", "not on this computer");
  assert.equal(driver.calls.length, 1, "nothing refused ever reached a driver");
  const listed = await service.list();
  assert.equal(listed.length, HARNESSES.length + 1);
  assert.deepEqual(listed.find((provider) => provider.id === "claude"), { ...listed.find((provider) => provider.id === "claude"), installed: true, version: "1.2.3", auth: "signedIn" });
  assert.equal(listed.find((provider) => provider.id === "codex").auth, "notInstalled");
});

test("the service ends a turn that runs past its time, and the driver is told to stop", async () => {
  let stopped = false;
  const driver = fakeDriver(({ signal }) => new Promise(() => { signal.addEventListener("abort", () => { stopped = true; }); }));
  const service = createHarnessService({ dataDir: os.tmpdir(), findExecutable: () => "/bin/agent", readVersion: async () => "", drivers: { claude: driver, codex: driver, opencode: driver, acp: driver }, turnTimeoutMs: 50 });
  // (The service's own timer never holds a process open, so the test does, as the game's server would.)
  const open = setInterval(() => {}, 1000);
  try {
    await assert.rejects(service.run({ harness: "claude", prompt: "x" }), (error) => error.kind === "timeout");
    assert.equal(stopped, true);
  } finally {
    clearInterval(open);
  }
});

test("the custom command comes from the data folder's file alone, and must name a program that exists", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oh-custom-test-"));
  try {
    assert.equal(readCustomCommand(dir), null, "no file, no custom agent");
    fs.writeFileSync(path.join(dir, "harness-custom.json"), JSON.stringify({ command: "agent", args: ["acp"] }));
    assert.match(readCustomCommand(dir).problem, /full path/);
    fs.writeFileSync(path.join(dir, "harness-custom.json"), JSON.stringify({ command: process.execPath, args: ["acp", 5] }));
    assert.match(readCustomCommand(dir).problem, /arguments/);
    fs.writeFileSync(path.join(dir, "harness-custom.json"), JSON.stringify({ label: "Mine", command: process.execPath, args: ["acp"] }));
    assert.deepEqual(readCustomCommand(dir), { label: "Mine", command: process.execPath, args: ["acp"], file: path.join(dir, "harness-custom.json") });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a custom command runs through the ACP driver with the file's program and arguments", async () => {
  const driver = fakeDriver(async () => ({ text: "custom ok" }));
  const service = createHarnessService({
    dataDir: os.tmpdir(),
    readCustomCommand: () => ({ label: "Mine", command: "/opt/agent", args: ["serve", "acp"] }),
    findExecutable: () => null,
    readVersion: async () => "",
    drivers: { claude: driver, codex: driver, opencode: driver, acp: driver },
  });
  assert.equal((await service.run({ harness: "custom", prompt: "x" })).text, "custom ok");
  assert.equal(driver.calls[0].executable, "/opt/agent");
  assert.deepEqual(driver.calls[0].agent.args, ["serve", "acp"]);
});

// --- the routes ---------------------------------------------------------------------

const serve = async (service) => {
  const app = express();
  installHarnessRoutes(app, { service, jsonParser: express.json(), largeJsonParser: express.json(), isLoopbackAddress: () => true, dataDir: os.tmpdir() });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
};

test("the routes refuse a request without the game's header, from another origin, or from another site", async () => {
  const service = { list: async () => [], run: async () => ({ text: "x" }) };
  const { server, base } = await serve(service);
  try {
    assert.equal((await fetch(`${base}/api/harness/providers`)).status, 403, "no header");
    assert.equal((await fetch(`${base}/api/harness/providers`, { headers: { [HARNESS_HEADER]: "1", Origin: "https://evil.example" } })).status, 403, "another origin");
    assert.equal((await fetch(`${base}/api/harness/providers`, { headers: { [HARNESS_HEADER]: "1", "Sec-Fetch-Site": "cross-site" } })).status, 403, "another site");
    assert.equal((await fetch(`${base}/api/harness/providers`, { headers: { [HARNESS_HEADER]: "1" } })).status, 200);
    assert.equal((await fetch(`${base}/api/harness/providers`, { headers: { [HARNESS_HEADER]: "1", Origin: base } })).status, 200, "its own origin");
  } finally {
    server.close();
  }
  const remote = { socket: { remoteAddress: "192.168.1.20" }, headers: { [HARNESS_HEADER]: "1", host: "192.168.1.5:3000" } };
  assert.match(harnessRequestRefusal(remote, { isLoopbackAddress: (address) => address === "127.0.0.1" }), /this computer/);
});

test("a turn streams its events as lines, and a request that names a program is answered as an unknown agent", async () => {
  const seen = [];
  const service = {
    run: async (request, { onEvent }) => {
      seen.push(request);
      if (!isKnownHarnessId(request.harness)) throw new HarnessError("notInstalled", "There is no such coding agent.");
      onEvent({ type: "session.started" });
      onEvent({ type: "content.delta", kind: "text", delta: "Hel" });
      onEvent({ type: "content.delta", kind: "text", delta: "lo" });
      return { text: "Hello" };
    },
  };
  const { server, base } = await serve(service);
  try {
    const post = (body) => fetch(`${base}/api/harness/turns`, { method: "POST", headers: { "Content-Type": "application/json", [HARNESS_HEADER]: "1" }, body: JSON.stringify(body) });
    const lines = (await (await post({ harness: "claude", prompt: "hi", command: "calc.exe" })).text()).trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(lines.map((line) => line.type), ["session.started", "content.delta", "content.delta", "turn.completed"]);
    assert.equal(lines.at(-1).text, "Hello");
    assert.deepEqual(Object.keys(seen[0]).sort(), ["effort", "harness", "model", "prompt", "system"], "only these reach the service");
    const refused = (await (await post({ harness: "C:\\Windows\\System32\\calc.exe", prompt: "hi" })).text()).trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(refused, [{ type: "turn.failed", error: { kind: "notInstalled", message: "There is no such coding agent." } }]);
  } finally {
    server.close();
  }
});

test("closing a turn's request (Cancel in the game) stops the turn", async () => {
  let aborted = false;
  const service = {
    run: (_request, { signal, onEvent }) => new Promise((resolve) => {
      onEvent({ type: "session.started" });
      signal.addEventListener("abort", () => { aborted = true; resolve({ text: "" }); });
    }),
  };
  const { server, base } = await serve(service);
  try {
    const controller = new AbortController();
    const response = await fetch(`${base}/api/harness/turns`, { method: "POST", headers: { "Content-Type": "application/json", [HARNESS_HEADER]: "1" }, body: JSON.stringify({ harness: "claude", prompt: "x" }), signal: controller.signal });
    const reader = response.body.getReader();
    await reader.read();
    controller.abort();
    assert.ok(await until(() => aborted), "the turn was told to stop");
  } finally {
    server.close();
  }
});

// --- starting programs on Windows, folders, sign-in ------------------------------------

test("a program is looked for by bare name only, PATH first, a native .exe before a launcher", () => {
  const present = new Set(["C:\\tools\\claude.cmd", "C:\\tools\\claude.exe", "C:\\other\\codex.cmd"]);
  const exists = (candidate) => present.has(candidate);
  const env = { PATH: "C:\\tools;C:\\other", PATHEXT: ".COM;.EXE;.BAT;.CMD" };
  assert.equal(findExecutable("claude", { env, platform: "win32", exists }), "C:\\tools\\claude.exe");
  assert.equal(findExecutable("codex", { env, platform: "win32", exists }), "C:\\other\\codex.cmd");
  assert.equal(findExecutable("..\\claude", { env, platform: "win32", exists }), null);
  assert.equal(findExecutable("C:\\tools\\claude", { env, platform: "win32", exists }), null);
});

test("an npm launcher is started as the program it runs; anything else through cmd with every argument escaped", () => {
  const prefix = ["@ECHO off", "GOTO start", ":find_dp0", "SET dp0=%~dp0", "EXIT /b", ":start", "SETLOCAL", "CALL :find_dp0"];
  const exeShim = [...prefix, "\"%dp0%\\node_modules\\@openai\\codex\\bin\\codex.exe\"   %*"].join("\r\n");
  const exists = () => true;
  assert.deepEqual(readNpmShim("C:\\npm\\codex.cmd", { read: () => exeShim, exists }), { exe: "C:\\npm\\node_modules\\@openai\\codex\\bin\\codex.exe" });
  const scriptShim = ["@ECHO off", "SETLOCAL", "\"%_prog%\"  \"%dp0%\\node_modules\\@google\\gemini-cli\\dist\\index.js\" %*"].join("\r\n");
  assert.deepEqual(readNpmShim("C:\\npm\\gemini.cmd", { read: () => scriptShim, exists }), { script: "C:\\npm\\node_modules\\@google\\gemini-cli\\dist\\index.js" });
  assert.deepEqual(spawnPlan("C:\\npm\\codex.cmd", ["app-server"], { platform: "win32", read: () => exeShim, exists }), { command: "C:\\npm\\node_modules\\@openai\\codex\\bin\\codex.exe", args: ["app-server"], shell: false });
  const other = spawnPlan("C:\\x\\agent.cmd", ["acp", "a&b"], { platform: "win32", read: () => "echo hi", exists });
  assert.equal(other.shell, true);
  assert.equal(other.command, `${escapeWindowsShellArg("C:\\x\\agent.cmd")} ${escapeWindowsShellArg("acp")} ${escapeWindowsShellArg("a&b")}`);
  assert.equal(escapeWindowsShellArg("a&b"), "^\"a^&b^\"");
  assert.deepEqual(spawnPlan("/usr/bin/claude", ["-p"], { platform: "linux" }), { command: "/usr/bin/claude", args: ["-p"], shell: false });
});

test("folders are made empty under the system's temporary folder, and only those are ever removed", () => {
  const dir = makeWorkdir();
  assert.deepEqual(fs.readdirSync(dir), []);
  removeWorkdir(dir);
  assert.equal(fs.existsSync(dir), false);
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "oh-keep-me-"));
  removeWorkdir(elsewhere);
  assert.equal(fs.existsSync(elsewhere), true, "a folder that is not one of ours is never removed");
  fs.rmSync(elsewhere, { recursive: true, force: true });
  const old = makeWorkdir();
  const past = new Date(Date.now() - 3 * 60 * 60 * 1000);
  fs.utimesSync(old, past, past);
  assert.ok(sweepWorkdirs() >= 1);
  assert.equal(fs.existsSync(old), false, "a crash's leftovers go at the next start");
});

test("the sign-in window runs the registry's own sign-in, with its path quoted", () => {
  assert.equal(windowsSignInScript("C:\\Users\\A B\\claude.exe", ["auth", "login"]), "@echo off\r\n\"C:\\Users\\A B\\claude.exe\" \"auth\" \"login\"\r\necho.\r\npause\r\n");
  assert.equal(windowsSignInScript("C:\\100%\\x.exe", []).includes("100%%"), true, "a % is not expanded");
});
