/*! Open Historia — records what a real run of the forces engine asks of the ground © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A recording (src/runtime/forces/core/recording.js) is what a real run of the engine asked of the
// ground, written down as numbers, so that the JavaScript and the engine's core in Rust
// (crates/forces-core) can each be handed the very same run and what they come to laid side by side
// (forcesCore.test.js, fc-replay check, bench.mjs).
//
//   node scripts/forces-core/record.mjs --out <file> [--days 10]
//        a run of the default map's world at war (the seed's regions and owners, five wars), the
//        engine as it is: every band the troops laid and every evening, as asked
//   node scripts/forces-core/record.mjs --out <file> --inputs <module> --which <name> [--days N]
//        a run of another input: `<module>` exports makeInput(repo, which, days) => { input }
//
// The run's own ground is asked as it always is; each claim and each evening is written down on the
// way through. Then the recording's run is made again through the JavaScript alone (the reference),
// and the tree's two numbers after every evening are kept in it: what the core must come to.
// (The run's own ground is also changed by what is not a band (a pocket filled, a region handed
// over): those are not recorded, so the replay's tree is its own, the same for both.)

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildAtlas } from "../../src/runtime/forces/atlas.js";
import { createGround } from "../../src/runtime/forces/ground.js";
import { createForcesRun } from "../../src/runtime/forces/run.js";
import { atlasOfWorld, createOwners, eachOp, packWorld, readRecording, replayReference, treeHash, writeClaim, writeRecording, OP_TICK } from "../../src/runtime/forces/core/recording.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (name, fallback = null) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 && at + 1 < process.argv.length ? process.argv[at + 1] : fallback;
};
const out = arg("out");
if (!out) {
  console.error("node scripts/forces-core/record.mjs --out <file> [--days N] [--inputs <module> --which <name>]");
  process.exit(2);
}
const DAYS = Math.max(1, Number(arg("days", "10")));

// The default map's world at war: what the engine's own speed runs use, with every country of one weight.
const seedWorldAtWar = async () => {
  const { beginForces } = await import("../../src/runtime/forces/begin.js");
  const { createStaff } = await import("../../src/runtime/forces/staff.js");
  const { createCommander } = await import("../../src/runtime/forces/planner.js");
  const { armySizeOf } = await import("../../src/runtime/forces/muster.js");
  const geo = JSON.parse(fs.readFileSync(path.join(root, "server/seed/default/regions.geojson"), "utf8"));
  const cities = JSON.parse(fs.readFileSync(path.join(root, "server/seed/default/cities.geojson"), "utf8")).features.map((feature) => ({
    name: feature.properties.city ?? feature.properties.name,
    lng: feature.geometry.coordinates[0],
    lat: feature.geometry.coordinates[1],
    population: feature.properties.population ?? 0,
    capital: Boolean(feature.properties.capital),
  }));
  const owners = new Map(geo.features.map((feature) => [feature.properties.id, feature.properties.owner]));
  const atlas = buildAtlas(geo.features.map((feature) => ({ id: feature.properties.id, name: feature.properties.name, geometry: feature.geometry })));
  const holderOf = (region) => owners.get(atlas.regions[region].id) ?? "";
  const forces = beginForces({ world: {}, atlas, cities, holderOf, weightOf: () => 6, menOf: () => Infinity, era: 3 }).forces;
  const table = Array.from({ length: 60 }, (_, day) => Math.min(1, (day + 1) / 60));
  const start = Date.UTC(2026, 0, 10);
  return {
    atlas,
    forces,
    wars: [
      { id: "w1", status: "active", sideA: ["Russia", "Belarus"], sideB: ["Ukraine", "Poland"] },
      { id: "w2", status: "active", sideA: ["India"], sideB: ["Pakistan"] },
      { id: "w3", status: "active", sideA: ["Iran"], sideB: ["Iraq"] },
      { id: "w4", status: "active", sideA: ["Ethiopia"], sideB: ["Sudan"] },
      { id: "w5", status: "active", sideA: ["China"], sideB: ["Vietnam"] },
    ],
    seed: "record",
    era: 3,
    cities,
    dateOf: (day) => new Date(start + day * 86400000).toISOString().slice(0, 10),
    controllerOf: (id) => owners.get(id) ?? "",
    sovereignOf: (id) => owners.get(id) ?? "",
    armySizeOf: () => armySizeOf(6),
    musterOf: () => ({ table }),
    menLeft: () => Infinity,
    staff: createStaff({ command: createCommander({ search: { shortlist: 3, days: 4 } }) }),
    weather: null,
  };
};

const inputs = arg("inputs");
const input = inputs ? (await (await import(pathToFileURL(path.resolve(inputs)).href)).makeInput(root, arg("which", "world"), DAYS)).input : await seedWorldAtWar();
input.days = DAYS;

const began = performance.now();
const run = createForcesRun(input);
const { atlas } = input;
const owners = createOwners();
// (Every name the run may paint for or take from, numbered before the first band: a list of whose ground a painter
// may take then covers them all.)
const base = Uint32Array.from(atlas.regions.map((record, region) => owners.idOf(run.holders.holder(region))));
for (const troop of run.troops) owners.idOf(troop.owner);
for (const war of input.wars ?? []) for (const name of [...(war.sideA ?? []), ...(war.sideB ?? [])]) owners.idOf(name);

const ops = [];
const points = [];
const takesLists = [];
const takesIndex = new Map();
const ground = run.ground;
const claim = ground.claim;
const tick = ground.tick;
ground.claim = (owner, from, to, breadth, regions, more = null, takes = null) => {
  const id = owners.idOf(owner);
  let list = -1;
  if (takes) {
    const may = new Uint8Array(owners.count());
    for (let other = 1; other < may.length; other += 1) may[other] = takes(owners.nameOf(other)) ? 1 : 0;
    const key = may.join("");
    list = takesIndex.get(key) ?? -1;
    if (list < 0) {
      list = takesLists.length;
      takesLists.push(may);
      takesIndex.set(key, list);
    }
  }
  writeClaim(ops, id, from, to, breadth, Array.isArray(regions) ? regions : [...regions], more, list);
  if (points.length < 400000) points.push(Number(from[0]), Number(from[1]));
  return claim(owner, from, to, breadth, regions, more, takes);
};
ground.tick = () => {
  ops.push(OP_TICK);
  return tick();
};
for (let day = 1; day <= DAYS; day += 1) {
  run.step();
  console.log(`day ${day}: ${ops.length} numbers asked so far, ${((performance.now() - began) / 1000).toFixed(1)} s`);
}
// (A list made before a name was first met is a no to it: as long as every list.)
const takes = takesLists.map((may) => {
  const whole = new Uint8Array(owners.count());
  whole.set(may);
  return whole;
});

// The reference: the recording's run made again through the JavaScript, on the map as the recording has it.
const world = packWorld(atlas);
const draft = readRecording(writeRecording({ world, base, takes, ops: Float64Array.from(ops), points: Float64Array.from(points) }));
const replayed = atlasOfWorld(draft.world, buildAtlas);
const hashes = [];
const from = performance.now();
replayReference(draft, replayed, createGround, { evening: (made) => hashes.push(...treeHash(made.tree())) });
const replayMs = performance.now() - from;
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
fs.writeFileSync(out, writeRecording({ world, base, takes, ops: Float64Array.from(ops), points: Float64Array.from(points), hashes: Float64Array.from(hashes) }));
let claims = 0;
eachOp(draft.ops, (op) => {
  if (op.claim) claims += 1;
});
console.log(
  JSON.stringify({
    out,
    days: DAYS,
    claims,
    regions: atlas.regions.length,
    owners: owners.count() - 1,
    takesLists: takes.length,
    evenings: hashes.length / 2,
    bytes: fs.statSync(out).size,
    replayMs: Math.round(replayMs),
  }),
);
process.exit(0);
