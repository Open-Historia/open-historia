// Open Historia — the forces engine's arena: the theatres written once for the native arena (crates/forces-arena).
// © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).
//
//   node tools/forces-arena/export-theatres.mjs [--out crates/forces-arena/theatres]
//
// A theatre is a piece of the built-in map (arena.mjs theatreOf): the two countries' regions and the land round them,
// with their towns. The map is data, not the war: the native arena reads each theatre as the engine's core is told a
// map (core/worlds.js: recording.js packWorld, regionFacts, linkFacts, coastFacts), with whose each region is and the
// towns with the region each lies in, and builds its map from that. The region each town lies in is written as the
// atlas found it, so that the native arena can check its map against it.
//
// A joint theatre (arena.mjs JOINT_PAIRS: a war fought with fleets and wings too, the same each side) has `joint` as
// well: by era ("2", "3"), the set of ships and aircraft its types are of (unitTypeSets.js) and each side's fleets and
// wings as the war is begun with them (arena.mjs jointArmsOf: { owner, kind, unitType, strength, lng, lat, port } and
// { owner, kind, unitType, strength, base }), and its types as the game reads them (`types`).

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { JOINT_PAIRS, PAIRS, REPO, jointArmsOf, theatreOf } from "./arena.mjs";
import { MORE_PAIRS, argsOf } from "./mind-pool.mjs";

const load = (file) => import(pathToFileURL(path.join(REPO, file)).href);
const { packWorld } = await load("src/runtime/forces/core/recording.js");
const { coastFacts, linkFacts, regionFacts } = await load("src/runtime/forces/core/worlds.js");

const args = argsOf();
const out = path.resolve(REPO, args.value("out", "crates/forces-arena/theatres"));
fs.mkdirSync(out, { recursive: true });
const written = [];
const files = [];
const jointKeys = new Set(JOINT_PAIRS.map((pair) => pair.join("|")));
const seen = new Set();
for (const pair of [...PAIRS, ...MORE_PAIRS, ...JOINT_PAIRS]) {
  if (seen.has(pair.join("|"))) continue;
  seen.add(pair.join("|"));
  const theatre = theatreOf(pair);
  if (!theatre) continue;
  const { a, b, atlas, owners, cities } = theatre;
  const file = `${a}-${b}.json`.replace(/[^A-Za-z0-9.-]/g, "_");
  fs.writeFileSync(path.join(out, file), JSON.stringify({
    v: 1,
    a,
    b,
    pack: Array.from(packWorld(atlas)),
    regions: regionFacts(atlas),
    links: linkFacts(atlas),
    coasts: coastFacts(atlas),
    owners: atlas.regions.map((region) => owners.get(region.id) ?? ""),
    ids: atlas.regions.map((region) => region.id),
    towns: cities.map((city) => ({ name: city.name, lng: city.lng, lat: city.lat, population: city.population, capital: city.capital, region: atlas.regionAt(city.lng, city.lat) })),
    ...(jointKeys.has(pair.join("|")) ? { joint: Object.fromEntries([2, 3].map((era) => {
      const arms = jointArmsOf(theatre, era);
      return [String(era), arms ? { set: arms.set, fleets: arms.fleets, wings: arms.wings, types: arms.unitTypes } : null];
    })) } : {}),
  }));
  written.push(`${a}-${b} (${atlas.regions.length} regions, ${cities.length} towns${jointKeys.has(pair.join("|")) ? ", joint" : ""})`);
  files.push(file);
}
fs.writeFileSync(path.join(out, "index.json"), JSON.stringify(files));
console.log(`${written.length} theatres written to ${out}:\n  ${written.join("\n  ")}`);
