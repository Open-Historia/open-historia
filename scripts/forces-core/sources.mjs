/*! Open Historia — what the forces engine's core module is built from, as one number © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The WebAssembly module ships committed (src/runtime/forces/core/wasm, scripts/forces-core/build.mjs): a build of the
// game needs no Rust. So that a change to the crate cannot ship without its module, the build writes into BUILD.json
// a hash of everything the module is made from, and a test (forcesCoreBuild.test.js) makes the hash again from the
// sources as they are and fails where they differ. Needs no Rust toolchain.
//
// What it is made from: crates/forces-core (its Cargo.toml and every file under src/), the workspace's Cargo.toml and
// Cargo.lock, and the toolchain's channel (crates/rust-toolchain.toml). Line ends are taken as LF, whatever a checkout
// made of them; files in the order of their paths.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const filesUnder = (folder) => {
  const out = [];
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const at = path.join(folder, entry.name);
    if (entry.isDirectory()) out.push(...filesUnder(at));
    else out.push(at);
  }
  return out;
};

export const forcesCoreSources = (root) => {
  const crates = path.join(root, "crates");
  const files = [path.join(crates, "Cargo.toml"), path.join(crates, "Cargo.lock"), path.join(crates, "forces-core", "Cargo.toml"), ...filesUnder(path.join(crates, "forces-core", "src"))];
  return files.map((file) => path.relative(root, file).split(path.sep).join("/")).sort();
};

export const forcesCoreSourcesHash = (root) => {
  const hash = createHash("sha256");
  for (const file of forcesCoreSources(root)) {
    hash.update(`${file}\n`);
    hash.update(fs.readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n"));
    hash.update("\n");
  }
  const toolchain = fs.readFileSync(path.join(root, "crates", "rust-toolchain.toml"), "utf8").replace(/\r\n/g, "\n");
  const channel = toolchain.split("\n").find((line) => /^\s*channel\s*=/.test(line)) ?? "";
  hash.update(`toolchain ${channel.trim()}\n`);
  return hash.digest("hex");
};
