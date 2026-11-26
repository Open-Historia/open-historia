/*! Open Historia — forces: a world's armies as a game on the new engine first finds them © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A world comes to the forces engine in one of two ways, and leaves here with
// its forces made:
//
//   a new game    every country (and every group that holds an area) is given
//                 the army it keeps in peace, standing in its own towns
//                 (muster.js). Nothing is put on a border
//   an old save   one played on the old engine has its wars' troops inside
//                 battlefield records, each a list packed against that
//                 battlefield's own sheet of cells. They are read out once,
//                 each troop placed where it stood on the world map, and
//                 become formations of the countries that had them. The land
//                 units of the world's own list (a named field army) come with
//                 them. Whoever had no troops on a battlefield is given its
//                 peacetime army like anyone in a new game
//
// The battlefields themselves, their cells, sides and private supply, are read
// for nothing else and are not kept by the new engine.
//
// Pure, and runs in bare node.

import { TROOP_KINDS } from "../fronts/constants.js";
import { decodeTroops } from "../fronts/codec.js";
import { projectorOf } from "../fronts/frame.js";
import { FIELD_WORKS_MOST, FULL_STRENGTH, LAND_KINDS, MEN_PER_FORMATION, STOCK_DAYS } from "./constants.js";
import { homeLng, kmBetween } from "./globe.js";
import { FORMATIONS_PER_POINT, armyAtHome, standingSizeOf, stationsOf } from "./muster.js";
import { nameKey } from "./parties.js";
import { normalizeForces, withFormations } from "./state.js";

// A troop of an old battlefield that stood in the sea of the map as the atlas
// reads it (its sheet was coarser than the coast) comes ashore at the nearest
// region within this far, or is left out.
const ASHORE_KM = 60;

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

const onLand = (atlas, lng, lat) => {
  if (atlas.regionAt(lng, lat) >= 0) return [lng, lat];
  let best = null;
  let least = Infinity;
  for (const region of atlas.regionsNear(lng, lat, ASHORE_KM)) {
    const place = atlas.regions[region].at;
    const km = kmBetween(lng, lat, place[0], place[1], atlas.measure);
    if (km < least) {
      least = km;
      best = place;
    }
  }
  return best;
};

// The forces with the troops of the old engine's battlefields, and the world's
// own land units, added as formations: [forces, { taken, left }] (`left` those
// that stood where the map has no land near).
//   battlefields   world.battlefields (runtime/fronts/record.js)
//   units          world.units: those of a land kind come too; fleets and air wings stay the world's
export const forcesFromBattlefields = (forces, { atlas, battlefields = [], units = [], era = 2 } = {}) => {
  const seeds = [];
  let left = 0;
  const add = (seed, lng, lat) => {
    const place = onLand(atlas, atlas.measure.flat ? lng : homeLng(lng), lat);
    if (!place) {
      left += 1;
      return;
    }
    seeds.push({ ...seed, lng: place[0], lat: place[1], stock: STOCK_DAYS[era] });
  };
  for (const record of list(battlefields)) {
    if (!record?.frame || !Array.isArray(record.troops) || clean(record.status) === "closed") continue;
    let place = null;
    try {
      place = projectorOf(record.frame);
    } catch {
      continue;
    }
    record.troops.forEach((text, side) => {
      const members = list(record.sides?.[side]).map(clean);
      for (const troop of decodeTroops(text)) {
        const owner = members[troop.owner] ?? members[0];
        // (A named troop is a formation of the world's own list standing on the battlefield: it comes with the units, below.
        // One that stood on a front comes over holding it: defending, not at ease.)
        if (!owner || troop.named || !(troop.strength > 0)) continue;
        const [lng, lat] = place.toLngLat(troop.x, troop.y);
        add({ owner, kind: TROOP_KINDS[troop.kind] ?? "infantry", strength: troop.strength, works: Math.min(FIELD_WORKS_MOST, troop.dig * FIELD_WORKS_MOST), mode: "defend" }, lng, lat);
      }
    });
  }
  for (const unit of list(units)) {
    const owner = clean(unit?.ownerCode ?? unit?.owner);
    if (!owner || !LAND_KINDS.includes(unit?.type) || !(Number(unit.strength) > 0)) continue;
    add({ owner, kind: unit.type, unitType: clean(unit.unitType), name: clean(unit.name), strength: Number(unit.strength) }, Number(unit.lng), Number(unit.lat));
  }
  const [next, added] = withFormations(normalizeForces(forces), seeds);
  return [next, { taken: added.length, left }];
};

// The forces with a peacetime army, at home, for every holder of ground that has never had one. Who has been
// given one is kept (state.js `mustered`): a country whose army has been destroyed, or stood down, is not given
// another for nothing the next time this is asked. One that has formations already (carried over from an old
// save, raised by a call-up) has its army, and is given none. Its army is as large as its weight says, and no
// larger than its people can give (`menOf`), but never nothing.
//
// Armies raised when a point of weight stood for fewer formations (state.js `perPoint`: a save from before they
// were made four times as large) are made up once to what they would be now: each country that still holds ground
// and has an army calls up the difference, as far as its people can give it, through the door every call-up comes
// by (run.js callUp: it comes in over the weeks of its mustering curve, forming up in its towns). One whose army
// is gone is given nothing, as above.
//   holderOf   (region index) => who holds it (the group in whose area it lies, else its country)
//   weightOf   (name) => its weight in a land war (runtime/countryWeight.js)
//   mixOf      (name) => its own shares of armour and artillery, or null
//   menOf      (name) => all the men its people can give under arms (Infinity, or no reader, where nobody counts)
export const raiseStandingArmies = (forces, { atlas, cities = [], holderOf, weightOf, mixOf = null, menOf = null, era = 2 } = {}) => {
  const all = normalizeForces(forces);
  const weight = (owner) => (typeof weightOf === "function" ? weightOf(owner) : 1);
  const men = MEN_PER_FORMATION[era];
  const underArms = new Map();
  for (const formation of all.formations) underArms.set(nameKey(formation.owner), (underArms.get(nameKey(formation.owner)) ?? 0) + (formation.strength / FULL_STRENGTH) * men);
  // The formations its people can still give: all they can, less the men under arms.
  const peopleGive = (owner) => {
    const most = typeof menOf === "function" ? Number(menOf(owner)) : Infinity;
    return Number.isFinite(most) ? Math.max(0, Math.floor((most - (underArms.get(nameKey(owner)) ?? 0)) / men)) : Infinity;
  };
  const holders = new Map();
  for (const region of atlas.regions) {
    const holder = clean(holderOf(region.index));
    if (holder && !holders.has(nameKey(holder))) holders.set(nameKey(holder), holder);
  }
  const known = new Set(all.mustered.map((name) => nameKey(name)));
  const armed = new Set(all.formations.map((formation) => nameKey(formation.owner)));
  const seeds = [];
  const mustered = [...all.mustered];
  for (const key of [...holders.keys()].sort()) {
    if (known.has(key)) continue;
    const owner = holders.get(key);
    known.add(key);
    mustered.push(owner);
    if (armed.has(key)) continue;
    const stations = stationsOf(atlas, owner, { cities, holderOf });
    const count = Math.max(1, Math.min(standingSizeOf(weight(owner)), peopleGive(owner)));
    const army = armyAtHome(atlas, owner, count, { stations, era, mix: typeof mixOf === "function" ? mixOf(owner) : null });
    for (const seed of army) seeds.push({ ...seed, strength: 100, stock: STOCK_DAYS[era] });
  }
  const callups = all.perPoint < FORMATIONS_PER_POINT ? madeUp(all, { holders, weight, peopleGive }) : all.callups;
  if (seeds.length === 0 && mustered.length === all.mustered.length && callups === all.callups && all.perPoint === FORMATIONS_PER_POINT) return all;
  return normalizeForces({ ...withFormations(all, seeds)[0], mustered, callups, perPoint: FORMATIONS_PER_POINT });
};

// The call-ups that make an older save's armies up to the size they are now (raiseStandingArmies): for each country
// with an army that still holds ground, the peacetime army it would be given now less the one it was given then,
// added to what it is calling up already. Undated: the run that first reads them dates them its first day.
const madeUp = (all, { holders, weight, peopleGive }) => {
  const callups = all.callups.map((callup) => ({ ...callup }));
  const owners = new Map();
  for (const formation of all.formations) if (!owners.has(nameKey(formation.owner))) owners.set(nameKey(formation.owner), formation.owner);
  for (const [key, owner] of [...owners].sort((one, other) => (one[0] < other[0] ? -1 : one[0] > other[0] ? 1 : 0))) {
    if (!holders.has(key)) continue;
    const known = callups.find((callup) => nameKey(callup.owner) === key);
    const coming = known ? known.want - known.raised : 0;
    const more = Math.min(standingSizeOf(weight(owner)) - standingSizeOf(weight(owner), all.perPoint), peopleGive(owner) - coming);
    if (!(more > 0)) continue;
    if (known) known.want += more;
    else callups.push({ owner, since: "", want: more, raised: 0 });
  }
  return callups;
};

// A world's forces as the engine first finds them: what it already keeps, else
// read out of its old battlefields, and an army at home for everybody left without one.
//   world     its forces, battlefields and units
//   readers   controllerOf, groupAreas, strengthOf, militaryMix (frontTurn.js frontWorldReaders, and mixOf of its figures)
//   menOf     (name) => all the men its people can give under arms (Game/AI/forcesTurn.js menOfPeople)
export const beginForces = ({ world = {}, atlas, cities = [], holderOf, weightOf, mixOf = null, menOf = null, era = 2 } = {}) => {
  let forces = normalizeForces(world.forces);
  let carried = { taken: 0, left: 0 };
  if (forces.formations.length === 0 && (list(world.battlefields).length > 0 || list(world.units).some((unit) => LAND_KINDS.includes(unit?.type)))) {
    [forces, carried] = forcesFromBattlefields(forces, { atlas, battlefields: world.battlefields, units: world.units, era });
  }
  const before = forces.formations.length;
  forces = raiseStandingArmies(forces, { atlas, cities, holderOf, weightOf, mixOf, menOf, era });
  return { forces, carried, raised: forces.formations.length - before };
};
