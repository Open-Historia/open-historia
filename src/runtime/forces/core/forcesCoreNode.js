/*! Open Historia — forces: the engine's core in Rust, read from its file in bare node © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The module as a build of this repository leaves it (scripts/forces-core/build.mjs), for what runs in bare node:
// the tests, the arena, training. (A page or a worker is handed the module by its build: forcesCore.js.)

import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { instantiateForcesCore } from "./forcesCore.js";

export const FORCES_CORE_FILE = fileURLToPath(new URL("../../../../crates/forces-core/pkg/forces_core.wasm", import.meta.url));

// The core, or null where the module has not been built.
export const loadForcesCoreFromFile = async (file = FORCES_CORE_FILE) => (fs.existsSync(file) ? instantiateForcesCore(fs.readFileSync(file)) : null);
