/*! Open Historia — times the forces engine's ground: the core in WebAssembly, and a JavaScript reference where given © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A recording's claims and evenings (record.mjs) made again and timed: the core in WebAssembly, a call a claim and all
// in one call; and, where `--reference <folder>` names a checkout of the engine from before its ground moved into the
// core (fix-all 9d84e09b9: its src/runtime/forces/ground.js is the JavaScript ground), the same through that. The core
// as native code is timed by `crates/target/release/fc-replay bench <recording>`.
//
//   node scripts/forces-core/bench.mjs <recording> [--reference <folder>] [--repeats 3]
//
// CPU milliseconds, the best of the repeats; per claim in microseconds.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { eachOp, readRecording, atlasOfWorld } from "../../src/runtime/forces/core/recording.js";
import { loadForcesCoreFromFile } from "../../src/runtime/forces/core/forcesCoreNode.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (name, fallback = null) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 && at + 1 < process.argv.length ? process.argv[at + 1] : fallback;
};
const file = process.argv[2];
if (!file || file.startsWith("--")) {
  console.error("node scripts/forces-core/bench.mjs <recording> [--reference <folder>] [--repeats 3]");
  process.exit(2);
}
const repeats = Math.max(1, Number(arg("repeats", "3")));
const reference = arg("reference");
const recording = readRecording(fs.readFileSync(file));
const core = await loadForcesCoreFromFile();
const cpu = () => {
  const used = process.cpuUsage();
  return (used.user + used.system) / 1000;
};
const best = (run) => {
  let least = Infinity;
  for (let at = 0; at < repeats; at += 1) {
    const from = cpu();
    run();
    least = Math.min(least, cpu() - from);
  }
  return least;
};
let claims = 0;
eachOp(recording.ops, (op) => {
  if (op.claim) claims += 1;
});
const out = { file: path.basename(file), claims };
if (reference) {
  const load = (rel) => import(pathToFileURL(path.join(path.resolve(reference), rel)).href);
  const { buildAtlas } = await load("src/runtime/forces/atlas.js");
  const { createGround } = await load("src/runtime/forces/ground.js");
  const atlas = atlasOfWorld(recording.world, buildAtlas);
  out.jsMs = best(() => {
    const ground = createGround(atlas, { holder: (region) => (recording.base[region] ? `o${recording.base[region]}` : "") }, {});
    const mays = recording.takes.map((may) => (name) => may[Number(String(name).slice(1))] === 1);
    eachOp(recording.ops, (op) => (op.tick ? ground.tick() : ground.claim(op.owner ? `o${op.owner}` : "", op.from, op.to, op.breadth, op.regions, op.takes >= 0 ? mays[op.takes] : null)));
  });
}
const world = core.world(recording.world);
out.wasmMs = best(() => {
  const ground = world.ground(recording.base);
  const lists = recording.takes.map((may) => ground.takes(may));
  eachOp(recording.ops, (op) => (op.tick ? ground.tick() : ground.claim(op.owner, op.from, op.to, op.breadth, op.regions, op.takes >= 0 ? lists[op.takes] : -1)));
  ground.free();
});
out.wasmOnceMs = best(() => {
  const ground = world.ground(recording.base);
  for (const may of recording.takes) ground.takes(may);
  ground.runOps(recording.ops);
  ground.free();
});
out.perClaimUs = Object.fromEntries(Object.entries(out).filter(([key]) => key.endsWith("Ms")).map(([key, ms]) => [key.slice(0, -2), Number(((ms * 1000) / claims).toFixed(1))]));
console.log(JSON.stringify(out));
void root;
process.exit(0);
