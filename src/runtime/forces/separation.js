/*! Open Historia — forces: no two formations on one place, ever © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "why tf when I zoom in and out do troops change position. it shouldnt display where troops are in places where
// they are not just so they arent on top of each other, they should be actually in different places so they can
// never be directly on top of each other" (the owner, 2026-11-27). The map drew counters that would cover one
// another somewhere other than where their formations stood (a fan worked out for each zoom), so a counter moved as
// the map was zoomed. Now the map draws every counter where its formation stands, and it is the engine that never
// lets two formations stand on one place.
//
// The rule: no two formations, of whatever country, stand closer than separationKm(era) (SEPARATION_SHARE of the
// spacing formations gathered at one place keep, constants.js SPREAD_KM). It is kept by one function, keepApart,
// wherever formations come to stand:
//
//   a world's forces as a game first has them   every base raised, the old engine's troops carried over, and an
//                                               old save's formations once (seatForces, begin.js)
//   a run as it begins                          whatever it was handed (a loaded save, a copy of a war)
//   a call-up                                   the formations that have come in, where they form up
//   the end of every day's marching             wherever they marched, fell back, landed or were sent
//
// Moving formations may pass close by one another during the day; at the end of it each stands apart. Those that
// stood still keep their places first, then the rest in the order of the run's list, so that the same world gives
// the same places on every machine. One whose place is taken stands instead at the nearest free place of the golden
// spiral round it (globe.js spiralStep, a step of the rule's distance), on ground it may stand on (march.js mayStand)
// on the same side of every border as where it was, else on ground it may stand on, else on the same side; never in
// the sea unless it is at sea, and never on land if it is. Only where none of that ground round it has room at the
// rule's distance does it stand closer, at a spiral drawn tighter by halves: never on another's very place.
//
// Being set apart is not a march: a formation keeps its works, its mode and its order, and its day's march is not
// counted the longer for it. tasks.js standApart, which keeps the places formations are sent to apart, finds its
// places on the same spiral.
//
// The spiral and the keeping apart are the engine's core's (crates/forces-core apart.rs keep_apart, place_apart, the
// twins of what was here sum for sum): the things cross as their places, each with the kinds of ground it may be put on
// as data (at sea; on land; a run's formation ashore, by its owner, whether it falls back and whether its order lets it
// trespass, the rules telling where it may stand, rules.rs may_stand, and whose the ground is where it stands; a
// world's formation as a game first has it, by who holds each region), and come back as the places of those moved.
//
//   separationKm(era)          how close two formations ever stand
//   keepApart(things, ...)     things standing on the map, each where it stands where that is free, else so placed
//   keepRunApart(run)          a run's formations kept apart (run.js)
//   seatForces(forces, ...)    a world's forces kept apart, and marked so (state.js `seated`: an old save is
//                              re-seated once)
//
// Pure, and runs in bare node.

import { SPREAD_KM } from "./constants.js";
import { takingFor, worldOf } from "./core/worlds.js";
import { baseSpiralStep } from "./muster.js";
import { nameKey } from "./parties.js";
import { SEATED, formationRecord, normalizeForces } from "./state.js";
import { rulesFor } from "./taking.js";

// How close two formations ever stand, as a share of the spacing of those gathered at one place (SPREAD_KM: a
// kilometre in the age of the tank).
export const SEPARATION_SHARE = 1 / 8;
export const separationKm = (era) => SPREAD_KM[Math.max(0, Math.min(SPREAD_KM.length - 1, Math.round(Number(era) || 0)))] * SEPARATION_SHARE;
// One that went no further than this today stood still (run.js evening).
const STILL_KM = 2;
// The kinds of ground a thing may be put on, as the core reads them (apart.rs things_of; 2, a run's formation ashore, is
// told by the run's store: keepRunApart).
const AT_SEA = 0;
const ON_LAND = 1;
const SEATED_KIND = 3;

// Things in the order given kept apart in the core: `told(thing)` its [kind, region, owner, falling back, trespassing],
// `move(thing, place, region)` puts one there. Returns how many were moved.
const apartIn = (things, { atlas, taking, ground = null, rules = null, table = null, apartKm, steps, told, move }) => {
  const numbers = new Float64Array(things.length * 7);
  things.forEach((thing, at) => {
    const [kind, region = -1, owner = 0, back = 0, trespass = 0] = told(thing);
    numbers.set([Number(thing?.lng), Number(thing?.lat), kind, region, owner, back, trespass], at * 7);
  });
  const out = taking.keepApart(worldOf(atlas), ground, rules, table, numbers, apartKm, steps);
  for (let k = 1; k < out.length; k += 4) move(things[out[k]], [out[k + 1], out[k + 2]], out[k + 3]);
  return out[0];
};

// Things standing on the map (each with lng and lat), kept apart: each in the order given stands where it is where
// nobody laid down before it stands within `apartKm`, else at the first free place of the golden spiral round it, at
// each of `steps` in turn (widest first), on land (`ashore(thing)`) or at sea; where the ground round it has no room at
// `apartKm`, at a spiral drawn tighter by halves, and one whose own place is free at half what that finds stays where
// it is (it would stand little better there, and is not moved about from one day to the next).
//   move(thing, place, region)   puts it there
// Returns how many were moved.
export const keepApart = (things, { atlas, apartKm, steps = [apartKm], ashore = () => true, move }) =>
  apartIn(things, { atlas, taking: takingFor(atlas.measure), apartKm, steps, told: (thing) => [ashore(thing) ? ON_LAND : AT_SEA], move });

// The run's formations kept apart (keepApart): those that stood still today first, then the rest, each in the order
// of the run's list, and those just come (`fresh`, a call-up's: a Set) after everybody. One at sea is put only at sea;
// one ashore only on ground, on the same side of every border as where it stood where it may stand there (by the
// ground itself: what has been taken inside a region is its taker's, ground.js), else wherever it may stand, else on
// the same side. Tells the run of one put on another's ground (run.entered), and has one put into another region
// find its way again.
export const keepRunApart = (run, { fresh = null } = {}) => {
  const { atlas, era } = run;
  // (Those in the air are kept apart from nobody: air.js flies them, and they come down where they were sent.)
  const live = run.troops.filter((troop) => !troop.gone && !troop.flight && Number.isFinite(troop.lng) && Number.isFinite(troop.lat));
  const come = fresh instanceof Set ? live.filter((troop) => fresh.has(troop)) : [];
  const there = come.length > 0 ? live.filter((troop) => !fresh.has(troop)) : live;
  const still = there.filter((troop) => !(troop.moved > STILL_KM));
  const went = there.filter((troop) => troop.moved > STILL_KM);
  const apartKm = separationKm(era);
  // (Where each stands and whose it is are the run's store's, as the day has kept it: store.js. Every owner's rows of
  // the rules told: where one may stand turns on whose it is, whether it is falling back, and whether its order lets it
  // trespass.)
  const { store } = run;
  store.sync(run);
  const order = [...still, ...went, ...come];
  const rows = new Uint32Array(order.length);
  const bits = new Uint8Array(order.length);
  order.forEach((troop, at) => {
    rows[at] = troop.at;
    bits[at] = (troop.task?.kind === "back" ? 1 : 0) | (troop.task?.trespass ? 2 : 0);
  });
  const state = store.view();
  const owners = new Set();
  for (const troop of live) owners.add(state.owner[troop.at]);
  const { taking, rules } = rulesFor(run, [...owners]);
  // (Those moved are moved in the store by the core, and here.)
  const out = taking.keepRunApart(worldOf(atlas), run.ground.core(), rules, store.forces, rows, bits, apartKm, [apartKm]);
  const { troops } = run;
  for (let k = 1; k < out.length; k += 4) {
    const troop = troops[out[k]];
    const region = out[k + 3];
    troop.lng = out[k + 1];
    troop.lat = out[k + 2];
    if (region !== troop.region) {
      if (region >= 0 && troop.region >= 0 && typeof run.entered === "function") run.entered(troop, region);
      troop.region = region;
      troop.route = null;
    }
  }
  return out[0];
};

// A world's forces kept apart (keepApart), as a game first has them: its bases raised, the old engine's troops
// carried over, and a save from before formations were kept apart, whose bases may stand many on one place. Those
// re-seated are moved to the free places of the spiral round where they stood, at a base's spacing first
// (muster.js), on ground of the same holder as where they stood (at sea, at sea): it is not a march, and each
// keeps its works, mode and order. The forces come back marked kept apart (state.js `seated`), the same record where
// they were so already and nobody had to move.
//   holderOf   (region index) => who holds it
export const seatForces = (forces, { atlas, holderOf, era = 2 } = {}) => {
  const all = normalizeForces(forces);
  const apartKm = separationKm(era);
  const steps = [baseSpiralStep(era), apartKm];
  // (Who holds each region, as a number by the name as it is compared: the same number, the same side.)
  const keys = new Map([["", 0]]);
  const table = new Uint32Array(atlas.regions.length);
  for (let region = 0; region < table.length; region += 1) {
    const key = typeof holderOf === "function" ? nameKey(holderOf(region)) : "";
    if (!keys.has(key)) keys.set(key, keys.size);
    table[region] = keys.get(key);
  }
  const standing = all.formations.map((formation) => ({ formation, lng: formation.lng, lat: formation.lat, moved: false }));
  const moved = apartIn(standing, {
    atlas,
    taking: takingFor(atlas.measure),
    table,
    apartKm,
    steps,
    told: () => [SEATED_KIND],
    move: (entry, place) => {
      entry.lng = place[0];
      entry.lat = place[1];
      entry.moved = true;
    },
  });
  if (moved === 0 && all.seated >= SEATED) return all;
  const formations = standing.map((entry) => (entry.moved ? formationRecord({ ...entry.formation, lng: entry.lng, lat: entry.lat }) ?? entry.formation : entry.formation));
  return normalizeForces({ ...all, formations, seated: SEATED });
};
