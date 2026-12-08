/*! Open Historia — times the forces engine's core against its JavaScript on a recorded run © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Each of the kernel's sums, and the recorded run itself, timed three ways on the same numbers in the same order:
// the JavaScript (the reference), the core as WebAssembly in this same node (a call at a time, and many in one call:
// a call across into the module costs more than most of these sums), and the core as native code (fc-replay bench).
// Every way's total is printed beside its time: they must be the same number, or the sums were not the same.
//
//   node scripts/forces-core/build.mjs                     (the module and fc-replay)
//   node scripts/forces-core/bench.mjs <recording> [--markdown]
//
// (Run it at a low priority on a quiet machine: what else runs is in the numbers.)

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildAtlas } from "../../src/runtime/forces/atlas.js";
import { createGround } from "../../src/runtime/forces/ground.js";
import { arcTan2, bearingOf, homeLng, kmBetween, offsetBy } from "../../src/runtime/forces/globe.js";
import { toX, toY } from "../../src/runtime/forces/tree/project.js";
import { codeAt, codeOf, flood, forEachLeafIn, nodeHolding, SEA } from "../../src/runtime/forces/tree/bintree.js";
import { loadForcesCoreFromFile } from "../../src/runtime/forces/core/forcesCoreNode.js";
import { atlasOfWorld, eachOp, readRecording, treeHash } from "../../src/runtime/forces/core/recording.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const file = process.argv[2];
if (!file) {
  console.error("node scripts/forces-core/bench.mjs <recording> [--markdown]");
  process.exit(2);
}
const core = await loadForcesCoreFromFile();
if (!core) {
  console.error("The forces core is not built: node scripts/forces-core/build.mjs");
  process.exit(2);
}
const recording = readRecording(fs.readFileSync(file));
const { points } = recording;
const count = points.length / 2;
const pairs = Math.max(0, count - 1);

// A sum timed as fc-replay times it: made again and again for a third of a second at least, the quickest kept.
const timed = (calls, sum) => {
  let best = Infinity;
  let total = 0;
  const began = performance.now();
  for (let made = 0; made < 3 || (performance.now() - began < 350 && made < 200); made += 1) {
    const from = performance.now();
    total = sum();
    best = Math.min(best, performance.now() - from);
  }
  return { ns: (best * 1e6) / Math.max(1, calls), total };
};
const rows = new Map();
const note = (name, way, calls, made) => {
  const row = rows.get(name) ?? rows.set(name, { name, calls }).get(name);
  row[way] = made;
};

// ---- the map, and the run made ------------------------------------------------------------------------------------
let from = performance.now();
const atlas = atlasOfWorld(recording.world, buildAtlas);
const atlasMs = performance.now() - from;
from = performance.now();
const world = core.world(recording.world);
const worldMs = performance.now() - from;

let claims = 0;
eachOp(recording.ops, (op) => {
  if (op.claim) claims += 1;
});
// (The run alone: a ground is first made of the map, as fc-replay makes it before its clock starts.)
const holders = { holder: (region) => (recording.base[region] ? `o${recording.base[region]}` : "") };
createGround(atlas, holders, {});
const mays = recording.takes.map((may) => (name) => may[Number(String(name).slice(1))] === 1);
// (Each way first warmed on the run's first day, on a ground thrown away: what is timed is code the engines have
// compiled at their best, as a game's is after its first days.)
const firstDay = (() => {
  const { ops } = recording;
  let at = 0;
  // (A claim is its mark, eight numbers, its regions, how many further corners and they: recording.js writeClaim.)
  while (at < ops.length && ops[at] === 1) at += 10 + ops[at + 8] + ops[at + 9 + ops[at + 8]];
  return ops.subarray(0, Math.min(ops.length, at + 1));
})();
{
  const warm = createGround(atlas, holders, {});
  eachOp(firstDay, (op) => (op.tick ? warm.tick() : warm.claim(op.owner ? `o${op.owner}` : "", op.from, op.to, op.breadth, op.regions, op.more, op.takes >= 0 ? mays[op.takes] : null)));
  const warmCore = world.ground(recording.base);
  for (const may of recording.takes) warmCore.takes(may);
  warmCore.runOps(firstDay);
  warmCore.free();
}
const ground = createGround(atlas, holders, {});
from = performance.now();
eachOp(recording.ops, (op) => {
  if (op.tick) ground.tick();
  else ground.claim(op.owner ? `o${op.owner}` : "", op.from, op.to, op.breadth, op.regions, op.more, op.takes >= 0 ? mays[op.takes] : null);
});
note("replay", "js", claims, { ns: ((performance.now() - from) * 1e6) / claims, total: 0 });
const one = world.ground(recording.base);
const lists = recording.takes.map((may) => one.takes(may));
from = performance.now();
eachOp(recording.ops, (op) => {
  if (op.tick) one.tick();
  else one.claim(op.owner, op.from, op.to, op.breadth, op.regions, op.more, op.takes >= 0 ? lists[op.takes] : -1);
});
note("replay", "wasm", claims, { ns: ((performance.now() - from) * 1e6) / claims, total: 0 });
const whole = world.ground(recording.base);
for (const may of recording.takes) whole.takes(may);
from = performance.now();
whole.runOps(recording.ops);
note("replay", "batch", claims, { ns: ((performance.now() - from) * 1e6) / claims, total: 0 });
// (Each run's total: its tree's two numbers as one, fc-replay's way.)
const both = ([a, b]) => a * 4294967296 + b;
rows.get("replay").js.total = both(treeHash(ground.tree()));
rows.get("replay").wasm.total = both(one.tree.hash());
rows.get("replay").batch.total = both(whole.tree.hash());
one.free();

// ---- the globe's sums ---------------------------------------------------------------------------------------------
const quads = new Float64Array(pairs * 4);
const deltas = new Float64Array(pairs * 2);
for (let at = 0; at < pairs; at += 1) {
  quads.set(points.subarray(at * 2, at * 2 + 4), at * 4);
  deltas[at * 2] = points[at * 2 + 3] - points[at * 2 + 1];
  deltas[at * 2 + 1] = points[at * 2 + 2] - points[at * 2];
}
const steps = new Float64Array(count * 4);
for (let at = 0; at < count; at += 1) steps.set([points[at * 2], points[at * 2 + 1], 3.7, -2.1], at * 4);
const sumOf = (values) => {
  let total = 0;
  for (const value of values) total += value;
  return total;
};
const each = (calls, ask) => () => {
  let total = 0;
  for (let at = 0; at < calls; at += 1) total += ask(at);
  return total;
};
const P = (at, k) => points[at * 2 + k];

note("kmBetween", "js", pairs, timed(pairs, each(pairs, (at) => kmBetween(P(at, 0), P(at, 1), P(at, 2), P(at, 3)))));
note("kmBetween", "wasm", pairs, timed(pairs, each(pairs, (at) => core.kmBetween(P(at, 0), P(at, 1), P(at, 2), P(at, 3)))));
note("kmBetween", "batch", pairs, timed(pairs, () => sumOf(core.kmBetweenBatch(quads))));
note("arcTan2", "js", pairs, timed(pairs, each(pairs, (at) => arcTan2(deltas[at * 2], deltas[at * 2 + 1]))));
note("arcTan2", "wasm", pairs, timed(pairs, each(pairs, (at) => core.arcTan2(deltas[at * 2], deltas[at * 2 + 1]))));
note("arcTan2", "batch", pairs, timed(pairs, () => sumOf(core.arcTan2Batch(deltas))));
note("bearingOf", "js", pairs, timed(pairs, each(pairs, (at) => bearingOf(P(at, 0), P(at, 1), P(at, 2), P(at, 3)))));
note("bearingOf", "wasm", pairs, timed(pairs, each(pairs, (at) => core.bearingOf(P(at, 0), P(at, 1), P(at, 2), P(at, 3)))));
note("bearingOf", "batch", pairs, timed(pairs, () => sumOf(core.bearingOfBatch(quads))));
note("offsetBy", "js", count, timed(count, each(count, (at) => {
  const made = offsetBy(P(at, 0), P(at, 1), 3.7, -2.1);
  return made[0] + made[1];
})));
note("offsetBy", "wasm", count, timed(count, each(count, (at) => {
  const made = core.offsetBy(P(at, 0), P(at, 1), 3.7, -2.1);
  return made[0] + made[1];
})));
note("offsetBy", "batch", count, timed(count, () => {
  const made = core.offsetByBatch(steps);
  let total = 0;
  for (let at = 0; at < count; at += 1) total += made[at * 2] + made[at * 2 + 1];
  return total;
}));
note("codeOfPlace", "js", count, timed(count, each(count, (at) => codeAt(toX(homeLng(P(at, 0))), toY(P(at, 1))))));
note("codeOfPlace", "wasm", count, timed(count, each(count, (at) => core.codeAt(core.toX(homeLng(P(at, 0))), core.toY(P(at, 1))))));
note("codeOfPlace", "batch", count, timed(count, () => sumOf(core.codeOfPlaceBatch(points))));

// ---- the map ------------------------------------------------------------------------------------------------------
note("regionAt", "js", count, timed(count, each(count, (at) => atlas.regionAt(P(at, 0), P(at, 1)))));
note("regionAt", "wasm", count, timed(count, each(count, (at) => world.regionAt(P(at, 0), P(at, 1)))));
note("regionAt", "batch", count, timed(count, () => sumOf(world.regionAtBatch(points))));
const asked = new Float64Array(count * 3);
for (let at = 0; at < count; at += 1) asked.set([P(at, 0), P(at, 1), 60], at * 3);
note("regionsNear", "js", count, timed(count, each(count, (at) => atlas.regionsNear(P(at, 0), P(at, 1), 60).length)));
note("regionsNear", "wasm", count, timed(count, each(count, (at) => world.regionsNear(P(at, 0), P(at, 1), 60).length)));
note("regionsNear", "batch", count, timed(count, () => world.regionsNearBatch(asked).regions.length));

// ---- the ground ---------------------------------------------------------------------------------------------------
const t = ground.tree();
const holderNumber = (name) => (name ? Number(String(name).slice(1)) : 0);
note("leafAt", "js", count, timed(count, each(count, (at) => ground.leafAt(P(at, 0), P(at, 1)))));
note("leafAt", "wasm", count, timed(count, each(count, (at) => whole.leafAt(P(at, 0), P(at, 1)))));
note("leafAt", "batch", count, timed(count, () => sumOf(whole.leafAtBatch(points))));
note("holderAt", "js", count, timed(count, each(count, (at) => holderNumber(ground.holderAt(P(at, 0), P(at, 1))))));
note("holderAt", "wasm", count, timed(count, each(count, (at) => whole.holderAt(P(at, 0), P(at, 1)))));
note("holderAt", "batch", count, timed(count, () => sumOf(whole.holderAtBatch(points))));
const X = (at) => toX(homeLng(P(at, 0)));
const Y = (at) => toY(P(at, 1));
note("nodeHolding", "js", count, timed(count, each(count, (at) => nodeHolding(t, X(at) - 20000, Y(at) - 20000, X(at) + 20000, Y(at) + 20000))));
note("nodeHolding", "wasm", count, timed(count, each(count, (at) => whole.tree.nodeHolding(X(at) - 20000, Y(at) - 20000, X(at) + 20000, Y(at) + 20000))));
const boxes = Math.ceil(count / 16);
note("leavesIn", "js", boxes, timed(boxes, () => {
  let total = 0;
  for (let at = 0; at < count; at += 16) forEachLeafIn(t, X(at) - 200000, Y(at) - 200000, X(at) + 200000, Y(at) + 200000, () => (total += 1));
  return total;
}));
note("leavesIn", "wasm", boxes, timed(boxes, () => {
  let total = 0;
  for (let at = 0; at < count; at += 16) total += whole.tree.leavesIn(X(at) - 200000, Y(at) - 200000, X(at) + 200000, Y(at) + 200000).length;
  return total;
}));
const floods = Math.ceil(count / 64);
note("flood", "js", floods, timed(floods, () => {
  let total = 0;
  for (let at = 0; at < count; at += 64) {
    const n = ground.leafAt(P(at, 0), P(at, 1));
    if (n < 0 || t.reg[n] === SEA) continue;
    const [region, hold] = [t.reg[n], t.hold[n]];
    total += flood(t, [n], (k) => t.reg[k] === region && t.hold[k] === hold).length;
  }
  return total;
}));
const reg = () => whole.tree.field("reg");
const hold = () => whole.tree.field("hold");
note("flood", "wasm", floods, timed(floods, () => {
  let total = 0;
  for (let at = 0; at < count; at += 64) {
    const n = whole.leafAt(P(at, 0), P(at, 1));
    if (n < 0 || reg()[n] === SEA) continue;
    total += whole.tree.flood([n], reg()[n], hold()[n]).length;
  }
  return total;
}));
const nodes = Int32Array.from({ length: count }, (_, at) => whole.leafAt(P(at, 0), P(at, 1)));
note("codeOf", "js", count, timed(count, () => {
  let total = 0;
  for (const n of nodes) if (n >= 0) total += codeOf(t, n);
  return total;
}));
note("codeOf", "wasm", count, timed(count, () => {
  let total = 0;
  for (const n of nodes) if (n >= 0) total += whole.tree.codeOf(n);
  return total;
}));
const leaves = nodes.filter((n) => n >= 0);
note("codeOf", "batch", count, timed(count, () => sumOf(whole.tree.codeOfBatch(leaves))));

// ---- native -------------------------------------------------------------------------------------------------------
const exe = path.join(root, "crates", "target", "release", process.platform === "win32" ? "fc-replay.exe" : "fc-replay");
if (fs.existsSync(exe)) {
  const made = spawnSync(exe, ["bench", file], { encoding: "utf8", maxBuffer: 1 << 24 });
  for (const line of made.stdout.split("\n")) {
    if (!line.trim()) continue;
    const { name, calls, ns, total } = JSON.parse(line);
    note(name, "native", calls, { ns, total });
  }
}

// ---- told ---------------------------------------------------------------------------------------------------------
const ways = ["js", "wasm", "batch", "native"];
const fmt = (ns) => (ns === undefined ? "" : ns >= 1e6 ? `${(ns / 1e6).toFixed(2)} ms` : ns >= 1000 ? `${(ns / 1000).toFixed(2)} µs` : `${ns.toFixed(1)} ns`);
const times = (row, way) => (row[way] && row.js ? `${(row.js.ns / row[way].ns).toFixed(1)}×` : "");
const agree = (row) => {
  const totals = ways.filter((way) => row[way]).map((way) => row[way].total);
  return totals.every((total) => Object.is(total, totals[0])) ? "same" : `DIFFER ${totals.join(" / ")}`;
};
console.log(`${path.basename(file)}: ${claims} claims, ${count} places; map made in ${atlasMs.toFixed(0)} ms (JavaScript) and ${worldMs.toFixed(0)} ms (WebAssembly)`);
if (process.argv.includes("--markdown")) {
  console.log("| sum | calls | JavaScript | wasm, a call each | wasm, batched | native | wasm batched vs JS | native vs JS | totals |");
  console.log("|---|---:|---:|---:|---:|---:|---:|---:|---|");
  for (const row of rows.values()) console.log(`| ${row.name} | ${row.calls} | ${ways.map((way) => fmt(row[way]?.ns)).join(" | ")} | ${times(row, row.batch ? "batch" : "wasm")} | ${times(row, "native")} | ${agree(row)} |`);
} else {
  for (const row of rows.values()) console.log(JSON.stringify({ name: row.name, calls: row.calls, ...Object.fromEntries(ways.filter((way) => row[way]).map((way) => [way, Math.round(row[way].ns * 10) / 10])), totals: agree(row) }));
}
process.exit(0);
