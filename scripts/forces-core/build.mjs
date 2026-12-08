/*! Open Historia — builds the forces engine's core in Rust © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The forces engine's core (crates/forces-core, docs/forces-rust-core.md) built both ways:
//
//   WebAssembly   crates/forces-core/pkg/forces_core.wasm, what src/runtime/forces/core loads
//   native        crates/target/release/fc-replay, which makes a recorded run again and times it
//
//   node scripts/forces-core/build.mjs            both
//   node scripts/forces-core/build.mjs --wasm     the module only
//
// Needs the Rust toolchain crates/rust-toolchain.toml names, with its wasm32-unknown-unknown target (rustup
// installs both from that file). Nothing else: the crate has no dependencies and the module needs no glue.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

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
const pkg = path.join(crates, "forces-core", "pkg");
fs.mkdirSync(pkg, { recursive: true });
fs.copyFileSync(built, path.join(pkg, "forces_core.wasm"));
console.log(`forces_core.wasm ${(fs.statSync(built).size / 1024).toFixed(0)} KB -> ${path.relative(root, path.join(pkg, "forces_core.wasm"))}`);
if (!wasmOnly) cargo("build", "--release", "-p", "forces-core");
