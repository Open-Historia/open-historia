/*! Open Historia — forces: the engine's core, loaded once wherever the engine runs © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The forces engine's ground is fought in its core in Rust (crates/forces-core, docs/forces-rust-core.md), the
// WebAssembly module this folder ships (wasm/forces_core.wasm, built by scripts/forces-core/build.mjs). Every place
// the engine runs has it loaded before a war is fought:
//
//   readyForcesCore()   the core, loaded the first time (a page or a worker fetches the module; node reads it):
//                       what an entry point awaits before it fights (forcesTurnWorkerCore.js answerTurn, the turn,
//                       the arena)
//   forcesCore()        the core, now: in node read at once where it is not yet; elsewhere it must have been made
//                       ready. There is no other engine to fall back on (the owner, 2026-12-08): where the module
//                       cannot be loaded, the war fails as any engine failure does, saying so.
//
// Pure of any one place it runs: it reads no file but in node, and then through node's own modules as node gives
// them (process.getBuiltinModule), so the page's build carries no node module.

import { instantiateForcesCore, instantiateForcesCoreSync } from "./forcesCore.js";

const MODULE_URL = new URL("./wasm/forces_core.wasm", import.meta.url);
let core = null;
let loading = null;

const inNode = () => typeof globalThis.process?.getBuiltinModule === "function" && Boolean(globalThis.process?.versions?.node) && MODULE_URL.protocol === "file:";
const readInNode = () => {
  const fs = globalThis.process.getBuiltinModule("node:fs");
  const { fileURLToPath } = globalThis.process.getBuiltinModule("node:url");
  return instantiateForcesCoreSync(fs.readFileSync(fileURLToPath(MODULE_URL)));
};

export const readyForcesCore = async () => {
  if (core) return core;
  if (inNode()) {
    core = readInNode();
    return core;
  }
  loading ??= (async () => {
    const response = await fetch(MODULE_URL);
    if (!response.ok) throw new Error(`The forces engine's core could not be loaded (${response.status}).`);
    core = await instantiateForcesCore(await response.arrayBuffer());
    return core;
  })();
  try {
    return await loading;
  } catch (error) {
    loading = null;
    throw error;
  }
};

export const forcesCore = () => {
  if (core) return core;
  if (inNode()) {
    core = readInNode();
    return core;
  }
  throw new Error("The forces engine's core is not loaded: readyForcesCore() is awaited before a war is fought.");
};

// A core given (a test's, or one a host loaded its own way).
export const setForcesCore = (made) => {
  core = made;
};
