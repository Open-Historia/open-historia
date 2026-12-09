// Open Historia — the forces engine's arena: wars between two commanders on pieces of the real map.
// © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).
//
// What the commander of a country nobody plays (src/runtime/forces/planner.js) is trained in and measured by.
// A duel is a war between two neighbours of the built-in world map, each with its army at home in its bases,
// fought by the real engine for so many days with a commander a side. It is fair by being fought twice, the
// commanders changing countries.
//
// Nothing here is part of the game: it is a tool, run with node (train.mjs, duels.mjs).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(here, "..", "..");
const load = (file) => import(pathToFileURL(path.join(REPO, file)).href);

const { buildAtlas } = await load("src/runtime/forces/atlas.js");
const { armyAtHome, stationsOf } = await load("src/runtime/forces/muster.js");
const { createForcesRun } = await load("src/runtime/forces/run.js");
const { createStaff } = await load("src/runtime/forces/staff.js");
const { emptyForces, withFormations } = await load("src/runtime/forces/state.js");
const planner = await load("src/runtime/forces/planner.js");
export const { HABITS, PLANS, FEATURE_NAMES, WEIGHT_NAMES, createCommander, standingOf } = planner;

// Neighbours of the built-in world map that make a theatre: a border long enough to have a front on, and two
// countries of a size a campaign can cross. (A pair the map does not have as neighbours is left out when read.)
export const PAIRS = Object.freeze([
  ["Poland", "Belarus"], ["France", "Germany"], ["Iran", "Iraq"], ["India", "Pakistan"], ["Spain", "Portugal"],
  ["Argentina", "Chile"], ["Egypt", "Libya"], ["Turkey", "Syria"], ["Ukraine", "Romania"], ["Thailand", "Myanmar"],
  ["Sweden", "Norway"], ["Ethiopia", "Sudan"], ["Bolivia", "Paraguay"], ["Hungary", "Romania"], ["Vietnam", "Laos"],
  ["Nigeria", "Cameroon"], ["Germany", "Poland"], ["Italy", "France"], ["Peru", "Ecuador"], ["Kenya", "Tanzania"],
]);

let mapKept = null;
const mapOf = () => {
  if (!mapKept) {
    const geo = JSON.parse(fs.readFileSync(path.join(REPO, "server/seed/default/regions.geojson"), "utf8"));
    const cities = JSON.parse(fs.readFileSync(path.join(REPO, "server/seed/default/cities.geojson"), "utf8")).features
      .map((feature) => ({ name: feature.properties.city ?? feature.properties.name, lng: feature.geometry.coordinates[0], lat: feature.geometry.coordinates[1], population: feature.properties.population ?? 0, capital: Boolean(feature.properties.capital) }));
    mapKept = { geo, cities };
  }
  return mapKept;
};

