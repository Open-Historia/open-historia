/*! Open Historia — coding agents as the game's providers: the service © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What the local server's routes call (docs/adr/0009-coding-agents-answer-as-providers.md):
//
//   list({ refresh })   every harness in the registry: installed or not, its
//                       version, signed in or not, its models and efforts
//                       (T3 Code's provider snapshot and model catalog)
//   refresh(id)         the same for one, asked again now
//   run(request)        one game call as one turn: the driver's canonical
//                       events go to `onEvent`, the answer's text comes back
//   signIn(id)          the agent's own sign-in, in a terminal or a browser
//   shutdown()          every process ended
//
// Nothing a request carries becomes a program or an argument: a request
// names a harness by id (the registry's, or "custom" for the one in the
// data folder's file), and a model and an effort that must look like one.
import { execFile } from "node:child_process";
import { CUSTOM_HARNESS_ID, HARNESSES, harnessById, isKnownHarnessId, validEffort, validModel } from "./registry.js";
import { HarnessError } from "./errors.js";
import { findExecutable as defaultFind, spawnPlan } from "./spawnCommand.js";
import { readCustomCommand as defaultReadCustom } from "./customCommand.js";
import { openSignInTerminal as defaultOpenTerminal } from "./terminal.js";
import { sweepWorkdirs } from "./workdir.js";
import { createClaudeDriver } from "./drivers/claude.js";
import { createCodexDriver } from "./drivers/codex.js";
import { createOpencodeDriver } from "./drivers/opencode.js";
import { createAcpDriver } from "./drivers/acp.js";

const PROBE_TTL_MS = 5 * 60 * 1000;
const PROBE_TIMEOUT_MS = 60 * 1000;
const VERSION_TIMEOUT_MS = 10 * 1000;
// A turn that has not ended in this long is ended: no game call waits longer.
const TURN_TIMEOUT_MS = 30 * 60 * 1000;

const withTimeout = (promise, ms, message) => {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new HarnessError("timeout", message)), ms);
      timer.unref?.();
    }),
  ]).finally(() => clearTimeout(timer));
};

const defaultReadVersion = (executable, args) => new Promise((resolve) => {
  if (!args.length) {
    resolve("");
    return;
  }
  const plan = spawnPlan(executable, args);
  execFile(plan.command, plan.args, { shell: plan.shell, timeout: VERSION_TIMEOUT_MS, windowsHide: true, maxBuffer: 1024 * 1024 }, (error, stdout) => {
    if (error) {
      resolve("");
      return;
    }
    resolve(/\bv?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)\b/.exec(String(stdout))?.[1] ?? "");
  });
});

export const createHarnessService = ({
  dataDir,
  env = process.env,
  clientVersion = "1",
  findExecutable = (name) => defaultFind(name, { env }),
  readCustomCommand = () => defaultReadCustom(dataDir),
  readVersion = defaultReadVersion,
  openSignInTerminal = defaultOpenTerminal,
  drivers = null,
  now = Date.now,
  turnTimeoutMs = TURN_TIMEOUT_MS,
} = {}) => {
  const driverSet = drivers ?? {
    claude: createClaudeDriver({ env }),
    codex: createCodexDriver({ env, clientVersion }),
    opencode: createOpencodeDriver({ env }),
    acp: createAcpDriver({ env, clientVersion }),
  };
  const snapshots = new Map();
  const probing = new Map();

  // Workdirs a crash left behind.
  try { sweepWorkdirs(); } catch { /* not this start's concern */ }

  // What to start for a harness id, or why nothing can be.
  const resolve = (id) => {
    if (id === CUSTOM_HARNESS_ID) {
      const custom = readCustomCommand();
      if (!custom) return { harness: null, problem: "notConfigured" };
      if (custom.problem) return { harness: null, problem: custom.problem };
      return {
        harness: { id: CUSTOM_HARNESS_ID, label: custom.label, driver: "acp", args: custom.args, signIn: "acp", versionArgs: [] },
        executable: custom.command,
      };
    }
    const harness = harnessById(id);
    if (!harness) return { harness: null, problem: "unknown" };
    for (const command of harness.commands) {
      const executable = findExecutable(command);
      if (executable) return { harness, executable };
    }
    return { harness, executable: null };
  };

  const describe = (id, resolved, probe = null, error = null) => ({
    id,
    label: resolved.harness?.label ?? (id === CUSTOM_HARNESS_ID ? "Custom command" : id),
    driver: resolved.harness?.driver ?? "acp",
    installed: Boolean(resolved.executable),
    executable: resolved.executable ?? "",
    signIn: resolved.harness?.signIn === "acp" ? "agent" : resolved.harness?.signIn ? "terminal" : "",
    site: resolved.harness?.site ?? "",
    ...(resolved.problem && resolved.problem !== "unknown" ? { problem: resolved.problem } : {}),
    version: String(probe?.version ?? ""),
    auth: error ? "error" : String(probe?.auth ?? (resolved.executable ? "unknown" : "notInstalled")),
    account: String(probe?.account ?? ""),
    models: Array.isArray(probe?.models) ? probe.models : [],
    ...(error ? { error: { kind: error.kind ?? "failed", message: String(error.message || error) } } : {}),
    ...(probe?.detail ? { detail: String(probe.detail) } : {}),
    checkedAt: now(),
  });

  const probeOne = (id) => {
    if (probing.has(id)) return probing.get(id);
    const work = (async () => {
      const resolved = resolve(id);
      if (!resolved.harness || !resolved.executable) {
        const snapshot = describe(id, resolved);
        snapshots.set(id, snapshot);
        return snapshot;
      }
      const driver = driverSet[resolved.harness.driver];
      try {
        const [probe, version] = await Promise.all([
          withTimeout(driver.probe({ executable: resolved.executable, agent: resolved.harness }), PROBE_TIMEOUT_MS, `${resolved.harness.label} did not answer its status check in time.`),
          readVersion(resolved.executable, resolved.harness.versionArgs ?? []),
        ]);
        const snapshot = describe(id, resolved, { ...probe, version: probe.version || version });
        snapshots.set(id, snapshot);
        return snapshot;
      } catch (error) {
        const version = await readVersion(resolved.executable, resolved.harness.versionArgs ?? []).catch(() => "");
        const snapshot = describe(id, resolved, { version }, error);
        snapshots.set(id, snapshot);
        return snapshot;
      }
    })().finally(() => probing.delete(id));
    probing.set(id, work);
    return work;
  };

  const fresh = (id) => {
    const known = snapshots.get(id);
    return known && now() - known.checkedAt < PROBE_TTL_MS ? known : null;
  };

  return {
    // Installed harnesses are probed (at most every few minutes); the rest
    // are only looked for.
    async list({ refresh = false } = {}) {
      const ids = [...HARNESSES.map((harness) => harness.id), CUSTOM_HARNESS_ID];
      return Promise.all(ids.map(async (id) => {
        if (!refresh && fresh(id)) return fresh(id);
        const resolved = resolve(id);
        if (!resolved.executable) {
          const snapshot = describe(id, resolved);
          snapshots.set(id, snapshot);
          return snapshot;
        }
        return probeOne(id);
      }));
    },

    async refresh(id) {
      if (!isKnownHarnessId(id)) throw new HarnessError("notInstalled", "There is no such coding agent.");
      snapshots.delete(id);
      return probeOne(id);
    },

    async signIn(id) {
      if (!isKnownHarnessId(id)) throw new HarnessError("notInstalled", "There is no such coding agent.");
      const resolved = resolve(id);
      if (!resolved.executable) throw new HarnessError("notInstalled", `${resolved.harness?.label ?? "This agent"} is not installed on this computer.`);
      snapshots.delete(id);
      const how = resolved.harness.signIn;
      if (how === "acp") {
        const started = await driverSet.acp.signIn({ executable: resolved.executable, agent: resolved.harness }).catch(() => ({ started: false }));
        if (started.started) return { how: "agent", method: started.method ?? "" };
        return { how: "terminal", ...openSignInTerminal(resolved.executable, []) };
      }
      return { how: "terminal", ...openSignInTerminal(resolved.executable, how?.args ?? []) };
    },

    // One game call. `request` comes from the page: only its id, model,
    // effort and the two texts are read.
    async run(request, { signal, onEvent = () => {} } = {}) {
      const id = String(request?.harness ?? "");
      const model = String(request?.model ?? "").trim();
      const effort = String(request?.effort ?? "").trim();
      if (!isKnownHarnessId(id)) throw new HarnessError("notInstalled", "There is no such coding agent.");
      if (!validModel(model)) throw new HarnessError("failed", "That model name has characters no model name has.");
      if (!validEffort(effort)) throw new HarnessError("failed", "That effort level is not one a coding agent names.");
      const resolved = resolve(id);
      if (!resolved.harness) {
        throw new HarnessError("notInstalled", resolved.problem === "notConfigured"
          ? "No custom command is set. Name one in harness-custom.json in the game's data folder."
          : String(resolved.problem));
      }
      if (!resolved.executable) throw new HarnessError("notInstalled", `${resolved.harness.label} is not installed on this computer.`);
      const driver = driverSet[resolved.harness.driver];
      const controller = new AbortController();
      const stop = () => controller.abort();
      if (signal?.aborted) stop();
      else signal?.addEventListener("abort", stop, { once: true });
      try {
        return await withTimeout(driver.run({
          executable: resolved.executable,
          agent: resolved.harness,
          model,
          effort,
          system: String(request?.system ?? ""),
          prompt: String(request?.prompt ?? ""),
          signal: controller.signal,
          onEvent,
        }), turnTimeoutMs, `${resolved.harness.label} did not finish its answer in ${Math.max(1, Math.round(turnTimeoutMs / 60000))} minutes.`);
      } catch (error) {
        if (error?.kind === "timeout") stop();
        if (error?.kind === "signedOut" || error?.kind === "notInstalled") snapshots.delete(id);
        throw error;
      } finally {
        signal?.removeEventListener("abort", stop);
      }
    },

    shutdown() {
      for (const driver of Object.values(driverSet)) {
        try { driver.shutdown(); } catch { /* ending anyway */ }
      }
    },
  };
};
