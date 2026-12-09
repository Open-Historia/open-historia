/*! Open Historia — forces: the engine's core in Rust, read from its file in bare node © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The module as this repository ships it (wasm/, built by scripts/forces-core/build.mjs), read in bare node: the
// tests and the benchmarks. (The engine itself is handed it by forcesCoreReady.js, wherever it runs.)

import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { instantiateForcesCore } from "./forcesCore.js";

export const FORCES_CORE_FILE = fileURLToPath(new URL("./wasm/forces_core.wasm", import.meta.url));

// The core, or null where the module has not been built.
export const loadForcesCoreFromFile = async (file = FORCES_CORE_FILE) => (fs.existsSync(file) ? instantiateForcesCore(fs.readFileSync(file)) : null);
