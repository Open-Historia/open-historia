/*! Open Historia — forces: the air forces raised, and an old save's carried over © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Where the wings of the war come from, as begin.js is for the armies and the navies:
//
//   AIRFIELDS   every town on ground a country holds is an airfield of its (the scenario's towns: the bigger first). A
//               wing is based at one, or on the deck of a carrier of its side's (wings.js)
//   PEACETIME   a country that has never had one is given the air force it keeps in peace (state.js `airs`, as `navies`
//               are for fleets): WINGS_PER_POINT wings a point of its weight, at what its aircraft are worth
//               (`airWorthOf`, 0 for none), never more than AIR_MOST, of the air types it may field, in their shares
//               (a type's `share`; a scenario that gives none has its fighters twice as many as each other kind).
//               Those based on a deck go aboard its carriers while they have room; the rest lie at its biggest towns
//   AN OLD SAVE its units of type "air" (the world's list of units, as the old engine kept them) are carried over once
//               as wings at their country's airfield nearest where they stood, with their names and strength
//
// A scenario with no air type has no air force: nobody is given one.
//
// Pure, and runs in bare node.

import { FULL_STRENGTH } from "./constants.js";
import { armsReader } from "./arms.js";
import { kmBetween } from "./globe.js";
import { nameKey } from "./parties.js";
import { normalizeForces, withWings } from "./state.js";
import { WING_MISSIONS } from "./wings.js";
import { AIRFIELD_OFF_KM } from "../warSettings.js";

export const WINGS_PER_POINT = 0.6;
export const AIR_MOST = 24;
// How many a role is raised of, against one another, where the scenario gives no shares.
const ROLE_SHARE = Object.freeze({ fighter: 2, strike: 1, bomber: 1, patrol: 0.5, scout: 0.5, transport: 0.5 });
// A country's wings lie at so many of its biggest towns at most.
const FIELDS_MOST = 4;

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

// A country's airfields: the towns on ground it holds, the bigger first, less those the designer took away and with
// those the designer added (runtime/warSettings.js airfieldsOf: `marks`). [[lng, lat]...]
//   holderOf   (region index) => who holds it
export const airfieldsOf = (atlas, owner, { cities = [], holderOf, marks = [] } = {}) => {
  const key = nameKey(owner);
  const fields = [];
  const off = list(marks).filter((mark) => mark.off);
  for (const city of list(cities)) {
    const lng = Number(city?.lng);
    const lat = Number(city?.lat);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    const region = atlas.regionAt(lng, lat);
    if (region < 0 || nameKey(holderOf(region)) !== key) continue;
    if (off.some((mark) => kmBetween(mark.lng, mark.lat, lng, lat, atlas.measure) <= AIRFIELD_OFF_KM)) continue;
    fields.push({ at: [lng, lat], weight: (Number(city.population) || 0) + (city.capital ? 1e12 : 0), name: clean(city.name) });
  }
  for (const mark of list(marks)) {
    if (mark.off) continue;
    const region = atlas.regionAt(mark.lng, mark.lat);
    if (region >= 0 && nameKey(holderOf(region)) === key) fields.push({ at: [mark.lng, mark.lat], weight: 1e13, name: mark.name ?? "" });
  }
  // (A country with no town has the middle of its biggest region.)
  if (fields.length === 0) {
    for (const region of atlas.regions) if (nameKey(holderOf(region.index)) === key) fields.push({ at: region.at, weight: Number(region.area) || 0, name: "" });
  }
  return fields.sort((one, other) => other.weight - one.weight || (one.name < other.name ? -1 : one.name > other.name ? 1 : 0)).map((field) => field.at);
};

// The air types a country's air force is raised of, with their shares.
const mixOf = (arms, owner) => {
  const types = arms.air(owner);
  const said = types.some((figures) => Number(arms.types.find((type) => type.id === figures.id)?.share) > 0);
  return types.map((figures) => ({ figures, share: said ? Number(arms.types.find((type) => type.id === figures.id)?.share) || 0 : ROLE_SHARE[figures.role] ?? 1 })).filter((entry) => entry.share > 0);
};

// So many wings dealt out by shares: the largest remainders first, then one of each in turn.
const dealt = (mix, count) => {
  const total = mix.reduce((sum, entry) => sum + entry.share, 0);
  if (!(total > 0) || !(count > 0)) return [];
  const whole = mix.map((entry) => Math.floor((count * entry.share) / total));
  let left = count - whole.reduce((sum, value) => sum + value, 0);
  const order = mix.map((entry, at) => ({ at, rest: (count * entry.share) / total - whole[at] })).sort((one, other) => other.rest - one.rest || one.at - other.at);
  for (const { at } of order) {
    if (left <= 0) break;
    whole[at] += 1;
    left -= 1;
  }
  const out = [];
  for (let round = 0; out.length < count; round += 1) {
    let any = false;
    for (let at = 0; at < mix.length && out.length < count; at += 1) {
      if (whole[at] > round) {
        out.push(mix[at].figures);
        any = true;
      }
    }
    if (!any) break;
  }
  return out;
};

// The forces with a peacetime air force for every country holding ground that has never had one.
//   weightOf    (name) => its weight
//   airWorthOf  (name) => what its aircraft are worth (1 an ordinary country's; 0 for none)
//   unitTypes   the scenario's unit types
export const raiseStandingAir = (forces, { atlas, cities = [], holderOf, weightOf, airWorthOf = null, unitTypes = [], marks = [] } = {}) => {
  const arms = armsReader(unitTypes);
  const all = normalizeForces(forces);
  if (!arms.hasAir) return all;
  const holders = new Map();
  for (const region of atlas.regions) {
    const holder = clean(holderOf(region.index));
    if (holder && !holders.has(nameKey(holder))) holders.set(nameKey(holder), holder);
  }
  const known = new Set(list(all.airs).map(nameKey));
  const flying = new Set(list(all.wings).map((wing) => nameKey(wing.owner)));
  const airs = [...list(all.airs)];
  const seeds = [];
  for (const key of [...holders.keys()].sort()) {
    if (known.has(key)) continue;
    const owner = holders.get(key);
    airs.push(owner);
    if (flying.has(key)) continue;
    const worth = typeof airWorthOf === "function" ? Number(airWorthOf(owner)) : 1;
    if (!(worth > 0)) continue;
    const mix = mixOf(arms, owner);
    if (mix.length === 0) continue;
    const weight = typeof weightOf === "function" ? Number(weightOf(owner)) || 0 : 1;
    const count = Math.max(1, Math.min(AIR_MOST, Math.round(weight * WINGS_PER_POINT * worth)));
    const fields = airfieldsOf(atlas, owner, { cities, holderOf, marks }).slice(0, FIELDS_MOST);
    if (fields.length === 0) continue;
    // (Room on its carriers' decks.)
    const decks = all.fleets.filter((fleet) => nameKey(fleet.owner) === key).map((fleet) => ({ fleet, room: arms.ship(fleet)?.deck ?? 0 })).filter((entry) => entry.room > 0);
    let field = 0;
    for (const figures of dealt(mix, count)) {
      if (figures.basing === "deck") {
        const deck = decks.find((entry) => entry.room > 0);
        if (!deck) continue;
        deck.room -= 1;
        seeds.push({ owner, kind: figures.role || "fighter", unitType: figures.id, base: [deck.fleet.lng, deck.fleet.lat], deck: deck.fleet.id, strength: FULL_STRENGTH });
        continue;
      }
      seeds.push({ owner, kind: figures.role || "fighter", unitType: figures.id, base: fields[field % fields.length], strength: FULL_STRENGTH });
      field += 1;
    }
  }
  if (seeds.length === 0 && airs.length === list(all.airs).length) return all;
  const [next] = withWings(all, seeds);
  return normalizeForces({ ...next, airs });
};

// The forces with an old save's air units carried over as wings, once: each at its country's airfield nearest where it
// stood, of the scenario's air type it was of, else of its country's fighters, its name, strength and mission kept.
// [forces, how many]
//   (An air unit the designer put on a ship's deck goes aboard that very ship, where its fleet was carried over with it
//   (`fleetOf`), else its country's carrier nearest where that ship lay.)
//   ships     the old list's fleets (gameState.js formerUnits: no longer among the world's units), for where a ship lay
//   fleetOf   Map(old unit id => the id of the fleet it became), of the fleets carried over with these wings
//             (begin.js fleetsFromUnits)
export const wingsFromUnits = (forces, { atlas, units = [], ships = [], fleetOf = null, cities = [], holderOf, unitTypes = [], marks = [] } = {}) => {
  const arms = armsReader(unitTypes);
  const all = normalizeForces(forces);
  const seeds = [];
  for (const unit of list(units)) {
    const owner = clean(unit?.ownerCode ?? unit?.owner);
    const lng = Number(unit?.lng);
    const lat = Number(unit?.lat);
    if (!owner || unit?.type !== "air" || !(Number(unit.strength) > 0) || !Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    const type = arms.of(clean(unit.unitType));
    const figures = type?.base === "air" ? type : arms.airRole("fighter", owner) ?? arms.air(owner)[0] ?? null;
    if (!figures) continue;
    if (clean(unit.deck)) {
      const decked = (fleet) => nameKey(fleet.owner) === nameKey(owner) && (arms.ship(fleet)?.deck ?? 0) > 0;
      // (The ship it was put on: the fleet it became, else where it lay, of the old list's fleets or the world's units.)
      const became = fleetOf instanceof Map ? fleetOf.get(clean(unit.deck)) : "";
      const ship = [...list(ships), ...list(units)].find((other) => other?.type === "naval" && other?.id === unit.deck);
      const near = ship ? [Number(ship.lng), Number(ship.lat)] : [lng, lat];
      const carrier = all.fleets.find((fleet) => became && fleet.id === became && decked(fleet)) ?? all.fleets.filter(decked)
        .map((fleet) => ({ fleet, km: kmBetween(fleet.lng, fleet.lat, near[0], near[1], atlas.measure) }))
        .sort((one, other) => one.km - other.km || (one.fleet.id < other.fleet.id ? -1 : 1))[0]?.fleet;
      if (carrier) {
        seeds.push({ owner, kind: figures.role || "strike", unitType: figures.id, name: clean(unit.name), base: [carrier.lng, carrier.lat], deck: carrier.id, strength: Math.min(FULL_STRENGTH, Number(unit.strength)) });
        continue;
      }
    }
    const fields = airfieldsOf(atlas, owner, { cities, holderOf, marks });
    if (fields.length === 0) continue;
    let best = fields[0];
    let least = Infinity;
    for (const field of fields) {
      const far = kmBetween(field[0], field[1], lng, lat, atlas.measure);
      if (far < least) {
        least = far;
        best = field;
      }
    }
    const mission = clean(unit.mission);
    seeds.push({ owner, kind: figures.role || "fighter", unitType: figures.id, name: clean(unit.name), base: best, strength: Math.min(FULL_STRENGTH, Number(unit.strength)), ...(mission === "grounded" && WING_MISSIONS.includes(mission) ? { mission: { kind: "grounded", by: "player" } } : {}) });
  }
  if (seeds.length === 0) return [all, 0];
  const [next, added] = withWings(all, seeds);
  return [normalizeForces(next), added.length];
};
