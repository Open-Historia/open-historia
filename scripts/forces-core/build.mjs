/*! Open Historia — builds the forces engine's core in Rust © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The forces engine's core (crates/forces-core, docs/forces-rust-core.md) built both ways:
//
//   WebAssembly   src/runtime/forces/core/wasm/forces_core.wasm, what the engine loads (forcesCoreReady.js), where
//                 it is committed with BUILD.json (its size, sha256 and the toolchain that made it), as the flag
//                 creator's is: every build of the game ships it, and none needs Rust
//   native        crates/target/release/fc-replay, which makes a recorded run again and times it
//
//   node scripts/forces-core/build.mjs            both
//   node scripts/forces-core/build.mjs --wasm     the module only
//
// Needs the Rust toolchain crates/rust-toolchain.toml names, with its wasm32-unknown-unknown target (rustup
// installs both from that file). Nothing else: the crate has no dependencies and the module needs no glue.

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { forcesCoreSourcesHash } from "./sources.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const crates = path.join(root, "crates");
const wasmOnly = process.argv.includes("--wasm");
// (rustup's own folder, where a shell was not told of it.)
const env = { ...process.env, PATH: `${path.join(os.homedir(), ".cargo", "bin")}${path.delimiter}${process.env.PATH ?? ""}` };
const cargo = (...args) => {
  const made = spawnSync("cargo", args, { cwd: crates, env, stdio: "inherit" });
  if (made.error) throw new Error(`cargo could not be run (${made.error.message}). Install Rust from https://rustup.rs.`);
  if (made.status !== 0) process.exit(made.status ?? 1);
};

cargo("build", "--release", "--lib", "-p", "forces-core", "--target", "wasm32-unknown-unknown");
const built = path.join(crates, "target", "wasm32-unknown-unknown", "release", "forces_core.wasm");
const shipped = path.join(root, "src", "runtime", "forces", "core", "wasm");
fs.mkdirSync(shipped, { recursive: true });
const bytes = fs.readFileSync(built);
fs.writeFileSync(path.join(shipped, "forces_core.wasm"), bytes);
const rustc = execFileSync("rustc", ["--version"], { cwd: crates, env, encoding: "utf8" }).trim();
const manifest = {
  about: "Built by scripts/forces-core/build.mjs from crates/forces-core; do not edit. docs/forces-rust-core.md",
  rustc,
  files: { "forces_core.wasm": { bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") } },
  // (What it was built from, as one number: forcesCoreBuild.test.js makes it again and fails where it differs.)
  sources: forcesCoreSourcesHash(root),
};
fs.writeFileSync(path.join(shipped, "BUILD.json"), `${JSON.stringify(manifest, null, 2)}
`);
console.log(`forces_core.wasm ${(bytes.length / 1024).toFixed(0)} KB -> ${path.relative(root, path.join(shipped, "forces_core.wasm"))}`);
if (!wasmOnly) cargo("build", "--release", "-p", "forces-core");