const theatres = new Map();
// A theatre: the two countries' regions as a map of their own, with their towns. null where they are no neighbours.
export const theatreOf = ([a, b]) => {
  const key = `${a}|${b}`;
  if (theatres.has(key)) return theatres.get(key);
  const { geo, cities } = mapOf();
  const owners = new Map();
  const regions = [];
  // (The two countries' ground, and the land round it as it is on the world map, its own holders' and at peace: a
  // theatre cut out by itself made a coast of every border with a neighbour, and a harbour of every such "coast".)
  const boxOf = (geometry) => {
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    const walk = (value) => {
      if (typeof value[0] === "number") {
        if (value[0] < box[0]) box[0] = value[0];
        if (value[1] < box[1]) box[1] = value[1];
        if (value[0] > box[2]) box[2] = value[0];
        if (value[1] > box[3]) box[3] = value[1];
      } else for (const each of value) walk(each);
    };
    walk(geometry.coordinates);
    return box;
  };
  const theirs = [Infinity, Infinity, -Infinity, -Infinity];
  const boxes = new Map();
  for (const feature of geo.features) {
    const box = boxOf(feature.geometry);
    boxes.set(feature, box);
    const owner = feature.properties.owner;
    // (A country's far islands are no part of the frame: only what lies within a few degrees of the rest.)
    if (owner !== a && owner !== b) continue;
    owners.set(feature.properties.id, owner);
    regions.push({ id: feature.properties.id, name: feature.properties.name, geometry: feature.geometry });
    if (box[2] - box[0] > 180) continue;
    theirs[0] = Math.min(theirs[0], box[0]);
    theirs[1] = Math.min(theirs[1], box[1]);
    theirs[2] = Math.max(theirs[2], box[2]);
    theirs[3] = Math.max(theirs[3], box[3]);
  }
  const fought = regions.length;
  if (fought >= 4 && theirs[2] - theirs[0] < 60 && !process.env.ARENA_BARE) {
    const PAD = 1;
    for (const feature of geo.features) {
      const owner = feature.properties.owner;
      if (owner === a || owner === b) continue;
      const box = boxes.get(feature);
      if (box[2] - box[0] > 180 || box[2] < theirs[0] - PAD || box[0] > theirs[2] + PAD || box[3] < theirs[1] - PAD || box[1] > theirs[3] + PAD) continue;
      owners.set(feature.properties.id, owner || "nobody");
      regions.push({ id: feature.properties.id, name: feature.properties.name, geometry: feature.geometry });
    }
  }
  let made = null;
  if (fought >= 4) {
    const atlas = buildAtlas(regions);
    const of = (region) => owners.get(atlas.regions[region].id);
    const borders = atlas.links.some((link) => (of(link.a) === a && of(link.b) === b) || (of(link.a) === b && of(link.b) === a));
    if (borders) made = { a, b, atlas, owners, cities: cities.filter((city) => atlas.regionAt(city.lng, city.lat) >= 0) };
  }
  theatres.set(key, made);
  return made;
};

// One war.
//   theatre    theatreOf(pair)
//   commands   [command for its first country, command for its second]: each a staff's `command`
//   sizes      [formations, formations]
//   days, era, seed
// Returns { margin, first, second }: `margin` is how much better the first country's side stands than the
// second's as the war ends (0 a drawn war), and the two standings it is made from.
export const duel = ({ theatre, commands, sizes = [12, 12], days = 90, era = 3, seed = "arena" }) => {
  const { a, b, atlas, owners, cities } = theatre;
  const holderOf = (region) => owners.get(atlas.regions[region].id) ?? "";
  let forces = emptyForces();
  [a, b].forEach((owner, at) => {
    const stations = stationsOf(atlas, owner, { cities, holderOf });
    [forces] = withFormations(forces, armyAtHome(atlas, owner, sizes[at], { stations, era }).map((formation) => ({ ...formation, strength: 100, stock: 12 })));
  });
  const byOwner = new Map([[a, commands[0]], [b, commands[1]]]);
  const run = createForcesRun({
    atlas,
    forces,
    wars: [{ id: "arena", status: "active", sideA: [a], sideB: [b] }],
    seed,
    era,
    cities,
    dateOf: (day) => `day ${day}`,
    controllerOf: (id) => owners.get(id) ?? "",
    sovereignOf: (id) => owners.get(id) ?? "",
    staff: createStaff({ command: (current, owner, posture) => byOwner.get(owner)?.(current, owner, posture) }),
  });
  for (let day = 0; day < days; day += 1) run.step();
  const first = standingOf(run, a);
  const second = standingOf(run, b);
  return { margin: marginOf(first, second), first, second };
};

// How much better one side stands than the other as a war ends: the ground each has of the other's, the
// capitals, and the armies that are left.
export const marginOf = (one, other) => 100 * (one.taken - other.taken) + 50 * (one.foeCapital - other.foeCapital) + 50 * (2 * one.strength - 1);
// A war is won by so much, and lost by so much; between them it is drawn.
export const WON_BY = 3;
