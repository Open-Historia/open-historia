/*! Open Historia — forces: the committed core module is the one its sources make © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The engine's core ships as a committed WebAssembly module (wasm/, scripts/forces-core/build.mjs). A change to the
// crate's sources without the module built again would ship the old engine: this fails then. Needs no Rust.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { forcesCoreSourcesHash } from "../../../../scripts/forces-core/sources.mjs";
import { FORCES_CORE_VERSION, instantiateForcesCoreSync } from "./forcesCore.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../..");
const build = JSON.parse(fs.readFileSync(path.join(here, "wasm", "BUILD.json"), "utf8"));
const bytes = fs.readFileSync(path.join(here, "wasm", "forces_core.wasm"));

test("the committed core module is built from the crate's sources as they are (node scripts/forces-core/build.mjs where not)", () => {
  assert.equal(build.sources, forcesCoreSourcesHash(root), "crates/forces-core changed since the module was built: run node scripts/forces-core/build.mjs and commit src/runtime/forces/core/wasm");
});

test("the committed core module is the one BUILD.json describes, and speaks the door's version", () => {
  const made = build.files["forces_core.wasm"];
  assert.equal(bytes.length, made.bytes);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), made.sha256);
  assert.equal(instantiateForcesCoreSync(bytes).exports.fc_version(), FORCES_CORE_VERSION);
});
