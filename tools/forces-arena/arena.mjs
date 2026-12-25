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
const { emptyForces, withFleets, withFormations, withWings } = await load("src/runtime/forces/state.js");
const { harboursOf, offshoreOf, joinsSea } = await load("src/runtime/forces/sealanes.js");
const { kmBetween } = await load("src/runtime/forces/globe.js");
const { setTypes, unitTypeSet } = await load("src/runtime/unitTypeSets.js");
const planner = await load("src/runtime/forces/planner.js");
export const { HABITS, PLANS, LAND_PLANS, FEATURE_NAMES, DETAIL_NAMES, JOINT_NAMES, JOINT_NEUTRAL, WEIGHT_NAMES, createCommander, standingOf } = planner;

// Neighbours of the built-in world map that make a theatre: a border long enough to have a front on, and two
// countries of a size a campaign can cross. (A pair the map does not have as neighbours is left out when read.)
export const PAIRS = Object.freeze([
  ["Poland", "Belarus"], ["France", "Germany"], ["Iran", "Iraq"], ["India", "Pakistan"], ["Spain", "Portugal"],
  ["Argentina", "Chile"], ["Egypt", "Libya"], ["Turkey", "Syria"], ["Ukraine", "Romania"], ["Thailand", "Myanmar"],
  ["Sweden", "Norway"], ["Ethiopia", "Sudan"], ["Bolivia", "Paraguay"], ["Hungary", "Romania"], ["Vietnam", "Laos"],
  ["Nigeria", "Cameroon"], ["Germany", "Poland"], ["Italy", "France"], ["Peru", "Ecuador"], ["Kenya", "Tanzania"],
]);

// THE JOINT THEATRES (docs/forces-rust-core.md, stage 6, phase C): neighbours on a sea, neighbours across one, and
// islands, each side given the same fleets and wings (JOINT_ARMS). A pair across the sea need share no border: its
// theatre is the two countries and the land round them, and they meet by sea and air. (Those the built-in map makes
// no theatre of are left out when read.) Trained on, and gated on: `JOINT_GATE` are kept back from training.
export const JOINT_PAIRS = Object.freeze([
  ["Turkey", "Greece"], ["Denmark", "Germany"], ["Thailand", "Cambodia"], ["Croatia", "Montenegro"], ["Spain", "Morocco"],
  ["Sweden", "Finland"], ["Indonesia", "Malaysia"], ["Colombia", "Venezuela"],
  ["United Kingdom", "France"], ["Japan", "South Korea"], ["Italy", "Greece"], ["Saudi Arabia", "Iran"], ["Philippines", "Malaysia"],
  ["Peru", "Ecuador"], ["Turkey", "Syria"], ["Spain", "Portugal"],
]);
// (The last few, a sea between and a border on a sea, measured on and never trained on.)
export const JOINT_GATE = Object.freeze([["Italy", "Greece"], ["Saudi Arabia", "Iran"], ["Philippines", "Malaysia"], ["Peru", "Ecuador"], ["Turkey", "Syria"], ["Spain", "Portugal"]]);
const ACROSS = new Set(["United Kingdom|France", "Japan|South Korea", "Italy|Greece", "Saudi Arabia|Iran", "Philippines|Malaysia"]);
export const isJoint = (pair) => JOINT_PAIRS.some((one) => one[0] === pair[0] && one[1] === pair[1]);
// What each side of a joint theatre fights with, by role, of the era's set of ships and aircraft (era 2 the carrier
// age, 3 the missile age): 2 capital ships, 2 escorts, a submarine, a transport at a share of its strength that lifts 4
// formations; 2 wings of fighters and 2 of bombers.
export const JOINT_ARMS = Object.freeze({ capital: 2, escort: 2, submarine: 1, transport: 1, fighter: 2, bomber: 2, lift: 4 });
const ERA_SETS = Object.freeze({ 2: "carrier-age", 3: "missile-age" });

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
    // (A pair across the sea: each with a harbour on it, JOINT_PAIRS.)
    const coasts = () => {
      const sea = harboursOf(atlas);
      const coastal = (owner) => [...sea.byRegion].some(([region, nodes]) => of(region) === owner && nodes.some((at) => joinsSea(atlas, at)));
      return coastal(a) && coastal(b);
    };
    if (borders || (ACROSS.has(key) && coasts())) made = { a, b, atlas, owners, cities: cities.filter((city) => atlas.regionAt(city.lng, city.lat) >= 0) };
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
//   joint      the war fought with fleets and wings too, the same each side (JOINT_ARMS); a land war where not
//   every      [days, days]: how many days each side's staff lets pass between its looks (staff.js `every`; the game's
//              difficulty slows a commander so: edge.js forcesRethinkOf). The staff's own where not given
export const duel = ({ theatre, commands, sizes = [12, 12], days = 90, era = 3, seed = "arena", joint = false, every = null }) => {
  const { a, b, atlas, owners, cities } = theatre;
  const holderOf = (region) => owners.get(atlas.regions[region].id) ?? "";
  let forces = emptyForces();
  [a, b].forEach((owner, at) => {
    const stations = stationsOf(atlas, owner, { cities, holderOf });
    [forces] = withFormations(forces, armyAtHome(atlas, owner, sizes[at], { stations, era }).map((formation) => ({ ...formation, strength: 100, stock: 12 })));
  });
  const arms = joint ? jointArmsOf(theatre, era) : null;
  if (arms) {
    [forces] = withFleets(forces, arms.fleets);
    [forces] = withWings(forces, arms.wings);
  }
  const byOwner = new Map([[a, commands[0]], [b, commands[1]]]);
  const paced = Array.isArray(every) ? new Map([[a, every[0]], [b, every[1]]]) : null;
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
    ...(arms ? { unitTypes: arms.unitTypes, shipping: arms.shipping, navies: true } : {}),
    staff: createStaff({ command: (current, owner, posture) => byOwner.get(owner)?.(current, owner, posture), ...(paced ? { every: (owner) => paced.get(owner) ?? 5 } : {}) }),
  });
  for (let day = 0; day < days; day += 1) run.step();
  const first = standingOf(run, a);
  const second = standingOf(run, b);
  return { margin: marginOf(first, second), first, second };
};

// The fleets and wings of a joint theatre's two sides (JOINT_ARMS), of the era's set, each side's in its harbour nearest
// its capital and at its capital's airfield (else the town of its own nearest the middle of its ground): the same for
// both. null where either has no harbour.
export const jointArmsOf = ({ a, b, atlas, owners, cities }, era) => {
  const set = ERA_SETS[era] ?? "missile-age";
  const unitTypes = setTypes(set);
  const typeOf = (base, role) => unitTypes.find((type) => type.base === base && type.role === role);
  const sea = harboursOf(atlas);
  const of = (region) => owners.get(atlas.regions[region].id);
  const fleets = [];
  const wings = [];
  for (const owner of [a, b]) {
    const own = atlas.regions.filter((region) => of(region.index) === owner);
    const capital = cities.find((city) => city.capital && of(atlas.regionAt(city.lng, city.lat)) === owner);
    const middle = own.reduce((sum, region) => [sum[0] + region.at[0] / own.length, sum[1] + region.at[1] / own.length], [0, 0]);
    const home = capital ? [capital.lng, capital.lat] : middle;
    let port = null;
    let least = Infinity;
    for (const [region, nodes] of sea.byRegion) {
      if (of(region) !== owner) continue;
      for (const at of nodes) {
        if (!joinsSea(atlas, at)) continue;
        const node = sea.nodes[at];
        const far = kmBetween(node.lng, node.lat, home[0], home[1], atlas.measure);
        if (far < least) {
          least = far;
          port = offshoreOf(atlas, node);
        }
      }
    }
    if (!port) return null;
    const field = capital ? [capital.lng, capital.lat] : (cities.filter((city) => of(atlas.regionAt(city.lng, city.lat)) === owner).sort((one, other) => kmBetween(one.lng, one.lat, middle[0], middle[1], atlas.measure) - kmBetween(other.lng, other.lat, middle[0], middle[1], atlas.measure))[0] ?? null);
    const base = field ?? [own[0].at[0], own[0].at[1]];
    for (const role of ["capital", "escort", "submarine", "transport"]) {
      const type = typeOf("naval", role);
      if (!type) continue;
      const strength = role === "transport" ? Math.min(100, Math.ceil((100 * JOINT_ARMS.lift) / Math.max(1, type.carries?.count ?? JOINT_ARMS.lift))) : 100;
      for (let k = 0; k < JOINT_ARMS[role]; k += 1) fleets.push({ owner, kind: role, unitType: type.id, strength, lng: port[0], lat: port[1], port, state: "in-port" });
    }
    for (const role of ["fighter", "bomber"]) {
      const type = typeOf("air", role);
      if (!type) continue;
      for (let k = 0; k < JOINT_ARMS[role]; k += 1) wings.push({ owner, kind: role, unitType: type.id, strength: 100, base });
    }
  }
  return { set, unitTypes, shipping: unitTypeSet(set)?.shipping ?? null, fleets, wings };
};

// How much better one side stands than the other as a war ends: the ground each has of the other's, the
// capitals, and the armies that are left.
export const marginOf = (one, other) => 100 * (one.taken - other.taken) + 50 * (one.foeCapital - other.foeCapital) + 50 * (2 * one.strength - 1);
// A war is won by so much, and lost by so much; between them it is drawn.
export const WON_BY = 3;
